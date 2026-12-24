import type { DataStore } from './loader.js'
import { toStandardCard } from './query.js'
import type {
  AlignmentExtra,
  AlignmentGap,
  AlignmentRecord,
  CatalogBook,
  CatalogNode,
  ChapterRelation,
  Dataset,
  GradeValue,
  Topic,
} from './types.js'

const subjectAliases: Record<string, string> = {
  math: 'math',
  mathematics: 'math',
  '数学': 'math',
  english: 'english',
  '英语': 'english',
  chinese: 'chinese',
  '语文': 'chinese',
  biology: 'biology',
  '生物': 'biology',
  politics: 'politics',
  morality: 'politics',
  '道法': 'politics',
  '道德与法治': 'politics',
  physics: 'physics',
  '物理': 'physics',
  chemistry: 'chemistry',
  '化学': 'chemistry',
  science: 'science',
  '科学': 'science',
}

/** Normalize subjects shared by datasets and catalog volumes. */
export function normalizeStudySubject(value: string): string {
  const key = value.normalize('NFKC').trim().toLowerCase()
  return subjectAliases[key] ?? key
}

/** A textbook catalog book together with the independent dataset that owns it. */
export interface CatalogBookRef {
  dataset: Dataset
  book: CatalogBook
}

interface AlignmentRef {
  dataset: Dataset
  record: AlignmentRecord
}

interface GapRef {
  dataset: Dataset
  record: AlignmentGap
}

interface RelationRef {
  dataset: Dataset
  record: ChapterRelation
}

interface ExtraRef {
  dataset: Dataset
  record: AlignmentExtra
}

/** Resolved topic reference used in study views; always carries alignment provenance. */
export interface StudyTopicRef {
  id: string
  raw_id: string
  dataset: string
  name: string
  subject: string
  grade: GradeValue
  semester?: string
  domain?: string
  type?: string
  question_count: number
  questions_by_type: Record<string, number>
  dataset_status?: string
  license?: string
  alignment: {
    id: string
    alignment_dataset: string
    role?: string
    confidence?: number
    evidence?: string
    review_status?: string
    content_status?: string
    content_note?: string
    note?: string
  }
}

export interface UnresolvedTopicRef {
  unresolved: true
  reference: string
  error: string
  alignment: StudyTopicRef['alignment']
}

export type OutlineTopic = StudyTopicRef | UnresolvedTopicRef

export interface StudyOutlineNode extends CatalogNode {
  topics: OutlineTopic[]
  gaps: Array<AlignmentGap & { alignment_dataset: string }>
  review_of: Array<{ chapter_id: string; title?: string }>
}

export interface StudyOutlineBook {
  dataset: string
  textbook_id: string
  subject: string
  grade: GradeValue
  term?: number
  school_system?: string
  volume_label?: string
  title?: string
  textbook_title?: string
  publisher?: string | null
  edition?: string | number | null
  published_at?: string | null
  isbn13?: string | null
  toc_verification?: string
  source?: string
  source_url?: string
  license?: string
  dataset_status?: string
  notes?: string[]
  stats: {
    node_count: number
    nodes_with_topics: number
    nodes_without_topics: number
    topic_refs: number
    unique_topic_count: number
    question_count: number
    gap_count: number
    extra_count: number
  }
  nodes: StudyOutlineNode[]
  book_gaps: Array<AlignmentGap & { alignment_dataset: string }>
  extras: Array<Record<string, unknown>>
}

export interface StudyOutlineParams {
  subject?: string
  grade?: GradeValue
  term?: number
  textbook_id?: string
}

export interface StudyOutlineResult {
  filters: Record<string, unknown>
  summary: {
    books: number
    nodes: number
    nodes_with_topics: number
    unique_topic_count: number
    question_count: number
    gap_count: number
    extra_count: number
  }
  books: StudyOutlineBook[]
}

function collectCatalogBooks(datasets: Dataset[]): CatalogBookRef[] {
  const out: CatalogBookRef[] = []
  for (const dataset of datasets) {
    for (const book of dataset.catalogBooks) out.push({ dataset, book })
  }
  return out
}

function collectAlignments(datasets: Dataset[]): AlignmentRef[] {
  const out: AlignmentRef[] = []
  for (const dataset of datasets) {
    for (const record of dataset.alignmentRecords) out.push({ dataset, record })
  }
  return out
}

function collectGaps(datasets: Dataset[]): GapRef[] {
  const out: GapRef[] = []
  for (const dataset of datasets) {
    for (const record of dataset.alignmentGaps) out.push({ dataset, record })
  }
  return out
}

function collectRelations(datasets: Dataset[]): RelationRef[] {
  const out: RelationRef[] = []
  for (const dataset of datasets) {
    for (const record of dataset.chapterRelations) out.push({ dataset, record })
  }
  return out
}

function collectExtras(datasets: Dataset[]): ExtraRef[] {
  const out: ExtraRef[] = []
  for (const dataset of datasets) {
    for (const record of dataset.alignmentExtras) out.push({ dataset, record })
  }
  return out
}

function questionTypes(topic: Topic): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const question of topic.dataset.questionsByTopic.get(topic.rawId) ?? []) {
    const type = question.raw.type ?? 'unknown'
    counts[type] = (counts[type] ?? 0) + 1
  }
  return counts
}

function alignmentMeta(alignment: AlignmentRef): StudyTopicRef['alignment'] {
  const record = alignment.record
  const meta: StudyTopicRef['alignment'] = {
    id: record.id,
    alignment_dataset: alignment.dataset.namespace,
  }
  if (record.role) meta.role = record.role
  if (typeof record.confidence === 'number') meta.confidence = record.confidence
  if (record.evidence) meta.evidence = record.evidence
  if (record.review_status) meta.review_status = record.review_status
  if (record.content_status) meta.content_status = record.content_status
  if (record.content_note) meta.content_note = record.content_note
  if (record.note) meta.note = record.note
  return meta
}

function resolveOutlineTopic(store: DataStore, alignment: AlignmentRef): OutlineTopic {
  const meta = alignmentMeta(alignment)
  try {
    const resolution = store.resolveTopic(alignment.record.topic_ref)
    if (resolution.kind !== 'topic') {
      return {
        unresolved: true,
        reference: alignment.record.topic_ref,
        error: 'Alignment target is a historical alias, not a topic.',
        alignment: meta,
      }
    }
    const topic = resolution.topic
    const out: StudyTopicRef = {
      id: topic.id,
      raw_id: topic.rawId,
      dataset: topic.dataset.namespace,
      name: topic.name,
      subject: topic.subject,
      grade: topic.grade,
      question_count: topic.questionCount,
      questions_by_type: questionTypes(topic),
      alignment: meta,
    }
    if (topic.semester) out.semester = topic.semester
    if (topic.domain) out.domain = topic.domain
    if (topic.type) out.type = topic.type
    if (topic.dataset.manifest.status) out.dataset_status = topic.dataset.manifest.status
    if (topic.dataset.manifest.license) out.license = topic.dataset.manifest.license
    return out
  } catch (error) {
    return {
      unresolved: true,
      reference: alignment.record.topic_ref,
      error: error instanceof Error ? error.message : String(error),
      alignment: meta,
    }
  }
}

function buildTopicResource(store: DataStore, alignment: AlignmentRef): Record<string, unknown> {
  const topic = store.resolveTopic(alignment.record.topic_ref)
  if (topic.kind !== 'topic') {
    return {
      unresolved: true,
      reference: alignment.record.topic_ref,
      error: 'Alignment target is a historical alias, not a topic.',
      alignment: alignmentMeta(alignment),
    }
  }
  const t = topic.topic
  const dataset = t.dataset
  const standards = t.standards.map((ref) => {
    const record = dataset.standardsById.get(ref.id)
    if (record) {
      return {
        ...toStandardCard(record),
        resolved: true,
        ...(ref.confidence ? { ref_confidence: ref.confidence } : {}),
        ...(ref.note ? { ref_note: ref.note } : {}),
      }
    }
    return {
      id: `${dataset.namespace}:${ref.id}`,
      dataset: dataset.namespace,
      subjects: [],
      resolved: false,
      ...(ref.confidence ? { ref_confidence: ref.confidence } : {}),
      ...(ref.note ? { ref_note: ref.note } : {}),
    }
  })
  const detail: Record<string, unknown> = {
    id: t.id,
    raw_id: t.rawId,
    dataset: dataset.namespace,
    name: t.name,
    subject: t.subject,
    grade: t.grade,
    question_count: t.questionCount,
    questions_by_type: questionTypes(t),
    mastery_criteria: t.masteryCriteria,
    standards,
    alignment: alignmentMeta(alignment),
    provenance: {
      dataset: dataset.namespace,
      status: dataset.manifest.status,
      license: dataset.manifest.license,
      quality: dataset.manifest.quality,
    },
  }
  if (t.semester) detail.semester = t.semester
  if (t.domain) detail.domain = t.domain
  if (t.type) detail.type = t.type
  if (t.chapter) detail.chapter = t.chapter
  if (t.description) detail.description = t.description
  if (t.diagnosticQuestion) detail.diagnostic_question = t.diagnosticQuestion
  if (t.tutoring) detail.tutoring = t.tutoring
  if (t.book) detail.book = t.book
  if (t.level) detail.level = t.level
  if (t.unitNo !== undefined) detail.unit_no = t.unitNo
  return detail
}

function bookMatches(book: CatalogBook, params: StudyOutlineParams): boolean {
  if (params.subject && book.subject !== normalizeStudySubject(params.subject)) return false
  if (params.grade !== undefined && String(book.grade) !== String(params.grade).trim()) return false
  if (params.term !== undefined && book.term !== params.term) return false
  if (params.textbook_id && book.textbook_id !== params.textbook_id) return false
  return true
}

/** Compose a multi-source study outline without merging or mutating source datasets. */
export function buildStudyOutline(store: DataStore, params: StudyOutlineParams = {}): StudyOutlineResult {
  const refs = collectCatalogBooks(store.datasets).filter((ref) => bookMatches(ref.book, params))
  const allAlignments = collectAlignments(store.datasets)
  const allGaps = collectGaps(store.datasets)
  const allRelations = collectRelations(store.datasets)
  const allExtras = collectExtras(store.datasets)

  const books: StudyOutlineBook[] = []
  for (const { dataset, book } of refs) {
    const nodeTitles = new Map(book.nodes.map((node) => [node.chapter_id, node.title]))
    const bookAlignments = allAlignments.filter(
      (item) => item.record.textbook_id === book.textbook_id && item.record.chapter_id !== undefined,
    )
    const bookGaps = allGaps.filter((item) => item.record.textbook_id === book.textbook_id)
    const bookRelations = allRelations.filter((item) => item.record.textbook_id === book.textbook_id)
    const bookExtras = allExtras.filter((item) => item.record.textbook_id === book.textbook_id)

    const uniqueTopics = new Set<string>()
    let totalQuestions = 0
    const nodes: StudyOutlineNode[] = book.nodes.map((node) => {
      const chapterAlignments = bookAlignments.filter((item) => item.record.chapter_id === node.chapter_id)
      const topics = chapterAlignments.map((item) => resolveOutlineTopic(store, item))
      for (const topic of topics) {
        if (!('unresolved' in topic) && !uniqueTopics.has(topic.id)) {
          uniqueTopics.add(topic.id)
          totalQuestions += topic.question_count
        }
      }
      const gaps = bookGaps
        .filter((item) => item.record.chapter_id === node.chapter_id)
        .map((item) => ({ ...item.record, alignment_dataset: item.dataset.namespace }))
      const reviewOf = bookRelations
        .filter((item) => item.record.from_chapter_id === node.chapter_id && item.record.relation === 'review_of')
        .map((item) => ({
          chapter_id: item.record.to_chapter_id,
          ...(nodeTitles.has(item.record.to_chapter_id) ? { title: nodeTitles.get(item.record.to_chapter_id) } : {}),
        }))
      return { ...node, topics, gaps, review_of: reviewOf }
    })
    const nodesWithTopics = nodes.filter((node) => node.topics.length > 0).length
    const bookLevelGaps = bookGaps
      .filter((item) => item.record.chapter_id === null || item.record.chapter_id === undefined)
      .map((item) => ({ ...item.record, alignment_dataset: item.dataset.namespace }))
    const extras = bookExtras.map((item) => {
      const resolved = resolveOutlineTopic(store, {
        dataset: item.dataset,
        record: {
          id: item.record.id ?? `extra-${item.record.topic_ref}`,
          textbook_id: item.record.textbook_id,
          chapter_id: '',
          topic_ref: item.record.topic_ref,
          role: item.record.kind,
          note: item.record.note,
          review_status: 'extra',
        },
      })
      const out: Record<string, unknown> = {
        kind: item.record.kind,
        topic_ref: item.record.topic_ref,
        topic: resolved,
        alignment_dataset: item.dataset.namespace,
      }
      if (item.record.id) out.id = item.record.id
      if (item.record.note) out.note = item.record.note
      return out
    })
    const gapCount = nodes.reduce((sum, node) => sum + node.gaps.length, 0) + bookLevelGaps.length
    const outline: StudyOutlineBook = {
      dataset: dataset.namespace,
      textbook_id: book.textbook_id,
      subject: book.subject,
      grade: book.grade,
      stats: {
        node_count: nodes.length,
        nodes_with_topics: nodesWithTopics,
        nodes_without_topics: nodes.length - nodesWithTopics,
        topic_refs: nodes.reduce((sum, node) => sum + node.topics.length, 0),
        unique_topic_count: uniqueTopics.size,
        question_count: totalQuestions,
        gap_count: gapCount,
        extra_count: extras.length,
      },
      nodes,
      book_gaps: bookLevelGaps,
      extras,
    }
    if (book.term !== undefined) outline.term = book.term
    if (book.school_system) outline.school_system = book.school_system
    if (book.volume_label) outline.volume_label = book.volume_label
    if (book.title) outline.title = book.title
    if (book.textbook_title) outline.textbook_title = book.textbook_title
    if (book.publisher !== undefined) outline.publisher = book.publisher
    if (book.edition !== undefined) outline.edition = book.edition
    if (book.published_at !== undefined) outline.published_at = book.published_at
    if (book.isbn13 !== undefined) outline.isbn13 = book.isbn13
    if (book.toc_verification) outline.toc_verification = book.toc_verification
    if (book.source) outline.source = book.source
    if (book.source_url) outline.source_url = book.source_url
    if (dataset.manifest.license) outline.license = dataset.manifest.license
    if (dataset.manifest.status) outline.dataset_status = dataset.manifest.status
    if (book.notes && book.notes.length > 0) outline.notes = book.notes
    books.push(outline)
  }

  const filters: Record<string, unknown> = {}
  if (params.subject) filters.subject = normalizeStudySubject(params.subject)
  if (params.grade !== undefined) filters.grade = params.grade
  if (params.term !== undefined) filters.term = params.term
  if (params.textbook_id) filters.textbook_id = params.textbook_id

  return {
    filters,
    summary: {
      books: books.length,
      nodes: books.reduce((sum, book) => sum + book.stats.node_count, 0),
      nodes_with_topics: books.reduce((sum, book) => sum + book.stats.nodes_with_topics, 0),
      unique_topic_count: books.reduce((sum, book) => sum + book.stats.unique_topic_count, 0),
      question_count: books.reduce((sum, book) => sum + book.stats.question_count, 0),
      gap_count: books.reduce((sum, book) => sum + book.stats.gap_count, 0),
      extra_count: books.reduce((sum, book) => sum + book.stats.extra_count, 0),
    },
    books,
  }
}

/** Return metadata and source statistics for cataloged textbooks. */
export function buildDataCoverage(store: DataStore, params: StudyOutlineParams = {}): Record<string, unknown> {
  const outline = buildStudyOutline(store, params)
  const sources = store.datasets
    .filter((dataset) => dataset.catalogBooks.length > 0 || dataset.alignmentRecords.length > 0)
    .map((dataset) => ({
      dataset: dataset.namespace,
      kind: dataset.manifest.kind,
      status: dataset.manifest.status,
      license: dataset.manifest.license,
      catalog_books: dataset.catalogBooks.length,
      alignments: dataset.alignmentRecords.length,
      chapter_relations: dataset.chapterRelations.length,
      gaps: dataset.alignmentGaps.length,
      extras: dataset.alignmentExtras.length,
    }))
  return {
    filters: outline.filters,
    summary: outline.summary,
    books: outline.books.map((book) => ({
      dataset: book.dataset,
      textbook_id: book.textbook_id,
      subject: book.subject,
      grade: book.grade,
      term: book.term,
      volume_label: book.volume_label,
      publisher: book.publisher,
      edition: book.edition,
      textbook_title: book.textbook_title,
      toc_verification: book.toc_verification,
      source_url: book.source_url,
      license: book.license,
      stats: book.stats,
      book_gaps: book.book_gaps,
      node_gaps: book.nodes.flatMap((node) => node.gaps.map((gap) => ({ chapter_id: node.chapter_id, chapter_title: node.title, ...gap }))),
      extras: book.extras,
    })),
    sources,
  }
}

/** Return one catalog chapter with all aligned multi-source topic resources. */
export function buildChapterResources(store: DataStore, chapterId: string): Record<string, unknown> {
  const refs = collectCatalogBooks(store.datasets)
  let found: { ref: CatalogBookRef; node: CatalogNode } | undefined
  for (const ref of refs) {
    const node = ref.book.nodes.find((item) => item.chapter_id === chapterId)
    if (node) {
      found = { ref, node }
      break
    }
  }
  if (!found) {
    throw new Error(`Chapter "${chapterId}" was not found in any textbook catalog dataset.`)
  }
  const { ref, node } = found
  const { dataset, book } = ref
  const nodeTitles = new Map(book.nodes.map((item) => [item.chapter_id, item.title]))
  const path: Array<{ chapter_id: string; title: string; level: number }> = []
  let currentParent: string | null | undefined = node.parent_id
  const seen = new Set<string>([node.chapter_id])
  while (typeof currentParent === 'string' && !seen.has(currentParent)) {
    seen.add(currentParent)
    const parent = book.nodes.find((item) => item.chapter_id === currentParent)
    if (!parent) break
    path.unshift({ chapter_id: parent.chapter_id, title: parent.title, level: parent.level })
    currentParent = parent.parent_id
  }
  const children = book.nodes
    .filter((item) => item.parent_id === node.chapter_id)
    .map((item) => ({
      chapter_id: item.chapter_id,
      title: item.title,
      level: item.level,
      order: item.order,
      ...(item.node_type ? { node_type: item.node_type } : {}),
    }))
  const descendants = new Set<string>()
  const queue = [node.chapter_id]
  while (queue.length > 0) {
    const current = queue.shift()!
    for (const child of book.nodes) {
      if (child.parent_id !== current || descendants.has(child.chapter_id)) continue
      descendants.add(child.chapter_id)
      queue.push(child.chapter_id)
    }
  }
  const scope = new Set<string>([node.chapter_id, ...descendants])
  const alignments = collectAlignments(store.datasets).filter(
    (item) => item.record.textbook_id === book.textbook_id && scope.has(item.record.chapter_id),
  )
  const topics = alignments.map((item) => {
    const resource = buildTopicResource(store, item)
    const alignedNode = book.nodes.find((candidate) => candidate.chapter_id === item.record.chapter_id)
    return {
      ...resource,
      aligned_chapter_id: item.record.chapter_id,
      ...(alignedNode ? { aligned_chapter_title: alignedNode.title } : {}),
    }
  })
  const gaps = collectGaps(store.datasets)
    .filter((item) => item.record.textbook_id === book.textbook_id && item.record.chapter_id && scope.has(item.record.chapter_id))
    .map((item) => ({
      ...item.record,
      alignment_dataset: item.dataset.namespace,
      ...(nodeTitles.has(item.record.chapter_id ?? '') ? { chapter_title: nodeTitles.get(item.record.chapter_id ?? '') } : {}),
    }))
  const relations = collectRelations(store.datasets).filter(
    (item) => item.record.textbook_id === book.textbook_id && item.record.from_chapter_id === node.chapter_id,
  )
  const reviewOf = relations
    .filter((item) => item.record.relation === 'review_of')
    .map((item) => ({
      chapter_id: item.record.to_chapter_id,
      ...(nodeTitles.has(item.record.to_chapter_id) ? { title: nodeTitles.get(item.record.to_chapter_id) } : {}),
    }))
  const reviewedBy = collectRelations(store.datasets)
    .filter(
      (item) =>
        item.record.textbook_id === book.textbook_id &&
        item.record.to_chapter_id === node.chapter_id &&
        item.record.relation === 'review_of',
    )
    .map((item) => ({
      chapter_id: item.record.from_chapter_id,
      ...(nodeTitles.has(item.record.from_chapter_id) ? { title: nodeTitles.get(item.record.from_chapter_id) } : {}),
    }))
  return {
    textbook_id: book.textbook_id,
    catalog_dataset: dataset.namespace,
    subject: book.subject,
    grade: book.grade,
    term: book.term,
    volume_label: book.volume_label,
    textbook_title: book.textbook_title,
    publisher: book.publisher,
    edition: book.edition,
    published_at: book.published_at,
    license: dataset.manifest.license,
    chapter: {
      chapter_id: node.chapter_id,
      parent_id: node.parent_id ?? null,
      level: node.level,
      order: node.order,
      title: node.title,
      ...(node.node_type ? { node_type: node.node_type } : {}),
      ...(node.page_start !== undefined && node.page_start !== null ? { page_start: node.page_start } : {}),
    },
    path,
    children,
    topics,
    gaps,
    review_of: reviewOf,
    reviewed_by: reviewedBy,
  }
}
