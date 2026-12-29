import { randomUUID } from 'node:crypto'
import { validateCanonicalIds } from './canonical.js'
import { defaultPaperTier, findDuplicateMistake, generateShortId, wrongAnswersDiffer } from './dedup.js'
import {
  KIDPILOT_DUPLICATE_DETECTED,
  KIDPILOT_EXAM_NOT_FOUND,
  KIDPILOT_INVALID_INPUT,
  KIDPILOT_MISTAKE_NOT_FOUND,
  KIDPILOT_NOTEBOOK_NOT_FOUND,
  kidpilotError,
} from './errors.js'
import { buildPaperExamFromSources, type PaperExamSource } from './exam-builder.js'
import {
  deriveReviewState,
  estimateMasteryFallback,
} from './review-engine.js'
import { normalizeMistakeTypeEntry } from './state-machine.js'
import type { HomeworkStore } from './store.js'
import type {
  CachedVariant,
  DifficultyLevel,
  GradingSource,
  MistakeItemRecord,
  MistakeType,
  PracticeRecord,
  PracticeResult,
  PracticeSource,
  ResolvedKidPilotConfig,
  ReviewState,
} from './types.js'

/** Untrusted JSON-like input record validated by the domain layer. */
export type DomainInput = Record<string, unknown>

const GRADING_SOURCES: readonly GradingSource[] = ['deterministic', 'llm_inferred']
const PRACTICE_SOURCES: readonly PracticeSource[] = ['tutor', 'variant', 'exam', 'manual', 'dedup_reerror']
const PRACTICE_RESULTS: readonly PracticeResult[] = ['correct', 'wrong', 'unknown']
const IMAGE_REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

function isRecord(value: unknown): value is DomainInput {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalidInput(message: string): never {
  throw kidpilotError(KIDPILOT_INVALID_INPUT, message)
}

function requiredString(value: unknown, label: string, maxLength = 20000): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    invalidInput(`${label} must be a non-empty string.`)
  }
  if (value.length > maxLength) invalidInput(`${label} is too long (max ${maxLength} characters).`)
  return value.trim()
}

function optionalString(value: unknown, label: string, maxLength = 20000): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') invalidInput(`${label} must be a string or null.`)
  if (value.length > maxLength) invalidInput(`${label} is too long (max ${maxLength} characters).`)
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function optionalText(value: unknown, label: string, maxLength = 20000): string | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string') invalidInput(`${label} must be a string or null.`)
  if (value.length > maxLength) invalidInput(`${label} is too long (max ${maxLength} characters).`)
  return value.trim().length > 0 ? value : null
}

function stringArray(value: unknown, label: string): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) invalidInput(`${label} must be an array of strings.`)
  return value.map((entry, index) => {
    if (typeof entry !== 'string') invalidInput(`${label}[${index}] must be a string.`)
    return entry
  })
}

function normalizeTags(value: unknown): string[] {
  const raw = stringArray(value, 'topicTags')
  const tags: string[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    const tag = entry.trim()
    if (!tag) continue
    if (tag.length > 80) invalidInput('Each topic tag must be 80 characters or fewer.')
    if (!seen.has(tag)) {
      seen.add(tag)
      tags.push(tag)
    }
  }
  if (tags.length > 30) invalidInput('A mistake item can carry at most 30 topic tags.')
  return tags
}

function normalizeCustomKnowledgePoints(value: unknown): string[] {
  const raw = stringArray(value, 'customKnowledgePoints')
  const points: string[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    const point = entry.trim()
    if (!point) continue
    if (point.length > 80) invalidInput('Each custom knowledge point must be 80 characters or fewer.')
    if (!seen.has(point)) {
      seen.add(point)
      points.push(point)
    }
  }
  if (points.length > 30) invalidInput('A mistake item can carry at most 30 custom knowledge points.')
  return points
}

function normalizeDifficulty(value: unknown): DifficultyLevel {
  if (value === undefined || value === null) return 3
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) {
    invalidInput('difficulty must be an integer from 1 to 5.')
  }
  return value as DifficultyLevel
}

function normalizeMistakeTypes(value: unknown, legacyValue: unknown): MistakeType[] {
  const raw = value === undefined || value === null
    ? (legacyValue === undefined || legacyValue === null || legacyValue === '' ? [] : [legacyValue])
    : value
  if (!Array.isArray(raw)) invalidInput('mistakeTypes must be an array of supported mistake categories.')
  const types: MistakeType[] = []
  for (const entry of raw) {
    const normalized = normalizeMistakeTypeEntry(entry)
    if (normalized === null) {
      invalidInput('mistakeTypes contains an unsupported mistake category (custom labels must be 1-10 characters).')
    }
    if (!types.includes(normalized)) types.push(normalized)
  }
  return types
}

const NOTEBOOK_SUBJECT_LABELS: Record<string, string> = {
  math: '数学',
  mathematics: '数学',
  chinese: '语文',
  english: '英语',
  physics: '物理',
  chemistry: '化学',
  biology: '生物',
  history: '历史',
  geography: '地理',
}

function normalizeSubject(value: unknown, notebookSubject?: string): string {
  if (value === undefined || value === null || value === '') {
    return NOTEBOOK_SUBJECT_LABELS[(notebookSubject ?? '').trim().toLowerCase()] ?? '数学'
  }
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > 30) {
    invalidInput('subject must be a short non-empty string.')
  }
  return value.trim()
}

function normalizeGradingSource(value: unknown): GradingSource | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !GRADING_SOURCES.includes(value as GradingSource)) {
    invalidInput('gradingSource must be "deterministic" or "llm_inferred".')
  }
  return value as GradingSource
}

function normalizePaperTier(value: unknown, difficulty: DifficultyLevel): string {
  if (value === undefined || value === null || value === '') return defaultPaperTier(difficulty)
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > 30) {
    invalidInput('paperTier must be a short non-empty string.')
  }
  return value.trim()
}

function normalizeGradeTerm(value: unknown): string {
  if (value === undefined || value === null) return '未指定'
  if (typeof value !== 'string' || value.trim().length > 40) {
    invalidInput('gradeTerm must be a short string.')
  }
  return value.trim() || '未指定'
}

function normalizeMasteryProb(value: unknown, label = 'masteryProb'): number | null {
  if (value === undefined || value === null) return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
    invalidInput(`${label} must be a number between 0 and 100.`)
  }
  return Math.round(value * 10) / 10
}

function normalizeMasterySource(value: unknown): 'ai' | 'rule' | null {
  if (value === undefined || value === null || value === '') return null
  if (value !== 'ai' && value !== 'rule') invalidInput('masterySource must be "ai" or "rule".')
  return value
}

function normalizeImageRef(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !IMAGE_REF_PATTERN.test(value) || value.includes('..')) {
    invalidInput('originalImageRef must be a safe relative filename inside the managed uploads directory.')
  }
  return value
}

function canonicalIds(value: unknown, label: string): string[] {
  const raw = stringArray(value, label)
  return validateCanonicalIds(raw, label)
}

function resolveNotebook(store: HomeworkStore, notebookId: unknown): string {
  if (notebookId === undefined || notebookId === null || notebookId === '') {
    const first = store.listNotebooks()[0]
    if (!first) invalidInput('No notebook is available.')
    return first.id
  }
  if (typeof notebookId !== 'string') invalidInput('notebookId must be a string.')
  const notebook = store.getNotebook(notebookId)
  if (!notebook) {
    throw kidpilotError(KIDPILOT_NOTEBOOK_NOT_FOUND, `Notebook "${notebookId}" was not found.`)
  }
  return notebook.id
}

/**
 * Resolve a mistake by stable ID or six-character short ID.
 * @param store - persistence backend.
 * @param idOrShortId - either identifier.
 * @returns the matching record.
 */
export function requireMistake(store: HomeworkStore, idOrShortId: unknown): MistakeItemRecord {
  if (typeof idOrShortId !== 'string' || idOrShortId.trim().length === 0) {
    invalidInput('mistakeId is required.')
  }
  const key = idOrShortId.trim()
  const item = store.getMistake(key) ?? store.getMistakeByShortId(key)
  if (!item) {
    throw kidpilotError(KIDPILOT_MISTAKE_NOT_FOUND, `Mistake "${key}" was not found.`)
  }
  return item
}

/** Result of replacing the knowledge points associated with one mistake item. */
export interface SetMistakeTopicsResult {
  mistakeId: string
  shortId: string
  canonicalTopicIds: string[]
  customKnowledgePoints: string[]
  prerequisiteIds: string[]
}

/**
 * Replace the knowledge points attached to an existing mistake item.
 * Canonical IDs come from the curriculum datasets; custom names are allowed for knowledge points not in the data.
 * @param store - persistence backend.
 * @param input - mistake identifier plus the fields to replace.
 * @returns the updated knowledge point sets.
 */
export function setMistakeTopics(store: HomeworkStore, input: DomainInput): SetMistakeTopicsResult {
  const item = requireMistake(store, input.mistakeId)
  const patch: Partial<MistakeItemRecord> = {}
  if ('canonicalTopicIds' in input) patch.canonicalTopicIds = canonicalIds(input.canonicalTopicIds, 'canonicalTopicIds')
  if ('customKnowledgePoints' in input) patch.customKnowledgePoints = normalizeCustomKnowledgePoints(input.customKnowledgePoints)
  if ('prerequisiteIds' in input) patch.prerequisiteIds = canonicalIds(input.prerequisiteIds, 'prerequisiteIds')
  if (Object.keys(patch).length === 0) {
    invalidInput('Provide at least one of canonicalTopicIds, customKnowledgePoints, or prerequisiteIds.')
  }
  const updated = store.updateMistake(item.id, patch) ?? item
  return {
    mistakeId: updated.id,
    shortId: updated.shortId,
    canonicalTopicIds: updated.canonicalTopicIds ?? [],
    customKnowledgePoints: updated.customKnowledgePoints ?? [],
    prerequisiteIds: updated.prerequisiteIds ?? [],
  }
}

/** Result of an idempotent mistake upsert (create or duplicate merge). */
export interface UpsertMistakeResult {
  action: 'created' | 'merged'
  mistakeId: string
  shortId: string
  reviewState: ReviewState
  similarity?: number
}

/**
 * Create a mistake, merge a duplicate re-error, or reject an unconfirmed duplicate.
 * @param store - persistence backend.
 * @param config - resolved plugin configuration.
 * @param input - validated at runtime from tool/route arguments.
 * @param now - injectable clock for deterministic tests.
 * @returns created/merged action with review state.
 */
export function upsertMistake(
  store: HomeworkStore,
  config: ResolvedKidPilotConfig,
  input: DomainInput,
  now: Date = new Date(),
): UpsertMistakeResult {
  const stem = requiredString(input.stem, 'stem', 20000)
  const answer = optionalString(input.answer, 'answer', 20000)
  const solution = optionalText(input.solution, 'solution', 40000)
  const wrongAnswer = optionalText(input.wrongAnswer, 'wrongAnswer', 20000)
  const mistakeTypes = normalizeMistakeTypes(input.mistakeTypes, input.mistakeType)
  const mistakeType = mistakeTypes[0] ?? null
  const notebookId = resolveNotebook(store, input.notebookId)
  const notebook = store.getNotebook(notebookId)
  const subject = normalizeSubject(input.subject, notebook?.subject)
  const difficulty = normalizeDifficulty(input.difficulty)
  const paperTier = normalizePaperTier(input.paperTier, difficulty)
  const gradeTerm = normalizeGradeTerm(input.gradeTerm)
  const topicTags = normalizeTags(input.topicTags)
  const topicIds = canonicalIds(input.canonicalTopicIds, 'canonicalTopicIds')
  const customKnowledgePoints = normalizeCustomKnowledgePoints(input.customKnowledgePoints)
  const prerequisiteIds = canonicalIds(input.prerequisiteIds, 'prerequisiteIds')
  const gradingSource = normalizeGradingSource(input.gradingSource)
  const originalImageRef = normalizeImageRef(input.originalImageRef)
  const sourceSessionId = optionalString(input.sourceSessionId, 'sourceSessionId', 200)
  const masteryProb = normalizeMasteryProb(input.masteryProb)
  const masterySource = masteryProb === null ? null : (normalizeMasterySource(input.masterySource) ?? 'ai')
  const masteryNote = optionalString(input.masteryNote, 'masteryNote', 500)
  const source = optionalString(input.source, 'source', 80)
  let origin: MistakeItemRecord['origin']
  if (isRecord(input.origin)) {
    if (input.origin.kind !== 'stage-review' || typeof input.origin.planId !== 'string' || !input.origin.planId) {
      invalidInput('origin must be a stage-review object with planId.')
    }
    origin = {
      kind: 'stage-review',
      planId: input.origin.planId,
      ...(typeof input.origin.planItemId === 'string' ? { planItemId: input.origin.planItemId } : {}),
      ...(typeof input.origin.materialId === 'string' ? { materialId: input.origin.materialId } : {}),
    }
  }
  const mergeIfDuplicate = input.mergeIfDuplicate
  if (mergeIfDuplicate !== undefined && typeof mergeIfDuplicate !== 'boolean') {
    invalidInput('mergeIfDuplicate must be a boolean when provided.')
  }

  const existing = store.listMistakes()
  const preferences = store.getPreferences()
  const match = findDuplicateMistake(stem, existing, preferences.dedupThreshold)
  const timestamp = now.toISOString()

  if (match) {
    if (mergeIfDuplicate === undefined) {
      throw kidpilotError(
        KIDPILOT_DUPLICATE_DETECTED,
        `A similar mistake (${match.item.shortId}) already exists with similarity ${match.similarity.toFixed(2)}.`,
        undefined,
        {
          similarity: match.similarity,
          threshold: preferences.dedupThreshold,
          candidate: {
            id: match.item.id,
            shortId: match.item.shortId,
            stem: match.item.stem,
            wrongAnswer: match.item.wrongAnswer,
            wrongAnswerSame: !wrongAnswersDiffer(match.item.wrongAnswer, wrongAnswer),
            createdAt: match.item.createdAt,
          },
        },
      )
    }
    if (mergeIfDuplicate === true) {
      const allPractices = store.listPractices(match.item.id)
      const existingWrongAnswer = match.item.wrongAnswer
      const wrongAnswerDiffers = wrongAnswersDiffer(existingWrongAnswer, wrongAnswer)
      const newPractice: PracticeRecord = {
        id: `pr_${randomUUID()}`,
        mistakeId: match.item.id,
        source: 'dedup_reerror',
        result: 'wrong',
        variantStem: null,
        variantAnswer: null,
        gradingSource: null,
        examId: null,
        note: wrongAnswerDiffers
          ? '重复导入：同题不同错答，已分别记录'
          : '重复导入：作为原题再错一次记录',
        wrongAnswer,
        ts: timestamp,
      }
      store.addPractice(newPractice)
      const withNew = [...allPractices, newPractice]
      const mastery = estimateMasteryFallback(withNew)
      // Never overwrite an existing wrong answer: fill it only when it was empty.
      // A different incoming wrong answer stays on the practice record above.
      const nextWrongAnswer = existingWrongAnswer !== null && existingWrongAnswer.trim().length > 0
        ? existingWrongAnswer
        : (wrongAnswer ?? existingWrongAnswer)
      // Legacy reviewRound/nextReviewAt/memory fields are read-only and never updated.
      const updated = store.updateMistake(match.item.id, {
        wrongAnswer: nextWrongAnswer,
        masteryProb: mastery,
        masterySource: mastery === null ? null : 'rule',
        masteryNote: mastery === null ? match.item.masteryNote : '规则兜底：按最近练习重新估算',
        updatedAt: timestamp,
      })
      const item = updated ?? match.item
      return {
        action: 'merged',
        mistakeId: item.id,
        shortId: item.shortId,
        reviewState: deriveReviewState(item, withNew, preferences.masteryThreshold),
        similarity: match.similarity,
      }
    }
  }

  const shortId = generateShortId(new Set(existing.map((item) => item.shortId)))
  const item: MistakeItemRecord = {
    id: `mis_${randomUUID()}`,
    shortId,
    notebookId,
    stem,
    answer,
    solution,
    wrongAnswer,
    mistakeType,
    mistakeTypes,
    subject,
    difficulty,
    paperTier,
    gradeTerm,
    topicTags,
    canonicalTopicIds: topicIds,
    customKnowledgePoints,
    prerequisiteIds,
    gradingSource,
    originalImageRef,
    sourceSessionId,
    masteryProb,
    masterySource,
    masteryNote,
    reviewRound: 0,
    nextReviewAt: null,
    cachedVariant: null,
    ...(source ? { source } : {}),
    ...(origin ? { origin } : {}),
    createdAt: timestamp,
    updatedAt: timestamp,
  }
  store.createMistake(item)
  return {
    action: 'created',
    mistakeId: item.id,
    shortId: item.shortId,
    reviewState: 'new',
    ...(match ? { similarity: match.similarity } : {}),
  }
}

/** Result of recording one practice attempt. */
export interface RecordPracticeResult {
  mistakeId: string
  shortId: string
  practiceId: string
  reviewState: ReviewState
  masteryProb: number | null
  masterySource: 'ai' | 'rule' | null
  masteryNote: string | null
  reviewRound: number
  nextReviewAt: string | null
  ts: string
}

/**
 * Record a practice attempt and refresh mastery, review state and spaced-repetition schedule.
 * @param store - persistence backend.
 * @param config - resolved plugin configuration.
 * @param input - practice payload validated at runtime.
 * @param now - injectable clock.
 * @returns the updated review state and schedule fields.
 */
export function recordPractice(
  store: HomeworkStore,
  config: ResolvedKidPilotConfig,
  input: DomainInput,
  now: Date = new Date(),
): RecordPracticeResult {
  const item = requireMistake(store, input.mistakeId)
  const source = input.source
  if (typeof source !== 'string' || !PRACTICE_SOURCES.includes(source as PracticeSource)) {
    invalidInput('source must be one of tutor, variant, exam, manual, dedup_reerror.')
  }
  const result = input.result
  if (typeof result !== 'string' || !PRACTICE_RESULTS.includes(result as PracticeResult)) {
    invalidInput('result must be one of correct, wrong, unknown.')
  }
  const gradingSource = normalizeGradingSource(input.gradingSource)
  const variantStem = optionalText(input.variantStem, 'variantStem', 20000)
  const variantAnswer = optionalString(input.variantAnswer, 'variantAnswer', 20000)
  const variantSolution = optionalText(input.variantSolution, 'variantSolution', 40000)
  const note = optionalString(input.note, 'note', 2000)
  const examId = optionalString(input.examId, 'examId', 200)
  if (examId && !store.getExam(examId)) {
    throw kidpilotError(KIDPILOT_EXAM_NOT_FOUND, `Exam "${examId}" was not found.`)
  }
  const overrideMastery = normalizeMasteryProb(input.masteryProb)
  const overrideMasterySource = normalizeMasterySource(input.masterySource)
  const overrideMasteryNote = optionalString(input.masteryNote, 'masteryNote', 500)

  const timestamp = now.toISOString()
  const existingPractices = store.listPractices(item.id)
  const practice: PracticeRecord = {
    id: `pr_${randomUUID()}`,
    mistakeId: item.id,
    source: source as PracticeSource,
    result: result as PracticeResult,
    variantStem,
    variantAnswer,
    gradingSource,
    examId,
    note,
    ts: timestamp,
  }
  store.addPractice(practice)
  const allPractices = [...existingPractices, practice]
  const preferences = store.getPreferences()

  let masteryProb = item.masteryProb
  let masterySource = item.masterySource
  let masteryNote = item.masteryNote
  if (overrideMastery !== null) {
    masteryProb = overrideMastery
    masterySource = overrideMasterySource ?? 'ai'
    masteryNote = overrideMasteryNote ?? 'AI 评估'
  } else if (result !== 'unknown') {
    const fallback = estimateMasteryFallback(allPractices)
    if (fallback !== null) {
      masteryProb = fallback
      masterySource = 'rule'
      const effectiveCount = allPractices.filter((entry) => entry.result !== 'unknown').length
      masteryNote = overrideMasteryNote ?? `规则兜底：根据 ${effectiveCount} 次有效练习估算`
    }
  }

  const existingVariants = Array.isArray(item.variants) && item.variants.length > 0
    ? item.variants
    : (item.cachedVariant ? [item.cachedVariant] : [])
  let cachedVariant = item.cachedVariant
  let variants = item.variants
  if (source === 'variant' && variantStem && variantAnswer) {
    const stem = variantStem.trim()
    const answer = variantAnswer.trim()
    const matched = existingVariants.find((entry) => entry.stem.trim() === stem)
    if (matched) {
      // Practicing an existing variant keeps its metadata (difficulty, knowledge points, run id).
      cachedVariant = item.cachedVariant ?? matched
    } else {
      const manualVariant: CachedVariant = {
        stem,
        answer,
        ...(variantSolution ? { solution: variantSolution } : {}),
      }
      cachedVariant = manualVariant
      variants = [manualVariant, ...existingVariants]
    }
  }
  // Legacy reviewRound/nextReviewAt/memory are no longer written; stage review is plan-driven.
  const updated = store.updateMistake(item.id, {
    masteryProb,
    masterySource,
    masteryNote,
    cachedVariant,
    ...(variants !== item.variants ? { variants } : {}),
    updatedAt: timestamp,
  }) ?? item
  return {
    mistakeId: updated.id,
    shortId: updated.shortId,
    practiceId: practice.id,
    reviewState: deriveReviewState(updated, allPractices, preferences.masteryThreshold),
    masteryProb: updated.masteryProb,
    masterySource: updated.masterySource,
    masteryNote: updated.masteryNote,
    reviewRound: updated.reviewRound,
    nextReviewAt: updated.nextReviewAt,
    ts: timestamp,
  }
}

/** Result of creating a paper exam. */
export interface CreateExamResult {
  examId: string
  status: 'generated'
  itemCount: number
  title: string
  createdAt: string
}

/**
 * Build and persist a paper exam from selected mistake IDs, optionally appending
 * each selected mistake's cached variant question after the original questions.
 * @param store - persistence backend.
 * @param input - title, mistake ID list, and optional variantMistakeIds list.
 * @param now - injectable clock.
 * @returns exam metadata.
 */
export function createExam(
  store: HomeworkStore,
  input: DomainInput,
  now: Date = new Date(),
): CreateExamResult {
  const rawIds = stringArray(input.mistakeIds, 'mistakeIds')
  const rawVariantIds = stringArray(input.variantMistakeIds, 'variantMistakeIds')
  if (rawIds.length === 0 && rawVariantIds.length === 0) {
    invalidInput('mistakeIds must contain at least one mistake ID.')
  }
  const sources: PaperExamSource[] = []
  const seen = new Set<string>()
  for (const raw of rawIds) {
    const item = requireMistake(store, raw)
    if (seen.has(item.id)) invalidInput(`Duplicate mistakeId "${raw}" in mistakeIds.`)
    seen.add(item.id)
    sources.push({ mistake: item, kind: 'mistake' })
  }
  const seenVariants = new Set<string>()
  for (const raw of rawVariantIds) {
    const item = requireMistake(store, raw)
    if (seenVariants.has(item.id)) invalidInput(`Duplicate mistakeId "${raw}" in variantMistakeIds.`)
    seenVariants.add(item.id)
    const variant = item.cachedVariant
    if (!variant || !variant.stem || !variant.answer) {
      invalidInput(`Mistake "${raw}" has no generated variant to add to the exam.`)
    }
    sources.push({ mistake: item, kind: 'variant', variant })
  }
  const title = input.title === undefined || input.title === null
    ? undefined
    : requiredString(input.title, 'title', 200)
  const exam = buildPaperExamFromSources(sources, { title, now })
  store.createExam(exam)
  return {
    examId: exam.id,
    status: 'generated',
    itemCount: exam.items.length,
    title: exam.title,
    createdAt: exam.createdAt,
  }
}

/** Result of submitting exam answers. */
export interface SubmitExamResultsResult {
  examId: string
  status: 'completed'
  updatedMistakeIds: string[]
}

/**
 * Record every exam answer, sync source mistakes, and mark the exam completed.
 * @param store - persistence backend.
 * @param config - resolved plugin configuration.
 * @param input - exam ID and per-mistake results.
 * @param now - injectable clock.
 * @returns updated mistake IDs and completed status.
 */
export function submitExamResults(
  store: HomeworkStore,
  config: ResolvedKidPilotConfig,
  input: DomainInput,
  now: Date = new Date(),
): SubmitExamResultsResult {
  const examId = requiredString(input.examId, 'examId', 200)
  const exam = store.getExam(examId)
  if (!exam) throw kidpilotError(KIDPILOT_EXAM_NOT_FOUND, `Exam "${examId}" was not found.`)
  if (!Array.isArray(input.results) || input.results.length === 0) {
    invalidInput('results must be a non-empty array.')
  }
  const seenIndexes = new Set<number>()
  const timestamp = now.toISOString()
  const updatedMistakeIds: string[] = []
  const nextItems = exam.items.map((item) => ({ ...item, attempts: [...item.attempts] }))

  for (const [index, raw] of input.results.entries()) {
    if (!isRecord(raw)) invalidInput(`results[${index}] must be an object.`)
    const mistakeId = requiredString(raw.mistakeId, `results[${index}].mistakeId`, 200)
    const result = raw.result
    if (typeof result !== 'string' || !PRACTICE_RESULTS.includes(result as PracticeResult)) {
      invalidInput(`results[${index}].result must be correct, wrong, or unknown.`)
    }
    let itemIndex: number
    if (raw.order !== undefined && raw.order !== null) {
      if (typeof raw.order !== 'number' || !Number.isInteger(raw.order) || raw.order < 0 || raw.order >= nextItems.length) {
        invalidInput(`results[${index}].order must be a valid item index in exam "${examId}".`)
      }
      if (nextItems[raw.order]!.mistakeId !== mistakeId) {
        invalidInput(`results[${index}].order does not match mistake "${mistakeId}" in exam "${examId}".`)
      }
      itemIndex = raw.order
    } else {
      itemIndex = nextItems.findIndex((item, itemIndexCandidate) => item.mistakeId === mistakeId && !seenIndexes.has(itemIndexCandidate))
      if (itemIndex < 0) {
        if (nextItems.some((item) => item.mistakeId === mistakeId)) {
          invalidInput(`Duplicate result for mistake "${mistakeId}".`)
        }
        invalidInput(`Mistake "${mistakeId}" is not part of exam "${examId}".`)
      }
    }
    if (seenIndexes.has(itemIndex)) invalidInput(`Duplicate result for mistake "${mistakeId}".`)
    seenIndexes.add(itemIndex)
    const target = nextItems[itemIndex]!
    target.attempts.push({ ts: timestamp, result: result as PracticeResult })
    const isVariant = target.kind === 'variant'
    recordPractice(store, config, {
      mistakeId,
      source: 'exam',
      result,
      examId,
      note: isVariant ? `试卷回填（变式）：${exam.title}` : `试卷回填：${exam.title}`,
      ...(isVariant ? { variantStem: target.stem, variantAnswer: target.answer } : {}),
    }, now)
    updatedMistakeIds.push(mistakeId)
  }

  store.updateExam(exam.id, {
    status: 'completed',
    items: nextItems,
    completedAt: timestamp,
  })
  return {
    examId: exam.id,
    status: 'completed',
    updatedMistakeIds,
  }
}
