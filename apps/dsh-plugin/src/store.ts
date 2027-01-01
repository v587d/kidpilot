import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { isCanonicalId } from './canonical.js'
import { DEFAULT_AI_RUN_TIMEOUT_MS, MAX_AI_RUN_TIMEOUT_MS } from './config.js'
import { DEFAULT_DECISION_MODEL_NAME, DEFAULT_DECISION_TOPIC_MIN_CONFIDENCE } from './decision-model.js'
import { migratePaperTierLabel } from './dedup.js'
import {
  REVIEW_PLAN_MINUTES_MAX,
  REVIEW_PLAN_MINUTES_MIN,
  REVIEW_PLAN_SIZE_MAX,
  REVIEW_PLAN_SIZE_MIN,
} from './review-plan.js'
import { normalizeMistakeTypeEntry } from './state-machine.js'
import {
  KIDPILOT_INVALID_INPUT,
  KIDPILOT_STORAGE_ERROR,
  kidpilotError,
} from './errors.js'
import type {
  BackupImportSummary,
  HomeworkQuestionRecord,
  HomeworkSessionRecord,
  KidPilotBackup,
  MistakeItemRecord,
  NotebookRecord,
  PaperExamRecord,
  PracticeRecord,
  ReviewActivity,
  ReviewAttempt,
  ReviewMaterial,
  ReviewPlan,
  StorageBackend,
  StoredHomeworkSession,
  TermProgress,
  TopicOverride,
  TutorTurnRecord,
  UserPreferences,
} from './types.js'

/** Default family workflow preferences used before anything is saved. */
export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  confirmBeforeImport: true,
  dedupThreshold: 0.9,
  masteryThreshold: 50,
  enableSvgAnimation: false,
  enableGeoGebra: false,
  paperTierLabels: ['基础', '提高', '其他'],
  aiRunTimeoutMs: DEFAULT_AI_RUN_TIMEOUT_MS,
  decisionModelName: DEFAULT_DECISION_MODEL_NAME,
  decisionTopicMinConfidence: DEFAULT_DECISION_TOPIC_MIN_CONFIDENCE,
  reviewPlanSize: 3,
  reviewPlanMinutes: 10,
  reviewAutonomy: 'auto',
  reviewPausedSubjects: [],
  reviewGradeTerm: '',
}

const DEFAULT_NOTEBOOK: NotebookRecord = {
  id: 'nb_default_math',
  name: '数学',
  stage: '上海五四制',
  subject: 'math',
  createdAt: '2026-01-01T00:00:00.000Z',
}

/** Persistence contract used by the orchestration layer. */
export interface HomeworkStore {
  /** Read one session with its questions and tutoring turns, or undefined when absent. */
  readSession(sessionId: string): StoredHomeworkSession | undefined
  /** Persist one complete session; repeated writes with the same session are idempotent. */
  writeSession(data: StoredHomeworkSession): void
  /** List every persisted session. */
  listSessions(): StoredHomeworkSession[]

  /** List mistake notebooks, creating the default notebook on first use. */
  listNotebooks(): NotebookRecord[]
  /** Find one notebook by ID. */
  getNotebook(id: string): NotebookRecord | undefined
  /** Create a notebook container. */
  createNotebook(input: Omit<NotebookRecord, 'id' | 'createdAt'> & { id?: string; createdAt?: string }): NotebookRecord
  /** Delete an empty non-default notebook. */
  deleteNotebook(id: string): boolean

  /** List all mistake items. */
  listMistakes(): MistakeItemRecord[]
  /** Find a mistake by stable ID. */
  getMistake(id: string): MistakeItemRecord | undefined
  /** Find a mistake by its six-character printed short ID. */
  getMistakeByShortId(shortId: string): MistakeItemRecord | undefined
  /** Insert a new mistake item, rejecting ID/short-ID collisions. */
  createMistake(item: MistakeItemRecord): MistakeItemRecord
  /** Insert or replace a mistake item by ID. */
  upsertMistake(item: MistakeItemRecord): MistakeItemRecord
  /** Alias for `upsertMistake`. */
  saveMistake(item: MistakeItemRecord): MistakeItemRecord
  /** Patch a mistake item, preserving identity and creation time. */
  updateMistake(id: string, patch: Partial<MistakeItemRecord>): MistakeItemRecord | undefined
  /** Delete a mistake and its linked practice history. */
  deleteMistake(id: string): boolean

  /** List practice records, optionally scoped to one mistake, oldest first. */
  listPractices(mistakeId?: string): PracticeRecord[]
  /** Find one practice record by ID. */
  getPractice(id: string): PracticeRecord | undefined
  /** Append one practice record. */
  addPractice(record: PracticeRecord): PracticeRecord
  /** Alias for `addPractice`. */
  createPractice(record: PracticeRecord): PracticeRecord
  /** Alias for `addPractice`. */
  savePractice(record: PracticeRecord): PracticeRecord
  /** Alias for `listPractices`. */
  listPracticeRecords(mistakeId?: string): PracticeRecord[]
  /** Delete all practice records linked to one mistake. */
  deletePracticesForMistake(mistakeId: string): number

  /** List paper exams in insertion order. */
  listExams(): PaperExamRecord[]
  /** Find one paper exam by ID. */
  getExam(id: string): PaperExamRecord | undefined
  /** Persist a new paper exam. */
  createExam(exam: PaperExamRecord): PaperExamRecord
  /** Alias for `createExam`. */
  saveExam(exam: PaperExamRecord): PaperExamRecord
  /** Patch a paper exam. */
  updateExam(id: string, patch: Partial<PaperExamRecord>): PaperExamRecord | undefined
  /** Delete one paper exam. */
  deleteExam(id: string): boolean

  /** Read preferences, seeding defaults on first access. */
  getPreferences(): UserPreferences
  /** Merge and persist preference changes. */
  savePreferences(patch: Partial<UserPreferences>): UserPreferences
  /** Alias for `savePreferences`. */
  updatePreferences(patch: Partial<UserPreferences>): UserPreferences

  /** List manual term progresses. */
  listTermProgresses(): TermProgress[]
  /** Find one term progress by ID. */
  getTermProgress(id: string): TermProgress | undefined
  /** Insert or replace one term progress. */
  saveTermProgress(progress: TermProgress): TermProgress
  /** Delete one term progress and its derived plans' link is untouched. */
  deleteTermProgress(id: string): boolean

  /** List first-class stage-review plans. */
  listReviewPlans(): ReviewPlan[]
  /** Find one review plan by ID. */
  getReviewPlan(id: string): ReviewPlan | undefined
  /** Insert or replace one review plan. */
  saveReviewPlan(plan: ReviewPlan): ReviewPlan
  /** Delete one review plan (materials and evidence remain). */
  deleteReviewPlan(id: string): boolean

  /** List review materials. */
  listReviewMaterials(): ReviewMaterial[]
  /** Find one review material by ID. */
  getReviewMaterial(id: string): ReviewMaterial | undefined
  /** Insert or replace one review material. */
  saveReviewMaterial(material: ReviewMaterial): ReviewMaterial
  /** Delete one review material. */
  deleteReviewMaterial(id: string): boolean

  /** List answer evidence, optionally for one plan. */
  listReviewAttempts(planId?: string): ReviewAttempt[]
  /** Append one answer-evidence record (idempotent by ID). */
  addReviewAttempt(attempt: ReviewAttempt): ReviewAttempt

  /** List persisted review-module execution events. */
  listReviewActivities(): ReviewActivity[]
  /** Append one review-module execution event (idempotent by ID). */
  addReviewActivity(activity: ReviewActivity): ReviewActivity

  /** List parent topic overrides. */
  listTopicOverrides(): TopicOverride[]
  /** Insert or replace (by topicId) one parent override. */
  saveTopicOverride(override: TopicOverride): TopicOverride
  /** Delete one parent override by topic ID. */
  deleteTopicOverride(topicId: string): boolean

  /** Export a complete versioned JSON backup. */
  exportBackup(now?: Date): KidPilotBackup
  /** Validate and atomically replace local data from a versioned backup. */
  importBackup(payload: unknown): BackupImportSummary

  /** Release any underlying resources. */
  close(): void
}

interface PersistedState {
  version: 1
  homework_sessions: HomeworkSessionRecord[]
  homework_questions: HomeworkQuestionRecord[]
  tutor_turns: TutorTurnRecord[]
}

function emptyState(): PersistedState {
  return {
    version: 1,
    homework_sessions: [],
    homework_questions: [],
    tutor_turns: [],
  }
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalidInput(message: string): never {
  throw kidpilotError(KIDPILOT_INVALID_INPUT, message)
}

function assertKeys(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  const allowedSet = new Set(allowed)
  for (const key of Object.keys(value)) {
    if (!allowedSet.has(key)) invalidInput(`${label} contains unknown field "${key}".`)
  }
}

function assertString(value: unknown, label: string): asserts value is string {
  if (typeof value !== 'string') invalidInput(`${label} must be a string.`)
}

function assertStringOrNull(value: unknown, label: string): asserts value is string | null {
  if (value !== null && typeof value !== 'string') invalidInput(`${label} must be a string or null.`)
}

function assertBoolean(value: unknown, label: string): asserts value is boolean {
  if (typeof value !== 'boolean') invalidInput(`${label} must be a boolean.`)
}

function assertArray(value: unknown, label: string): asserts value is unknown[] {
  if (!Array.isArray(value)) invalidInput(`${label} must be an array.`)
}

const PREFERENCE_KEYS = [
  'confirmBeforeImport',
  /** Deprecated: answers are always visible to both roles now; accepted from older backups and ignored. */
  'studentCollapseAnswers',
  'dedupThreshold',
  'masteryThreshold',
  'enableSvgAnimation',
  'enableGeoGebra',
  'paperTierLabels',
  'aiRunTimeoutMs',
  'decisionModelName',
  'decisionTopicMinConfidence',
  'reviewPlanSize',
  'reviewPlanMinutes',
  'reviewAutonomy',
  'reviewPausedSubjects',
  'reviewGradeTerm',
  /** Legacy preference accepted from older backups/clients and ignored. */
  'reviewScheduler',
] as const

/**
 * Merge a partial preference patch over defaults and validate every field.
 * @param patch - values to merge; unknown fields are rejected.
 * @param defaults - fallback values for omitted fields.
 * @returns a fresh validated preferences object.
 */
export function normalizeUserPreferences(
  patch: Partial<UserPreferences> | undefined,
  defaults: UserPreferences = DEFAULT_USER_PREFERENCES,
): UserPreferences {
  if (patch !== undefined) {
    if (!isRecord(patch)) invalidInput('preferences must be an object.')
    assertKeys(patch, PREFERENCE_KEYS, 'preferences')
  }
  const source = patch ?? {}
  const result: UserPreferences = {
    confirmBeforeImport: source.confirmBeforeImport ?? defaults.confirmBeforeImport,
    dedupThreshold: source.dedupThreshold ?? defaults.dedupThreshold,
    masteryThreshold: source.masteryThreshold ?? defaults.masteryThreshold,
    enableSvgAnimation: source.enableSvgAnimation ?? defaults.enableSvgAnimation,
    enableGeoGebra: source.enableGeoGebra ?? defaults.enableGeoGebra,
    paperTierLabels: [...(source.paperTierLabels ?? defaults.paperTierLabels)],
    aiRunTimeoutMs: source.aiRunTimeoutMs ?? defaults.aiRunTimeoutMs,
    decisionModelName: source.decisionModelName ?? defaults.decisionModelName,
    decisionTopicMinConfidence: source.decisionTopicMinConfidence ?? defaults.decisionTopicMinConfidence,
    reviewPlanSize: source.reviewPlanSize ?? defaults.reviewPlanSize,
    reviewPlanMinutes: source.reviewPlanMinutes ?? defaults.reviewPlanMinutes,
    reviewAutonomy: source.reviewAutonomy ?? defaults.reviewAutonomy,
    reviewPausedSubjects: [...(source.reviewPausedSubjects ?? defaults.reviewPausedSubjects ?? [])],
    reviewGradeTerm: source.reviewGradeTerm ?? defaults.reviewGradeTerm ?? '',
  }
  assertBoolean(result.confirmBeforeImport, 'confirmBeforeImport')
  assertBoolean(result.enableSvgAnimation, 'enableSvgAnimation')
  assertBoolean(result.enableGeoGebra, 'enableGeoGebra')
  if (
    typeof result.dedupThreshold !== 'number'
    || !Number.isFinite(result.dedupThreshold)
    || result.dedupThreshold < 0.5
    || result.dedupThreshold > 1
  ) {
    invalidInput('dedupThreshold must be between 0.5 and 1.')
  }
  if (
    typeof result.masteryThreshold !== 'number'
    || !Number.isFinite(result.masteryThreshold)
    || result.masteryThreshold < 30
    || result.masteryThreshold > 95
  ) {
    invalidInput('masteryThreshold must be between 30 and 95.')
  }
  if (
    !Number.isSafeInteger(result.aiRunTimeoutMs)
    || result.aiRunTimeoutMs < 0
    || result.aiRunTimeoutMs > MAX_AI_RUN_TIMEOUT_MS
  ) {
    invalidInput(`aiRunTimeoutMs must be an integer from 0 to ${MAX_AI_RUN_TIMEOUT_MS} (0 disables the timeout).`)
  }
  if (typeof result.decisionModelName !== 'string' || !result.decisionModelName.trim() || result.decisionModelName.length > 120) {
    invalidInput('decisionModelName must be a non-empty string of at most 120 characters.')
  }
  result.decisionModelName = result.decisionModelName.trim()
  if (
    typeof result.decisionTopicMinConfidence !== 'number'
    || !Number.isFinite(result.decisionTopicMinConfidence)
    || result.decisionTopicMinConfidence < 0
    || result.decisionTopicMinConfidence > 1
  ) {
    invalidInput('decisionTopicMinConfidence must be a number from 0 to 1.')
  }
  if (
    !Number.isInteger(result.reviewPlanSize)
    || result.reviewPlanSize < REVIEW_PLAN_SIZE_MIN
    || result.reviewPlanSize > REVIEW_PLAN_SIZE_MAX
  ) {
    invalidInput(`reviewPlanSize must be an integer from ${REVIEW_PLAN_SIZE_MIN} to ${REVIEW_PLAN_SIZE_MAX}.`)
  }
  if (
    !Number.isInteger(result.reviewPlanMinutes)
    || result.reviewPlanMinutes < REVIEW_PLAN_MINUTES_MIN
    || result.reviewPlanMinutes > REVIEW_PLAN_MINUTES_MAX
  ) {
    invalidInput(`reviewPlanMinutes must be an integer from ${REVIEW_PLAN_MINUTES_MIN} to ${REVIEW_PLAN_MINUTES_MAX}.`)
  }
  if (result.reviewAutonomy !== 'auto' && result.reviewAutonomy !== 'together' && result.reviewAutonomy !== 'solo') {
    invalidInput('reviewAutonomy must be auto, together, or solo.')
  }
  if (!Array.isArray(result.reviewPausedSubjects)
    || result.reviewPausedSubjects.length > 30
    || result.reviewPausedSubjects.some((subject) => typeof subject !== 'string' || subject.trim().length === 0 || subject.length > 40)) {
    invalidInput('reviewPausedSubjects must be an array of short subject names.')
  }
  result.reviewPausedSubjects = [...new Set(result.reviewPausedSubjects.map((subject) => subject.trim()))]
  if (typeof result.reviewGradeTerm !== 'string' || result.reviewGradeTerm.length > 20) {
    invalidInput('reviewGradeTerm must be a short string.')
  }
  result.reviewGradeTerm = result.reviewGradeTerm.trim()
  if (
    !Array.isArray(result.paperTierLabels)
    || result.paperTierLabels.length === 0
    || result.paperTierLabels.length > 10
    || result.paperTierLabels.some((label) => typeof label !== 'string' || label.trim().length === 0 || label.length > 30)
  ) {
    invalidInput('paperTierLabels must be a non-empty array of short label strings.')
  }
  result.paperTierLabels = [...new Set(result.paperTierLabels.map((label) => migratePaperTierLabel(label.trim())))]
  return result
}

const BACKUP_KEYS = [
  'schemaVersion',
  'exportedAt',
  'notebooks',
  'mistakes',
  'practices',
  'exams',
  'preferences',
  'sessions',
  /** Legacy review-plan snapshot accepted read-only and ignored. */
  'reviewPlan',
  'termProgresses',
  'reviewPlans',
  'reviewMaterials',
  'reviewAttempts',
  'reviewActivities',
  'topicOverrides',
] as const

const NOTEBOOK_KEYS = ['id', 'name', 'stage', 'subject', 'createdAt'] as const
const MISTAKE_KEYS = [
  'id', 'shortId', 'notebookId', 'stem', 'answer', 'solution', 'wrongAnswer', 'mistakeType',
  'mistakeTypes', 'subject',
  'difficulty', 'paperTier', 'gradeTerm', 'topicTags', 'canonicalTopicIds', 'customKnowledgePoints', 'prerequisiteIds',
  'gradingSource', 'originalImageRef', 'sourceSessionId', 'masteryProb', 'masterySource',
  'masteryNote', 'reviewRound', 'nextReviewAt', 'memory', 'cachedVariant', 'variants', 'source', 'origin', 'createdAt', 'updatedAt',
] as const
const PRACTICE_KEYS = [
  'id', 'mistakeId', 'source', 'result', 'variantStem', 'variantAnswer', 'gradingSource',
  'examId', 'note', 'wrongAnswer', 'ts',
] as const
const EXAM_KEYS = ['id', 'title', 'status', 'items', 'createdAt', 'completedAt'] as const
const EXAM_ITEM_KEYS = [
  'mistakeId', 'shortId', 'order', 'stem', 'answer', 'solution', 'questionType', 'attempts', 'kind', 'sourceRunId',
] as const

function validateVariantEntry(value: unknown, label: string): void {
  if (!isRecord(value)) invalidInput(`${label} must be an object.`)
  assertString(value.stem, `${label}.stem`)
  assertString(value.answer, `${label}.answer`)
  if (value.solution !== undefined) assertString(value.solution, `${label}.solution`)
  if (value.difficulty !== undefined) {
    if (!Number.isInteger(value.difficulty) || (value.difficulty as number) < 1 || (value.difficulty as number) > 5) {
      invalidInput(`${label}.difficulty must be an integer from 1 to 5.`)
    }
  }
  if (value.knowledgePoints !== undefined) {
    assertArray(value.knowledgePoints, `${label}.knowledgePoints`)
    for (const [pointIndex, point] of (value.knowledgePoints as unknown[]).entries()) {
      if (typeof point === 'string') {
        assertString(point, `${label}.knowledgePoints[${pointIndex}]`)
        continue
      }
      if (!isRecord(point)) invalidInput(`${label}.knowledgePoints[${pointIndex}] must be a string or a knowledge point object.`)
      assertKeys(point, ['name', 'canonicalId'], `${label}.knowledgePoints[${pointIndex}]`)
      assertString(point.name, `${label}.knowledgePoints[${pointIndex}].name`)
      if (point.canonicalId !== undefined) {
        if (!isCanonicalId(point.canonicalId)) {
          invalidInput(`${label}.knowledgePoints[${pointIndex}].canonicalId must be a canonical curriculum ID.`)
        }
      }
    }
  }
  if (value.rationale !== undefined) assertString(value.rationale, `${label}.rationale`)
  if (value.runId !== undefined) assertString(value.runId, `${label}.runId`)
  if (value.createdAt !== undefined) assertString(value.createdAt, `${label}.createdAt`)
}

function validateBackupArray(
  value: unknown,
  label: string,
  allowedKeys: readonly string[],
  requiredStrings: readonly string[],
): Record<string, unknown>[] {
  assertArray(value, label)
  return value.map((entry, index) => {
    if (!isRecord(entry)) invalidInput(`${label}[${index}] must be an object.`)
    assertKeys(entry, allowedKeys, `${label}[${index}]`)
    for (const key of requiredStrings) assertString(entry[key], `${label}[${index}].${key}`)
    return entry
  })
}

function validateMemoryField(value: unknown, label: string): void {
  if (!isRecord(value)) invalidInput(`${label} must be an object.`)
  assertKeys(value, ['stability', 'difficulty', 'lastReviewedAt'], label)
  if (typeof value.stability !== 'number' || !Number.isFinite(value.stability) || value.stability <= 0) {
    invalidInput(`${label}.stability must be a positive number.`)
  }
  if (typeof value.difficulty !== 'number' || !Number.isFinite(value.difficulty) || value.difficulty < 1 || value.difficulty > 10) {
    invalidInput(`${label}.difficulty must be between 1 and 10.`)
  }
  if (value.lastReviewedAt !== null && typeof value.lastReviewedAt !== 'string') {
    invalidInput(`${label}.lastReviewedAt must be a string or null.`)
  }
}

function validateBackupCollection<T>(value: unknown, label: string, idKey = 'id'): T[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) invalidInput(`${label} must be an array.`)
  for (const [index, entry] of value.entries()) {
    if (!isRecord(entry)) invalidInput(`${label}[${index}] must be an object.`)
    assertString(entry[idKey], `${label}[${index}].${idKey}`)
    if (entry.id !== undefined) assertString(entry.id, `${label}[${index}].id`)
  }
  return value as T[]
}

/**
 * Validate an untrusted backup payload before replacing local state.
 * @param payload - parsed JSON value.
 * @returns the typed backup after schema and unknown-field checks.
 */
export function validateBackupPayload(payload: unknown): KidPilotBackup {
  if (!isRecord(payload)) invalidInput('backup must be a JSON object.')
  assertKeys(payload, BACKUP_KEYS, 'backup')
  if (payload.schemaVersion !== 2) invalidInput('backup schemaVersion must be 2.')
  assertString(payload.exportedAt, 'backup.exportedAt')

  const notebooks = validateBackupArray(payload.notebooks, 'notebooks', NOTEBOOK_KEYS, ['id', 'name', 'stage', 'subject', 'createdAt'])
  const mistakes = validateBackupArray(
    payload.mistakes,
    'mistakes',
    MISTAKE_KEYS,
    ['id', 'shortId', 'notebookId', 'stem', 'paperTier', 'gradeTerm', 'createdAt', 'updatedAt'],
  )
  for (const [index, item] of mistakes.entries()) {
    assertArray(item.topicTags, `mistakes[${index}].topicTags`)
    assertArray(item.canonicalTopicIds, `mistakes[${index}].canonicalTopicIds`)
    assertArray(item.prerequisiteIds, `mistakes[${index}].prerequisiteIds`)
    if (item.customKnowledgePoints !== undefined) {
      assertArray(item.customKnowledgePoints, `mistakes[${index}].customKnowledgePoints`)
    }
    if (!Number.isInteger(item.difficulty) || (item.difficulty as number) < 1 || (item.difficulty as number) > 5) {
      invalidInput(`mistakes[${index}].difficulty must be an integer from 1 to 5.`)
    }
    if (!Number.isInteger(item.reviewRound) || (item.reviewRound as number) < 0 || (item.reviewRound as number) > 6) {
      invalidInput(`mistakes[${index}].reviewRound must be an integer from 0 to 6.`)
    }
    if (item.masteryProb !== null && (typeof item.masteryProb !== 'number' || !Number.isFinite(item.masteryProb))) {
      invalidInput(`mistakes[${index}].masteryProb must be a number or null.`)
    }
    if (item.masteryProb !== null && (item.masteryProb < 0 || item.masteryProb > 100)) {
      invalidInput(`mistakes[${index}].masteryProb must be between 0 and 100.`)
    }
    if (item.gradingSource !== null && !['deterministic', 'llm_inferred'].includes(String(item.gradingSource))) {
      invalidInput(`mistakes[${index}].gradingSource is invalid.`)
    }
    if (item.mistakeType !== null && item.mistakeType !== undefined) {
      const normalized = normalizeMistakeTypeEntry(item.mistakeType)
      if (normalized === null || normalized !== String(item.mistakeType)) {
        invalidInput(`mistakes[${index}].mistakeType is invalid.`)
      }
    }
    if (item.mistakeTypes !== undefined) {
      assertArray(item.mistakeTypes, `mistakes[${index}].mistakeTypes`)
      for (const [typeIndex, type] of (item.mistakeTypes as unknown[]).entries()) {
        const normalized = normalizeMistakeTypeEntry(type)
        if (normalized === null || normalized !== String(type)) {
          invalidInput(`mistakes[${index}].mistakeTypes[${typeIndex}] is invalid.`)
        }
      }
    }
    if (item.subject !== undefined) {
      assertString(item.subject, `mistakes[${index}].subject`)
    }
    if (item.masterySource !== null && !['ai', 'rule'].includes(String(item.masterySource))) {
      invalidInput(`mistakes[${index}].masterySource is invalid.`)
    }
    if (item.cachedVariant !== null) {
      validateVariantEntry(item.cachedVariant, `mistakes[${index}].cachedVariant`)
    }
    if (item.memory !== undefined && item.memory !== null) {
      validateMemoryField(item.memory, `mistakes[${index}].memory`)
    }
    if (item.variants !== undefined) {
      assertArray(item.variants, `mistakes[${index}].variants`)
      if ((item.variants as unknown[]).length > 50) {
        invalidInput(`mistakes[${index}].variants must contain at most 50 entries.`)
      }
      for (const [variantIndex, variant] of (item.variants as unknown[]).entries()) {
        validateVariantEntry(variant, `mistakes[${index}].variants[${variantIndex}]`)
      }
    }
  }

  const practices = validateBackupArray(payload.practices, 'practices', PRACTICE_KEYS, ['id', 'mistakeId', 'source', 'result', 'ts'])
  for (const [index, item] of practices.entries()) {
    if (!['tutor', 'variant', 'exam', 'manual', 'dedup_reerror'].includes(String(item.source))) {
      invalidInput(`practices[${index}].source is invalid.`)
    }
    if (!['correct', 'wrong', 'unknown'].includes(String(item.result))) {
      invalidInput(`practices[${index}].result is invalid.`)
    }
    if (item.wrongAnswer !== undefined) {
      assertStringOrNull(item.wrongAnswer, `practices[${index}].wrongAnswer`)
    }
  }
  const exams = validateBackupArray(payload.exams, 'exams', EXAM_KEYS, ['id', 'title', 'status', 'createdAt'])
  for (const [examIndex, exam] of exams.entries()) {
    if (!['generated', 'completed'].includes(String(exam.status))) {
      invalidInput(`exams[${examIndex}].status is invalid.`)
    }
    assertStringOrNull(exam.completedAt, `exams[${examIndex}].completedAt`)
    assertArray(exam.items, `exams[${examIndex}].items`)
    for (const [itemIndex, item] of (exam.items as unknown[]).entries()) {
      if (!isRecord(item)) invalidInput(`exams[${examIndex}].items[${itemIndex}] must be an object.`)
      // Tolerate legacy backups that still carry the removed blankHeightPx print field.
      assertKeys(item, [...EXAM_ITEM_KEYS, 'blankHeightPx'], `exams[${examIndex}].items[${itemIndex}]`)
      assertString(item.mistakeId, `exams[${examIndex}].items[${itemIndex}].mistakeId`)
      assertString(item.shortId, `exams[${examIndex}].items[${itemIndex}].shortId`)
      assertString(item.stem, `exams[${examIndex}].items[${itemIndex}].stem`)
      if (!['choice', 'fill', 'judge', 'essay'].includes(String(item.questionType))) {
        invalidInput(`exams[${examIndex}].items[${itemIndex}].questionType is invalid.`)
      }
      if (item.kind !== undefined && !['mistake', 'variant'].includes(String(item.kind))) {
        invalidInput(`exams[${examIndex}].items[${itemIndex}].kind is invalid.`)
      }
      if (item.sourceRunId !== undefined) assertString(item.sourceRunId, `exams[${examIndex}].items[${itemIndex}].sourceRunId`)
      delete item.blankHeightPx
      assertArray(item.attempts, `exams[${examIndex}].items[${itemIndex}].attempts`)
      for (const [attemptIndex, attempt] of (item.attempts as unknown[]).entries()) {
        if (!isRecord(attempt) || typeof attempt.ts !== 'string' || !['correct', 'wrong', 'unknown'].includes(String(attempt.result))) {
          invalidInput(`exams[${examIndex}].items[${itemIndex}].attempts[${attemptIndex}] is invalid.`)
        }
      }
    }
  }

  const preferences = normalizeUserPreferences(
    (() => {
      if (!isRecord(payload.preferences)) invalidInput('backup.preferences must be an object.')
      // Backups may carry removed/unknown legacy preference keys; keep only known ones.
      const known = new Set<string>(PREFERENCE_KEYS)
      const filtered: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(payload.preferences)) {
        if (known.has(key)) filtered[key] = value
      }
      return filtered as Partial<UserPreferences>
    })(),
  )

  assertArray(payload.sessions, 'sessions')
  const sessions = (payload.sessions as unknown[]).map((entry, index) => {
    if (!isRecord(entry)) invalidInput(`sessions[${index}] must be an object.`)
    assertKeys(entry, ['session', 'questions', 'turns'], `sessions[${index}]`)
    if (!isRecord(entry.session)) invalidInput(`sessions[${index}].session must be an object.`)
    assertString(entry.session.sessionId, `sessions[${index}].session.sessionId`)
    assertArray(entry.questions, `sessions[${index}].questions`)
    assertArray(entry.turns, `sessions[${index}].turns`)
    for (const [turnIndex, turn] of (entry.turns as unknown[]).entries()) {
      if (!isRecord(turn)) invalidInput(`sessions[${index}].turns[${turnIndex}] must be an object.`)
      const label = `sessions[${index}].turns[${turnIndex}]`
      if (turn.turnToken !== undefined) assertString(turn.turnToken, `${label}.turnToken`)
      if (turn.action !== undefined && turn.action !== 'start' && turn.action !== 'message' && turn.action !== 'hint' && turn.action !== 'reveal') {
        invalidInput(`${label}.action must be start, message, hint, or reveal.`)
      }
      if (turn.tutorReply !== undefined) assertStringOrNull(turn.tutorReply, `${label}.tutorReply`)
      if (turn.tutorReply !== undefined && turn.tutorReply !== null && turn.tutorReply.length > 4000) {
        invalidInput(`${label}.tutorReply must be at most 4000 characters.`)
      }
      if (turn.source !== undefined && turn.source !== 'ai' && turn.source !== 'fallback') {
        invalidInput(`${label}.source must be ai or fallback.`)
      }
      if (turn.guardApplied !== undefined) assertBoolean(turn.guardApplied, `${label}.guardApplied`)
    }
    return entry as unknown as StoredHomeworkSession
  })

  const termProgresses = validateBackupCollection<TermProgress>(payload.termProgresses, 'backup.termProgresses')
  const reviewPlans = validateBackupCollection<ReviewPlan>(payload.reviewPlans, 'backup.reviewPlans')
  const reviewMaterials = validateBackupCollection<ReviewMaterial>(payload.reviewMaterials, 'backup.reviewMaterials')
  const reviewAttempts = validateBackupCollection<ReviewAttempt>(payload.reviewAttempts, 'backup.reviewAttempts')
  const topicOverrides = validateBackupCollection<TopicOverride>(payload.topicOverrides, 'backup.topicOverrides', 'topicId')
  for (const [index, attempt] of reviewAttempts.entries()) {
    if (attempt.result !== 'correct' && attempt.result !== 'partial' && attempt.result !== 'wrong') {
      invalidInput(`backup.reviewAttempts[${index}].result is invalid.`)
    }
  }
  const reviewActivities = validateBackupCollection<ReviewActivity>(payload.reviewActivities, 'backup.reviewActivities')
  for (const [index, activity] of reviewActivities.entries()) {
    if (activity.kind !== 'login' && activity.kind !== 'task_start' && activity.kind !== 'print') {
      invalidInput(`backup.reviewActivities[${index}].kind is invalid.`)
    }
    if (typeof activity.ts !== 'string' || !Number.isFinite(Date.parse(activity.ts))) {
      invalidInput(`backup.reviewActivities[${index}].ts is invalid.`)
    }
    if (typeof activity.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(activity.date)) {
      invalidInput(`backup.reviewActivities[${index}].date is invalid.`)
    }
    if (activity.role !== undefined && activity.role !== 'parent' && activity.role !== 'student') {
      invalidInput(`backup.reviewActivities[${index}].role is invalid.`)
    }
    if (activity.questionCount !== undefined && (!Number.isInteger(activity.questionCount) || activity.questionCount < 0)) {
      invalidInput(`backup.reviewActivities[${index}].questionCount is invalid.`)
    }
  }

  return {
    schemaVersion: 2,
    exportedAt: payload.exportedAt,
    notebooks: notebooks as unknown as NotebookRecord[],
    mistakes: mistakes as unknown as MistakeItemRecord[],
    practices: practices as unknown as PracticeRecord[],
    exams: exams as unknown as PaperExamRecord[],
    preferences,
    sessions,
    termProgresses,
    reviewPlans,
    reviewMaterials,
    reviewAttempts,
    reviewActivities,
    topicOverrides,
    // Legacy `reviewPlan` snapshots are accepted and intentionally ignored.
  }
}

function emptyPreferences(defaults: UserPreferences): UserPreferences {
  return cloneJson(defaults)
}

/** Shared collection logic for JSON and SQLite stores. */
abstract class BaseHomeworkStore implements HomeworkStore {
  protected readonly defaultPreferences: UserPreferences

  constructor(defaultPreferences?: Partial<UserPreferences>) {
    this.defaultPreferences = normalizeUserPreferences(defaultPreferences, DEFAULT_USER_PREFERENCES)
  }

  abstract readSession(sessionId: string): StoredHomeworkSession | undefined
  abstract writeSession(data: StoredHomeworkSession): void
  abstract listSessions(): StoredHomeworkSession[]
  abstract close(): void

  protected abstract readNotebooksRaw(): NotebookRecord[] | null
  protected abstract writeNotebooksRaw(rows: NotebookRecord[]): void
  protected abstract readMistakesRaw(): MistakeItemRecord[] | null
  protected abstract writeMistakesRaw(rows: MistakeItemRecord[]): void
  protected abstract readPracticesRaw(): PracticeRecord[] | null
  protected abstract writePracticesRaw(rows: PracticeRecord[]): void
  protected abstract readExamsRaw(): PaperExamRecord[] | null
  protected abstract writeExamsRaw(rows: PaperExamRecord[]): void
  protected abstract readPreferencesRaw(): UserPreferences | null
  protected abstract writePreferencesRaw(preferences: UserPreferences): void
  protected abstract readTermProgressesRaw(): TermProgress[] | null
  protected abstract writeTermProgressesRaw(rows: TermProgress[]): void
  protected abstract readReviewPlansRaw(): ReviewPlan[] | null
  protected abstract writeReviewPlansRaw(rows: ReviewPlan[]): void
  protected abstract readReviewMaterialsRaw(): ReviewMaterial[] | null
  protected abstract writeReviewMaterialsRaw(rows: ReviewMaterial[]): void
  protected abstract readReviewAttemptsRaw(): ReviewAttempt[] | null
  protected abstract writeReviewAttemptsRaw(rows: ReviewAttempt[]): void
  protected abstract readReviewActivitiesRaw(): ReviewActivity[] | null
  protected abstract writeReviewActivitiesRaw(rows: ReviewActivity[]): void
  protected abstract readTopicOverridesRaw(): TopicOverride[] | null
  protected abstract writeTopicOverridesRaw(rows: TopicOverride[]): void
  protected abstract replaceAllRaw(data: {
    sessions: StoredHomeworkSession[]
    notebooks: NotebookRecord[]
    mistakes: MistakeItemRecord[]
    practices: PracticeRecord[]
    exams: PaperExamRecord[]
    preferences: UserPreferences
    termProgresses: TermProgress[]
    reviewPlans: ReviewPlan[]
    reviewMaterials: ReviewMaterial[]
    reviewAttempts: ReviewAttempt[]
    reviewActivities: ReviewActivity[]
    topicOverrides: TopicOverride[]
  }): void

  listNotebooks(): NotebookRecord[] {
    const rows = this.readNotebooksRaw()
    if (rows && rows.length > 0) return cloneJson(rows)
    const seeded: NotebookRecord = {
      ...DEFAULT_NOTEBOOK,
      createdAt: new Date().toISOString(),
    }
    this.writeNotebooksRaw([seeded])
    return [cloneJson(seeded)]
  }

  getNotebook(id: string): NotebookRecord | undefined {
    const row = this.listNotebooks().find((notebook) => notebook.id === id)
    return row ? cloneJson(row) : undefined
  }

  createNotebook(
    input: Omit<NotebookRecord, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
  ): NotebookRecord {
    const name = input.name?.trim()
    const stage = input.stage?.trim()
    const subject = input.subject?.trim()
    if (!name || !stage || !subject) invalidInput('notebook name, stage and subject are required.')
    const rows = this.listNotebooks()
    const id = input.id?.trim() || `nb_${randomUUID()}`
    if (rows.some((notebook) => notebook.id === id)) invalidInput(`Notebook "${id}" already exists.`)
    const notebook: NotebookRecord = {
      id,
      name,
      stage,
      subject,
      createdAt: input.createdAt ?? new Date().toISOString(),
    }
    rows.push(notebook)
    this.writeNotebooksRaw(rows)
    return cloneJson(notebook)
  }

  deleteNotebook(id: string): boolean {
    const rows = this.listNotebooks()
    if (rows.length <= 1) invalidInput('At least one notebook must remain.')
    if ((this.readMistakesRaw() ?? []).some((mistake) => mistake.notebookId === id)) {
      invalidInput('Move or delete the notebook mistakes before deleting this notebook.')
    }
    const next = rows.filter((notebook) => notebook.id !== id)
    if (next.length === rows.length) return false
    this.writeNotebooksRaw(next)
    return true
  }

  listMistakes(): MistakeItemRecord[] {
    return cloneJson(this.readMistakesRaw() ?? []).map((mistake) => (
      typeof mistake.paperTier === 'string'
        ? { ...mistake, paperTier: migratePaperTierLabel(mistake.paperTier) }
        : mistake
    ))
  }

  getMistake(id: string): MistakeItemRecord | undefined {
    const item = this.listMistakes().find((mistake) => mistake.id === id)
    return item ? cloneJson(item) : undefined
  }

  getMistakeByShortId(shortId: string): MistakeItemRecord | undefined {
    const item = this.listMistakes().find((mistake) => mistake.shortId === shortId)
    return item ? cloneJson(item) : undefined
  }

  createMistake(item: MistakeItemRecord): MistakeItemRecord {
    const rows = this.listMistakes()
    if (rows.some((mistake) => mistake.id === item.id)) invalidInput(`Mistake "${item.id}" already exists.`)
    if (rows.some((mistake) => mistake.shortId === item.shortId)) {
      invalidInput(`Short ID "${item.shortId}" already exists.`)
    }
    rows.push(cloneJson(item))
    this.writeMistakesRaw(rows)
    return cloneJson(item)
  }

  upsertMistake(item: MistakeItemRecord): MistakeItemRecord {
    const rows = this.listMistakes()
    const idIndex = rows.findIndex((mistake) => mistake.id === item.id)
    const shortIdConflict = rows.find((mistake) => mistake.shortId === item.shortId && mistake.id !== item.id)
    if (shortIdConflict) invalidInput(`Short ID "${item.shortId}" already exists.`)
    if (idIndex >= 0) rows[idIndex] = cloneJson(item)
    else rows.push(cloneJson(item))
    this.writeMistakesRaw(rows)
    return cloneJson(item)
  }

  /** Alias for `upsertMistake` used by some callers. */
  saveMistake(item: MistakeItemRecord): MistakeItemRecord {
    return this.upsertMistake(item)
  }

  updateMistake(id: string, patch: Partial<MistakeItemRecord>): MistakeItemRecord | undefined {
    const rows = this.listMistakes()
    const index = rows.findIndex((mistake) => mistake.id === id)
    if (index < 0) return undefined
    const current = rows[index]!
    const next: MistakeItemRecord = {
      ...current,
      ...cloneJson(patch),
      id: current.id,
      shortId: current.shortId,
      createdAt: current.createdAt,
      updatedAt: patch.updatedAt ?? new Date().toISOString(),
    }
    if (rows.some((mistake) => mistake.id !== id && mistake.shortId === next.shortId)) {
      invalidInput(`Short ID "${next.shortId}" already exists.`)
    }
    rows[index] = next
    this.writeMistakesRaw(rows)
    return cloneJson(next)
  }

  deleteMistake(id: string): boolean {
    const rows = this.listMistakes()
    const next = rows.filter((mistake) => mistake.id !== id)
    if (next.length === rows.length) return false
    this.writeMistakesRaw(next)
    this.deletePracticesForMistake(id)
    return true
  }

  listPractices(mistakeId?: string): PracticeRecord[] {
    const rows = cloneJson(this.readPracticesRaw() ?? [])
    const filtered = mistakeId === undefined ? rows : rows.filter((practice) => practice.mistakeId === mistakeId)
    return filtered.sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id))
  }

  getPractice(id: string): PracticeRecord | undefined {
    const row = this.listPractices().find((practice) => practice.id === id)
    return row ? cloneJson(row) : undefined
  }

  addPractice(record: PracticeRecord): PracticeRecord {
    const rows = this.listPractices()
    if (rows.some((practice) => practice.id === record.id)) {
      invalidInput(`Practice "${record.id}" already exists.`)
    }
    rows.push(cloneJson(record))
    this.writePracticesRaw(rows)
    return cloneJson(record)
  }

  createPractice(record: PracticeRecord): PracticeRecord {
    return this.addPractice(record)
  }

  /** Alias for `addPractice`. */
  savePractice(record: PracticeRecord): PracticeRecord {
    return this.addPractice(record)
  }

  /** Alias for `listPractices`. */
  listPracticeRecords(mistakeId?: string): PracticeRecord[] {
    return this.listPractices(mistakeId)
  }

  deletePracticesForMistake(mistakeId: string): number {
    const rows = this.listPractices()
    const next = rows.filter((practice) => practice.mistakeId !== mistakeId)
    const removed = rows.length - next.length
    if (removed > 0) this.writePracticesRaw(next)
    return removed
  }

  listExams(): PaperExamRecord[] {
    return cloneJson(this.readExamsRaw() ?? [])
  }

  getExam(id: string): PaperExamRecord | undefined {
    const row = this.listExams().find((exam) => exam.id === id)
    return row ? cloneJson(row) : undefined
  }

  createExam(exam: PaperExamRecord): PaperExamRecord {
    const rows = this.listExams()
    if (rows.some((item) => item.id === exam.id)) invalidInput(`Exam "${exam.id}" already exists.`)
    rows.push(cloneJson(exam))
    this.writeExamsRaw(rows)
    return cloneJson(exam)
  }

  saveExam(exam: PaperExamRecord): PaperExamRecord {
    return this.createExam(exam)
  }

  updateExam(id: string, patch: Partial<PaperExamRecord>): PaperExamRecord | undefined {
    const rows = this.listExams()
    const index = rows.findIndex((exam) => exam.id === id)
    if (index < 0) return undefined
    const current = rows[index]!
    const next: PaperExamRecord = {
      ...current,
      ...cloneJson(patch),
      id: current.id,
      createdAt: current.createdAt,
    }
    rows[index] = next
    this.writeExamsRaw(rows)
    return cloneJson(next)
  }

  deleteExam(id: string): boolean {
    const rows = this.listExams()
    const next = rows.filter((exam) => exam.id !== id)
    if (next.length === rows.length) return false
    this.writeExamsRaw(next)
    return true
  }

  getPreferences(): UserPreferences {
    const stored = this.readPreferencesRaw()
    if (stored === null) {
      const seeded = emptyPreferences(this.defaultPreferences)
      this.writePreferencesRaw(seeded)
      return cloneJson(seeded)
    }
    const merged = normalizeUserPreferences(stored, this.defaultPreferences)
    return cloneJson(merged)
  }

  savePreferences(patch: Partial<UserPreferences>): UserPreferences {
    const current = this.getPreferences()
    const next = normalizeUserPreferences(patch, current)
    this.writePreferencesRaw(next)
    return cloneJson(next)
  }

  updatePreferences(patch: Partial<UserPreferences>): UserPreferences {
    return this.savePreferences(patch)
  }

  listTermProgresses(): TermProgress[] {
    return cloneJson(this.readTermProgressesRaw() ?? [])
  }

  getTermProgress(id: string): TermProgress | undefined {
    const row = this.listTermProgresses().find((entry) => entry.id === id)
    return row ? cloneJson(row) : undefined
  }

  saveTermProgress(progress: TermProgress): TermProgress {
    const rows = this.listTermProgresses()
    const index = rows.findIndex((entry) => entry.id === progress.id)
    if (index >= 0) rows[index] = cloneJson(progress)
    else rows.push(cloneJson(progress))
    this.writeTermProgressesRaw(rows)
    return cloneJson(progress)
  }

  deleteTermProgress(id: string): boolean {
    const rows = this.listTermProgresses()
    const next = rows.filter((entry) => entry.id !== id)
    if (next.length === rows.length) return false
    this.writeTermProgressesRaw(next)
    return true
  }

  listReviewPlans(): ReviewPlan[] {
    return cloneJson(this.readReviewPlansRaw() ?? [])
  }

  getReviewPlan(id: string): ReviewPlan | undefined {
    const row = this.listReviewPlans().find((entry) => entry.id === id)
    return row ? cloneJson(row) : undefined
  }

  saveReviewPlan(plan: ReviewPlan): ReviewPlan {
    const rows = this.listReviewPlans()
    const index = rows.findIndex((entry) => entry.id === plan.id)
    if (index >= 0) rows[index] = cloneJson(plan)
    else rows.push(cloneJson(plan))
    this.writeReviewPlansRaw(rows)
    return cloneJson(plan)
  }

  deleteReviewPlan(id: string): boolean {
    const rows = this.listReviewPlans()
    const next = rows.filter((entry) => entry.id !== id)
    if (next.length === rows.length) return false
    this.writeReviewPlansRaw(next)
    return true
  }

  listReviewMaterials(): ReviewMaterial[] {
    return cloneJson(this.readReviewMaterialsRaw() ?? [])
  }

  getReviewMaterial(id: string): ReviewMaterial | undefined {
    const row = this.listReviewMaterials().find((entry) => entry.id === id)
    return row ? cloneJson(row) : undefined
  }

  saveReviewMaterial(material: ReviewMaterial): ReviewMaterial {
    const rows = this.listReviewMaterials()
    const index = rows.findIndex((entry) => entry.id === material.id)
    if (index >= 0) rows[index] = cloneJson(material)
    else rows.push(cloneJson(material))
    this.writeReviewMaterialsRaw(rows)
    return cloneJson(material)
  }

  deleteReviewMaterial(id: string): boolean {
    const rows = this.listReviewMaterials()
    const next = rows.filter((entry) => entry.id !== id)
    if (next.length === rows.length) return false
    this.writeReviewMaterialsRaw(next)
    return true
  }

  listReviewAttempts(planId?: string): ReviewAttempt[] {
    const rows = cloneJson(this.readReviewAttemptsRaw() ?? [])
    return planId === undefined ? rows : rows.filter((entry) => entry.planId === planId)
  }

  addReviewAttempt(attempt: ReviewAttempt): ReviewAttempt {
    const rows = this.listReviewAttempts()
    const existing = rows.find((entry) => entry.id === attempt.id)
    if (existing) return cloneJson(existing)
    rows.push(cloneJson(attempt))
    this.writeReviewAttemptsRaw(rows)
    return cloneJson(attempt)
  }

  listReviewActivities(): ReviewActivity[] {
    return cloneJson(this.readReviewActivitiesRaw() ?? [])
  }

  addReviewActivity(activity: ReviewActivity): ReviewActivity {
    const rows = this.listReviewActivities()
    const existing = rows.find((entry) => entry.id === activity.id)
    if (existing) return cloneJson(existing)
    rows.push(cloneJson(activity))
    this.writeReviewActivitiesRaw(rows)
    return cloneJson(activity)
  }

  listTopicOverrides(): TopicOverride[] {
    return cloneJson(this.readTopicOverridesRaw() ?? [])
  }

  saveTopicOverride(override: TopicOverride): TopicOverride {
    const rows = this.listTopicOverrides()
    const index = rows.findIndex((entry) => entry.topicId === override.topicId)
    if (index >= 0) rows[index] = cloneJson(override)
    else rows.push(cloneJson(override))
    this.writeTopicOverridesRaw(rows)
    return cloneJson(override)
  }

  deleteTopicOverride(topicId: string): boolean {
    const rows = this.listTopicOverrides()
    const next = rows.filter((entry) => entry.topicId !== topicId)
    if (next.length === rows.length) return false
    this.writeTopicOverridesRaw(next)
    return true
  }

  exportBackup(now: Date = new Date()): KidPilotBackup {
    return {
      schemaVersion: 2,
      exportedAt: now.toISOString(),
      notebooks: this.listNotebooks(),
      mistakes: this.listMistakes(),
      practices: this.listPractices(),
      exams: this.listExams(),
      preferences: this.getPreferences(),
      sessions: this.listSessions(),
      termProgresses: this.listTermProgresses(),
      reviewPlans: this.listReviewPlans(),
      reviewMaterials: this.listReviewMaterials(),
      reviewAttempts: this.listReviewAttempts(),
      reviewActivities: this.listReviewActivities(),
      topicOverrides: this.listTopicOverrides(),
    }
  }

  importBackup(payload: unknown): BackupImportSummary {
    const backup = validateBackupPayload(payload)
    this.replaceAllRaw({
      sessions: backup.sessions,
      notebooks: backup.notebooks.length > 0 ? backup.notebooks : this.listNotebooks(),
      mistakes: backup.mistakes,
      practices: backup.practices,
      exams: backup.exams,
      preferences: backup.preferences,
      termProgresses: backup.termProgresses ?? [],
      reviewPlans: backup.reviewPlans ?? [],
      reviewMaterials: backup.reviewMaterials ?? [],
      reviewAttempts: backup.reviewAttempts ?? [],
      reviewActivities: backup.reviewActivities ?? [],
      topicOverrides: backup.topicOverrides ?? [],
    })
    return {
      imported: true,
      schemaVersion: 2,
      counts: {
        notebooks: backup.notebooks.length,
        mistakes: backup.mistakes.length,
        practices: backup.practices.length,
        exams: backup.exams.length,
        sessions: backup.sessions.length,
      },
    }
  }
}

function parseState(text: string, source: string): PersistedState {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to parse KidPilot state file ${source}.`, error)
  }
  if (
    !isRecord(parsed)
    || parsed.version !== 1
    || !Array.isArray(parsed.homework_sessions)
    || !Array.isArray(parsed.homework_questions)
    || !Array.isArray(parsed.tutor_turns)
  ) {
    throw kidpilotError(KIDPILOT_STORAGE_ERROR, `KidPilot state file ${source} has an invalid structure.`)
  }
  return {
    version: 1,
    homework_sessions: parsed.homework_sessions as HomeworkSessionRecord[],
    homework_questions: parsed.homework_questions as HomeworkQuestionRecord[],
    tutor_turns: parsed.tutor_turns as TutorTurnRecord[],
  }
}

function removeSessionFromState(state: PersistedState, sessionId: string): void {
  state.homework_sessions = state.homework_sessions.filter((item) => item.sessionId !== sessionId)
  state.homework_questions = state.homework_questions.filter((item) => item.sessionId !== sessionId)
  state.tutor_turns = state.tutor_turns.filter((item) => item.sessionId !== sessionId)
}

function addSessionToState(state: PersistedState, data: StoredHomeworkSession): void {
  removeSessionFromState(state, data.session.sessionId)
  state.homework_sessions.push(cloneJson(data.session))
  state.homework_questions.push(...cloneJson(data.questions))
  state.tutor_turns.push(...cloneJson(data.turns))
}

function extractSession(state: PersistedState, sessionId: string): StoredHomeworkSession | undefined {
  const session = state.homework_sessions.find((item) => item.sessionId === sessionId)
  if (!session) return undefined
  const byKey = new Map<string, HomeworkQuestionRecord>()
  for (const question of state.homework_questions) {
    if (question.sessionId === sessionId) byKey.set(question.questionKey, question)
  }
  const questions: HomeworkQuestionRecord[] = []
  for (const key of session.questionKeys) {
    const question = byKey.get(key)
    if (question) questions.push(cloneJson(question))
  }
  const turns = state.tutor_turns
    .filter((turn) => turn.sessionId === sessionId)
    .map((turn) => cloneJson(turn))
  return {
    session: cloneJson(session),
    questions,
    turns,
  }
}

function stateFromSessions(sessions: readonly StoredHomeworkSession[]): PersistedState {
  const state = emptyState()
  for (const data of sessions) addSessionToState(state, data)
  return state
}

interface StoreOptions {
  storageDir: string
  fileName?: string
  defaultPreferences?: Partial<UserPreferences>
}

function resolveStoreDir(options: string | StoreOptions): StoreOptions {
  if (typeof options === 'string') return { storageDir: options }
  return options
}

function isKidPilotError(error: unknown): boolean {
  return error instanceof Error && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
}

/** JSON file backed store; zero extra dependencies and human-inspectable. */
export class JsonHomeworkStore extends BaseHomeworkStore {
  readonly storageDir: string
  readonly filePath: string

  constructor(options: string | StoreOptions) {
    const resolved = resolveStoreDir(options)
    super(resolved.defaultPreferences)
    this.storageDir = resolved.storageDir
    this.filePath = join(resolved.storageDir, resolved.fileName ?? 'homework-state.json')
  }

  private collectionPath(name: string): string {
    return join(this.storageDir, name)
  }

  private readJson<T>(target: string, label: string, missing: T): T {
    if (!existsSync(target)) return missing
    try {
      return JSON.parse(readFileSync(target, 'utf8')) as T
    } catch (error) {
      if (isKidPilotError(error)) throw error
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to read KidPilot ${label} from ${target}.`, error)
    }
  }

  private writeJson(target: string, value: unknown, label: string): void {
    const temporaryPath = `${target}.${process.pid}.${randomUUID()}.tmp`
    try {
      mkdirSync(this.storageDir, { recursive: true })
      writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      renameSync(temporaryPath, target)
    } catch (error) {
      try {
        if (existsSync(temporaryPath)) unlinkSync(temporaryPath)
      } catch {
        // Best-effort cleanup only; preserve the original storage failure.
      }
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to write KidPilot ${label} to ${target}.`, error)
    }
  }

  private loadState(): PersistedState {
    if (!existsSync(this.filePath)) return emptyState()
    try {
      return parseState(readFileSync(this.filePath, 'utf8'), this.filePath)
    } catch (error) {
      if (isKidPilotError(error)) throw error
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to read KidPilot state file ${this.filePath}.`, error)
    }
  }

  private persistState(state: PersistedState): void {
    this.writeJson(this.filePath, state, 'state file')
  }

  private readCollection<T>(fileName: string, label: string): T[] | null {
    const target = this.collectionPath(fileName)
    if (!existsSync(target)) return null
    const value = this.readJson<unknown>(target, label, [])
    if (!Array.isArray(value)) {
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `KidPilot ${label} file ${target} has an invalid structure.`)
    }
    return value as T[]
  }

  protected readNotebooksRaw(): NotebookRecord[] | null {
    return this.readCollection<NotebookRecord>('notebooks.json', 'notebooks')
  }

  protected writeNotebooksRaw(rows: NotebookRecord[]): void {
    this.writeJson(this.collectionPath('notebooks.json'), rows, 'notebooks')
  }

  protected readMistakesRaw(): MistakeItemRecord[] | null {
    return this.readCollection<MistakeItemRecord>('mistakes.json', 'mistakes')
  }

  protected writeMistakesRaw(rows: MistakeItemRecord[]): void {
    this.writeJson(this.collectionPath('mistakes.json'), rows, 'mistakes')
  }

  protected readPracticesRaw(): PracticeRecord[] | null {
    return this.readCollection<PracticeRecord>('practices.json', 'practices')
  }

  protected writePracticesRaw(rows: PracticeRecord[]): void {
    this.writeJson(this.collectionPath('practices.json'), rows, 'practices')
  }

  protected readExamsRaw(): PaperExamRecord[] | null {
    return this.readCollection<PaperExamRecord>('exams.json', 'exams')
  }

  protected writeExamsRaw(rows: PaperExamRecord[]): void {
    this.writeJson(this.collectionPath('exams.json'), rows, 'exams')
  }

  protected readPreferencesRaw(): UserPreferences | null {
    const target = this.collectionPath('preferences.json')
    if (!existsSync(target)) return null
    const value = this.readJson<unknown>(target, 'preferences', null)
    if (!isRecord(value)) {
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `KidPilot preferences file ${target} has an invalid structure.`)
    }
    return value as unknown as UserPreferences
  }

  protected writePreferencesRaw(preferences: UserPreferences): void {
    this.writeJson(this.collectionPath('preferences.json'), preferences, 'preferences')
  }

  protected readTermProgressesRaw(): TermProgress[] | null {
    return this.readCollection<TermProgress>('term-progresses.json', 'term progresses')
  }

  protected writeTermProgressesRaw(rows: TermProgress[]): void {
    this.writeJson(this.collectionPath('term-progresses.json'), rows, 'term progresses')
  }

  protected readReviewPlansRaw(): ReviewPlan[] | null {
    return this.readCollection<ReviewPlan>('review-plans.json', 'review plans')
  }

  protected writeReviewPlansRaw(rows: ReviewPlan[]): void {
    this.writeJson(this.collectionPath('review-plans.json'), rows, 'review plans')
  }

  protected readReviewMaterialsRaw(): ReviewMaterial[] | null {
    return this.readCollection<ReviewMaterial>('review-materials.json', 'review materials')
  }

  protected writeReviewMaterialsRaw(rows: ReviewMaterial[]): void {
    this.writeJson(this.collectionPath('review-materials.json'), rows, 'review materials')
  }

  protected readReviewAttemptsRaw(): ReviewAttempt[] | null {
    return this.readCollection<ReviewAttempt>('review-attempts.json', 'review attempts')
  }

  protected writeReviewAttemptsRaw(rows: ReviewAttempt[]): void {
    this.writeJson(this.collectionPath('review-attempts.json'), rows, 'review attempts')
  }

  protected readReviewActivitiesRaw(): ReviewActivity[] | null {
    return this.readCollection<ReviewActivity>('review-activities.json', 'review activities')
  }

  protected writeReviewActivitiesRaw(rows: ReviewActivity[]): void {
    this.writeJson(this.collectionPath('review-activities.json'), rows, 'review activities')
  }

  protected readTopicOverridesRaw(): TopicOverride[] | null {
    return this.readCollection<TopicOverride>('topic-overrides.json', 'topic overrides')
  }

  protected writeTopicOverridesRaw(rows: TopicOverride[]): void {
    this.writeJson(this.collectionPath('topic-overrides.json'), rows, 'topic overrides')
  }

  protected replaceAllRaw(data: {
    sessions: StoredHomeworkSession[]
    notebooks: NotebookRecord[]
    mistakes: MistakeItemRecord[]
    practices: PracticeRecord[]
    exams: PaperExamRecord[]
    preferences: UserPreferences
    termProgresses: TermProgress[]
    reviewPlans: ReviewPlan[]
    reviewMaterials: ReviewMaterial[]
    reviewAttempts: ReviewAttempt[]
    reviewActivities: ReviewActivity[]
    topicOverrides: TopicOverride[]
  }): void {
    const target = (name: string): string => this.collectionPath(name)
    const payloads: Array<{ target: string; value: unknown }> = [
      { target: this.filePath, value: stateFromSessions(data.sessions) },
      { target: target('notebooks.json'), value: data.notebooks },
      { target: target('mistakes.json'), value: data.mistakes },
      { target: target('practices.json'), value: data.practices },
      { target: target('exams.json'), value: data.exams },
      { target: target('preferences.json'), value: data.preferences },
      { target: target('term-progresses.json'), value: data.termProgresses },
      { target: target('review-plans.json'), value: data.reviewPlans },
      { target: target('review-materials.json'), value: data.reviewMaterials },
      { target: target('review-attempts.json'), value: data.reviewAttempts },
      { target: target('review-activities.json'), value: data.reviewActivities },
      { target: target('topic-overrides.json'), value: data.topicOverrides },
    ]
    const token = `${process.pid}.${randomUUID()}`
    const staged = payloads.map((entry) => ({
      ...entry,
      temp: `${entry.target}.${token}.tmp`,
      backup: `${entry.target}.${token}.bak`,
      backedUp: false,
      committed: false,
    }))
    try {
      mkdirSync(this.storageDir, { recursive: true })
      // Phase 1: write every new file beside its target; nothing visible changes yet.
      for (const entry of staged) {
        writeFileSync(entry.temp, `${JSON.stringify(entry.value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      }
      // Phase 2: move old files aside and move staged files into place.
      for (const entry of staged) {
        if (existsSync(entry.target)) {
          renameSync(entry.target, entry.backup)
          entry.backedUp = true
        }
        renameSync(entry.temp, entry.target)
        entry.committed = true
      }
    } catch (error) {
      // Roll back in reverse order so readers never keep a half-imported mix.
      for (const entry of [...staged].reverse()) {
        try {
          if (entry.committed && existsSync(entry.target)) unlinkSync(entry.target)
          if (entry.backedUp && existsSync(entry.backup)) renameSync(entry.backup, entry.target)
          if (existsSync(entry.temp)) unlinkSync(entry.temp)
        } catch {
          // Best-effort rollback; preserve the original failure below.
        }
      }
      if (isKidPilotError(error)) throw error
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, 'Failed to restore KidPilot backup.', error)
    }
    // Success: old copies are no longer needed; cleanup failure must not roll back.
    for (const entry of staged) {
      try {
        if (entry.backedUp && existsSync(entry.backup)) unlinkSync(entry.backup)
      } catch {
        // Stale .bak files are harmless and can be cleaned manually.
      }
    }
  }

  readSession(sessionId: string): StoredHomeworkSession | undefined {
    return extractSession(this.loadState(), sessionId)
  }

  writeSession(data: StoredHomeworkSession): void {
    const state = this.loadState()
    addSessionToState(state, data)
    this.persistState(state)
  }

  listSessions(): StoredHomeworkSession[] {
    const state = this.loadState()
    return state.homework_sessions
      .map((session) => extractSession(state, session.sessionId))
      .filter((item): item is StoredHomeworkSession => item !== undefined)
  }

  close(): void {
    // No persistent file handle is held between operations.
  }
}

interface SqliteModule {
  DatabaseSync: new (path: string) => DatabaseSync
}

function loadSqliteModule(): SqliteModule {
  const require = createRequire(import.meta.url)
  try {
    return require('node:sqlite') as SqliteModule
  } catch (error) {
    throw kidpilotError(
      KIDPILOT_STORAGE_ERROR,
      'SQLite storage requires Node.js with the built-in node:sqlite module.',
      error,
    )
  }
}

/** SQLite single-file store leveraging Node's built-in `node:sqlite`. */
export class SqliteHomeworkStore extends BaseHomeworkStore {
  readonly storageDir: string
  readonly filePath: string
  private readonly db: DatabaseSync

  constructor(options: string | StoreOptions) {
    const resolved = resolveStoreDir(options)
    super(resolved.defaultPreferences)
    this.storageDir = resolved.storageDir
    this.filePath = join(resolved.storageDir, resolved.fileName ?? 'homework-state.sqlite')
    try {
      mkdirSync(this.storageDir, { recursive: true })
      const { DatabaseSync: Database } = loadSqliteModule()
      this.db = new Database(this.filePath)
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS homework_sessions (
          session_id TEXT PRIMARY KEY,
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS homework_questions (
          session_id TEXT NOT NULL,
          question_key TEXT NOT NULL,
          position INTEGER NOT NULL,
          data TEXT NOT NULL,
          PRIMARY KEY (session_id, question_key)
        );
        CREATE TABLE IF NOT EXISTS tutor_turns (
          session_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          data TEXT NOT NULL,
          PRIMARY KEY (session_id, seq)
        );
        CREATE TABLE IF NOT EXISTS notebooks (
          id TEXT PRIMARY KEY,
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS mistakes (
          id TEXT PRIMARY KEY,
          short_id TEXT NOT NULL UNIQUE,
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS practices (
          id TEXT PRIMARY KEY,
          mistake_id TEXT NOT NULL,
          ts TEXT NOT NULL,
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS exams (
          id TEXT PRIMARY KEY,
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS preferences (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS term_progresses (
          id TEXT PRIMARY KEY,
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS review_plans (
          id TEXT PRIMARY KEY,
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS review_materials (
          id TEXT PRIMARY KEY,
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS review_attempts (
          id TEXT PRIMARY KEY,
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS review_activities (
          id TEXT PRIMARY KEY,
          ts TEXT NOT NULL,
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS topic_overrides (
          topic_id TEXT PRIMARY KEY,
          data TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_mistakes_short_id ON mistakes(short_id);
        CREATE INDEX IF NOT EXISTS idx_practices_mistake_ts ON practices(mistake_id, ts);
      `)
    } catch (error) {
      if (isKidPilotError(error)) throw error
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to open SQLite state database ${this.filePath}.`, error)
    }
  }

  private readJson<T>(text: string, label: string): T {
    try {
      return JSON.parse(text) as T
    } catch (error) {
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to decode ${label} from ${this.filePath}.`, error)
    }
  }

  private readRows<T>(sql: string, label: string, params: Array<string | number> = []): T[] {
    try {
      const rows = this.db.prepare(sql).all(...params) as Array<{ data: string }>
      return rows.map((row) => this.readJson<T>(row.data, label))
    } catch (error) {
      if (isKidPilotError(error)) throw error
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to read ${label} from ${this.filePath}.`, error)
    }
  }

  private runInTransaction(action: () => void, label: string): void {
    try {
      this.db.exec('BEGIN IMMEDIATE')
      try {
        action()
        this.db.exec('COMMIT')
      } catch (error) {
        try {
          this.db.exec('ROLLBACK')
        } catch {
          // Preserve the original write failure.
        }
        throw error
      }
    } catch (error) {
      if (isKidPilotError(error)) throw error
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to ${label} in ${this.filePath}.`, error)
    }
  }

  protected readNotebooksRaw(): NotebookRecord[] | null {
    const rows = this.readRows<NotebookRecord>('SELECT data FROM notebooks', 'notebooks')
    return rows.length > 0 ? rows : null
  }

  protected writeNotebooksRaw(rows: NotebookRecord[]): void {
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM notebooks')
      const insert = this.db.prepare('INSERT INTO notebooks (id, data) VALUES (?, ?)')
      for (const row of rows) insert.run(row.id, JSON.stringify(row))
    }, 'write notebooks')
  }

  protected readMistakesRaw(): MistakeItemRecord[] | null {
    return this.readRows<MistakeItemRecord>('SELECT data FROM mistakes ORDER BY rowid ASC', 'mistakes')
  }

  protected writeMistakesRaw(rows: MistakeItemRecord[]): void {
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM mistakes')
      const insert = this.db.prepare('INSERT INTO mistakes (id, short_id, data) VALUES (?, ?, ?)')
      for (const row of rows) insert.run(row.id, row.shortId, JSON.stringify(row))
    }, 'write mistakes')
  }

  protected readPracticesRaw(): PracticeRecord[] | null {
    return this.readRows<PracticeRecord>(
      'SELECT data FROM practices ORDER BY ts ASC, id ASC',
      'practices',
    )
  }

  protected writePracticesRaw(rows: PracticeRecord[]): void {
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM practices')
      const insert = this.db.prepare('INSERT INTO practices (id, mistake_id, ts, data) VALUES (?, ?, ?, ?)')
      for (const row of rows) insert.run(row.id, row.mistakeId, row.ts, JSON.stringify(row))
    }, 'write practices')
  }

  protected readExamsRaw(): PaperExamRecord[] | null {
    return this.readRows<PaperExamRecord>('SELECT data FROM exams ORDER BY rowid ASC', 'exams')
  }

  protected writeExamsRaw(rows: PaperExamRecord[]): void {
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM exams')
      const insert = this.db.prepare('INSERT INTO exams (id, data) VALUES (?, ?)')
      for (const row of rows) insert.run(row.id, JSON.stringify(row))
    }, 'write exams')
  }

  protected readPreferencesRaw(): UserPreferences | null {
    try {
      const row = this.db.prepare('SELECT data FROM preferences WHERE id = 1').get() as { data?: string } | undefined
      if (!row?.data) return null
      return this.readJson<UserPreferences>(row.data, 'preferences')
    } catch (error) {
      if (isKidPilotError(error)) throw error
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to read preferences from ${this.filePath}.`, error)
    }
  }

  protected writePreferencesRaw(preferences: UserPreferences): void {
    this.runInTransaction(() => {
      this.db
        .prepare('INSERT INTO preferences (id, data) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data')
        .run(JSON.stringify(preferences))
    }, 'write preferences')
  }

  protected readTermProgressesRaw(): TermProgress[] | null {
    return this.readRows<TermProgress>('SELECT data FROM term_progresses ORDER BY rowid ASC', 'term progresses')
  }

  protected writeTermProgressesRaw(rows: TermProgress[]): void {
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM term_progresses')
      const insert = this.db.prepare('INSERT INTO term_progresses (id, data) VALUES (?, ?)')
      for (const row of rows) insert.run(row.id, JSON.stringify(row))
    }, 'write term progresses')
  }

  protected readReviewPlansRaw(): ReviewPlan[] | null {
    return this.readRows<ReviewPlan>('SELECT data FROM review_plans ORDER BY rowid ASC', 'review plans')
  }

  protected writeReviewPlansRaw(rows: ReviewPlan[]): void {
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM review_plans')
      const insert = this.db.prepare('INSERT INTO review_plans (id, data) VALUES (?, ?)')
      for (const row of rows) insert.run(row.id, JSON.stringify(row))
    }, 'write review plans')
  }

  protected readReviewMaterialsRaw(): ReviewMaterial[] | null {
    return this.readRows<ReviewMaterial>('SELECT data FROM review_materials ORDER BY rowid ASC', 'review materials')
  }

  protected writeReviewMaterialsRaw(rows: ReviewMaterial[]): void {
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM review_materials')
      const insert = this.db.prepare('INSERT INTO review_materials (id, data) VALUES (?, ?)')
      for (const row of rows) insert.run(row.id, JSON.stringify(row))
    }, 'write review materials')
  }

  protected readReviewAttemptsRaw(): ReviewAttempt[] | null {
    return this.readRows<ReviewAttempt>('SELECT data FROM review_attempts ORDER BY rowid ASC', 'review attempts')
  }

  protected writeReviewAttemptsRaw(rows: ReviewAttempt[]): void {
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM review_attempts')
      const insert = this.db.prepare('INSERT INTO review_attempts (id, data) VALUES (?, ?)')
      for (const row of rows) insert.run(row.id, JSON.stringify(row))
    }, 'write review attempts')
  }

  protected readReviewActivitiesRaw(): ReviewActivity[] | null {
    return this.readRows<ReviewActivity>('SELECT data FROM review_activities ORDER BY ts ASC, id ASC', 'review activities')
  }

  protected writeReviewActivitiesRaw(rows: ReviewActivity[]): void {
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM review_activities')
      const insert = this.db.prepare('INSERT INTO review_activities (id, ts, data) VALUES (?, ?, ?)')
      for (const row of rows) insert.run(row.id, row.ts, JSON.stringify(row))
    }, 'write review activities')
  }

  protected readTopicOverridesRaw(): TopicOverride[] | null {
    return this.readRows<TopicOverride>('SELECT data FROM topic_overrides ORDER BY rowid ASC', 'topic overrides')
  }

  protected writeTopicOverridesRaw(rows: TopicOverride[]): void {
    this.runInTransaction(() => {
      this.db.exec('DELETE FROM topic_overrides')
      const insert = this.db.prepare('INSERT INTO topic_overrides (topic_id, data) VALUES (?, ?)')
      for (const row of rows) insert.run(row.topicId, JSON.stringify(row))
    }, 'write topic overrides')
  }

  protected replaceAllRaw(data: {
    sessions: StoredHomeworkSession[]
    notebooks: NotebookRecord[]
    mistakes: MistakeItemRecord[]
    practices: PracticeRecord[]
    exams: PaperExamRecord[]
    preferences: UserPreferences
    termProgresses: TermProgress[]
    reviewPlans: ReviewPlan[]
    reviewMaterials: ReviewMaterial[]
    reviewAttempts: ReviewAttempt[]
    reviewActivities: ReviewActivity[]
    topicOverrides: TopicOverride[]
  }): void {
    this.runInTransaction(() => {
      this.db.exec(`
        DELETE FROM homework_sessions;
        DELETE FROM homework_questions;
        DELETE FROM tutor_turns;
        DELETE FROM notebooks;
        DELETE FROM mistakes;
        DELETE FROM practices;
        DELETE FROM exams;
        DELETE FROM preferences;
        DELETE FROM term_progresses;
        DELETE FROM review_plans;
        DELETE FROM review_materials;
        DELETE FROM review_attempts;
        DELETE FROM review_activities;
        DELETE FROM topic_overrides;
      `)
      const insertSession = this.db.prepare('INSERT INTO homework_sessions (session_id, data) VALUES (?, ?)')
      const insertQuestion = this.db.prepare(
        'INSERT INTO homework_questions (session_id, question_key, position, data) VALUES (?, ?, ?, ?)',
      )
      const insertTurn = this.db.prepare('INSERT INTO tutor_turns (session_id, seq, data) VALUES (?, ?, ?)')
      for (const session of data.sessions) {
        const sessionId = session.session.sessionId
        insertSession.run(sessionId, JSON.stringify(session.session))
        session.questions.forEach((question, position) => {
          insertQuestion.run(sessionId, question.questionKey, position, JSON.stringify(question))
        })
        session.turns.forEach((turn, seq) => {
          insertTurn.run(sessionId, seq, JSON.stringify(turn))
        })
      }
      const insertNotebook = this.db.prepare('INSERT INTO notebooks (id, data) VALUES (?, ?)')
      for (const row of data.notebooks) insertNotebook.run(row.id, JSON.stringify(row))
      const insertMistake = this.db.prepare('INSERT INTO mistakes (id, short_id, data) VALUES (?, ?, ?)')
      for (const row of data.mistakes) insertMistake.run(row.id, row.shortId, JSON.stringify(row))
      const insertPractice = this.db.prepare('INSERT INTO practices (id, mistake_id, ts, data) VALUES (?, ?, ?, ?)')
      for (const row of data.practices) insertPractice.run(row.id, row.mistakeId, row.ts, JSON.stringify(row))
      const insertExam = this.db.prepare('INSERT INTO exams (id, data) VALUES (?, ?)')
      for (const row of data.exams) insertExam.run(row.id, JSON.stringify(row))
      this.db.prepare('INSERT INTO preferences (id, data) VALUES (1, ?)').run(JSON.stringify(data.preferences))
      const insertProgress = this.db.prepare('INSERT INTO term_progresses (id, data) VALUES (?, ?)')
      for (const row of data.termProgresses) insertProgress.run(row.id, JSON.stringify(row))
      const insertReviewPlan = this.db.prepare('INSERT INTO review_plans (id, data) VALUES (?, ?)')
      for (const row of data.reviewPlans) insertReviewPlan.run(row.id, JSON.stringify(row))
      const insertMaterial = this.db.prepare('INSERT INTO review_materials (id, data) VALUES (?, ?)')
      for (const row of data.reviewMaterials) insertMaterial.run(row.id, JSON.stringify(row))
      const insertAttempt = this.db.prepare('INSERT INTO review_attempts (id, data) VALUES (?, ?)')
      for (const row of data.reviewAttempts) insertAttempt.run(row.id, JSON.stringify(row))
      const insertActivity = this.db.prepare('INSERT INTO review_activities (id, ts, data) VALUES (?, ?, ?)')
      for (const row of data.reviewActivities) insertActivity.run(row.id, row.ts, JSON.stringify(row))
      const insertOverride = this.db.prepare('INSERT INTO topic_overrides (topic_id, data) VALUES (?, ?)')
      for (const row of data.topicOverrides) insertOverride.run(row.topicId, JSON.stringify(row))
    }, 'restore backup')
  }

  readSession(sessionId: string): StoredHomeworkSession | undefined {
    try {
      const sessionRow = this.db
        .prepare('SELECT data FROM homework_sessions WHERE session_id = ?')
        .get(sessionId) as { data?: string } | undefined
      if (!sessionRow?.data) return undefined
      const session = this.readJson<HomeworkSessionRecord>(sessionRow.data, 'homework session')
      const questionRows = this.db
        .prepare('SELECT data FROM homework_questions WHERE session_id = ? ORDER BY position ASC')
        .all(sessionId) as Array<{ data: string }>
      const turnRows = this.db
        .prepare('SELECT data FROM tutor_turns WHERE session_id = ? ORDER BY seq ASC')
        .all(sessionId) as Array<{ data: string }>
      return {
        session,
        questions: questionRows.map((row) => this.readJson<HomeworkQuestionRecord>(row.data, 'homework question')),
        turns: turnRows.map((row) => this.readJson<TutorTurnRecord>(row.data, 'tutor turn')),
      }
    } catch (error) {
      if (isKidPilotError(error)) throw error
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to read session "${sessionId}" from ${this.filePath}.`, error)
    }
  }

  writeSession(data: StoredHomeworkSession): void {
    this.runInTransaction(() => {
      const sessionId = data.session.sessionId
      this.db.prepare('DELETE FROM homework_sessions WHERE session_id = ?').run(sessionId)
      this.db.prepare('DELETE FROM homework_questions WHERE session_id = ?').run(sessionId)
      this.db.prepare('DELETE FROM tutor_turns WHERE session_id = ?').run(sessionId)
      this.db
        .prepare('INSERT INTO homework_sessions (session_id, data) VALUES (?, ?)')
        .run(sessionId, JSON.stringify(data.session))
      const insertQuestion = this.db.prepare(
        'INSERT INTO homework_questions (session_id, question_key, position, data) VALUES (?, ?, ?, ?)',
      )
      data.questions.forEach((question, position) => {
        insertQuestion.run(sessionId, question.questionKey, position, JSON.stringify(question))
      })
      const insertTurn = this.db.prepare('INSERT INTO tutor_turns (session_id, seq, data) VALUES (?, ?, ?)')
      data.turns.forEach((turn, seq) => {
        insertTurn.run(sessionId, seq, JSON.stringify(turn))
      })
    }, 'write session')
  }

  listSessions(): StoredHomeworkSession[] {
    try {
      const rows = this.db
        .prepare('SELECT session_id FROM homework_sessions')
        .all() as Array<{ session_id: string }>
      const result: StoredHomeworkSession[] = []
      for (const row of rows) {
        const session = this.readSession(row.session_id)
        if (session) result.push(session)
      }
      return result
    } catch (error) {
      if (isKidPilotError(error)) throw error
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to list sessions from ${this.filePath}.`, error)
    }
  }

  close(): void {
    try {
      this.db.close()
    } catch (error) {
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to close SQLite state database ${this.filePath}.`, error)
    }
  }
}

/**
 * Create the configured store implementation.
 * @param options - storage backend, resolved local directory, and optional default preferences.
 * @returns a JSON or SQLite {@link HomeworkStore}.
 */
export function createHomeworkStore(options: {
  storageBackend: StorageBackend
  storageDir: string
  defaultPreferences?: Partial<UserPreferences>
}): HomeworkStore {
  const storeOptions: StoreOptions = {
    storageDir: options.storageDir,
    defaultPreferences: options.defaultPreferences,
  }
  if (options.storageBackend === 'sqlite') return new SqliteHomeworkStore(storeOptions)
  return new JsonHomeworkStore(storeOptions)
}
