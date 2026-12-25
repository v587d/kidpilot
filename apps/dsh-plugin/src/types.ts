/** Storage backend selected through plugin configuration. */
export type StorageBackend = 'json' | 'sqlite'

/** Homework grading session lifecycle. */
export type SessionStatus = 'created' | 'graded' | 'tutoring' | 'completed'

/** Per-question heuristic tutoring phase. */
export type TutorPhase = 'pending' | 'hint_1' | 'hint_2' | 'hint_3' | 'reveal' | 'done'

/** How a question result was produced. */
export type GradingSource = 'deterministic' | 'llm_inferred'

/** Built-in mistake attribution categories. */
export type BuiltinMistakeType = 'careless' | 'calculation' | 'concept' | 'prerequisite_gap' | 'reading'

/**
 * Unified mistake attribution categories: a built-in category code or a short
 * user-defined label (trimmed, at most 10 characters) stored verbatim.
 */
export type MistakeType = BuiltinMistakeType | (string & {})

/** Student outcome for one tutoring turn. */
export type TutorOutcome = 'correct' | 'partial' | 'incorrect' | 'request_reveal'

/** Configuration accepted by the KidPilot DSH plugin. */
export interface KidPilotConfig {
  /** Greeting used by the built-in health-check tool. */
  greeting: string
  /** Local persistence backend. MVP defaults to `json`; `sqlite` is available as an opt-in backend. */
  storageBackend: StorageBackend
  /** Local data directory; defaults to `<DSH_HOME or ~/.dsh>/storages/kidpilot-state`. */
  storageDir?: string
  /** Maximum failed attempts before a question's solution unlocks. */
  maxHintAttempts: number
  /** Default similarity threshold used when no saved preference exists. */
  defaultDedupThreshold: number
  /** Default mastery percentage threshold used when no saved preference exists. */
  defaultMasteryThreshold: number
  /** Default for the pre-import confirmation workflow. */
  defaultConfirmBeforeImport: boolean
  /** Maximum accepted original-image upload size in bytes; defaults to 50 MiB. */
  maxUploadImageBytes: number
  /** Maximum number of images in one bulk intake batch; defaults to 200. */
  maxIntakeImages: number
  /** MCP serverName that provides `ocr_parse_page`; defaults to `kidpilot_ocr`. */
  ocrServerName: string
  /** Directory visible to the OCR MCP allow-list for staged intake images. */
  ocrInputDir?: string
  /** Per-image OCR tool-call timeout in milliseconds; defaults to 360000. */
  ocrTimeoutMs: number
  /** Per-request LLM solution-generation timeout in milliseconds; defaults to 60000. */
  llmTimeoutMs: number
  /** Maximum wall-clock time for one KidPilot AI run in milliseconds; defaults to 900000. */
  aiRunTimeoutMs?: number
  /** Maximum number of concurrently active KidPilot AI runs; defaults to 2. */
  aiMaxConcurrentRuns?: number
  /** Register the bundled `exam-paper-typesetter` skill with DSH's skill registry; defaults to true. */
  examSkillEnabled?: boolean
  /** Register the bundled `variant-designer` skill with DSH's skill registry; defaults to true. */
  variantSkillEnabled?: boolean
}

/** Configuration after defaults and local paths have been resolved. */
export interface ResolvedKidPilotConfig {
  greeting: string
  storageBackend: StorageBackend
  storageDir: string
  maxHintAttempts: number
  defaultDedupThreshold: number
  defaultMasteryThreshold: number
  defaultConfirmBeforeImport: boolean
  maxUploadImageBytes: number
  maxIntakeImages: number
  ocrServerName: string
  ocrInputDir: string
  ocrTimeoutMs: number
  llmTimeoutMs: number
  aiRunTimeoutMs: number
  aiMaxConcurrentRuns: number
  examSkillEnabled: boolean
  variantSkillEnabled: boolean
}

/** A question registered when a homework session is created. */
export interface HomeworkQuestionInput {
  questionKey: string
  stem: string
  studentAnswer: string
  ocrConfidence: number | null
}

/** Persisted grading and tutoring state for one question. */
export interface HomeworkQuestionRecord {
  sessionId: string
  questionKey: string
  order: number
  stem: string
  studentAnswer: string
  ocrConfidence: number | null
  resultRecorded: boolean
  isCorrect: boolean | null
  needsReview: boolean
  gradingSource: GradingSource | null
  mistakeType: MistakeType | null
  topicIds: string[]
  prerequisiteIds: string[]
  standardAnswer: string | null
  fullSolution: string | null
  tutorPhase: TutorPhase
  attemptCount: number
  maxAttempts: number
  gradedAt: string | null
  updatedAt: string
}

/** Persisted metadata for one homework session. */
export interface HomeworkSessionRecord {
  sessionId: string
  title: string | null
  grade: string | number | null
  sourceMeta: Record<string, unknown> | null
  status: SessionStatus
  questionKeys: string[]
  createdAt: string
  updatedAt: string
  completedAt: string | null
}

/** Lightweight event recorded for each tutoring step. */
export interface TutorTurnRecord {
  sessionId: string
  questionKey: string
  outcome: TutorOutcome
  studentReplySummary: string | null
  phaseBefore: TutorPhase
  phaseAfter: TutorPhase
  attemptCount: number
  ts: string
}

/** Complete persisted state for one homework session. */
export interface StoredHomeworkSession {
  session: HomeworkSessionRecord
  questions: HomeworkQuestionRecord[]
  turns: TutorTurnRecord[]
}

/* ============================================================================
 * KidPilot v2: Wrong-notebook, Spaced Repetition & Paper Exam Entities
 * ========================================================================== */

/** Three-state review classification derived strictly from practice records. */
export type ReviewState = 'new' | 'reviewing' | 'mastered'

/** Origin of a recorded practice attempt on a mistake item. */
export type PracticeSource =
  | 'tutor'
  | 'variant'
  | 'exam'
  | 'manual'
  | 'dedup_reerror'

/** Result outcome for one practice attempt. */
export type PracticeResult = 'correct' | 'wrong' | 'unknown'

/** Difficulty level for a mistake item (1 = easiest, 5 = hardest). */
export type DifficultyLevel = 1 | 2 | 3 | 4 | 5

/** Supported question layout types for print whitespace calculation. */
export type PaperQuestionType = 'choice' | 'fill' | 'judge' | 'essay'

/** A wrong-question notebook container (e.g., Math). */
export interface NotebookRecord {
  id: string
  name: string
  stage: string
  subject: string
  createdAt: string
}

/** One knowledge point attached to a variant; `canonicalId` is set when matched to a curriculum MCP topic. */
export interface VariantKnowledgePoint {
  name: string
  /** Canonical curriculum topic ID (`@<author>/<project>:<raw_id>`); omitted for custom points. */
  canonicalId?: string
}

/** Cached variant knowledge points: structured entries, or legacy plain names treated as custom points. */
export type VariantKnowledgePointEntry = VariantKnowledgePoint | string

/** Cached variant practice generated from a mistake item. */
export interface CachedVariant {
  stem: string
  answer: string
  solution?: string
  difficulty?: DifficultyLevel
  /** Prefer curriculum-linked points (`canonicalId`); plain names / entries without `canonicalId` are custom points. */
  knowledgePoints?: VariantKnowledgePointEntry[]
  rationale?: string
  /** AI run that produced this variant; used for idempotent write-back. */
  runId?: string
  createdAt?: string
}

/** Core mistake item record shared across notebook, review, exams, and stats. */
export interface MistakeItemRecord {
  id: string
  /** 6-character unambiguous ID printed on paper exams for round-trip tracking. */
  shortId: string
  notebookId: string
  stem: string
  answer: string | null
  solution: string | null
  wrongAnswer: string | null
  /** Primary (first selected) mistake category kept for legacy consumers; mirrors `mistakeTypes[0]`. */
  mistakeType: MistakeType | null
  /** All selected mistake categories (multi-select). Optional on records saved before multi-select existed. */
  mistakeTypes?: MistakeType[]
  /** Subject label such as 数学 or 英语. Optional on records saved before subject selection existed. */
  subject?: string
  difficulty: DifficultyLevel
  paperTier: string
  gradeTerm: string
  topicTags: string[]
  canonicalTopicIds: string[]
  /** Custom knowledge points that do not exist in the curriculum datasets. Optional on older records. */
  customKnowledgePoints?: string[]
  prerequisiteIds: string[]
  gradingSource: GradingSource | null
  /** Relative filename inside the managed uploads directory; never raw Base64. */
  originalImageRef: string | null
  sourceSessionId: string | null
  masteryProb: number | null
  masterySource: 'ai' | 'rule' | null
  masteryNote: string | null
  /** Current spaced-repetition round (0 = unreviewed, 1..6 = Ebbinghaus rounds). */
  reviewRound: number
  /** ISO timestamp when next review is due; null when graduated or unscheduled. */
  nextReviewAt: string | null
  cachedVariant: CachedVariant | null
  /** All variants linked to this mistake, newest first; `cachedVariant` mirrors the newest entry. Optional on older records. */
  variants?: CachedVariant[]
  createdAt: string
  updatedAt: string
}

/** One practice, variant, exam, or duplicate-error event linked to a mistake item. */
export interface PracticeRecord {
  id: string
  mistakeId: string
  source: PracticeSource
  result: PracticeResult
  variantStem: string | null
  variantAnswer: string | null
  gradingSource: GradingSource | null
  examId: string | null
  note: string | null
  /** Wrong answer captured for this attempt, e.g. a duplicate import with a different wrong answer. */
  wrongAnswer?: string | null
  ts: string
}

/** A single question entry inside a paper exam record. */
export interface PaperExamItem {
  mistakeId: string
  shortId: string
  order: number
  stem: string
  answer: string | null
  solution: string | null
  questionType: PaperQuestionType
  attempts: Array<{ ts: string; result: PracticeResult }>
  /** Question origin; omitted on records saved before variants could join exams (treated as `mistake`). */
  kind?: 'mistake' | 'variant'
  /** AI run that generated the variant when `kind` is `variant`. */
  sourceRunId?: string
}

/** Paper exam lifecycle record used for result backfill. */
export interface PaperExamRecord {
  id: string
  title: string
  status: 'generated' | 'completed'
  items: PaperExamItem[]
  createdAt: string
  completedAt: string | null
}

/** User-configurable family workflow preferences. */
export interface UserPreferences {
  confirmBeforeImport: boolean
  /** Similarity threshold in range [0.5, 1.0]. Defaults to 0.9. */
  dedupThreshold: number
  /** Mastery threshold percentage in range [30, 95]. Defaults to 50. */
  masteryThreshold: number
  enableSvgAnimation: boolean
  enableGeoGebra: boolean
  paperTierLabels: string[]
}

/** Versioned, JSON-serialisable backup of all locally persisted KidPilot data. */
export interface KidPilotBackup {
  schemaVersion: 2
  exportedAt: string
  notebooks: NotebookRecord[]
  mistakes: MistakeItemRecord[]
  practices: PracticeRecord[]
  exams: PaperExamRecord[]
  preferences: UserPreferences
  sessions: StoredHomeworkSession[]
}

/** Counts returned after importing a validated backup. */
export interface BackupImportSummary {
  imported: true
  schemaVersion: 2
  counts: {
    notebooks: number
    mistakes: number
    practices: number
    exams: number
    sessions: number
  }
}
