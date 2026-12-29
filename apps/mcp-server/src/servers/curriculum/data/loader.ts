import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { resolveTextbookDir } from './local-textbook.js'
import type {
  AliasEntry,
  AliasTarget,
  AlignmentExtra,
  AlignmentGap,
  AlignmentRecord,
  CatalogBook,
  CatalogEntry,
  CatalogFile,
  CatalogNode,
  ChapterRelation,
  Dataset,
  DependencyEdge,
  GradeValue,
  ManifestFile,
  MappingEntry,
  MappingFileMeta,
  Question,
  QuestionChoice,
  QuestionResolution,
  RawQuestion,
  RawTopic,
  StandardRawItem,
  StandardRecord,
  StandardRef,
  StandardResolution,
  StandardSourceMeta,
  Topic,
  TopicMapping,
  TopicResolution,
  Tutoring,
} from './types.js'

const SUBJECT_BY_PREFIX: Record<string, string> = {
  cnm: 'math',
  cne: 'english',
  cnc: 'chinese',
  cnb: 'biology',
  cns: 'science',
}

/** Infer a subject from a raw topic ID prefix (used when the data omits `subject`). */
export function inferSubject(rawId: string): string {
  const match = /^([a-z]+)/i.exec(rawId)
  const prefix = match?.[1]?.toLowerCase()
  return (prefix && SUBJECT_BY_PREFIX[prefix]) ?? 'unknown'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.filter((item): item is string => typeof item === 'string')
}

function asGrade(value: unknown): GradeValue {
  if (typeof value === 'number' || (typeof value === 'string' && value.length > 0)) return value
  return 'unknown'
}

function readJsonFile(file: string): unknown {
  if (!existsSync(file)) {
    throw new Error(`Missing required data file: ${file}`)
  }
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as unknown
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Failed to parse JSON in ${file}: ${message}`)
  }
}

function normalizeTutoring(value: unknown): Tutoring | undefined {
  if (!isRecord(value)) return undefined
  const tutoring: Tutoring = {}
  if (Array.isArray(value.key_points)) tutoring.key_points = asStringArray(value.key_points)
  if (Array.isArray(value.common_mistakes)) tutoring.common_mistakes = asStringArray(value.common_mistakes)
  if (typeof value.coaching_tip === 'string') tutoring.coaching_tip = value.coaching_tip
  if (isRecord(value.worked_example)) {
    const example: { problem?: string; steps?: string[]; answer?: string } = {}
    const problem = asString(value.worked_example.problem)
    const answer = asString(value.worked_example.answer)
    if (problem) example.problem = problem
    if (answer) example.answer = answer
    if (Array.isArray(value.worked_example.steps)) example.steps = asStringArray(value.worked_example.steps)
    tutoring.worked_example = example
  }
  return Object.keys(tutoring).length > 0 ? tutoring : undefined
}

function normalizeStandardRefs(value: unknown): StandardRef[] {
  if (!Array.isArray(value)) return []
  const refs: StandardRef[] = []
  for (const item of value) {
    if (typeof item === 'string') {
      refs.push({ id: item })
    } else if (isRecord(item) && typeof item.id === 'string') {
      const ref: StandardRef = { id: item.id }
      if (typeof item.confidence === 'string') ref.confidence = item.confidence
      if (typeof item.note === 'string') ref.note = item.note
      refs.push(ref)
    }
  }
  return refs
}

function normalizeTopic(raw: RawTopic, dataset: Dataset): Topic {
  const rawId = raw.id
  const topic: Topic = {
    dataset,
    rawId,
    id: `${dataset.namespace}:${rawId}`,
    name: typeof raw.name === 'string' ? raw.name : '',
    subject: (asString(raw.subject) ?? inferSubject(rawId)).toLowerCase(),
    grade: asGrade(raw.grade),
    masteryCriteria: asStringArray(raw.mastery_criteria),
    standards: normalizeStandardRefs(raw.standards),
    external: raw.external === true,
    prerequisiteCount: 0,
    dependentCount: 0,
    questionCount: 0,
    mappings: [],
  }
  if (typeof raw.semester === 'string') topic.semester = raw.semester
  if (typeof raw.domain === 'string') topic.domain = raw.domain
  if (typeof raw.type === 'string') topic.type = raw.type
  if (typeof raw.chapter === 'string') topic.chapter = raw.chapter
  if (typeof raw.description === 'string') topic.description = raw.description
  if (isRecord(raw.diagnostic_question) && typeof raw.diagnostic_question.question === 'string') {
    const diagnostic: { question: string; answer?: string } = { question: raw.diagnostic_question.question }
    if (typeof raw.diagnostic_question.answer === 'string') diagnostic.answer = raw.diagnostic_question.answer
    topic.diagnosticQuestion = diagnostic
  }
  const tutoring = normalizeTutoring(raw.tutoring)
  if (tutoring) topic.tutoring = tutoring
  if (typeof raw.root_reason === 'string') topic.rootReason = raw.root_reason
  if (typeof raw.catalog_status === 'string') topic.catalogStatus = raw.catalog_status
  if (typeof raw.catalog_note === 'string') topic.catalogNote = raw.catalog_note
  if (typeof raw.book === 'string') topic.book = raw.book
  if (typeof raw.level === 'string') topic.level = raw.level
  if (typeof raw.unit_no === 'number') topic.unitNo = raw.unit_no
  return topic
}

function normalizeQuestion(raw: Record<string, unknown>, label: string): RawQuestion {
  if (typeof raw.id !== 'string' || raw.id.length === 0) {
    throw new Error(`Question without a string id in ${label}`)
  }
  if (typeof raw.topicId !== 'string' || raw.topicId.length === 0) {
    throw new Error(`Question "${raw.id}" has no topicId in ${label}`)
  }
  const question = { ...raw } as RawQuestion
  if (Array.isArray(raw.choices)) {
    const choices: QuestionChoice[] = []
    for (const choice of raw.choices) {
      if (!isRecord(choice) || typeof choice.key !== 'string' || choice.key.length === 0) continue
      const normalized: QuestionChoice = { key: choice.key }
      if (typeof choice.text === 'string') normalized.text = choice.text
      if (typeof choice.figure === 'string') normalized.figure = choice.figure
      choices.push(normalized)
    }
    question.choices = choices
  } else {
    delete question.choices
  }
  return question
}

function loadTopics(dataset: Dataset, manifest: ManifestFile): Topic[] {
  const ref = manifest.files?.topics ?? 'topics.json'
  const target = resolve(dataset.dir, ref)
  if (!existsSync(target) && manifest.files?.topics === undefined) return []
  const parsed = readJsonFile(target)
  if (!Array.isArray(parsed)) {
    throw new Error(`Expected an array of topics in ${resolve(dataset.dir, ref)}`)
  }
  const topics: Topic[] = []
  for (const item of parsed) {
    if (!isRecord(item) || typeof item.id !== 'string' || item.id.length === 0) {
      throw new Error(`Topic without a string id in ${resolve(dataset.dir, ref)}`)
    }
    const topic = normalizeTopic(item as RawTopic, dataset)
    if (dataset.topicsById.has(topic.rawId)) {
      throw new Error(`Duplicate topic id "${topic.rawId}" in dataset ${dataset.namespace}`)
    }
    topics.push(topic)
    dataset.topicsById.set(topic.rawId, topic)
  }
  return topics
}

function loadQuestions(dataset: Dataset, manifest: ManifestFile): Question[] {
  const ref = manifest.files?.questions ?? 'questions.json'
  const target = resolve(dataset.dir, ref)
  if (!existsSync(target)) {
    if (manifest.files?.questions === undefined) return []
    throw new Error(`Missing questions data at ${target} for dataset ${dataset.namespace}`)
  }
  const files: string[] = []
  if (statSync(target).isDirectory()) {
    for (const name of readdirSync(target).filter((file) => file.endsWith('.json')).sort()) {
      files.push(join(target, name))
    }
  } else {
    files.push(target)
  }
  const questions: Question[] = []
  for (const file of files) {
    const parsed = readJsonFile(file)
    // Non-array JSON files (e.g. an upstream index) are not question banks.
    if (!Array.isArray(parsed)) continue
    for (const item of parsed) {
      if (!isRecord(item)) continue
      const raw = normalizeQuestion(item, file)
      if (dataset.questionsById.has(raw.id)) {
        throw new Error(`Duplicate question id "${raw.id}" in dataset ${dataset.namespace}`)
      }
      const question: Question = {
        dataset,
        raw,
        rawId: raw.id,
        id: `${dataset.namespace}:${raw.id}`,
        topic: dataset.topicsById.get(raw.topicId),
      }
      questions.push(question)
      dataset.questionsById.set(raw.id, question)
      const list = dataset.questionsByTopic.get(raw.topicId)
      if (list) list.push(question)
      else dataset.questionsByTopic.set(raw.topicId, [question])
      if (raw.figure || raw.choices?.some((choice) => typeof choice.figure === 'string')) {
        dataset.questionsWithFigure += 1
      }
    }
  }
  return questions
}

function loadDependencies(dataset: Dataset, manifest: ManifestFile): void {
  const ref = manifest.files?.dependencies ?? 'dependencies.json'
  const file = resolve(dataset.dir, ref)
  if (!existsSync(file)) return
  const parsed = readJsonFile(file)
  if (!Array.isArray(parsed)) {
    throw new Error(`Expected an array of dependencies in ${file}`)
  }
  for (const item of parsed) {
    if (!isRecord(item) || typeof item.topicId !== 'string' || typeof item.prerequisiteId !== 'string') continue
    const edge: DependencyEdge = {
      topicId: item.topicId,
      prerequisiteId: item.prerequisiteId,
      strength: typeof item.strength === 'string' ? item.strength : 'hard',
    }
    if (typeof item.reason === 'string') edge.reason = item.reason
    const prerequisites = dataset.prerequisitesByTopic.get(edge.topicId)
    if (prerequisites) prerequisites.push(edge)
    else dataset.prerequisitesByTopic.set(edge.topicId, [edge])
    const dependents = dataset.dependentsByTopic.get(edge.prerequisiteId)
    if (dependents) dependents.push(edge)
    else dataset.dependentsByTopic.set(edge.prerequisiteId, [edge])
  }
}

function termToSemester(term: unknown): string | undefined {
  if (term === 1) return '上'
  if (term === 2) return '下'
  return undefined
}

function loadMappings(dataset: Dataset, manifest: ManifestFile): void {
  const ref = manifest.files?.mappings
  if (!ref) return
  const target = resolve(dataset.dir, ref)
  if (!existsSync(target) || !statSync(target).isDirectory()) return
  const files = readdirSync(target).filter((file) => file.endsWith('.json')).sort()
  for (const name of files) {
    const file = join(target, name)
    const parsed = readJsonFile(file)
    if (!isRecord(parsed) || !isRecord(parsed.entries)) continue
    const subject = asString(parsed.subject) ?? 'unknown'
    const label = asString(parsed.label) ?? name
    const meta: MappingFileMeta = {
      file: name,
      label,
      subject: subject.toLowerCase(),
      entryCount: Object.keys(parsed.entries).length,
    }
    if (typeof parsed.stage === 'string') meta.stage = parsed.stage
    if (typeof parsed.status === 'string') meta.status = parsed.status
    if (typeof parsed.source === 'string') meta.source = parsed.source
    if (typeof parsed.contributor === 'string') meta.contributor = parsed.contributor
    if (typeof parsed.note === 'string') meta.note = parsed.note
    dataset.mappingFiles.push(meta)

    for (const [topicId, rawEntry] of Object.entries(parsed.entries)) {
      if (!isRecord(rawEntry)) continue
      const entry = rawEntry as MappingEntry
      const mapping: TopicMapping = {
        file: name,
        label,
        subject: meta.subject,
      }
      if (meta.stage) mapping.stage = meta.stage
      if (meta.status) mapping.status = meta.status
      if (typeof entry.grade === 'number') mapping.grade = entry.grade
      const semester = termToSemester(entry.term)
      if (semester) mapping.semester = semester
      if (typeof entry.unit === 'string') mapping.unit = entry.unit
      if (typeof entry.chapter === 'string') mapping.chapter = entry.chapter
      if (typeof entry.note === 'string') mapping.note = entry.note
      const list = dataset.mappingsByTopic.get(topicId)
      if (list) list.push(mapping)
      else dataset.mappingsByTopic.set(topicId, [mapping])
    }
  }
}

function normalizeStandardItem(raw: Record<string, unknown>, file: string): StandardRawItem {
  if (typeof raw.id !== 'string' || raw.id.length === 0) {
    throw new Error(`Standard item without a string id in ${file}`)
  }
  const item: StandardRawItem = { ...raw, id: raw.id }
  return item
}

function sourceFromObject(value: unknown, file: string): StandardSourceMeta {
  const source: StandardSourceMeta = { file }
  if (!isRecord(value)) return source
  if (typeof value.title === 'string') source.title = value.title
  if (typeof value.issuer === 'string') source.issuer = value.issuer
  if (typeof value.year === 'number' || typeof value.year === 'string') source.year = value.year
  if (typeof value.stage === 'string') source.stage = value.stage
  if (typeof value.note === 'string') source.note = value.note
  return source
}

function loadStandardsFile(dataset: Dataset, file: string): void {
  const parsed = readJsonFile(file)
  let items: unknown[] = []
  let sourceObj: unknown
  if (Array.isArray(parsed)) {
    items = parsed
  } else if (isRecord(parsed) && Array.isArray(parsed.items)) {
    items = parsed.items
    sourceObj = parsed.source
  } else {
    return
  }
  const relFile = relative(dataset.dir, file).replace(/\\/g, '/')
  const source = sourceFromObject(sourceObj, relFile)
  for (const raw of items) {
    if (!isRecord(raw)) continue
    const item = normalizeStandardItem(raw, file)
    if (dataset.standardsById.has(item.id)) {
      throw new Error(`Duplicate standard id "${item.id}" in dataset ${dataset.namespace}`)
    }
    const record: StandardRecord = {
      dataset,
      rawId: item.id,
      raw: item,
      source,
      subjects: new Set<string>(),
    }
    dataset.standards.push(record)
    dataset.standardsById.set(item.id, record)
  }
}

function loadStandards(dataset: Dataset, manifest: ManifestFile): void {
  const ref = manifest.files?.standards
  if (typeof ref === 'string' && ref.trim().length > 0) {
    const target = resolve(dataset.dir, ref)
    if (existsSync(target)) {
      if (statSync(target).isDirectory()) {
        for (const name of readdirSync(target)
          .filter((file) => file.endsWith('.json') && /standards/i.test(file))
          .sort()) {
          loadStandardsFile(dataset, join(target, name))
        }
      } else {
        loadStandardsFile(dataset, target)
      }
    }
  }
  if (dataset.standards.length === 0) {
    // Fallback for datasets without a manifest entry: scan the dataset directory.
    if (existsSync(dataset.dir)) {
      for (const name of readdirSync(dataset.dir).filter((file) => /standards?.*\.json$/i.test(file)).sort()) {
        loadStandardsFile(dataset, join(dataset.dir, name))
      }
    }
  }
  // Reverse index: which subjects reference each standard item.
  for (const topic of dataset.topics) {
    for (const refItem of topic.standards) {
      const record = dataset.standardsById.get(refItem.id)
      if (record) record.subjects.add(topic.subject)
    }
  }
}

function loadAliases(dataset: Dataset): void {
  const file = join(dataset.dir, 'id-aliases.json')
  if (!existsSync(file)) return
  const parsed = readJsonFile(file)
  if (!isRecord(parsed) || !isRecord(parsed.aliases)) return
  if (typeof parsed.description === 'string') dataset.aliasDescription = parsed.description
  for (const [id, rawEntry] of Object.entries(parsed.aliases)) {
    if (!isRecord(rawEntry)) continue
    const entry: AliasEntry = {}
    if (typeof rawEntry.name === 'string') entry.name = rawEntry.name
    if (Array.isArray(rawEntry.targets)) entry.targets = asStringArray(rawEntry.targets)
    dataset.aliases.set(id, entry)
  }
}

function normalizeCatalogNode(raw: unknown, label: string): CatalogNode {
  if (!isRecord(raw) || typeof raw.chapter_id !== 'string' || raw.chapter_id.length === 0) {
    throw new Error(`Catalog node without a string chapter_id in ${label}`)
  }
  if (typeof raw.title !== 'string' || raw.title.length === 0) {
    throw new Error(`Catalog node "${raw.chapter_id}" has no title in ${label}`)
  }
  const level = typeof raw.level === 'number' && Number.isFinite(raw.level) ? raw.level : 1
  const order = typeof raw.order === 'number' && Number.isFinite(raw.order) ? raw.order : 0
  const node: CatalogNode = {
    ...raw,
    chapter_id: raw.chapter_id,
    level,
    order,
    title: raw.title,
  }
  if (raw.parent_id === null || typeof raw.parent_id === 'string') node.parent_id = raw.parent_id
  if (typeof raw.node_type === 'string') node.node_type = raw.node_type
  if (typeof raw.page_start === 'number') node.page_start = raw.page_start
  return node
}

function loadCatalogBooks(dataset: Dataset, manifest: ManifestFile): CatalogBook[] {
  const ref = manifest.files?.catalog
  if (!ref) return []
  const file = resolve(dataset.dir, ref)
  const parsed = readJsonFile(file)
  const rawBooks = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.books)
      ? parsed.books
      : undefined
  if (!rawBooks) {
    throw new Error(`Catalog ${file} must be an array or contain a "books" array`)
  }
  const books: CatalogBook[] = []
  const seenBooks = new Set<string>()
  for (const raw of rawBooks) {
    if (
      !isRecord(raw) ||
      typeof raw.textbook_id !== 'string' ||
      raw.textbook_id.length === 0 ||
      typeof raw.subject !== 'string' ||
      raw.subject.length === 0 ||
      !Array.isArray(raw.nodes)
    ) {
      throw new Error(`Invalid catalog book in ${file}: expected textbook_id, subject, and nodes`)
    }
    if (seenBooks.has(raw.textbook_id)) {
      throw new Error(`Duplicate textbook_id "${raw.textbook_id}" in dataset ${dataset.namespace}`)
    }
    seenBooks.add(raw.textbook_id)
    const nodes: CatalogNode[] = []
    const seenNodes = new Set<string>()
    for (const rawNode of raw.nodes) {
      const node = normalizeCatalogNode(rawNode, file)
      if (seenNodes.has(node.chapter_id)) {
        throw new Error(`Duplicate chapter_id "${node.chapter_id}" in textbook ${raw.textbook_id}`)
      }
      seenNodes.add(node.chapter_id)
      nodes.push(node)
    }
    const book = { ...raw, textbook_id: raw.textbook_id, subject: raw.subject.toLowerCase(), nodes } as CatalogBook
    if (typeof raw.grade === 'number' || typeof raw.grade === 'string') book.grade = raw.grade
    else book.grade = 'unknown'
    if (typeof raw.term === 'number') book.term = raw.term
    books.push(book)
  }
  return books
}

function loadAlignments(dataset: Dataset, manifest: ManifestFile): {
  alignments: AlignmentRecord[]
  chapterRelations: ChapterRelation[]
  gaps: AlignmentGap[]
  extras: AlignmentExtra[]
} {
  const ref = manifest.files?.alignments
  if (!ref) return { alignments: [], chapterRelations: [], gaps: [], extras: [] }
  const file = resolve(dataset.dir, ref)
  const parsed = readJsonFile(file)
  if (!isRecord(parsed)) {
    throw new Error(`Alignments ${file} must be a JSON object`)
  }
  const arrayField = (key: string): unknown[] => {
    const value = parsed[key]
    if (value === undefined) return []
    if (!Array.isArray(value)) throw new Error(`Alignments field "${key}" in ${file} must be an array`)
    return value
  }
  const alignments: AlignmentRecord[] = []
  for (const raw of arrayField('alignments')) {
    if (
      !isRecord(raw) ||
      typeof raw.id !== 'string' ||
      typeof raw.textbook_id !== 'string' ||
      typeof raw.chapter_id !== 'string' ||
      typeof raw.topic_ref !== 'string'
    ) {
      throw new Error(`Invalid alignment record in ${file}: expected id, textbook_id, chapter_id, topic_ref`)
    }
    alignments.push({ ...raw, id: raw.id, textbook_id: raw.textbook_id, chapter_id: raw.chapter_id, topic_ref: raw.topic_ref })
  }
  const chapterRelations: ChapterRelation[] = []
  for (const raw of arrayField('chapter_relations')) {
    if (
      !isRecord(raw) ||
      typeof raw.textbook_id !== 'string' ||
      typeof raw.from_chapter_id !== 'string' ||
      typeof raw.to_chapter_id !== 'string' ||
      typeof raw.relation !== 'string'
    ) {
      throw new Error(`Invalid chapter relation in ${file}: expected textbook_id, from_chapter_id, to_chapter_id, relation`)
    }
    chapterRelations.push({
      ...raw,
      textbook_id: raw.textbook_id,
      from_chapter_id: raw.from_chapter_id,
      to_chapter_id: raw.to_chapter_id,
      relation: raw.relation,
    })
  }
  const gaps: AlignmentGap[] = []
  for (const raw of arrayField('gaps')) {
    if (
      !isRecord(raw) ||
      typeof raw.id !== 'string' ||
      typeof raw.textbook_id !== 'string' ||
      typeof raw.gap_type !== 'string'
    ) {
      throw new Error(`Invalid alignment gap in ${file}: expected id, textbook_id, gap_type`)
    }
    gaps.push({
      ...raw,
      id: raw.id,
      textbook_id: raw.textbook_id,
      gap_type: raw.gap_type,
      chapter_id: typeof raw.chapter_id === 'string' ? raw.chapter_id : null,
    })
  }
  const extras: AlignmentExtra[] = []
  for (const raw of arrayField('extras')) {
    if (
      !isRecord(raw) ||
      typeof raw.textbook_id !== 'string' ||
      typeof raw.topic_ref !== 'string' ||
      typeof raw.kind !== 'string'
    ) {
      throw new Error(`Invalid alignment extra in ${file}: expected textbook_id, topic_ref, kind`)
    }
    extras.push({ ...raw, textbook_id: raw.textbook_id, topic_ref: raw.topic_ref, kind: raw.kind })
  }
  return { alignments, chapterRelations, gaps, extras }
}

function loadDataset(entry: CatalogEntry, index: number, dataDir: string): Dataset {
  const dir = resolve(dataDir, entry.path)
  const manifestPath = resolve(dir, entry.manifest)
  const parsedManifest = readJsonFile(manifestPath)
  if (!isRecord(parsedManifest)) {
    throw new Error(`Manifest ${manifestPath} must be a JSON object`)
  }
  const manifest = parsedManifest as ManifestFile
  const dataset: Dataset = {
    index,
    entry,
    namespace: entry.path,
    catalogId: entry.id,
    isDefault: entry.default === true,
    dir,
    manifest,
    topics: [],
    topicsById: new Map(),
    questions: [],
    questionsById: new Map(),
    questionsByTopic: new Map(),
    prerequisitesByTopic: new Map(),
    dependentsByTopic: new Map(),
    standards: [],
    standardsById: new Map(),
    aliases: new Map(),
    mappingFiles: [],
    mappingsByTopic: new Map(),
    questionsWithFigure: 0,
    catalogBooks: [],
    alignmentRecords: [],
    chapterRelations: [],
    alignmentGaps: [],
    alignmentExtras: [],
  }
  dataset.topics = loadTopics(dataset, manifest)
  dataset.questions = loadQuestions(dataset, manifest)
  loadDependencies(dataset, manifest)
  loadMappings(dataset, manifest)
  loadStandards(dataset, manifest)
  loadAliases(dataset)
  dataset.catalogBooks = loadCatalogBooks(dataset, manifest)
  const alignment = loadAlignments(dataset, manifest)
  dataset.alignmentRecords = alignment.alignments
  dataset.chapterRelations = alignment.chapterRelations
  dataset.alignmentGaps = alignment.gaps
  dataset.alignmentExtras = alignment.extras

  for (const topic of dataset.topics) {
    topic.prerequisiteCount = dataset.prerequisitesByTopic.get(topic.rawId)?.length ?? 0
    topic.dependentCount = dataset.dependentsByTopic.get(topic.rawId)?.length ?? 0
    topic.questionCount = dataset.questionsByTopic.get(topic.rawId)?.length ?? 0
    topic.mappings = dataset.mappingsByTopic.get(topic.rawId) ?? []
  }
  return dataset
}

function loadCatalog(dataDir: string): CatalogFile {
  const file = join(dataDir, 'catalog.json')
  const parsed = readJsonFile(file)
  if (!isRecord(parsed) || !Array.isArray(parsed.datasets)) {
    throw new Error(`Catalog ${file} must contain a "datasets" array`)
  }
  const datasets: CatalogEntry[] = []
  for (const raw of parsed.datasets) {
    if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.path !== 'string' || typeof raw.manifest !== 'string') {
      throw new Error(`Invalid dataset entry in ${file}: expected id, path, and manifest strings`)
    }
    datasets.push({
      id: raw.id,
      path: raw.path,
      manifest: raw.manifest,
      default: raw.default === true,
    })
  }
  if (datasets.length === 0) {
    throw new Error(`Catalog ${file} contains no datasets`)
  }
  return { version: typeof parsed.version === 'number' ? parsed.version : 1, datasets }
}

/** Loads every catalog dataset into memory and resolves canonical IDs. */
export interface DataStoreOptions {
  /** Local textbook corpus directory; defaults to `KIDPILOT_TEXTBOOK_DIR` or the DSH storage path. */
  textbookDir?: string
}

export class DataStore {
  readonly dataDir: string
  readonly textbookDir: string
  readonly datasets: Dataset[]
  private readonly datasetAliases: Map<string, Dataset>

  constructor(dataDir: string, options: DataStoreOptions = {}) {
    this.dataDir = dataDir
    this.textbookDir = options.textbookDir ?? resolveTextbookDir()
    const catalog = loadCatalog(dataDir)
    this.datasets = catalog.datasets.map((entry, index) => loadDataset(entry, index, dataDir))
    this.datasetAliases = new Map()
    for (const dataset of this.datasets) {
      const keys = new Set<string>([
        dataset.namespace,
        dataset.namespace.replace(/^@/, ''),
        dataset.catalogId,
      ])
      if (typeof dataset.manifest.id === 'string') keys.add(dataset.manifest.id)
      for (const key of keys) {
        if (!this.datasetAliases.has(key)) this.datasetAliases.set(key, dataset)
      }
    }
  }

  /** Format a canonical ID from a dataset and raw ID. */
  formatId(dataset: Dataset, rawId: string): string {
    return `${dataset.namespace}:${rawId}`
  }

  /** Resolve a dataset reference (canonical namespace, catalog id, or @-stripped id). */
  resolveDatasetRef(ref: string): Dataset {
    const trimmed = ref.trim()
    const dataset = this.datasetAliases.get(trimmed) ?? this.datasetAliases.get(trimmed.replace(/^@/, ''))
    if (dataset) return dataset
    throw new Error(
      `Unknown dataset "${ref}". Available datasets: ${this.datasets.map((item) => item.namespace).join(', ')}`,
    )
  }

  /** Return one dataset when ref is provided, otherwise every dataset. */
  selectDatasets(ref?: string): Dataset[] {
    if (ref !== undefined && ref.trim().length > 0) return [this.resolveDatasetRef(ref)]
    return this.datasets
  }

  /** Parse a canonical `@author/project:rawId` form, if the prefix names a dataset. */
  parseCanonical(input: string): { dataset: Dataset; rawId: string } | undefined {
    const trimmed = input.trim()
    const sorted = [...this.datasets].sort((a, b) => b.namespace.length - a.namespace.length)
    for (const dataset of sorted) {
      const prefixes = [dataset.namespace, dataset.namespace.replace(/^@/, '')]
      for (const prefix of prefixes) {
        if (trimmed.startsWith(`${prefix}:`)) {
          const rawId = trimmed.slice(prefix.length + 1)
          if (rawId.length > 0) return { dataset, rawId }
        }
      }
    }
    return undefined
  }

  private aliasResolution(dataset: Dataset, rawId: string): TopicResolution | undefined {
    const entry = dataset.aliases.get(rawId)
    if (!entry) return undefined
    const targets: AliasTarget[] = (entry.targets ?? []).map((target) => {
      const topic = dataset.topicsById.get(target)
      const resolved: AliasTarget = {
        id: this.formatId(dataset, target),
        resolved: topic !== undefined,
      }
      if (topic) resolved.name = topic.name
      return resolved
    })
    return {
      kind: 'alias',
      dataset,
      aliasId: this.formatId(dataset, rawId),
      entry,
      targets,
    }
  }

  private notFoundTopicMessage(input: string, dataset: Dataset | undefined, rawId: string): string {
    const otherDatasets = dataset
      ? this.datasets.filter((item) => item !== dataset && item.topicsById.has(rawId))
      : this.datasets.filter((item) => item.topicsById.has(rawId))
    const otherHints = otherDatasets.map((item) => this.formatId(item, rawId))
    let message = dataset
      ? `Topic "${input}" was not found in ${dataset.namespace}.`
      : `Topic "${input}" was not found in any dataset.`
    if (dataset && otherHints.length > 0) {
      message += ` The same raw ID exists in other datasets with possibly different content: ${otherHints.join(', ')}.`
    } else {
      message += ' Use list_datasets and search_topics to find valid topic IDs.'
    }
    return message
  }

  /** Resolve a canonical or raw topic ID, or an alias entry in the alias table. */
  resolveTopic(input: string, datasetRef?: string): TopicResolution {
    const trimmed = input.trim()
    if (trimmed.length === 0) throw new Error('topic_id must not be empty.')
    const canonical = this.parseCanonical(trimmed)
    if (canonical) {
      if (datasetRef !== undefined && datasetRef.trim().length > 0) {
        const selected = this.resolveDatasetRef(datasetRef)
        if (selected !== canonical.dataset) {
          throw new Error(
            `Topic ID "${trimmed}" belongs to ${canonical.dataset.namespace}, which conflicts with dataset "${datasetRef}".`,
          )
        }
      }
      const topic = canonical.dataset.topicsById.get(canonical.rawId)
      if (topic) return { kind: 'topic', dataset: canonical.dataset, topic }
      const alias = this.aliasResolution(canonical.dataset, canonical.rawId)
      if (alias) return alias
      throw new Error(this.notFoundTopicMessage(trimmed, canonical.dataset, canonical.rawId))
    }

    if (datasetRef !== undefined && datasetRef.trim().length > 0) {
      const dataset = this.resolveDatasetRef(datasetRef)
      const topic = dataset.topicsById.get(trimmed)
      if (topic) return { kind: 'topic', dataset, topic }
      const alias = this.aliasResolution(dataset, trimmed)
      if (alias) return alias
      throw new Error(this.notFoundTopicMessage(trimmed, dataset, trimmed))
    }

    const matches: Array<{ kind: 'topic' | 'alias'; dataset: Dataset }> = []
    for (const dataset of this.datasets) {
      if (dataset.topicsById.has(trimmed)) matches.push({ kind: 'topic', dataset })
      if (dataset.aliases.has(trimmed)) matches.push({ kind: 'alias', dataset })
    }
    if (matches.length === 1) {
      const match = matches[0]!
      if (match.kind === 'topic') {
        return { kind: 'topic', dataset: match.dataset, topic: match.dataset.topicsById.get(trimmed)! }
      }
      return this.aliasResolution(match.dataset, trimmed)!
    }
    if (matches.length > 1) {
      const candidates = matches
        .map((match) => this.formatId(match.dataset, trimmed) + (match.kind === 'alias' ? ' (alias)' : ''))
        .join(', ')
      throw new Error(`Ambiguous topic ID "${trimmed}". Use a canonical ID: ${candidates}.`)
    }
    throw new Error(this.notFoundTopicMessage(trimmed, undefined, trimmed))
  }

  /** Resolve a canonical or raw question ID. */
  resolveQuestion(input: string, datasetRef?: string): QuestionResolution {
    const trimmed = input.trim()
    if (trimmed.length === 0) throw new Error('question_id must not be empty.')
    const canonical = this.parseCanonical(trimmed)
    if (canonical) {
      if (datasetRef !== undefined && datasetRef.trim().length > 0) {
        const selected = this.resolveDatasetRef(datasetRef)
        if (selected !== canonical.dataset) {
          throw new Error(
            `Question ID "${trimmed}" belongs to ${canonical.dataset.namespace}, which conflicts with dataset "${datasetRef}".`,
          )
        }
      }
      const question = canonical.dataset.questionsById.get(canonical.rawId)
      if (question) return { dataset: canonical.dataset, question }
      const others = this.datasets
        .filter((item) => item !== canonical.dataset && item.questionsById.has(canonical.rawId))
        .map((item) => this.formatId(item, canonical.rawId))
      let message = `Question "${trimmed}" was not found in ${canonical.dataset.namespace}.`
      if (others.length > 0) message += ` It exists in other datasets: ${others.join(', ')}.`
      else message += ' Use get_questions to find valid question IDs.'
      throw new Error(message)
    }

    if (datasetRef !== undefined && datasetRef.trim().length > 0) {
      const dataset = this.resolveDatasetRef(datasetRef)
      const question = dataset.questionsById.get(trimmed)
      if (question) return { dataset, question }
      throw new Error(`Question "${trimmed}" was not found in ${dataset.namespace}. Use get_questions to find valid question IDs.`)
    }

    const matches = this.datasets.filter((dataset) => dataset.questionsById.has(trimmed))
    if (matches.length === 1) {
      const dataset = matches[0]!
      return { dataset, question: dataset.questionsById.get(trimmed)! }
    }
    if (matches.length > 1) {
      const candidates = matches.map((dataset) => this.formatId(dataset, trimmed)).join(', ')
      throw new Error(`Ambiguous question ID "${trimmed}". Use a canonical ID: ${candidates}.`)
    }
    throw new Error(`Question "${trimmed}" was not found in any dataset. Use get_questions to find valid question IDs.`)
  }

  /** Resolve a canonical or raw standard item ID. */
  resolveStandard(input: string, datasetRef?: string): StandardResolution {
    const trimmed = input.trim()
    if (trimmed.length === 0) throw new Error('standard_id must not be empty.')
    const canonical = this.parseCanonical(trimmed)
    if (canonical) {
      if (datasetRef !== undefined && datasetRef.trim().length > 0) {
        const selected = this.resolveDatasetRef(datasetRef)
        if (selected !== canonical.dataset) {
          throw new Error(
            `Standard ID "${trimmed}" belongs to ${canonical.dataset.namespace}, which conflicts with dataset "${datasetRef}".`,
          )
        }
      }
      const standard = canonical.dataset.standardsById.get(canonical.rawId)
      if (standard) return { dataset: canonical.dataset, standard }
      const others = this.datasets
        .filter((item) => item !== canonical.dataset && item.standardsById.has(canonical.rawId))
        .map((item) => this.formatId(item, canonical.rawId))
      let message = `Standard "${trimmed}" was not found in ${canonical.dataset.namespace}.`
      if (others.length > 0) message += ` It exists in other datasets: ${others.join(', ')}.`
      else message += ' Use search_standards to find valid standard IDs.'
      throw new Error(message)
    }

    if (datasetRef !== undefined && datasetRef.trim().length > 0) {
      const dataset = this.resolveDatasetRef(datasetRef)
      const standard = dataset.standardsById.get(trimmed)
      if (standard) return { dataset, standard }
      throw new Error(`Standard "${trimmed}" was not found in ${dataset.namespace}. Use search_standards to find valid standard IDs.`)
    }

    const matches = this.datasets.filter((dataset) => dataset.standardsById.has(trimmed))
    if (matches.length === 1) {
      const dataset = matches[0]!
      return { dataset, standard: dataset.standardsById.get(trimmed)! }
    }
    if (matches.length > 1) {
      const candidates = matches.map((dataset) => this.formatId(dataset, trimmed)).join(', ')
      throw new Error(`Ambiguous standard ID "${trimmed}". Use a canonical ID: ${candidates}.`)
    }
    throw new Error(`Standard "${trimmed}" was not found in any dataset. Use search_standards to find valid standard IDs.`)
  }
}

/** Load all datasets from the data directory; throws loudly on malformed data. */
export function loadDataStore(dataDir: string, options: DataStoreOptions = {}): DataStore {
  return new DataStore(dataDir, options)
}
