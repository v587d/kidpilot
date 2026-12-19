import * as z from 'zod/v4'
import type { McpServer } from '@modelcontextprotocol/server'
import type { DataStore } from '../data/loader.js'
import type { Dataset } from '../data/types.js'
import {
  filterTextbookEntries,
  groupTextbookUnits,
  listTextbookMappings,
  textbookSubjects,
  type TextbookEntry,
  type TextbookOverview,
  type TextbookUnit,
} from '../data/query.js'
import { asToolResult, fitPage, responseFormatSchema, type ToolResult } from '../../../shared/format.js'
import {
  datasetSchema,
  gradeSchema,
  readOnlyAnnotations,
  scopeNamespaces,
  semesterSchema,
} from './shared.js'

function renderOverview(overviews: TextbookOverview[], missing: Dataset[]): string {
  const lines: string[] = ['# Textbook mappings', '']
  if (overviews.length === 0) {
    lines.push('No dataset provides textbook mappings.')
  } else {
    lines.push('Textbook mappings are draft placement guidance; read the source notes before relying on them.', '')
    lines.push(`Available subjects: ${[...new Set(overviews.map((item) => item.subject))].join(', ')}`, '')
    for (const item of overviews) {
      const meta = [
        item.subject,
        item.stage ? `${item.stage}` : undefined,
        item.status ? `status=${item.status}` : undefined,
      ]
        .filter((value): value is string => value !== undefined)
        .join(' · ')
      lines.push(`## ${item.label} (${item.dataset} · ${item.file})`)
      lines.push(`- ${meta}`)
      lines.push(
        `- ${item.entryCount} mapping entries · grades=${item.grades.join('|')} · semesters=${item.semesters.join('|')}`,
      )
      if (item.source) lines.push(`- Source: ${item.source}`)
      if (item.contributor) lines.push(`- Contributor: ${item.contributor}`)
      if (item.note) lines.push(`- Note: ${item.note}`)
      lines.push('')
    }
  }
  if (missing.length > 0) {
    lines.push(`Datasets without textbook mappings: ${missing.map((dataset) => dataset.namespace).join(', ')}`)
  }
  return lines.join('\n')
}

function renderUnits(units: TextbookUnit[]): string {
  return units
    .map((unit) => {
      const location = [
        unit.grade !== undefined ? `${unit.grade}年级` : undefined,
        unit.semester ? `${unit.semester}学期` : undefined,
        unit.unit,
      ]
        .filter((value): value is string => value !== undefined)
        .join(' · ')
      const status = unit.status ? ` [${unit.status}]` : ''
      return `- ${unit.dataset} · ${unit.label} (${unit.file})${status} · ${location || '(no unit)'} — ${unit.topic_count} ${unit.topic_count === 1 ? 'topic' : 'topics'}`
    })
    .join('\n')
}

function renderEntries(entries: TextbookEntry[]): string {
  return entries
    .map((entry) => {
      const location = [
        entry.grade !== undefined ? `${entry.grade}年级` : undefined,
        entry.semester ? `${entry.semester}学期` : undefined,
        entry.unit,
        entry.chapter,
      ]
        .filter((value): value is string => value !== undefined)
        .join(' · ')
      const head = `- **${entry.topic_id}**${entry.topic_name ? ` — ${entry.topic_name}` : ''}`
      const lines = [`${head}${location ? ` (${location})` : ''}`]
      if (entry.note) lines.push(`  Note: ${entry.note}`)
      return lines.join('\n')
    })
    .join('\n')
}

/** Register `get_textbook_contents`. */
export function registerTextbookTools(server: McpServer, store: DataStore): void {
  server.registerTool(
    'get_textbook_contents',
    {
      title: 'Browse Shanghai textbook mappings',
      description:
        'Browse draft Shanghai textbook (沪教版 5·4) mappings. With no subject or unit, list available textbook mapping files and their coverage notes. With subject (+ optional grade/semester), list units. With unit (substring match), list the mapped topics with canonical IDs; unit search works across all selected datasets even without subject. Textbook mappings are draft placement guidance.',
      inputSchema: z.strictObject({
        dataset: datasetSchema,
        subject: z.string().optional().describe('Subject such as math, english, biology.'),
        grade: gradeSchema.optional(),
        semester: semesterSchema.optional(),
        unit: z
          .string()
          .optional()
          .describe('Case-insensitive substring of a textbook unit/chapter label; switches to topic-listing mode.'),
        limit: z.number().int().min(1).max(100).default(20).describe('Maximum items per page (1-100).'),
        offset: z.number().int().min(0).default(0).describe('Number of items to skip for pagination.'),
        response_format: responseFormatSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    async (args): Promise<ToolResult> => {
      const datasets = store.selectDatasets(args.dataset)
      const scope = scopeNamespaces(datasets)

      if (!args.unit && !args.subject) {
        const overviews = listTextbookMappings(datasets)
        const missing = datasets.filter((dataset) => dataset.mappingFiles.length === 0)
        const json = {
          mode: 'textbooks',
          dataset_scope: scope,
          items: overviews,
          datasets_without_mappings: missing.map((dataset) => dataset.namespace),
        }
        return asToolResult(args.response_format, renderOverview(overviews, missing), json)
      }

      if (!args.unit && args.subject) {
        const subject = args.subject
        const entries = filterTextbookEntries(datasets, {
          subject,
          grade: args.grade,
          semester: args.semester,
        })
        const units = groupTextbookUnits(entries)
        const window = units.slice(args.offset, args.offset + args.limit)
        const fitted = fitPage<TextbookUnit>({
          items: window,
          offset: args.offset,
          total: units.length,
          format: args.response_format,
          build: (pageItems, meta) => {
            const json: Record<string, unknown> = {
              mode: 'units',
              dataset_scope: scope,
              filters: {
                subject,
                ...(args.grade !== undefined ? { grade: args.grade } : {}),
                ...(args.semester ? { semester: args.semester } : {}),
              },
              total: meta.total,
              offset: meta.offset,
              returned: meta.returned,
              items: pageItems,
            }
            if (meta.next_offset !== undefined) json.next_offset = meta.next_offset
            if (units.length === 0) json.available_subjects = textbookSubjects(datasets)
            const header = [
              `# Textbook units for ${subject}`,
              '',
              `Scope: ${scope.join(', ')}`,
              `Showing ${meta.returned} of ${meta.total} units (offset ${meta.offset}).`,
              '',
            ].join('\n')
            const body =
              pageItems.length > 0
                ? renderUnits(pageItems)
                : `No units matched. Available subjects: ${textbookSubjects(datasets).join(', ') || '(none)'}`
            const footer = meta.next_offset !== undefined ? `\n\nMore results: call again with offset=${meta.next_offset}.` : ''
            return { markdown: `${header}${body}${footer}`, json }
          },
        })
        return { content: [{ type: 'text', text: fitted.text }] }
      }

      const entries = filterTextbookEntries(datasets, {
        subject: args.subject,
        grade: args.grade,
        semester: args.semester,
        unit: args.unit,
      })
      const window = entries.slice(args.offset, args.offset + args.limit)
      const fitted = fitPage<TextbookEntry>({
        items: window,
        offset: args.offset,
        total: entries.length,
        format: args.response_format,
        build: (pageItems, meta) => {
          const json: Record<string, unknown> = {
            mode: 'topics',
            dataset_scope: scope,
            filters: {
              ...(args.subject ? { subject: args.subject } : {}),
              ...(args.grade !== undefined ? { grade: args.grade } : {}),
              ...(args.semester ? { semester: args.semester } : {}),
              ...(args.unit ? { unit: args.unit } : {}),
            },
            total: meta.total,
            offset: meta.offset,
            returned: meta.returned,
            items: pageItems,
          }
          if (meta.next_offset !== undefined) json.next_offset = meta.next_offset
          if (entries.length === 0) json.available_subjects = textbookSubjects(datasets)
          const header = [
            `# Textbook topics matching unit "${args.unit ?? ''}"`,
            '',
            `Scope: ${scope.join(', ')}`,
            `Showing ${meta.returned} of ${meta.total} mapped topics (offset ${meta.offset}).`,
            '',
          ].join('\n')
          const body =
            pageItems.length > 0
              ? renderEntries(pageItems)
              : `No mapped topics matched. Available subjects: ${textbookSubjects(datasets).join(', ') || '(none)'}`
          const footer = meta.next_offset !== undefined ? `\n\nMore results: call again with offset=${meta.next_offset}.` : ''
          return { markdown: `${header}${body}${footer}`, json }
        },
      })
      return { content: [{ type: 'text', text: fitted.text }] }
    },
  )
}
