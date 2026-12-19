import type {
  Dataset,
  GradeValue,
  Question,
  Topic,
  TopicMapping,
} from './types.js'
import { truncateText, uniqueSorted } from '../../../shared/format.js'

const collator = new Intl.Collator('zh', { numeric: true, sensitivity: 'base' })

function normalizeQueryTerms(query: string | undefined): string[] {
  if (!query) return []
  const normalized = query.normalize('NFKC').toLowerCase().trim()
  if (!normalized) return []
  return normalized.split(/\s+/).filter((term) => term.length > 0)
}

// ---------------------------------------------------------------------------
// Topic search

export interface TopicSearchParams {
  query?: string
  subject?: string
  grade?: GradeValue
  semester?: string
  domain?: string
  type?: string
}

export interface TopicCard {
  id: string
  dataset: string
  name: string
  subject: string
  grade: GradeValue
  semester?: string
  domain?: string
  type?: string
  chapter?: string
  description?: string
  has_tutoring: boolean
  has_mapping: boolean
  question_count: number
  prerequisite_count: number
  external: boolean
}

function topicMatchesFilters(topic: Topic, params: TopicSearchParams): boolean {
  if (params.subject && topic.subject !== params.subject.normalize('NFKC').trim().toLowerCase()) return false
  if (params.grade !== undefined && String(topic.grade) !== String(params.grade).trim()) return false
  if (params.semester && topic.semester !== params.semester.trim()) return false
  if (params.domain && (topic.domain ?? '').toLowerCase() !== params.domain.normalize('NFKC').trim().toLowerCase()) {
    return false
  }
  if (params.type && (topic.type ?? '').toLowerCase() !== params.type.normalize('NFKC').trim().toLowerCase()) {
    return false
  }
  return true
}

function topicSearchScore(topic: Topic, terms: string[]): number | undefined {
  if (terms.length === 0) return 0
  const rawId = topic.rawId.toLowerCase()
  const name = topic.name.toLowerCase()
  const chapter = (topic.chapter ?? '').toLowerCase()
  const domain = (topic.domain ?? '').toLowerCase()
  const description = (topic.description ?? '').toLowerCase()
  const mastery = topic.masteryCriteria.join(' ').toLowerCase()
  const haystack = [rawId, name, chapter, domain, description, mastery].join(' ')
  let score = 0
  for (const term of terms) {
    if (!haystack.includes(term)) return undefined
    if (rawId === term || name === term) score += 100
    else if (name.includes(term)) score += 30
    else if (chapter.includes(term)) score += 15
    else if (domain.includes(term)) score += 10
    else if (description.includes(term)) score += 5
    else score += 1
  }
  return score
}

function toTopicCard(topic: Topic): TopicCard {
  const card: TopicCard = {
    id: topic.id,
    dataset: topic.dataset.namespace,
    name: topic.name,
    subject: topic.subject,
    grade: topic.grade,
    has_tutoring: topic.tutoring !== undefined,
    has_mapping: topic.mappings.length > 0,
    question_count: topic.questionCount,
    prerequisite_count: topic.prerequisiteCount,
    external: topic.external,
  }
  if (topic.semester) card.semester = topic.semester
  if (topic.domain) card.domain = topic.domain
  if (topic.type) card.type = topic.type
  if (topic.chapter) card.chapter = topic.chapter
  if (topic.description) card.description = truncateText(topic.description, 120)
  return card
}

/** Search and rank topic cards across the supplied datasets. */
export function searchTopics(datasets: Dataset[], params: TopicSearchParams): TopicCard[] {
  const terms = normalizeQueryTerms(params.query)
  const scored: Array<{ topic: Topic; score: number }> = []
  for (const dataset of datasets) {
    for (const topic of dataset.topics) {
      if (!topicMatchesFilters(topic, params)) continue
      const score = topicSearchScore(topic, terms)
      if (score === undefined) continue
      scored.push({ topic, score })
    }
  }
  scored.sort((a, b) => {
    if (terms.length > 0 && b.score !== a.score) return b.score - a.score
    if (a.topic.dataset.index !== b.topic.dataset.index) return a.topic.dataset.index - b.topic.dataset.index
    if (terms.length === 0) {
      const gradeDiff = gradeSortValue(a.topic.grade) - gradeSortValue(b.topic.grade)
      if (gradeDiff !== 0) return gradeDiff
      const semesterDiff = semesterSortValue(a.topic.semester) - semesterSortValue(b.topic.semester)
      if (semesterDiff !== 0) return semesterDiff
    }
    return collator.compare(a.topic.rawId, b.topic.rawId)
  })
  return scored.map((entry) => toTopicCard(entry.topic))
}

function gradeSortValue(grade: GradeValue): number {
  if (typeof grade === 'number') return grade
  if (/^\d+$/.test(grade)) return Number(grade)
  if (grade === '学前') return 0
  return 999
}

function semesterSortValue(semester: string | undefined): number {
  if (semester === '上') return 0
  if (semester === '下') return 1
  return 2
}

/** Available filter values for topic searches, per dataset. */
export function topicFacets(datasets: Dataset[]): Array<Record<string, unknown>> {
  return datasets.map((dataset) => ({
    dataset: dataset.namespace,
    subjects: uniqueSorted(dataset.topics.map((topic) => topic.subject)),
    grades: uniqueSorted(dataset.topics.map((topic) => String(topic.grade))).sort(
      (a, b) => gradeSortValue(a) - gradeSortValue(b),
    ),
    domains: uniqueSorted(
      dataset.topics.map((topic) => topic.domain).filter((value): value is string => typeof value === 'string'),
    ),
  }))
}

// ---------------------------------------------------------------------------
// Prerequisites

export interface PrerequisiteQuery {
  direction: 'prerequisites' | 'dependents' | 'both'
  depth: number
  strength: 'hard' | 'soft' | 'all'
}

export interface PrerequisiteNode {
  id: string
  name?: string
  subject?: string
  grade?: GradeValue
  depth: number
  missing?: boolean
}

export interface PrerequisiteEdge {
  from: string
  to: string
  strength: string
  reason?: string
  depth: number
}

export interface PrerequisiteResult {
  nodes: PrerequisiteNode[]
  edges: PrerequisiteEdge[]
  learning_order?: string[]
  roots: Array<{ id: string; name?: string; root_reason?: string }>
  truncated: boolean
  frontier?: string[]
}

const MAX_GRAPH_NODES = 100

/** Traverse prerequisites/dependents inside one topic's dataset. */
export function explorePrerequisites(topic: Topic, query: PrerequisiteQuery): PrerequisiteResult {
  const dataset = topic.dataset
  const formatId = (rawId: string) => `${dataset.namespace}:${rawId}`
  const nodeDepth = new Map<string, number>([[topic.rawId, 0]])
  const edgeMap = new Map<string, PrerequisiteEdge>()
  const frontier = new Set<string>()
  let truncated = false

  const strengthOk = (strength: string) => query.strength === 'all' || strength === query.strength

  const addEdge = (topicId: string, prerequisiteId: string, strength: string, reason: string | undefined, depth: number) => {
    const key = `${topicId}|${prerequisiteId}|${strength}`
    const existing = edgeMap.get(key)
    if (existing) {
      if (depth < existing.depth) existing.depth = depth
      return
    }
    const edge: PrerequisiteEdge = {
      from: formatId(topicId),
      to: formatId(prerequisiteId),
      strength,
      depth,
    }
    if (reason) edge.reason = reason
    edgeMap.set(key, edge)
  }

  const addNode = (rawId: string, depth: number): boolean => {
    const existing = nodeDepth.get(rawId)
    if (existing !== undefined) {
      if (depth < existing) nodeDepth.set(rawId, depth)
      return depth <= existing
    }
    if (nodeDepth.size >= MAX_GRAPH_NODES) {
      truncated = true
      frontier.add(formatId(rawId))
      return false
    }
    nodeDepth.set(rawId, depth)
    return true
  }

  if (query.direction === 'prerequisites' || query.direction === 'both') {
    let queue: Array<{ rawId: string; depth: number }> = [{ rawId: topic.rawId, depth: 0 }]
    const expanded = new Set<string>()
    while (queue.length > 0) {
      const next: Array<{ rawId: string; depth: number }> = []
      for (const current of queue) {
        if (current.depth >= query.depth || expanded.has(current.rawId)) continue
        expanded.add(current.rawId)
        const edges = dataset.prerequisitesByTopic.get(current.rawId) ?? []
        for (const edge of edges) {
          if (!strengthOk(edge.strength)) continue
          const nextDepth = current.depth + 1
          addEdge(current.rawId, edge.prerequisiteId, edge.strength, edge.reason, nextDepth)
          if (addNode(edge.prerequisiteId, nextDepth)) {
            if (nextDepth < query.depth) next.push({ rawId: edge.prerequisiteId, depth: nextDepth })
          }
        }
      }
      queue = next
    }
  }

  if (query.direction === 'dependents' || query.direction === 'both') {
    let queue: Array<{ rawId: string; depth: number }> = [{ rawId: topic.rawId, depth: 0 }]
    const expanded = new Set<string>()
    while (queue.length > 0) {
      const next: Array<{ rawId: string; depth: number }> = []
      for (const current of queue) {
        if (current.depth >= query.depth || expanded.has(current.rawId)) continue
        expanded.add(current.rawId)
        const edges = dataset.dependentsByTopic.get(current.rawId) ?? []
        for (const edge of edges) {
          if (!strengthOk(edge.strength)) continue
          const nextDepth = current.depth + 1
          addEdge(edge.topicId, edge.prerequisiteId, edge.strength, edge.reason, nextDepth)
          if (addNode(edge.topicId, nextDepth)) {
            if (nextDepth < query.depth) next.push({ rawId: edge.topicId, depth: nextDepth })
          }
        }
      }
      queue = next
    }
  }

  const nodes: PrerequisiteNode[] = [...nodeDepth.entries()].map(([rawId, depth]) => {
    const node = dataset.topicsById.get(rawId)
    const output: PrerequisiteNode = { id: formatId(rawId), depth }
    if (node) {
      output.name = node.name
      output.subject = node.subject
      output.grade = node.grade
    } else {
      output.missing = true
    }
    return output
  })
  nodes.sort((a, b) => a.depth - b.depth || collator.compare(a.id, b.id))

  const edges = [...edgeMap.values()].sort(
    (a, b) => a.depth - b.depth || collator.compare(a.from, b.from) || collator.compare(a.to, b.to),
  )

  const roots: PrerequisiteResult['roots'] = []
  for (const rawId of nodeDepth.keys()) {
    const incoming = (dataset.prerequisitesByTopic.get(rawId) ?? []).filter((edge) => strengthOk(edge.strength))
    if (incoming.length === 0) {
      const node = dataset.topicsById.get(rawId)
      const root: { id: string; name?: string; root_reason?: string } = { id: formatId(rawId) }
      if (node?.name) root.name = node.name
      if (node?.rootReason) root.root_reason = node.rootReason
      roots.push(root)
    }
  }
  roots.sort((a, b) => collator.compare(a.id, b.id))

  const result: PrerequisiteResult = { nodes, edges, roots, truncated }
  if (truncated && frontier.size > 0) result.frontier = [...frontier].sort()

  if (query.direction === 'prerequisites' || query.direction === 'both') {
    const rawEdges = new Map<string, string[]>()
    for (const edge of edges) {
      const fromRaw = edge.from.slice(dataset.namespace.length + 1)
      const toRaw = edge.to.slice(dataset.namespace.length + 1)
      const list = rawEdges.get(fromRaw)
      if (list) list.push(toRaw)
      else rawEdges.set(fromRaw, [toRaw])
    }
    const order: string[] = []
    const state = new Map<string, 1 | 2>()
    const visit = (rawId: string) => {
      if (state.get(rawId) === 1 || state.get(rawId) === 2) return
      state.set(rawId, 1)
      const prereqs = [...(rawEdges.get(rawId) ?? [])].sort((a, b) => collator.compare(a, b))
      for (const prereq of prereqs) {
        if (!nodeDepth.has(prereq)) continue
        visit(prereq)
      }
      state.set(rawId, 2)
      order.push(formatId(rawId))
    }
    visit(topic.rawId)
    result.learning_order = order
  }
  return result
}

// ---------------------------------------------------------------------------
// Textbook mappings

export interface TextbookOverview {
  dataset: string
  file: string
  label: string
  subject: string
  stage?: string
  status?: string
  entryCount: number
  grades: number[]
  semesters: string[]
  source?: string
  contributor?: string
  note?: string
}

export interface TextbookEntry {
  dataset: string
  file: string
  label: string
  subject: string
  stage?: string
  status?: string
  rawTopicId: string
  topic_id: string
  topic_name?: string
  grade?: number
  semester?: string
  unit?: string
  chapter?: string
  note?: string
}

function mappingEntries(dataset: Dataset): TextbookEntry[] {
  const entries: TextbookEntry[] = []
  for (const [rawTopicId, mappings] of dataset.mappingsByTopic) {
    for (const mapping of mappings) {
      const entry: TextbookEntry = {
        dataset: dataset.namespace,
        file: mapping.file,
        label: mapping.label,
        subject: mapping.subject,
        rawTopicId,
        topic_id: `${dataset.namespace}:${rawTopicId}`,
      }
      const topic = dataset.topicsById.get(rawTopicId)
      if (topic) entry.topic_name = topic.name
      if (mapping.stage) entry.stage = mapping.stage
      if (mapping.status) entry.status = mapping.status
      if (mapping.grade !== undefined) entry.grade = mapping.grade
      if (mapping.semester) entry.semester = mapping.semester
      if (mapping.unit) entry.unit = mapping.unit
      if (mapping.chapter) entry.chapter = mapping.chapter
      if (mapping.note) entry.note = mapping.note
      entries.push(entry)
    }
  }
  return entries
}

/** Overview of textbook mapping files and their coverage notes. */
export function listTextbookMappings(datasets: Dataset[]): TextbookOverview[] {
  const overviews: TextbookOverview[] = []
  for (const dataset of datasets) {
    const entries = mappingEntries(dataset)
    for (const meta of dataset.mappingFiles) {
      const matching = entries.filter((entry) => entry.file === meta.file)
      const grades = [...new Set(matching.map((entry) => entry.grade).filter((grade): grade is number => grade !== undefined))]
      grades.sort((a, b) => a - b)
      const semesters = uniqueSorted(
        matching.map((entry) => entry.semester).filter((value): value is string => typeof value === 'string'),
      )
      const overview: TextbookOverview = {
        dataset: dataset.namespace,
        file: meta.file,
        label: meta.label,
        subject: meta.subject,
        entryCount: meta.entryCount,
        grades,
        semesters,
      }
      if (meta.stage) overview.stage = meta.stage
      if (meta.status) overview.status = meta.status
      if (meta.source) overview.source = meta.source
      if (meta.contributor) overview.contributor = meta.contributor
      if (meta.note) overview.note = meta.note
      overviews.push(overview)
    }
  }
  return overviews
}

export interface TextbookQuery {
  subject?: string
  grade?: GradeValue
  semester?: string
  unit?: string
}

/** Filter mapped textbook topics by subject/grade/semester/unit. */
export function filterTextbookEntries(datasets: Dataset[], query: TextbookQuery): TextbookEntry[] {
  const subject = query.subject?.normalize('NFKC').trim().toLowerCase()
  const unit = query.unit?.normalize('NFKC').trim().toLowerCase()
  const entries = datasets
    .flatMap((dataset) => mappingEntries(dataset))
    .filter((entry) => {
      if (subject && entry.subject !== subject) return false
      if (query.grade !== undefined && String(entry.grade) !== String(query.grade).trim()) return false
      if (query.semester && entry.semester !== query.semester.trim()) return false
      if (unit && !(entry.unit ?? '').normalize('NFKC').toLowerCase().includes(unit)) return false
      return true
    })
  entries.sort((a, b) => {
    if (a.dataset !== b.dataset) {
      return collator.compare(a.dataset, b.dataset)
    }
    const gradeDiff = (a.grade ?? 999) - (b.grade ?? 999)
    if (gradeDiff !== 0) return gradeDiff
    const semesterDiff = semesterSortValue(a.semester) - semesterSortValue(b.semester)
    if (semesterDiff !== 0) return semesterDiff
    return (
      collator.compare(a.unit ?? '', b.unit ?? '') ||
      collator.compare(a.chapter ?? '', b.chapter ?? '') ||
      collator.compare(a.rawTopicId, b.rawTopicId)
    )
  })
  return entries
}

export interface TextbookUnit {
  dataset: string
  file: string
  label: string
  subject: string
  stage?: string
  status?: string
  grade?: number
  semester?: string
  unit?: string
  topic_count: number
}

/** Group mapped entries into ordered textbook units with topic counts. */
export function groupTextbookUnits(entries: TextbookEntry[]): TextbookUnit[] {
  const map = new Map<string, TextbookUnit>()
  for (const entry of entries) {
    const key = [entry.dataset, entry.file, entry.grade ?? '', entry.semester ?? '', entry.unit ?? ''].join('|')
    const existing = map.get(key)
    if (existing) {
      existing.topic_count += 1
      continue
    }
    const unit: TextbookUnit = {
      dataset: entry.dataset,
      file: entry.file,
      label: entry.label,
      subject: entry.subject,
      topic_count: 1,
    }
    if (entry.stage) unit.stage = entry.stage
    if (entry.status) unit.status = entry.status
    if (entry.grade !== undefined) unit.grade = entry.grade
    if (entry.semester) unit.semester = entry.semester
    if (entry.unit) unit.unit = entry.unit
    map.set(key, unit)
  }
  return [...map.values()]
}

/** Subjects covered by textbook mapping files in the supplied datasets. */
export function textbookSubjects(datasets: Dataset[]): string[] {
  return uniqueSorted(datasets.flatMap((dataset) => dataset.mappingFiles.map((meta) => meta.subject)))
}

// ---------------------------------------------------------------------------
// Questions

export interface QuestionFilters {
  subject?: string
  grade?: GradeValue
  difficulty?: string
  type?: string
}

/** Filter and deterministically sort questions by subject/grade/type/difficulty. */
export function filterQuestions(
  questions: Question[],
  filters: QuestionFilters,
): Question[] {
  const subject = filters.subject?.normalize('NFKC').trim().toLowerCase()
  const difficulty = filters.difficulty?.normalize('NFKC').trim().toLowerCase()
  const type = filters.type?.normalize('NFKC').trim().toLowerCase()
  const out = questions.filter((question) => {
    const topic = question.topic
    if (subject && topic?.subject !== subject) return false
    if (filters.grade !== undefined && String(topic?.grade) !== String(filters.grade).trim()) return false
    if (difficulty && (question.raw.difficulty ?? '').toLowerCase() !== difficulty) return false
    if (type && (question.raw.type ?? '').toLowerCase() !== type) return false
    return true
  })
  out.sort((a, b) => {
    if (a.dataset.index !== b.dataset.index) return a.dataset.index - b.dataset.index
    const topicDiff = collator.compare(a.raw.topicId, b.raw.topicId)
    if (topicDiff !== 0) return topicDiff
    return collator.compare(a.rawId, b.rawId)
  })
  return out
}

/** Available filter values for question searches, per dataset. */
export function questionFacets(datasets: Dataset[]): Array<Record<string, unknown>> {
  return datasets.map((dataset) => ({
    dataset: dataset.namespace,
    subjects: uniqueSorted(dataset.topics.map((topic) => topic.subject)),
    grades: uniqueSorted(dataset.topics.map((topic) => String(topic.grade))).sort(
      (a, b) => gradeSortValue(a) - gradeSortValue(b),
    ),
    difficulties: uniqueSorted(
      dataset.questions
        .map((question) => question.raw.difficulty)
        .filter((value): value is string => typeof value === 'string'),
    ),
    types: uniqueSorted(
      dataset.questions
        .map((question) => question.raw.type)
        .filter((value): value is string => typeof value === 'string'),
    ),
  }))
}

// ---------------------------------------------------------------------------
// Standards

export interface StandardSearchParams {
  query?: string
  subject?: string
}

export interface StandardCard {
  id: string
  dataset: string
  subjects: string[]
  domain?: string
  section?: string
  theme?: string
  clause?: string
  text?: string
  page_or_ref?: string
  verbatim?: boolean
  text_status?: string
  note?: string
  source?: { file: string; title?: string; issuer?: string; year?: number | string; stage?: string }
}

function standardScore(record: Dataset['standards'][number], terms: string[]): number | undefined {
  if (terms.length === 0) return 0
  const raw = record.raw
  const id = raw.id.toLowerCase()
  const text = (raw.text ?? '').toLowerCase()
  const domain = (raw.domain ?? '').toLowerCase()
  const section = (raw.section ?? '').toLowerCase()
  const theme = (raw.theme ?? '').toLowerCase()
  const clause = (raw.clause ?? '').toLowerCase()
  const haystack = [id, text, domain, section, theme, clause].join(' ')
  let score = 0
  for (const term of terms) {
    if (!haystack.includes(term)) return undefined
    if (id === term) score += 100
    else if (id.includes(term)) score += 20
    else if (text.includes(term)) score += 12
    else if (section.includes(term) || theme.includes(term)) score += 8
    else if (domain.includes(term)) score += 6
    else score += 1
  }
  return score
}

/** Convert a normalized standard record into its public card shape. */
export function toStandardCard(record: Dataset['standards'][number]): StandardCard {
  const raw = record.raw
  const card: StandardCard = {
    id: `${record.dataset.namespace}:${record.rawId}`,
    dataset: record.dataset.namespace,
    subjects: uniqueSorted(record.subjects),
  }
  if (raw.domain) card.domain = raw.domain
  if (raw.section) card.section = raw.section
  if (raw.theme) card.theme = raw.theme
  if (raw.clause) card.clause = raw.clause
  if (raw.text) card.text = raw.text
  if (raw.page_or_ref) card.page_or_ref = raw.page_or_ref
  if (typeof raw.verbatim === 'boolean') card.verbatim = raw.verbatim
  if (raw.text_status) card.text_status = raw.text_status
  if (raw.note) card.note = raw.note
  if (record.source) {
    const source: NonNullable<StandardCard['source']> = { file: record.source.file }
    if (record.source.title) source.title = record.source.title
    if (record.source.issuer) source.issuer = record.source.issuer
    if (record.source.year !== undefined) source.year = record.source.year
    if (record.source.stage) source.stage = record.source.stage
    card.source = source
  }
  return card
}

/** Search curriculum standards across the supplied datasets. */
export function searchStandards(datasets: Dataset[], params: StandardSearchParams): StandardCard[] {
  const terms = normalizeQueryTerms(params.query)
  const subject = params.subject?.normalize('NFKC').trim().toLowerCase()
  const scored: Array<{ record: Dataset['standards'][number]; score: number }> = []
  for (const dataset of datasets) {
    for (const record of dataset.standards) {
      if (subject && !record.subjects.has(subject)) continue
      const score = standardScore(record, terms)
      if (score === undefined) continue
      scored.push({ record, score })
    }
  }
  scored.sort((a, b) => {
    if (terms.length > 0 && b.score !== a.score) return b.score - a.score
    if (a.record.dataset.index !== b.record.dataset.index) {
      return a.record.dataset.index - b.record.dataset.index
    }
    return collator.compare(a.record.rawId, b.record.rawId)
  })
  return scored.map((entry) => toStandardCard(entry.record))
}

/** Sort textbook mappings by grade, semester, unit, and chapter. */
export function sortMappings(mappings: TopicMapping[]): TopicMapping[] {
  return [...mappings].sort(
    (a, b) =>
      (a.grade ?? 999) - (b.grade ?? 999) ||
      semesterSortValue(a.semester) - semesterSortValue(b.semester) ||
      collator.compare(a.unit ?? '', b.unit ?? '') ||
      collator.compare(a.chapter ?? '', b.chapter ?? ''),
  )
}
