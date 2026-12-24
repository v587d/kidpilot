import * as z from 'zod/v4'
import type { McpServer } from '@modelcontextprotocol/server'
import type { DataStore } from '../data/loader.js'
import type { Dataset } from '../data/types.js'
import { asToolResult, responseFormatSchema, uniqueSorted, type ToolResult } from '../../../shared/format.js'
import { readOnlyAnnotations } from './shared.js'

const gradeCollator = new Intl.Collator('zh', { numeric: true, sensitivity: 'base' })

function datasetSummary(dataset: Dataset): Record<string, unknown> {
  const dependencies = [...dataset.prerequisitesByTopic.values()].reduce((sum, edges) => sum + edges.length, 0)
  const mappingEntries = [...dataset.mappingsByTopic.values()].reduce((sum, mappings) => sum + mappings.length, 0)
  const tutoringTopics = dataset.topics.filter((topic) => topic.tutoring !== undefined).length
  const firstTopic = dataset.topics[0]
  const firstBook = dataset.catalogBooks[0]
  const catalogNodes = dataset.catalogBooks.reduce((sum, book) => sum + book.nodes.length, 0)
  const subjects = uniqueSorted([
    ...dataset.topics.map((topic) => topic.subject),
    ...dataset.catalogBooks.map((book) => book.subject),
  ])
  const grades = uniqueSorted([
    ...dataset.topics.map((topic) => String(topic.grade)),
    ...dataset.catalogBooks.map((book) => String(book.grade)),
  ]).sort(gradeCollator.compare)
  const summary: Record<string, unknown> = {
    namespace: dataset.namespace,
    id: dataset.catalogId,
    default: dataset.isDefault,
    counts: {
      topics: dataset.topics.length,
      dependencies,
      questions: dataset.questions.length,
      questions_with_figure: dataset.questionsWithFigure,
      standards: dataset.standards.length,
      mappings: mappingEntries,
      mapping_files: dataset.mappingFiles.length,
      tutoring_topics: tutoringTopics,
      aliases: dataset.aliases.size,
      catalog_books: dataset.catalogBooks.length,
      catalog_nodes: catalogNodes,
      alignments: dataset.alignmentRecords.length,
      chapter_relations: dataset.chapterRelations.length,
      gaps: dataset.alignmentGaps.length,
      extras: dataset.alignmentExtras.length,
    },
    subjects,
    grades,
    canonical_id_example: firstTopic
      ? `${dataset.namespace}:${firstTopic.rawId}`
      : firstBook
        ? `${dataset.namespace}:${firstBook.textbook_id}`
        : `${dataset.namespace}:<raw_id>`,
  }
  const manifest = dataset.manifest
  if (typeof manifest.kind === 'string') summary.kind = manifest.kind
  if (manifest.version) summary.version = manifest.version
  if (manifest.source) summary.source = manifest.source
  if (manifest.license) summary.license = manifest.license
  if (manifest.status) summary.status = manifest.status
  if (manifest.scope) summary.scope = manifest.scope
  if (manifest.quality) summary.quality = manifest.quality
  if (manifest.notes && manifest.notes.length > 0) summary.notes = manifest.notes
  return summary
}

function renderMarkdown(datasets: Record<string, unknown>[]): string {
  const lines: string[] = [
    '# KidPilot datasets',
    '',
    'Datasets are independent and complementary: they are never merged, and the same raw ID can refer to different content in different datasets. Use canonical IDs of the form `@author/project:raw_id` in tool calls.',
    '',
  ]
  for (const dataset of datasets) {
    const counts = dataset.counts as Record<string, number>
    lines.push(`## ${String(dataset.namespace)}${dataset.default ? ' (catalog default)' : ''}`)
    const meta: string[] = []
    if (dataset.kind) meta.push(`kind: ${String(dataset.kind)}`)
    if (dataset.status) meta.push(`status: ${String(dataset.status)}`)
    if (dataset.version) meta.push(`version: ${String(dataset.version)}`)
    if (dataset.license) meta.push(`license: ${String(dataset.license)}`)
    if (meta.length > 0) lines.push(`- ${meta.join(' · ')}`)
    if (dataset.scope) lines.push(`- Scope: ${String(dataset.scope)}`)
    if (dataset.quality) lines.push(`- Quality: ${String(dataset.quality)}`)
    if (Array.isArray(dataset.notes) && dataset.notes.length > 0) {
      lines.push(`- Notes: ${(dataset.notes as string[]).join(' ')}`)
    }
    if (dataset.source) lines.push(`- Source: ${String(dataset.source)}`)
    lines.push(
      `- Counts: ${counts.topics} topics, ${counts.dependencies} dependency edges, ${counts.questions} questions (${counts.questions_with_figure} with figures), ${counts.standards} standards, ${counts.mappings} textbook mapping entries in ${counts.mapping_files} files, ${counts.tutoring_topics} topics with tutoring`,
    )
    if ((counts.catalog_books ?? 0) > 0 || (counts.alignments ?? 0) > 0) {
      lines.push(
        `- Catalog/alignment: ${counts.catalog_books ?? 0} catalog books (${counts.catalog_nodes ?? 0} nodes), ${counts.alignments ?? 0} alignments, ${counts.chapter_relations ?? 0} chapter relations, ${counts.gaps ?? 0} gaps, ${counts.extras ?? 0} extras`,
      )
    }
    lines.push(`- Subjects: ${(dataset.subjects as string[]).join(', ')}`)
    lines.push(`- Grades: ${(dataset.grades as string[]).join(', ')}`)
    lines.push(`- Canonical ID example: \`${String(dataset.canonical_id_example)}\``)
    lines.push('')
  }
  return lines.join('\n')
}

/** Register `list_datasets`. */
export function registerDatasetTools(server: McpServer, store: DataStore): void {
  server.registerTool(
    'list_datasets',
    {
      title: 'List KidPilot datasets',
      description:
        'List every available dataset with its scope, license, quality notes, actual counts, subjects/grades, and a canonical ID example. Call this first when choosing a dataset or interpreting canonical IDs.',
      inputSchema: z.strictObject({
        response_format: responseFormatSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ response_format }): Promise<ToolResult> => {
      const summaries = store.datasets.map((dataset) => datasetSummary(dataset))
      const json = {
        usage: {
          canonical_id_format: '@<author>/<project>:<raw_id>',
          note: 'Datasets are independent and complementary. Raw IDs may collide across datasets with different content; prefer canonical IDs and never merge dependency graphs across datasets.',
        },
        datasets: summaries,
      }
      return asToolResult(response_format, renderMarkdown(summaries), json)
    },
  )
}
