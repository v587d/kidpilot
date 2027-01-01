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
  /** Default maximum wall-clock time for one KidPilot AI run in milliseconds; defaults to 3600000 (1 hour; 0 disables). */
  aiRunTimeoutMs?: number
  /** Maximum number of concurrently active KidPilot AI runs; defaults to 2. */
  aiMaxConcurrentRuns?: number
  /** Register the bundled `exam-paper-typesetter` skill with DSH's skill registry; defaults to true. */
  examSkillEnabled?: boolean
  /** Register the bundled `variant-designer` skill with DSH's skill registry; defaults to true. */
  variantSkillEnabled?: boolean
  /** Per-turn wall-clock timeout for conversation AI runs in milliseconds; defaults to 180000. */
  aiTurnTimeoutMs?: number
  /** Idle TTL for pooled conversation agent handles in milliseconds; defaults to 1800000. */
  aiSessionIdleTtlMs?: number
  /** Register the bundled `socratic-tutor` skill with DSH's skill registry; defaults to true. */
  tutorSkillEnabled?: boolean
  /** Enable the lightweight decision-model client used for intake topic linking; defaults to true. */
  decisionModelEnabled?: boolean
  /** System One base URL; defaults to `https://opencode.ai/inference/go/systemone/v1`. */
  decisionModelBaseUrl?: string
  /** Decision model id sent to System One; defaults to `gemini-decision-2`. */
  decisionModelName?: string
  /** Credential reference resolved through DSH credentials; defaults to `OPENCODE_GO_API_KEY`. */
  decisionCredentialRef?: string
  /** Per-call decision-model timeout in milliseconds; defaults to 15000. */
  decisionTimeoutMs?: number
  /** Minimum choice confidence for auto-linking a mistake topic; defaults to 0.5. */
  decisionTopicMinConfidence?: number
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
  aiTurnTimeoutMs: number
  aiSessionIdleTtlMs: number
  tutorSkillEnabled: boolean
  decisionModelEnabled: boolean
  decisionModelBaseUrl: string
  decisionModelName: string
  decisionCredentialRef: string
  decisionTimeoutMs: number
  decisionTopicMinConfidence: number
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
  /** AI turn token for idempotent multi-turn tutoring commits. */
  turnToken?: string
  /** How this tutor turn was triggered. */
  action?: 'start' | 'message' | 'hint' | 'reveal'
  /** Teacher reply text of this turn (empty/absent on legacy non-AI records). */
  tutorReply?: string | null
  /** Reply source: model-generated or deterministic safe-hint fallback. */
  source?: 'ai' | 'fallback'
  /** True when the anti-spoiler guard replaced a leaking model reply. */
  guardApplied?: boolean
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
  /** Memory-model state (stability in days + difficulty 1..10); absent on legacy records. */
  memory?: ReviewMemoryState
  cachedVariant: CachedVariant | null
  /** Human-readable origin label, e.g. 阶段复习. Optional. */
  source?: string
  /** Structured stage-review origin (plan/material) for auto-collected mistakes. Optional. */
  origin?: { kind: 'stage-review'; planId: string; planItemId?: string; materialId?: string }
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

/** Memory-model state for one mistake: stability in days and item difficulty (1..10). */
export interface ReviewMemoryState {
  /** Days until recall probability drops to the target (0.9 by default). */
  stability: number
  /** Item difficulty, 1 (easy) to 10 (hard). */
  difficulty: number
  /** ISO timestamp of the last graded practice that updated the memory state. */
  lastReviewedAt: string | null
}

/** Who runs a review item by default: infer from grade, or parent override. */
export type ReviewAutonomy = 'auto' | 'together' | 'solo'
/** Priority tier of one stage-review task. */
export type ReviewPlanTier = 'focus' | 'core' | 'bonus'
/** Task kind of one stage-review task. */
export type PlanTaskKind = 'diagnose' | 'practice' | 'mistake-fix' | 'check'
/** Who performs a stage-review task. */
export type ReviewPlanMode = 'together' | 'solo'
/** Lifecycle of one stage-review task. */
export type ReviewPlanItemState = 'pending' | 'done' | 'skipped'
/** Derived knowledge-point state from answer evidence. */
export type TopicState = 'not_started' | 'learning' | 'consolidating' | 'mastered'
/** Material category; sources are intentionally not distinguished. */
export type ReviewMaterialKind = 'supplement' | 'handout' | 'exam' | 'worksheet' | 'notes' | 'other'

/** One knowledge point learning topic inside a term unit snapshot. */
export interface TermTopic {
  id: string
  name: string
  hasDiagnostic?: boolean
  questionCount?: number
  caveat?: string | null
}

/** One textbook unit inside a term progress snapshot. */
export interface TermUnit {
  chapterId: string
  title: string
  order: number
  pageCount?: number
  questionCount?: number
  dataNote?: string | null
  /** 1 or 2; `null` means excluded from review. */
  stage: 1 | 2 | null
  topics: TermTopic[]
}

/** Manually configured term progress for one subject. */
export interface TermProgress {
  id: string
  subject: string
  gradeTerm: string
  grade: number | string
  term: 1 | 2
  dates: { start: string; midterm: string | null; end: string }
  textbook?: {
    dataset?: string
    textbookId: string
    title?: string
    publisher?: string
    edition?: string
    volumeLabel?: string
  } | null
  units: TermUnit[]
  status: 'active' | 'archived'
  createdAt: string
  updatedAt: string
}

/** Answer/explanation snapshot stored with a plan question reference. */
export interface ReviewQuestionSnapshot {
  stem: string
  choices?: Array<{ key: string; text: string }>
  answer: string | null
  solution: string | null
  accept?: string[]
  type?: string
  knowledgePointIds: string[]
  required?: boolean
}

/** One whitelisted question reference inside a plan context or item. */
export interface QuestionRef extends ReviewQuestionSnapshot {
  refKind: 'material' | 'bank' | 'mistake'
  materialId?: string
  materialQuestionId?: string
  questionId?: string
  mistakeId?: string
  /** Material category label, used only for display. */
  materialKind?: ReviewMaterialKind
  materialTitle?: string
}

/** One task inside a sprint. */
export interface PlanItem {
  id: string
  topicId: string
  topicName: string
  taskKind: PlanTaskKind
  questions: QuestionRef[]
  tier: ReviewPlanTier
  mode: ReviewPlanMode
  reason: string
  reasonCodes: string[]
  estMinutes: number
  state: ReviewPlanItemState
  result: 'correct' | 'partial' | 'wrong' | null
  attemptId?: string
  skippedOnce?: boolean
}

/** One local calendar day's planned tasks. */
export interface ReviewSprint {
  date: string
  items: PlanItem[]
}

/** One material question in the immutable plan context snapshot. */
export interface PlanContextQuestion extends QuestionRef {
  refKind: 'material'
  materialId: string
  materialQuestionId: string
}

/** One material snapshot in the immutable plan context. */
export interface PlanContextMaterial {
  materialId: string
  version: number
  title: string
  kind: ReviewMaterialKind
  summary: string | null
  required: boolean
  note: string | null
  questions: PlanContextQuestion[]
  knowledgePoints: Array<{ name: string; canonicalId?: string }>
}

/** One mistake snapshot in the immutable plan context. */
export interface PlanContextMistake {
  mistakeId: string
  shortId: string
  topicId: string
  stem: string
  wrongAnswer: string | null
  answer: string | null
  solution: string | null
  knowledgePointNames: string[]
}

/** One in-range topic snapshot stored on a plan context. */
export interface PlanContextTopic {
  id: string
  name: string
  order: number
  unitId?: string
}

/** Immutable plan context snapshot (materials, mistakes, topics, bank candidates). */
export interface PlanContext {
  materials: PlanContextMaterial[]
  mistakes: PlanContextMistake[]
  topics: PlanContextTopic[]
  bankQuestions: QuestionRef[]
  syncedAt: string
}

/** Phase label over a date range. */
export interface ReviewPlanPhase {
  name: string
  startDate: string
  endDate: string
}

/** First-class stage-review plan. */
export interface ReviewPlan {
  id: string
  title: string
  kind: 'midterm' | 'final' | 'custom'
  subject: string
  gradeTerm: string
  range: { unitIds: string[]; topicIds: string[] }
  startDate: string
  endDate: string
  dailyMinutes: number
  dailyTasks: number
  skipWeekdays: number[]
  status: 'generating' | 'active' | 'completed' | 'archived'
  /** Paused plans keep data but are excluded from today's plan. */
  paused?: boolean
  source?: 'ai' | 'rule'
  context: PlanContext
  phases?: ReviewPlanPhase[]
  sprints: ReviewSprint[]
  revision: number
  aiRunId?: string | null
  replanRunId?: string | null
  generatedAt?: string | null
  replannedAt?: string | null
  replanCount: number
  replanDate?: string | null
  autoReplanDate?: string | null
  autoReplanNotice?: boolean
  createdAt: string
  updatedAt: string
}

/** One answer-evidence record. */
export interface ReviewAttempt {
  id: string
  planId: string
  planItemId: string
  topicId: string
  questionKey?: string
  refKind: 'material' | 'bank' | 'mistake'
  questionId?: string
  materialId?: string
  materialQuestionId?: string
  mistakeId?: string
  result: 'correct' | 'partial' | 'wrong'
  wrongAnswer?: string | null
  source: 'material' | 'bank' | 'mistake' | 'manual'
  practiceId?: string | null
  ts: string
}

/** Stored review-module interaction used by the execution heatmap. */
export type ReviewActivityKind = 'login' | 'task_start' | 'print'

/** One review-module execution event persisted for heatmap statistics. */
export interface ReviewActivity {
  id: string
  kind: ReviewActivityKind
  /** Server timestamp in ISO-8601 form. */
  ts: string
  /** Server-local calendar day (`YYYY-MM-DD`) used for daily deduplication. */
  date: string
  /** Role active when the event was recorded. */
  role?: 'parent' | 'student'
  planId?: string
  planItemId?: string
  /** Number of questions included in a print run. */
  questionCount?: number
}

/** Parent manual override marking a knowledge point as mastered. */
export interface TopicOverride {
  topicId: string
  topicName?: string
  source: 'parent'
  createdAt: string
}

/** One parsed question extracted from a material. */
export interface MaterialQuestion {
  id: string
  stem: string
  choices?: Array<{ key: string; text: string }>
  answer?: string | null
  solution?: string | null
  accept?: string[]
  type?: string
  knowledgePoints: Array<{ name: string; canonicalId?: string }>
  required: boolean
}

/** One parsed/edited version of a review material. */
export interface ReviewMaterialParse {
  version: number
  text: string
  title: string
  kind: ReviewMaterialKind
  summary: string | null
  knowledgePoints: Array<{ name: string; canonicalId?: string }>
  questions: MaterialQuestion[]
  parseRunId: string | null
  status: 'pending' | 'parsing' | 'parsed' | 'failed'
  parsedAt: string | null
  error?: string | null
}

/** User-uploaded or pasted review material. */
export interface ReviewMaterial {
  id: string
  title: string
  kind: ReviewMaterialKind
  subject: string
  gradeTerm: string
  text: string
  imageRefs: string[]
  required: boolean
  note: string | null
  parsed: ReviewMaterialParse | null
  createdAt: string
  updatedAt: string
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
  /** Maximum wall-clock time for one one-shot AI run in milliseconds; defaults to 3600000 (1 hour; 0 disables). */
  aiRunTimeoutMs: number
  /** Decision model id used for intake-time knowledge-point auto-linking; defaults to `gemini-decision-2`. */
  decisionModelName: string
  /** Minimum choice confidence in [0,1] required to auto-link a mistake knowledge point; defaults to 0.5. */
  decisionTopicMinConfidence: number
  /** Max required items in today's review plan (1..6). Defaults to 3. */
  reviewPlanSize: number
  /** Max estimated minutes for today's review plan (5..30). Defaults to 10. */
  reviewPlanMinutes: number
  /** Default review mode; `auto` uses grade band (grades 1-2 = together, 3+ = solo). */
  reviewAutonomy: ReviewAutonomy
  /** Subjects paused from today's plan (optional; absent on older backups). */
  reviewPausedSubjects?: string[]
  /** Last grade term chosen in the review start card; empty means not chosen yet. */
  reviewGradeTerm?: string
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
  /** Optional stage-review collections; absent in older backups. */
  termProgresses?: TermProgress[]
  reviewPlans?: ReviewPlan[]
  reviewMaterials?: ReviewMaterial[]
  reviewAttempts?: ReviewAttempt[]
  /** Optional review activity events for the execution heatmap; absent in older backups. */
  reviewActivities?: ReviewActivity[]
  topicOverrides?: TopicOverride[]
  /** Legacy field accepted read-only and ignored on import. */
  reviewPlan?: unknown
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
