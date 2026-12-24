/** Shared data model for normalized KidPilot datasets. */

export type { Format } from '../../../shared/format.js'
export type GradeValue = string | number

export interface CatalogEntry {
  id: string
  path: string
  manifest: string
  default?: boolean
}

export interface CatalogFile {
  version: number
  datasets: CatalogEntry[]
}

export interface ManifestFile {
  id?: string
  version?: string
  source?: string
  license?: string
  status?: string
  scope?: string
  quality?: string
  notes?: string[]
  files?: Record<string, string>
  counts?: Record<string, unknown>
  dataRoot?: string
  [key: string]: unknown
}

export interface Tutoring {
  key_points?: string[]
  worked_example?: { problem?: string; steps?: string[]; answer?: string }
  common_mistakes?: string[]
  coaching_tip?: string
}

export interface RawTopic {
  id: string
  name: string
  subject?: string
  grade?: GradeValue
  semester?: string
  domain?: string
  type?: string
  chapter?: string
  description?: string
  mastery_criteria?: string[]
  diagnostic_question?: { question?: string; answer?: string }
  standards?: Array<StandardRefInput | string>
  tutoring?: Tutoring
  external?: boolean
  root_reason?: string
  catalog_status?: string
  catalog_note?: string
  book?: string
  level?: string
  unit_no?: number
  [key: string]: unknown
}

export interface StandardRefInput {
  id: string
  confidence?: string
  note?: string
}

export interface StandardRef {
  id: string
  confidence?: string
  note?: string
}

export interface StandardSourceMeta {
  file: string
  title?: string
  issuer?: string
  year?: number | string
  stage?: string
  note?: string
}

export interface StandardRawItem {
  id: string
  domain?: string
  section?: string
  theme?: string
  clause?: string
  text?: string
  page_or_ref?: string
  verbatim?: boolean
  text_status?: string
  note?: string
  stage?: string
  [key: string]: unknown
}

export interface MappingEntry {
  grade?: number
  term?: number
  unit?: string
  chapter?: string
  note?: string
}

export interface MappingFileMeta {
  file: string
  label: string
  subject: string
  stage?: string
  status?: string
  source?: string
  contributor?: string
  note?: string
  entryCount: number
}

export interface TopicMapping {
  file: string
  label: string
  subject: string
  stage?: string
  status?: string
  grade?: number
  semester?: string
  unit?: string
  chapter?: string
  note?: string
}

/** One node in an independent textbook catalog tree. */
export interface CatalogNode {
  chapter_id: string
  parent_id?: string | null
  level: number
  order: number
  title: string
  page_start?: number | null
  node_type?: string
  [key: string]: unknown
}

/** One textbook volume in an independent textbook catalog dataset. */
export interface CatalogBook {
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
  content_id?: string
  retrieved_at?: string
  notes?: string[]
  nodes: CatalogNode[]
  [key: string]: unknown
}

/** Cross-source alignment between a catalog chapter and a topic canonical ref. */
export interface AlignmentRecord {
  id: string
  textbook_id: string
  chapter_id: string
  topic_ref: string
  role?: string
  confidence?: number
  evidence?: string
  review_status?: string
  content_status?: string
  content_note?: string
  note?: string
}

export interface ChapterRelation {
  id?: string
  textbook_id: string
  from_chapter_id: string
  to_chapter_id: string
  relation: string
  note?: string
}

export interface AlignmentGap {
  id: string
  textbook_id: string
  chapter_id?: string | null
  gap_type: string
  topic_ref?: string
  note?: string
}

export interface AlignmentExtra {
  id?: string
  textbook_id: string
  topic_ref: string
  kind: string
  note?: string
}

export interface DependencyEdge {
  topicId: string
  prerequisiteId: string
  strength: string
  reason?: string
}

export interface QuestionChoice {
  key: string
  text?: string
  figure?: string
}

export interface RawQuestion {
  id: string
  topicId: string
  type?: string
  difficulty?: string
  prompt?: string
  choices?: QuestionChoice[]
  answer?: string
  accept?: string[]
  explanation?: string
  figure?: string
  hideChoiceText?: boolean
  fixed_from_source?: string
  max_items?: number
  single_value?: boolean
  unordered?: boolean
  exact?: boolean
  verify?: string
  [key: string]: unknown
}

export interface AliasEntry {
  name?: string
  targets?: string[]
}

export interface Topic {
  dataset: Dataset
  rawId: string
  /** Canonical ID: `@author/project:rawId`. */
  id: string
  name: string
  subject: string
  grade: GradeValue
  semester?: string
  domain?: string
  type?: string
  chapter?: string
  description?: string
  masteryCriteria: string[]
  diagnosticQuestion?: { question: string; answer?: string }
  standards: StandardRef[]
  tutoring?: Tutoring
  external: boolean
  rootReason?: string
  catalogStatus?: string
  catalogNote?: string
  book?: string
  level?: string
  unitNo?: number
  prerequisiteCount: number
  dependentCount: number
  questionCount: number
  mappings: TopicMapping[]
}

export interface Question {
  dataset: Dataset
  raw: RawQuestion
  rawId: string
  /** Canonical ID: `@author/project:rawId`. */
  id: string
  topic?: Topic
}

export interface StandardRecord {
  dataset: Dataset
  rawId: string
  raw: StandardRawItem
  source?: StandardSourceMeta
  subjects: Set<string>
}

export interface Dataset {
  index: number
  entry: CatalogEntry
  /** Namespace used in canonical IDs, e.g. `@xiaoyang111222/cn-math-taxonomy`. */
  namespace: string
  catalogId: string
  isDefault: boolean
  dir: string
  manifest: ManifestFile
  topics: Topic[]
  topicsById: Map<string, Topic>
  questions: Question[]
  questionsById: Map<string, Question>
  questionsByTopic: Map<string, Question[]>
  prerequisitesByTopic: Map<string, DependencyEdge[]>
  dependentsByTopic: Map<string, DependencyEdge[]>
  standards: StandardRecord[]
  standardsById: Map<string, StandardRecord>
  aliases: Map<string, AliasEntry>
  aliasDescription?: string
  mappingFiles: MappingFileMeta[]
  mappingsByTopic: Map<string, TopicMapping[]>
  questionsWithFigure: number
  /** Independent textbook catalog books loaded from manifest.files.catalog. */
  catalogBooks: CatalogBook[]
  /** Cross-source chapter-to-topic alignments loaded from manifest.files.alignments. */
  alignmentRecords: AlignmentRecord[]
  chapterRelations: ChapterRelation[]
  alignmentGaps: AlignmentGap[]
  alignmentExtras: AlignmentExtra[]
}

export interface AliasTarget {
  id: string
  name?: string
  resolved: boolean
}

export type TopicResolution =
  | { kind: 'topic'; dataset: Dataset; topic: Topic }
  | { kind: 'alias'; dataset: Dataset; aliasId: string; entry: AliasEntry; targets: AliasTarget[] }

export interface QuestionResolution {
  dataset: Dataset
  question: Question
}

export interface StandardResolution {
  dataset: Dataset
  standard: StandardRecord
}
