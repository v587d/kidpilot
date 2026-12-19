import * as z from 'zod/v4'
import type { McpServer } from '@modelcontextprotocol/server'
import type { DataStore } from '../data/loader.js'
import type { Dataset, Topic } from '../data/types.js'
import { searchTopics, sortMappings, topicFacets, type TopicCard } from '../data/query.js'
import {
  asToolResult,
  fitPage,
  responseFormatSchema,
  type PageMeta,
  type ToolResult,
} from '../../../shared/format.js'
import {
  datasetSchema,
  gradeSchema,
  readOnlyAnnotations,
  scopeNamespaces,
  semesterSchema,
} from './shared.js'

function compactFilters(filters: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== '') out[key] = value
  }
  return out
}

function renderTopicCard(card: TopicCard): string {
  const tags: string[] = []
  if (card.has_tutoring) tags.push('tutoring')
  if (card.has_mapping) tags.push('mapping')
  if (card.question_count > 0) tags.push(`questions=${card.question_count}`)
  if (card.prerequisite_count > 0) tags.push(`prereqs=${card.prerequisite_count}`)
  if (card.external) tags.push('external')
  const meta = [card.subject, String(card.grade), card.semester, card.domain, card.type]
    .filter((value) => value !== undefined && value !== '')
    .join(' · ')
  const lines = [`- **${card.id}** — ${card.name}`, `  ${meta}${tags.length > 0 ? ` · ${tags.join(' ')}` : ''}`]
  if (card.chapter) lines.push(`  Chapter: ${card.chapter}`)
  if (card.description) lines.push(`  ${card.description}`)
  return lines.join('\n')
}

function renderSearchMarkdown(
  cards: TopicCard[],
  meta: PageMeta,
  datasets: Dataset[],
  filters: Record<string, unknown>,
): string {
  const lines: string[] = ['# Topic search', '']
  lines.push(`Scope: ${scopeNamespaces(datasets).join(', ')}`)
  const filterText = Object.entries(filters)
    .filter(([, value]) => value !== undefined && value !== '')
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(', ')
  if (filterText) lines.push(`Filters: ${filterText}`)
  lines.push(`Showing ${meta.returned} of ${meta.total} topics (offset ${meta.offset}).`, '')
  if (cards.length === 0) {
    lines.push('No topics matched. Available values per dataset:')
    for (const facet of topicFacets(datasets)) {
      lines.push(
        `- ${String(facet.dataset)}: subjects=${(facet.subjects as string[]).join('|')}; grades=${(facet.grades as string[]).join('|')}; domains=${(facet.domains as string[]).join('|')}`,
      )
    }
  } else {
    lines.push(cards.map(renderTopicCard).join('\n'))
    if (meta.next_offset !== undefined) {
      lines.push('', `More results: call again with offset=${meta.next_offset}.`)
    }
  }
  return lines.join('\n')
}

function buildTopicDetail(topic: Topic): Record<string, unknown> {
  const dataset = topic.dataset
  const formatId = (rawId: string) => `${dataset.namespace}:${rawId}`
  const standards = topic.standards.map((ref) => {
    const record = dataset.standardsById.get(ref.id)
    const out: Record<string, unknown> = {
      id: formatId(ref.id),
      resolved: record !== undefined,
    }
    if (ref.confidence) out.confidence = ref.confidence
    if (ref.note) out.note = ref.note
    if (record) {
      const raw = record.raw
      if (raw.domain !== undefined) out.domain = raw.domain
      if (raw.section !== undefined) out.section = raw.section
      if (raw.theme !== undefined) out.theme = raw.theme
      if (raw.clause !== undefined) out.clause = raw.clause
      if (raw.text !== undefined) out.text = raw.text
      if (raw.page_or_ref !== undefined) out.page_or_ref = raw.page_or_ref
      if (raw.verbatim !== undefined) out.verbatim = raw.verbatim
      if (raw.text_status !== undefined) out.text_status = raw.text_status
      if (raw.note !== undefined) out.item_note = raw.note
      if (record.source?.title) out.source_title = record.source.title
      if (record.source?.year !== undefined) out.source_year = record.source.year
    }
    return out
  })

  const textbookMappings = sortMappings(topic.mappings).map((mapping) => {
    const out: Record<string, unknown> = {
      file: mapping.file,
      label: mapping.label,
      subject: mapping.subject,
    }
    if (mapping.stage) out.stage = mapping.stage
    if (mapping.status) out.status = mapping.status
    if (mapping.grade !== undefined) out.grade = mapping.grade
    if (mapping.semester) out.semester = mapping.semester
    if (mapping.unit) out.unit = mapping.unit
    if (mapping.chapter) out.chapter = mapping.chapter
    if (mapping.note) out.note = mapping.note
    return out
  })

  const prerequisites = (dataset.prerequisitesByTopic.get(topic.rawId) ?? []).map((edge) => {
    const target = dataset.topicsById.get(edge.prerequisiteId)
    const out: Record<string, unknown> = {
      id: formatId(edge.prerequisiteId),
      strength: edge.strength,
    }
    if (target) out.name = target.name
    if (edge.reason) out.reason = edge.reason
    return out
  })

  const dependents = (dataset.dependentsByTopic.get(topic.rawId) ?? []).map((edge) => {
    const target = dataset.topicsById.get(edge.topicId)
    const out: Record<string, unknown> = {
      id: formatId(edge.topicId),
      strength: edge.strength,
    }
    if (target) out.name = target.name
    if (edge.reason) out.reason = edge.reason
    return out
  })

  const questionsByType: Record<string, number> = {}
  for (const question of dataset.questionsByTopic.get(topic.rawId) ?? []) {
    const type = question.raw.type ?? 'unknown'
    questionsByType[type] = (questionsByType[type] ?? 0) + 1
  }

  const detail: Record<string, unknown> = {
    id: topic.id,
    dataset: dataset.namespace,
    raw_id: topic.rawId,
    name: topic.name,
    subject: topic.subject,
    grade: topic.grade,
    external: topic.external,
    mastery_criteria: topic.masteryCriteria,
    standards,
    textbook_mappings: textbookMappings,
    prerequisites,
    dependents,
    question_count: topic.questionCount,
    questions_by_type: questionsByType,
  }
  if (topic.semester) detail.semester = topic.semester
  if (topic.domain) detail.domain = topic.domain
  if (topic.type) detail.type = topic.type
  if (topic.chapter) detail.chapter = topic.chapter
  if (topic.description) detail.description = topic.description
  if (topic.diagnosticQuestion) detail.diagnostic_question = topic.diagnosticQuestion
  if (topic.tutoring) detail.tutoring = topic.tutoring
  if (topic.rootReason) detail.root_reason = topic.rootReason
  if (topic.catalogStatus) detail.catalog_status = topic.catalogStatus
  if (topic.catalogNote) detail.catalog_note = topic.catalogNote
  if (topic.book) detail.book = topic.book
  if (topic.level) detail.level = topic.level
  if (topic.unitNo !== undefined) detail.unit_no = topic.unitNo
  return detail
}

function renderTopicDetail(detail: Record<string, unknown>): string {
  const lines: string[] = [`# ${String(detail.id)} — ${String(detail.name)}`, '']
  const material = [
    `dataset: ${String(detail.dataset)}`,
    `subject: ${String(detail.subject)}`,
    `grade: ${String(detail.grade)}`,
  ]
  if (detail.semester) material.push(`semester: ${String(detail.semester)}`)
  if (detail.domain) material.push(`domain: ${String(detail.domain)}`)
  if (detail.type) material.push(`type: ${String(detail.type)}`)
  if (detail.external) material.push('external: true')
  lines.push(material.join(' · '))
  if (detail.chapter) lines.push(`Chapter: ${String(detail.chapter)}`)
  lines.push('')

  if (detail.description) {
    lines.push('## Description', String(detail.description), '')
  }
  const mastery = detail.mastery_criteria as string[]
  if (mastery.length > 0) {
    lines.push('## Mastery criteria', ...mastery.map((item) => `- ${item}`), '')
  }
  const diagnostic = detail.diagnostic_question as { question: string; answer?: string } | undefined
  if (diagnostic) {
    lines.push('## Diagnostic question')
    lines.push(`Q: ${diagnostic.question}`)
    if (diagnostic.answer) lines.push(`A: ${diagnostic.answer}`)
    lines.push('')
  }
  const tutoring = detail.tutoring as Record<string, unknown> | undefined
  if (tutoring) {
    lines.push('## Tutoring')
    if (Array.isArray(tutoring.key_points) && tutoring.key_points.length > 0) {
      lines.push(`Key points: ${(tutoring.key_points as string[]).join('; ')}`)
    }
    const example = tutoring.worked_example as { problem?: string; steps?: string[]; answer?: string } | undefined
    if (example) {
      if (example.problem) lines.push(`Worked example: ${example.problem}`)
      if (example.steps && example.steps.length > 0) {
        lines.push(...example.steps.map((step, index) => `  ${index + 1}. ${step}`))
      }
      if (example.answer) lines.push(`  Answer: ${example.answer}`)
    }
    if (Array.isArray(tutoring.common_mistakes) && tutoring.common_mistakes.length > 0) {
      lines.push(`Common mistakes: ${(tutoring.common_mistakes as string[]).join('; ')}`)
    }
    if (tutoring.coaching_tip) lines.push(`Coaching tip: ${String(tutoring.coaching_tip)}`)
    lines.push('')
  }

  const standards = detail.standards as Array<Record<string, unknown>>
  if (standards.length > 0) {
    lines.push('## Curriculum standards')
    for (const standard of standards) {
      const head = `- **${String(standard.id)}**`
      const meta: string[] = []
      if (standard.confidence) meta.push(`confidence=${String(standard.confidence)}`)
      if (standard.resolved === false) meta.push('unresolved')
      if (standard.verbatim !== undefined) meta.push(`verbatim=${String(standard.verbatim)}`)
      lines.push(`${head}${meta.length > 0 ? ` (${meta.join(', ')})` : ''}`)
      const location = [standard.domain, standard.section, standard.theme, standard.clause]
        .filter((value) => typeof value === 'string' && value.length > 0)
        .join(' · ')
      if (location) lines.push(`  ${location}`)
      if (standard.text) lines.push(`  ${String(standard.text)}`)
      if (standard.note) lines.push(`  Note: ${String(standard.note)}`)
      if (standard.page_or_ref) lines.push(`  Ref: ${String(standard.page_or_ref)}`)
      if (standard.text_status) lines.push(`  Status: ${String(standard.text_status)}`)
    }
    lines.push('')
  }

  const mappings = detail.textbook_mappings as Array<Record<string, unknown>>
  if (mappings.length > 0) {
    lines.push('## Textbook mappings')
    for (const mapping of mappings) {
      const location = [
        mapping.grade !== undefined ? `${String(mapping.grade)}年级` : undefined,
        mapping.semester ? `${String(mapping.semester)}学期` : undefined,
        mapping.unit,
        mapping.chapter,
      ]
        .filter((value) => typeof value === 'string' && value.length > 0)
        .join(' · ')
      const status = mapping.status ? ` [${String(mapping.status)}]` : ''
      lines.push(`- ${String(mapping.label)} (${String(mapping.file)})${status}: ${location}`)
      if (mapping.note) lines.push(`  Note: ${String(mapping.note)}`)
    }
    lines.push('')
  }

  const prerequisites = detail.prerequisites as Array<Record<string, unknown>>
  lines.push(`## Prerequisites (${prerequisites.length})`)
  if (prerequisites.length === 0) {
    lines.push('None within this dataset.')
  } else {
    for (const item of prerequisites) {
      lines.push(
        `- ${String(item.id)}${item.name ? ` — ${String(item.name)}` : ''} [${String(item.strength)}]${item.reason ? `: ${String(item.reason)}` : ''}`,
      )
    }
  }
  lines.push('')

  const dependents = detail.dependents as Array<Record<string, unknown>>
  lines.push(`## Dependents (${dependents.length})`)
  if (dependents.length === 0) {
    lines.push('None within this dataset.')
  } else {
    for (const item of dependents) {
      lines.push(
        `- ${String(item.id)}${item.name ? ` — ${String(item.name)}` : ''} [${String(item.strength)}]${item.reason ? `: ${String(item.reason)}` : ''}`,
      )
    }
  }
  lines.push('')

  lines.push('## Questions')
  const byType = detail.questions_by_type as Record<string, number>
  const typeText = Object.entries(byType)
    .map(([type, count]) => `${type}=${count}`)
    .join(', ')
  lines.push(`${String(detail.question_count)} questions${typeText ? ` (${typeText})` : ''}`)
  const notes: string[] = []
  if (detail.root_reason) notes.push(`root_reason: ${String(detail.root_reason)}`)
  if (detail.catalog_status) notes.push(`catalog_status: ${String(detail.catalog_status)}`)
  if (detail.catalog_note) notes.push(`catalog_note: ${String(detail.catalog_note)}`)
  if (detail.book) notes.push(`book: ${String(detail.book)}`)
  if (detail.level) notes.push(`level: ${String(detail.level)}`)
  if (detail.unit_no !== undefined) notes.push(`unit_no: ${String(detail.unit_no)}`)
  if (notes.length > 0) lines.push('', '## Notes', ...notes.map((note) => `- ${note}`))
  return lines.join('\n')
}

/** Register `search_topics` and `get_topic`. */
export function registerTopicTools(server: McpServer, store: DataStore): void {
  server.registerTool(
    'search_topics',
    {
      title: 'Search knowledge topics',
      description:
        'Search curriculum knowledge topics across datasets (or one dataset). Space-separated query terms must all match name, description, chapter, domain, mastery criteria, or ID. Supports subject/grade/semester/domain/type filters and pagination. Returns lightweight cards with canonical IDs; follow up with get_topic for full detail, tutoring, standards, textbook mappings, and prerequisites.',
      inputSchema: z.strictObject({
        query: z
          .string()
          .optional()
          .describe('Keywords to match; multiple space-separated terms are combined with AND.'),
        dataset: datasetSchema,
        subject: z.string().optional().describe('Subject such as math, english, chinese, biology.'),
        grade: gradeSchema.optional(),
        semester: semesterSchema.optional(),
        domain: z.string().optional().describe('Knowledge domain, e.g. 数与代数, 图形与几何.'),
        type: z.string().optional().describe('Topic type, e.g. conceptual, procedural, application.'),
        limit: z.number().int().min(1).max(50).default(10).describe('Maximum topics per page (1-50).'),
        offset: z.number().int().min(0).default(0).describe('Number of matches to skip for pagination.'),
        response_format: responseFormatSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    async (args): Promise<ToolResult> => {
      const datasets = store.selectDatasets(args.dataset)
      const filters = compactFilters({
        query: args.query,
        subject: args.subject,
        grade: args.grade,
        semester: args.semester,
        domain: args.domain,
        type: args.type,
      })
      const cards = searchTopics(datasets, {
        query: args.query,
        subject: args.subject,
        grade: args.grade,
        semester: args.semester,
        domain: args.domain,
        type: args.type,
      })
      const window = cards.slice(args.offset, args.offset + args.limit)
      const fitted = fitPage<TopicCard>({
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
          if (cards.length === 0) json.facets = topicFacets(datasets)
          return {
            markdown: renderSearchMarkdown(pageItems, meta, datasets, filters),
            json,
          }
        },
      })
      return { content: [{ type: 'text', text: fitted.text }] }
    },
  )

  server.registerTool(
    'get_topic',
    {
      title: 'Get knowledge topic detail',
      description:
        'Get one topic by canonical ID (@author/project:raw_id) or raw ID. Returns normalized description, mastery criteria, diagnostic question, tutoring content when present, resolved curriculum standards, textbook mappings, direct prerequisites and dependents, question counts, and data caveats. Old IDs in the alias table return their replacement targets. Use get_prerequisites for multi-hop prerequisite paths.',
      inputSchema: z.strictObject({
        topic_id: z.string().min(1).describe('Canonical topic ID (preferred), raw ID, or historical alias.'),
        dataset: datasetSchema,
        response_format: responseFormatSchema,
      }),
      annotations: readOnlyAnnotations,
    },
    async ({ topic_id, dataset, response_format }): Promise<ToolResult> => {
      const resolution = store.resolveTopic(topic_id, dataset)
      if (resolution.kind === 'alias') {
        const json = {
          alias: true,
          dataset: resolution.dataset.namespace,
          requested_id: resolution.aliasId,
          name: resolution.entry.name,
          targets: resolution.targets,
          message: 'This historical ID was replaced. Use the resolved canonical target IDs instead.',
        }
        const lines = [
          `# ${resolution.aliasId} is a historical alias${resolution.entry.name ? ` — ${resolution.entry.name}` : ''}`,
          '',
          'Use one of these replacement targets:',
          ...resolution.targets.map(
            (target) =>
              `- ${target.id}${target.name ? ` — ${target.name}` : ''}${target.resolved ? '' : ' (target not present in this filtered dataset)'}`,
          ),
        ]
        return asToolResult(response_format, lines.join('\n'), json)
      }
      const detail = buildTopicDetail(resolution.topic)
      return asToolResult(response_format, renderTopicDetail(detail), detail)
    },
  )
}
