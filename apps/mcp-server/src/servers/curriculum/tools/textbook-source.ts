import * as z from 'zod/v4'
import type { McpServer } from '@modelcontextprotocol/server'
import type { DataStore } from '../data/loader.js'
import {
  resolveTextbookSource,
  type TextbookSourceResult,
} from '../data/local-textbook.js'
import { asToolResult, responseFormatSchema, type ToolResult } from '../../../shared/format.js'
import { asErrorResult, CodedError } from '../../../shared/errors.js'
import { readOnlyAnnotations } from './shared.js'

function renderMarkdown(result: TextbookSourceResult): string {
  const lines: string[] = [
    `# Textbook source: ${result.title ?? result.textbook_id}`,
    '',
    `- textbook_id: \`${result.textbook_id}\``,
    `- subject: ${result.subject} · grade ${String(result.grade)}${result.term !== undefined ? ` · term ${result.term}` : ''}`,
    `- edition: ${result.edition !== undefined && result.edition !== null ? String(result.edition) : '(unknown)'}`,
    `- local_status: **${result.local_status}**`,
  ]
  if (result.chapter) {
    lines.push(
      `- chapter: ${result.chapter.title} \`${result.chapter.chapter_id}\`${result.chapter.page_start !== undefined ? ` (p.${result.chapter.page_start})` : ''}`,
    )
  }
  if (result.page_range) lines.push(`- page_range: ${result.page_range[0]}-${result.page_range[1]} (printed)`)
  if (result.pdf_page_range) {
    lines.push(`- pdf_page_range: ${result.pdf_page_range[0]}-${result.pdf_page_range[1]} (PDF pages for OCR pageRanges)`)
  }
  if (result.pdf_page_offset > 0) lines.push(`- pdf_page_offset: ${result.pdf_page_offset}`)
  lines.push(
    `- local_root: \`${result.local_root}\``,
    `- pdf_path: \`${result.pdf_path}\``,
    `- manifest_path: \`${result.manifest_path}\``,
  )
  if (result.pages !== undefined) lines.push(`- pages: ${result.pages}`)
  if (result.pdf_sha256) lines.push(`- sha256: \`${result.pdf_sha256}\``)
  lines.push(`- md_index_path: \`${result.md_index_path}\``)
  if (result.md_path) lines.push(`- md_path: \`${result.md_path}\``)
  if (result.md_files.length > 1) {
    lines.push(`- md_files: ${result.md_files.length} files`)
    for (const file of result.md_files.slice(0, 20)) lines.push(`  - \`${file}\``)
    if (result.md_files.length > 20) lines.push(`  - … ${result.md_files.length - 20} more`)
  }
  lines.push('', '## Source')
  lines.push(`- official_url: ${result.source.official_url ?? '(not recorded)'}`)
  lines.push(`- target_pdf_path: \`${result.source.target_pdf_path}\``)
  lines.push(`- license_note: ${result.source.license_note}`)
  lines.push(`- obtain_hint: ${result.source.obtain_hint}`)
  if (result.warnings.length > 0) {
    lines.push('', '## Warnings')
    for (const warning of result.warnings) lines.push(`- ${warning}`)
  }
  lines.push('', '## Next actions')
  for (const action of result.next_actions) lines.push(`- ${action}`)
  if (result.markdown) {
    lines.push('', '## Markdown', '', result.markdown)
    if (result.markdown_truncated) lines.push('', '_Markdown truncated; request a smaller chapter or page range._')
  }
  return lines.join('\n')
}

/** Register `get_textbook_source`. */
export function registerTextbookSourceTools(server: McpServer, store: DataStore): void {
  server.registerTool(
    'get_textbook_source',
    {
      title: 'Locate local textbook copy and OCR cache',
      description:
        'Answer whether a catalog textbook has a local copy, where its PDF and OCR Markdown cache live, and which pages cover a chapter. When the local copy is missing, return the official source URL, target PDF path, and a personal-study-only notice instead of downloading anything. Optionally return bounded Markdown from the local OCR cache for one chapter.',
      inputSchema: z.strictObject({
        textbook_id: z.string().min(1).describe('Catalog textbook_id from get_study_outline or get_data_coverage.'),
        chapter_id: z.string().min(1).optional().describe('Optional catalog chapter_id to resolve page range and cached Markdown.'),
        include_markdown: z
          .boolean()
          .default(false)
          .describe('Include bounded Markdown from the local OCR cache when available.'),
        max_chars: z
          .number()
          .int()
          .min(200)
          .max(20_000)
          .default(6_000)
          .describe('Maximum Markdown characters when include_markdown is true (200-20000).'),
        response_format: responseFormatSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    async (args): Promise<ToolResult> => {
      try {
        const result = resolveTextbookSource(store, {
          textbook_id: args.textbook_id,
          chapter_id: args.chapter_id,
          include_markdown: args.include_markdown,
          max_chars: args.max_chars,
        })
        return asToolResult(args.response_format, renderMarkdown(result), result)
      } catch (error) {
        if (error instanceof CodedError) return asErrorResult(error.code, error.message)
        return asErrorResult(
          'TEXTBOOK_SOURCE_ERROR',
          error instanceof Error ? error.message : 'Unexpected textbook source error.',
        )
      }
    },
  )
}
