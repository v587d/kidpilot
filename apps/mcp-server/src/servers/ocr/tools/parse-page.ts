import * as z from 'zod/v4'
import type { McpServer } from '@modelcontextprotocol/server'
import {
  asToolResult,
  CHARACTER_LIMIT,
  responseFormatSchema,
  type Format,
  type ToolResult,
} from '../../../shared/format.js'
import type { OcrAdapter } from '../adapters/interface.js'
import type { OcrConfig } from '../config.js'
import { loadValidatedFile } from '../security.js'
import type { OcrParseResult } from '../types.js'
import { ocrAnnotations, ocrErrorResult } from './common.js'

function renderMarkdown(result: OcrParseResult): string {
  const lines: string[] = [
    '# OCR parse result',
    '',
    `- Engine: ${result.engine}`,
    `- Backend: ${result.backend}`,
    `- File type: ${result.fileType === 0 ? 'PDF' : 'image'}`,
    `- Pages: ${result.pageCount}`,
    `- Raw image returned: ${result.privacy.rawImageReturned ? 'yes' : 'no'}`,
    `- Visualization disabled: ${result.privacy.visualizeForcedOff ? 'yes' : 'no'}`,
  ]
  if (result.warnings.length > 0) {
    lines.push('', '## Warnings', ...result.warnings.map((warning) => `- ${warning}`))
  }
  for (const page of result.pages) {
    lines.push('', `## Page ${page.pageIndex + 1}`, '', page.markdown || '_No text recognized._')
  }
  return lines.join('\n')
}

function renderText(result: OcrParseResult, format: Format): string {
  const toolResult = asToolResult(format, renderMarkdown(result), result)
  return toolResult.content[0]?.text ?? ''
}

function withoutPageImages(result: OcrParseResult): OcrParseResult {
  if (!result.pages.some((page) => page.images)) return result
  return {
    ...result,
    pages: result.pages.map((page) => {
      const stripped: OcrParseResult['pages'][number] = {
        pageIndex: page.pageIndex,
        markdown: page.markdown,
        blocks: page.blocks,
      }
      if (page.logId !== undefined) stripped.logId = page.logId
      return stripped
    }),
  }
}

function limitWarning(result: OcrParseResult, format: Format): OcrParseResult {
  if (renderText(withoutPageImages(result), format).length <= CHARACTER_LIMIT) return result
  return {
    ...result,
    warnings: [
      ...result.warnings,
      `Result exceeds ${CHARACTER_LIMIT} characters; use ocr_recognize_region for smaller cropped regions or rely on client truncation.`,
    ],
  }
}

/** Register `ocr_parse_page`. */
export function registerParsePageTools(
  server: McpServer,
  adapter: OcrAdapter,
  config: OcrConfig,
): void {
  server.registerTool(
    'ocr_parse_page',
    {
      title: 'Parse a homework or exam page',
      description:
        'Validate a local PNG, JPEG, WebP, or PDF file inside KIDPILOT_OCR_ALLOWED_DIRS, send it to the configured PaddleOCR engine, and return normalized per-page Markdown/blocks with raw page images suppressed. Figure crops referenced by the Markdown are returned separately as pages[].images (data URLs) so clients can render them; Markdown output never embeds Base64. Supports optional chart recognition, document unwarping, and low-contrast handwriting tuning. Results contain text/LaTeX/Markdown only, not grading marks.',
      inputSchema: z.strictObject({
        filePath: z
          .string()
          .min(1)
          .describe('Absolute local path to a PNG, JPEG, WebP, or PDF inside KIDPILOT_OCR_ALLOWED_DIRS.'),
        enableChart: z
          .boolean()
          .optional()
          .describe('Enable chart recognition when the backend supports it.'),
        useDocUnwarping: z
          .boolean()
          .optional()
          .describe('Override document unwarping (engine-specific default otherwise).'),
        lowContrastHandwriting: z
          .boolean()
          .optional()
          .describe('Lower layout threshold for low-contrast handwriting.'),
        response_format: responseFormatSchema,
      }),
      annotations: ocrAnnotations,
    },
    async (args, ctx): Promise<ToolResult> => {
      try {
        const file = await loadValidatedFile(
          args.filePath,
          config.allowedDirs,
          config.maxImageBytes,
        )
        const result = await adapter.parsePage({
          fileBase64: file.base64,
          fileType: file.fileType,
          engine: config.engine,
          enableChart: args.enableChart,
          useDocUnwarping: args.useDocUnwarping,
          lowContrastHandwriting: args.lowContrastHandwriting,
          signal: ctx.mcpReq.signal,
        })
        const bounded = limitWarning(result, args.response_format)
        return asToolResult(args.response_format, renderMarkdown(bounded), bounded)
      } catch (error) {
        return ocrErrorResult(error)
      }
    },
  )
}
