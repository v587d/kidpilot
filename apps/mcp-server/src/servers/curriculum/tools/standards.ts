import * as z from 'zod/v4'
import type { McpServer } from '@modelcontextprotocol/server'
import type { DataStore } from '../data/loader.js'
import type { Dataset } from '../data/types.js'
import { searchStandards, toStandardCard, type StandardCard } from '../data/query.js'
import { asToolResult, fitPage, responseFormatSchema, uniqueSorted, type ToolResult } from '../../../shared/format.js'
import {
  datasetSchema,
  readOnlyAnnotations,
  scopeNamespaces,
} from './shared.js'

function renderStandardCard(card: StandardCard): string {
  const subjects = card.subjects.length > 0 ? card.subjects.join(', ') : 'unreferenced'
  const lines: string[] = [`- **${card.id}** (subjects: ${subjects})`]
  const location = [card.domain, card.section, card.theme, card.clause]
    .filter((value): value is string => typeof value === 'string' && value.length > 0)
    .join(' · ')
  if (location) lines.push(`  ${location}`)
  if (card.text) lines.push(`  ${card.text}`)
  const meta: string[] = []
  if (card.page_or_ref) meta.push(`ref: ${card.page_or_ref}`)
  if (card.verbatim !== undefined) meta.push(`verbatim=${String(card.verbatim)}`)
  if (meta.length > 0) lines.push(`  ${meta.join(' · ')}`)
  if (card.text_status) lines.push(`  Status: ${card.text_status}`)
  if (card.note) lines.push(`  Note: ${card.note}`)
  if (card.source) {
    const title = card.source.title ?? card.source.file
    lines.push(`  Source: ${title}${card.source.year ? ` (${String(card.source.year)})` : ''}`)
  }
  return lines.join('\n')
}

function standardFacets(datasets: Dataset[]): Array<Record<string, unknown>> {
  return datasets.map((dataset) => ({
    dataset: dataset.namespace,
    subjects: uniqueSorted(
      dataset.standards.flatMap((record) => [...record.subjects]),
    ),
    domains: uniqueSorted(
      dataset.standards
        .map((record) => record.raw.domain)
        .filter((value): value is string => typeof value === 'string'),
    ),
  }))
}

/** Register `search_standards`. */
export function registerStandardTools(server: McpServer, store: DataStore): void {
  server.registerTool(
    'search_standards',
    {
      title: 'Search curriculum standards',
      description:
        'Search curriculum standard items by keyword, subject, or exact canonical/raw standard ID across datasets. Returns the standard text, domain/section/clause, page reference, verbatim flag, provenance, and the subjects referencing it. Use get_topic to see the standards attached to a specific topic with per-topic confidence and notes.',
      inputSchema: z.strictObject({
        dataset: datasetSchema,
        query: z.string().optional().describe('Keywords matched against standard text, ID, domain, section, theme, and clause.'),
        subject: z.string().optional().describe('Filter to standards referenced by topics of this subject.'),
        standard_id: z
          .string()
          .optional()
          .describe('Exact canonical or raw standard ID lookup; when given, query/subject are ignored.'),
        limit: z.number().int().min(1).max(20).default(5).describe('Maximum standards per page (1-20).'),
        offset: z.number().int().min(0).default(0).describe('Number of matches to skip for pagination.'),
        response_format: responseFormatSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    async (args): Promise<ToolResult> => {
      if (args.standard_id) {
        const resolution = store.resolveStandard(args.standard_id, args.dataset)
        const card = toStandardCard(resolution.standard)
        const json = {
          dataset_scope: [resolution.dataset.namespace],
          total: 1,
          offset: 0,
          returned: 1,
          items: [card],
        }
        return asToolResult(args.response_format, `# Standard\n\n${renderStandardCard(card)}`, json)
      }

      const datasets = store.selectDatasets(args.dataset)
      const cards = searchStandards(datasets, { query: args.query, subject: args.subject })
      const window = cards.slice(args.offset, args.offset + args.limit)
      const filters: Record<string, unknown> = {}
      if (args.query) filters.query = args.query
      if (args.subject) filters.subject = args.subject

      const fitted = fitPage<StandardCard>({
        items: window,
        offset: args.offset,
        total: cards.length,
        format: args.response_format,
        build: (pageItems, meta) => {
          const json: Record<string, unknown> = {
            dataset_scope: scopeNamespaces(datasets),
            filters,
            total: meta.total,
            offset: meta.offset,
            returned: meta.returned,
            items: pageItems,
          }
          if (meta.next_offset !== undefined) json.next_offset = meta.next_offset
          if (cards.length === 0) json.facets = standardFacets(datasets)
          const lines: string[] = ['# Curriculum standards', '']
          lines.push(`Scope: ${scopeNamespaces(datasets).join(', ')}`)
          lines.push(`Showing ${meta.returned} of ${meta.total} standards (offset ${meta.offset}).`, '')
          if (pageItems.length === 0) {
            lines.push('No standards matched. Available values per dataset:')
            for (const facet of standardFacets(datasets)) {
              lines.push(
                `- ${String(facet.dataset)}: subjects=${(facet.subjects as string[]).join('|') || '(none)'}; domains=${(facet.domains as string[]).join('|')}`,
              )
            }
          } else {
            lines.push(pageItems.map(renderStandardCard).join('\n'))
            if (meta.next_offset !== undefined) {
              lines.push('', `More results: call again with offset=${meta.next_offset}.`)
            }
          }
          return { markdown: lines.join('\n'), json }
        },
      })
      return { content: [{ type: 'text', text: fitted.text }] }
    },
  )
}
