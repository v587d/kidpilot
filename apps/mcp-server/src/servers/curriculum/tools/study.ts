import * as z from 'zod/v4'
import type { McpServer } from '@modelcontextprotocol/server'
import type { DataStore } from '../data/loader.js'
import {
  buildChapterResources,
  buildDataCoverage,
  buildStudyOutline,
  type OutlineTopic,
  type StudyOutlineBook,
  type StudyOutlineNode,
  type StudyTopicRef,
} from '../data/study.js'
import { asToolResult, responseFormatSchema, type ToolResult } from '../../../shared/format.js'
import { gradeSchema, readOnlyAnnotations } from './shared.js'

const studyFiltersSchema = {
  subject: z.string().optional().describe('Subject such as math, english, chinese, politics (also accepts 数学/语文/英语/道法).'),
  grade: gradeSchema.optional(),
  term: z.number().int().min(1).max(2).optional().describe('Shanghai term: 1 = 第一学期/上, 2 = 第二学期/下.'),
}

function isResolvedTopic(topic: OutlineTopic): topic is StudyTopicRef {
  return !('unresolved' in topic)
}

function topicLabel(topic: OutlineTopic): string {
  if (!isResolvedTopic(topic)) return `unresolved ${topic.reference} (${topic.error})`
  const parts = [`${topic.id} » ${topic.name}`, `q=${topic.question_count}`]
  if (topic.alignment.review_status) parts.push(`align=${topic.alignment.review_status}`)
  if (topic.alignment.content_status) parts.push(`content=${topic.alignment.content_status}`)
  if (topic.dataset_status) parts.push(`dataset=${topic.dataset_status}`)
  if (topic.license) parts.push(`license=${topic.license}`)
  return parts.join(' · ')
}

function renderNode(node: StudyOutlineNode, indent = ''): string[] {
  const type = node.node_type ? ` [${node.node_type}]` : ''
  const page = node.page_start !== undefined && node.page_start !== null ? ` (p.${node.page_start})` : ''
  const lines: string[] = [`${indent}- ${node.title}${type}${page} \`${node.chapter_id}\``]
  for (const topic of node.topics) {
    lines.push(`${indent}  - ${topicLabel(topic)}`)
  }
  for (const gap of node.gaps) {
    lines.push(`${indent}  - GAP[${gap.gap_type}]: ${gap.note ?? gap.id}`)
  }
  if (node.review_of.length > 0) {
    lines.push(
      `${indent}  - review_of: ${node.review_of.map((item) => `${item.title ?? item.chapter_id} (${item.chapter_id})`).join(', ')}`,
    )
  }
  return lines
}

function renderBook(book: StudyOutlineBook): string[] {
  const lines: string[] = []
  const meta = [
    `${book.dataset} » ${book.textbook_id}`,
    `${book.subject}`,
    `grade ${String(book.grade)}`,
    book.term !== undefined ? `term ${book.term}` : undefined,
    book.toc_verification ? `toc=${book.toc_verification}` : undefined,
  ]
    .filter((value): value is string => value !== undefined)
    .join(' · ')
  lines.push(`## ${book.volume_label ?? book.title ?? book.textbook_id}`)
  lines.push(`- ${meta}`)
  if (book.textbook_title) lines.push(`- Textbook: ${book.textbook_title}`)
  if (book.publisher) lines.push(`- Publisher: ${book.publisher}`)
  if (book.edition !== undefined && book.edition !== null) lines.push(`- Edition: ${String(book.edition)}`)
  if (book.published_at) lines.push(`- Published: ${book.published_at}`)
  if (book.source_url) lines.push(`- Source: ${book.source_url}`)
  if (book.license) lines.push(`- License: ${book.license}`)
  if (book.notes && book.notes.length > 0) {
    for (const note of book.notes) lines.push(`- Note: ${note}`)
  }
  lines.push(
    `- Stats: nodes=${book.stats.node_count}, with_topics=${book.stats.nodes_with_topics}, without_topics=${book.stats.nodes_without_topics}, topics=${book.stats.unique_topic_count}, questions=${book.stats.question_count}, gaps=${book.stats.gap_count}, extras=${book.stats.extra_count}`,
  )
  lines.push('')
  for (const node of book.nodes) lines.push(...renderNode(node, '  '.repeat(Math.max(0, node.level - 1))))
  for (const gap of book.book_gaps) {
    lines.push(`- GAP[${gap.gap_type}]: ${gap.note ?? gap.id}`)
  }
  for (const extra of book.extras) {
    const topic = extra.topic as OutlineTopic | undefined
    lines.push(`- EXTRA[${String(extra.kind)}]: ${topic ? topicLabel(topic) : String(extra.topic_ref)}${extra.note ? ` — ${String(extra.note)}` : ''}`)
  }
  return lines
}

function renderChapterResources(detail: Record<string, unknown>): string {
  const chapter = detail.chapter as Record<string, unknown>
  const lines: string[] = [
    `# ${String(chapter.title)} (${String(chapter.chapter_id)})`,
    '',
    `Textbook: ${String(detail.volume_label ?? detail.textbook_id)} (${String(detail.textbook_id)})`,
  ]
  if (detail.publisher) lines.push(`Publisher: ${String(detail.publisher)}`)
  if (detail.edition) lines.push(`Edition: ${String(detail.edition)}`)
  if (detail.license) lines.push(`Catalog license: ${String(detail.license)}`)
  const path = detail.path as Array<{ title: string; chapter_id: string }>
  if (path.length > 0) lines.push(`Path: ${path.map((item) => item.title).join(' / ')}`)
  const children = detail.children as Array<Record<string, unknown>>
  if (children.length > 0) {
    lines.push('', `## Children (${children.length})`)
    for (const child of children) lines.push(`- ${String(child.title)} \`${String(child.chapter_id)}\``)
  }
  const reviewOf = detail.review_of as Array<{ chapter_id: string; title?: string }>
  if (reviewOf.length > 0) {
    lines.push('', `Review of: ${reviewOf.map((item) => item.title ?? item.chapter_id).join(', ')}`)
  }
  const reviewedBy = detail.reviewed_by as Array<{ chapter_id: string; title?: string }>
  if (reviewedBy.length > 0) {
    lines.push(`Reviewed by: ${reviewedBy.map((item) => item.title ?? item.chapter_id).join(', ')}`)
  }
  const gaps = detail.gaps as Array<Record<string, unknown>>
  if (gaps.length > 0) {
    lines.push('', '## Gaps')
    for (const gap of gaps) lines.push(`- [${String(gap.gap_type)}] ${String(gap.note ?? gap.id)}`)
  }
  const topics = detail.topics as Array<Record<string, unknown>>
  lines.push('', `## Topics (${topics.length})`)
  if (topics.length === 0) {
    lines.push('No topics are aligned to this chapter yet.')
  }
  for (const topic of topics) {
    if (topic.unresolved === true) {
      lines.push(`- unresolved ${String(topic.reference)}: ${String(topic.error)}`)
      continue
    }
    const alignment = topic.alignment as Record<string, unknown>
    const provenance = topic.provenance as Record<string, unknown>
    lines.push(`### ${String(topic.name)} (\`${String(topic.id)}\`)`)
    lines.push(
      `- ${String(topic.subject)} · grade ${String(topic.grade)}${topic.semester ? ` · ${String(topic.semester)}` : ''}${topic.domain ? ` · ${String(topic.domain)}` : ''}${topic.type ? ` · ${String(topic.type)}` : ''}`,
    )
    lines.push(
      `- Alignment: ${String(alignment.id)} @ ${String(alignment.alignment_dataset)} · status=${String(alignment.review_status ?? 'unknown')}${alignment.confidence !== undefined ? ` · confidence=${String(alignment.confidence)}` : ''}`,
    )
    if (alignment.evidence) lines.push(`- Evidence: ${String(alignment.evidence)}`)
    if (alignment.content_status) lines.push(`- Content review: ${String(alignment.content_status)}${alignment.content_note ? ` — ${String(alignment.content_note)}` : ''}`)
    if (alignment.note) lines.push(`- Alignment note: ${String(alignment.note)}`)
    lines.push(
      `- Source: ${String(provenance.dataset)} · status=${String(provenance.status ?? 'unknown')} · license=${String(provenance.license ?? 'unknown')}`,
    )
    if (topic.description) lines.push(`- Description: ${String(topic.description)}`)
    const mastery = topic.mastery_criteria as string[]
    if (mastery.length > 0) lines.push(`- Mastery criteria: ${mastery.join('; ')}`)
    const diagnostic = topic.diagnostic_question as { question: string; answer?: string } | undefined
    if (diagnostic) {
      lines.push(`- Diagnostic: ${diagnostic.question}${diagnostic.answer ? ` → ${diagnostic.answer}` : ''}`)
    }
    const tutoring = topic.tutoring as Record<string, unknown> | undefined
    if (tutoring) {
      if (Array.isArray(tutoring.key_points) && tutoring.key_points.length > 0) {
        lines.push(`- Key points: ${(tutoring.key_points as string[]).join('; ')}`)
      }
      if (tutoring.coaching_tip) lines.push(`- Coaching tip: ${String(tutoring.coaching_tip)}`)
    }
    const standards = topic.standards as Array<Record<string, unknown>>
    if (standards.length > 0) {
      lines.push(`- Standards (${standards.length}):`)
      for (const standard of standards) {
        lines.push(
          `  - ${String(standard.id)}${standard.resolved === false ? ' (unresolved)' : ''}${standard.verbatim !== undefined ? ` verbatim=${String(standard.verbatim)}` : ''}: ${String(standard.text ?? '')}`,
        )
      }
    }
    const byType = topic.questions_by_type as Record<string, number>
    const typeText = Object.entries(byType).map(([type, count]) => `${type}=${count}`).join(', ')
    lines.push(`- Questions: ${String(topic.question_count)}${typeText ? ` (${typeText})` : ''}`)
    lines.push('')
  }
  return lines.join('\n')
}

/** Register multi-source study views over catalog and alignment datasets. */
export function registerStudyTools(server: McpServer, store: DataStore): void {
  server.registerTool(
    'get_study_outline',
    {
      title: 'Get multi-source study outline',
      description:
        'Compose a read-only multi-source study outline for a grade/term/subject (e.g. grade 2, term 1, english). Returns each textbook catalog tree with aligned topics from independent datasets, question counts, curriculum coverage gaps, review units, extra resources, and provenance. Sources are never merged; each topic keeps its canonical ID, dataset, license, and alignment status.',
      inputSchema: z.strictObject({
        ...studyFiltersSchema,
        textbook_id: z.string().optional().describe('Exact catalog textbook_id to narrow to one volume.'),
        response_format: responseFormatSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    async (args): Promise<ToolResult> => {
      const outline = buildStudyOutline(store, {
        subject: args.subject,
        grade: args.grade,
        term: args.term,
        textbook_id: args.textbook_id,
      })
      const lines: string[] = ['# Study outline', '']
      const filterText = Object.entries(outline.filters)
        .map(([key, value]) => `${key}=${String(value)}`)
        .join(', ')
      if (filterText) lines.push(`Filters: ${filterText}`)
      lines.push(
        `Summary: ${outline.summary.books} books · ${outline.summary.nodes} nodes · ${outline.summary.nodes_with_topics} with topics · ${outline.summary.unique_topic_count} topics · ${outline.summary.question_count} questions · ${outline.summary.gap_count} gaps · ${outline.summary.extra_count} extras`,
        '',
      )
      if (outline.books.length === 0) {
        lines.push('No textbook catalog matched. Check available subjects/books with get_data_coverage.')
      } else {
        for (const book of outline.books) {
          lines.push(...renderBook(book), '')
        }
      }
      lines.push('Sources remain independent; alignment statuses (curated/pending_spot_check/inherited_draft) are shown per topic.')
      return asToolResult(args.response_format, lines.join('\n'), outline as unknown as Record<string, unknown>)
    },
  )

  server.registerTool(
    'get_chapter_resources',
    {
      title: 'Get chapter resources across sources',
      description:
        'Get one catalog chapter (e.g. an English unit, Chinese lesson, or math unit) with its aligned topic resources from all independent datasets: descriptions, mastery criteria, diagnostic questions, tutoring, resolved standards, question counts, gaps, and provenance. Does not merge source records.',
      inputSchema: z.strictObject({
        chapter_id: z.string().min(1).describe('Catalog chapter_id from get_study_outline.'),
        response_format: responseFormatSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ chapter_id, response_format }): Promise<ToolResult> => {
      const detail = buildChapterResources(store, chapter_id)
      return asToolResult(response_format, renderChapterResources(detail), detail)
    },
  )

  server.registerTool(
    'get_data_coverage',
    {
      title: 'Inspect textbook and alignment coverage',
      description:
        'Inspect catalog, alignment, topic, question, and gap coverage for a grade/term/subject. Useful for checking which textbooks have catalog nodes, aligned topics, question counts, review statuses, and missing sources.',
      inputSchema: z.strictObject({
        ...studyFiltersSchema,
        response_format: responseFormatSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    async (args): Promise<ToolResult> => {
      const coverage = buildDataCoverage(store, {
        subject: args.subject,
        grade: args.grade,
        term: args.term,
      })
      const books = coverage.books as Array<Record<string, unknown>>
      const summary = coverage.summary as Record<string, number>
      const lines: string[] = ['# Study data coverage', '']
      lines.push(
        `Summary: ${summary.books} books · ${summary.nodes} nodes · ${summary.nodes_with_topics} with topics · ${summary.unique_topic_count} topics · ${summary.question_count} questions · ${summary.gap_count} gaps`,
        '',
      )
      if (books.length === 0) {
        lines.push('No catalog book matched the filters.')
      }
      for (const book of books) {
        const stats = book.stats as Record<string, number>
        lines.push(`## ${String(book.subject)} · ${String(book.volume_label ?? book.textbook_id)} (\`${String(book.textbook_id)}\`)`)
        lines.push(
          `- nodes=${stats.node_count}, with_topics=${stats.nodes_with_topics}, without_topics=${stats.nodes_without_topics}, unique_topics=${stats.unique_topic_count}, questions=${stats.question_count}, gaps=${stats.gap_count}, extras=${stats.extra_count}`,
        )
        if (book.toc_verification) lines.push(`- toc_verification: ${String(book.toc_verification)}`)
        if (book.publisher) lines.push(`- publisher: ${String(book.publisher)}${book.edition ? ` · edition ${String(book.edition)}` : ''}`)
        if (book.license) lines.push(`- license: ${String(book.license)}`)
        const nodeGaps = book.node_gaps as Array<Record<string, unknown>>
        const bookGaps = book.book_gaps as Array<Record<string, unknown>>
        for (const gap of [...nodeGaps, ...bookGaps]) {
          lines.push(`- gap [${String(gap.gap_type)}]: ${String(gap.note ?? gap.id)}${gap.chapter_id ? ` (chapter ${String(gap.chapter_id)})` : ''}`)
        }
        lines.push('')
      }
      const sources = coverage.sources as Array<Record<string, unknown>>
      if (sources.length > 0) {
        lines.push('## Sources')
        for (const source of sources) {
          lines.push(
            `- ${String(source.dataset)}: kind=${String(source.kind ?? 'topics')}, status=${String(source.status ?? 'unknown')}, license=${String(source.license ?? 'unknown')}, catalog_books=${String(source.catalog_books)}, alignments=${String(source.alignments)}, gaps=${String(source.gaps)}`,
          )
        }
      }
      return asToolResult(args.response_format, lines.join('\n'), coverage)
    },
  )
}
