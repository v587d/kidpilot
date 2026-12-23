import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { validateCanonicalIds } from './canonical.js'
import {
  createExam,
  recordPractice,
  setMistakeTopics,
  submitExamResults,
  upsertMistake,
} from './domain.js'
import {
  KidPilotError,
  KIDPILOT_INVALID_INPUT,
  KIDPILOT_INVALID_STATE_TRANSITION,
  KIDPILOT_QUESTION_NOT_FOUND,
  KIDPILOT_SESSION_NOT_FOUND,
  KIDPILOT_STORAGE_ERROR,
  kidpilotError,
} from './errors.js'
import { promptHintsForPhase } from './hints.js'
import { deriveReviewState, getDueReviewQueue } from './review-engine.js'
import { computeSessionSummary } from './summary.js'
import {
  GRADING_SOURCES,
  MISTAKE_TYPES,
  TUTOR_OUTCOMES,
  TUTOR_PHASES,
  advanceQuestionPhase,
  initialTutorPhase,
  isSolutionUnlocked,
  shouldCompleteSession,
} from './state-machine.js'
import type { HomeworkStore } from './store.js'
import type {
  GradingSource,
  HomeworkQuestionInput,
  HomeworkQuestionRecord,
  MistakeType,
  PracticeRecord,
  ResolvedKidPilotConfig,
  SessionStatus,
  StoredHomeworkSession,
  TutorOutcome,
} from './types.js'

type UnknownRecord = Record<string, unknown>

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function invalidInput(message: string): KidPilotError {
  return kidpilotError(KIDPILOT_INVALID_INPUT, message)
}

function readStore<T>(label: string, operation: () => T): T {
  try {
    return operation()
  } catch (error) {
    if (error instanceof KidPilotError) throw error
    throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to ${label} KidPilot state.`, error)
  }
}

function requireSession(store: HomeworkStore, sessionId: string): StoredHomeworkSession {
  const data = readStore('read', () => store.readSession(sessionId))
  if (!data) {
    throw kidpilotError(KIDPILOT_SESSION_NOT_FOUND, `Homework session "${sessionId}" was not found.`)
  }
  return data
}

function requireQuestion(data: StoredHomeworkSession, questionKey: string): HomeworkQuestionRecord {
  const question = data.questions.find((item) => item.questionKey === questionKey)
  if (!question) {
    throw kidpilotError(
      KIDPILOT_QUESTION_NOT_FOUND,
      `Question "${questionKey}" was not found in session "${data.session.sessionId}".`,
    )
  }
  return question
}

function saveSession(store: HomeworkStore, data: StoredHomeworkSession): void {
  readStore('write', () => {
    store.writeSession(data)
    return true
  })
}

function nowIso(): string {
  return new Date().toISOString()
}

function firstString(raw: UnknownRecord, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = raw[key]
    if (typeof value === 'string') return value
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return undefined
}

const FORBIDDEN_META_KEY = /base64|data[_ -]?url|raw[_ -]?image|image[_ -]?(?:data|bytes|base64)|preview|thumbnail|token|secret|password|credential/i
const BASE64_PAYLOAD = /^[A-Za-z0-9+/=\s]+$/

function validateSourceMetaValue(value: unknown, path: string, depth: number): unknown {
  if (depth > 6) throw invalidInput(`${path} is nested too deeply; sourceMeta only stores lightweight metadata.`)
  if (value === null || typeof value === 'boolean') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw invalidInput(`${path} must be a finite number.`)
    return value
  }
  if (typeof value === 'string') {
    if (/^data:/i.test(value.trim())) {
      throw invalidInput(`${path} must not contain a data URL or raw image payload.`)
    }
    if (value.length >= 128 && BASE64_PAYLOAD.test(value)) {
      throw invalidInput(`${path} looks like Base64 payload data; sourceMeta must only contain metadata.`)
    }
    if (value.length > 4096) {
      throw invalidInput(`${path} is too large for lightweight sourceMeta.`)
    }
    return value
  }
  if (Array.isArray(value)) {
    return value.map((item, index) => validateSourceMetaValue(item, `${path}[${index}]`, depth + 1))
  }
  if (isRecord(value)) {
    const result: UnknownRecord = {}
    for (const [key, nested] of Object.entries(value)) {
      if (FORBIDDEN_META_KEY.test(key)) {
        throw invalidInput(`${path}.${key} is not allowed; sourceMeta must not contain images, Base64, or credentials.`)
      }
      result[key] = validateSourceMetaValue(nested, `${path}.${key}`, depth + 1)
    }
    return result
  }
  throw invalidInput(`${path} must be JSON metadata.`)
}

function normalizeSourceMeta(value: unknown): Record<string, unknown> | null {
  if (value === undefined || value === null) return null
  if (!isRecord(value)) throw invalidInput('sourceMeta must be an object containing metadata only.')
  const validated = validateSourceMetaValue(value, 'sourceMeta', 0)
  return validated as Record<string, unknown>
}

function normalizeQuestions(rawQuestions: unknown): HomeworkQuestionInput[] {
  if (!Array.isArray(rawQuestions) || rawQuestions.length === 0) {
    throw invalidInput('questions must be a non-empty array.')
  }
  const result: HomeworkQuestionInput[] = []
  const seen = new Set<string>()
  rawQuestions.forEach((raw, index) => {
    if (!isRecord(raw)) throw invalidInput(`questions[${index}] must be an object.`)
    const questionKey = firstString(raw, ['questionKey', 'question_key', 'key', 'id', 'questionId'])?.trim()
    if (!questionKey) throw invalidInput(`questions[${index}].questionKey is required.`)
    if (seen.has(questionKey)) throw invalidInput(`Duplicate questionKey "${questionKey}" in questions.`)
    seen.add(questionKey)

    const stem = firstString(raw, ['stem', 'prompt', 'questionText', 'stemSummary', 'questionStem', 'text'])
    if (stem === undefined) throw invalidInput(`questions[${index}].stem is required.`)
    const studentAnswer = firstString(raw, ['studentAnswer', 'student_answer', 'studentAns', 'studentResponse', 'answer'])
    if (studentAnswer === undefined) throw invalidInput(`questions[${index}].studentAnswer is required.`)

    const confidenceValue = raw.ocrConfidence ?? raw.ocr_confidence ?? raw.confidence
    let ocrConfidence: number | null = null
    if (confidenceValue !== undefined && confidenceValue !== null) {
      if (typeof confidenceValue !== 'number' || !Number.isFinite(confidenceValue) || confidenceValue < 0) {
        throw invalidInput(`questions[${index}].ocrConfidence must be a non-negative finite number.`)
      }
      ocrConfidence = confidenceValue
    }
    result.push({ questionKey, stem, studentAnswer, ocrConfidence })
  })
  return result
}

function assertSessionStatus(data: StoredHomeworkSession, allowed: readonly SessionStatus[], action: string): void {
  if (!allowed.includes(data.session.status)) {
    throw kidpilotError(
      KIDPILOT_INVALID_STATE_TRANSITION,
      `Cannot ${action} while session "${data.session.sessionId}" is in status "${data.session.status}".`,
    )
  }
}

/**
 * Register all KidPilot domain tools on the plugin context.
 * @param ctx - Cordis context with the `tools` service.
 * @param config - resolved plugin configuration.
 * @param store - persistence implementation shared by the tool closures.
 * @returns registered tool definitions keyed by tool name.
 */
export function registerKidPilotTools(
  ctx: Context,
  config: ResolvedKidPilotConfig,
  store: HomeworkStore,
): Record<string, ToolDefinition> {
  const renderJson = (_args: unknown, value: unknown) => [
    { type: 'text' as const, text: JSON.stringify(value) },
  ]
  const definitions: Record<string, ToolDefinition> = {}
  const register = (definition: ToolDefinition): void => {
    definitions[definition.name] = definition
    ctx.effect(() => ctx.tools.register(definition))
  }

  register(defineTool({
    name: 'kidpilot_create_homework_session',
    description:
      'Create a KidPilot homework grading session from an OCR-split question list. Store only lightweight metadata in sourceMeta (file name, page count); never pass Base64 image bytes, data URLs, or secrets.',
    parameters: {
      title: { type: 'string', description: 'Optional homework title.' },
      grade: {
        oneOf: [{ type: 'string' }, { type: 'number' }],
        description: 'Optional grade label or number (Shanghai 5·4 system).',
      },
      sourceMeta: {
        type: 'object',
        additionalProperties: true,
        description: 'Optional lightweight upload metadata (file name, page count, MIME type); Base64/image payloads are rejected.',
      },
      questions: {
        type: 'array',
        required: true,
        description: 'OCR-split questions with key, stem summary, student answer, and optional OCR confidence.',
        items: {
          type: 'object',
          additionalProperties: true,
          properties: {
            questionKey: { type: 'string', description: 'Stable question key within this session, e.g. "q1".' },
            key: { type: 'string', description: 'Alias of questionKey.' },
            stem: { type: 'string', description: 'Question stem summary.' },
            prompt: { type: 'string', description: 'Alias of stem.' },
            questionText: { type: 'string', description: 'Alias of stem.' },
            stemSummary: { type: 'string', description: 'Alias of stem.' },
            studentAnswer: { type: 'string', description: 'Student answer as recognized or corrected.' },
            studentAns: { type: 'string', description: 'Alias of studentAnswer.' },
            studentResponse: { type: 'string', description: 'Alias of studentAnswer.' },
            ocrConfidence: { type: 'number', description: 'Raw OCR confidence for the question, if available.' },
            confidence: { type: 'number', description: 'Alias of ocrConfidence.' },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          sessionId: { type: 'string', required: true },
          status: { type: 'string', enum: ['created'], required: true },
          questionCount: { type: 'integer', required: true },
          createdAt: { type: 'string', required: true },
        },
      },
      render: renderJson,
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const questions = normalizeQuestions(args.questions)
      const sourceMeta = normalizeSourceMeta(args.sourceMeta)
      const now = nowIso()
      const sessionId = `hw_${randomUUID()}`
      const session = {
        sessionId,
        title: args.title?.trim() ? args.title : null,
        grade: args.grade ?? null,
        sourceMeta,
        status: 'created' as const,
        questionKeys: questions.map((question) => question.questionKey),
        createdAt: now,
        updatedAt: now,
        completedAt: null,
      }
      const records: HomeworkQuestionRecord[] = questions.map((question, index) => ({
        sessionId,
        questionKey: question.questionKey,
        order: index,
        stem: question.stem,
        studentAnswer: question.studentAnswer,
        ocrConfidence: question.ocrConfidence,
        resultRecorded: false,
        isCorrect: null,
        needsReview: false,
        gradingSource: null,
        mistakeType: null,
        topicIds: [],
        prerequisiteIds: [],
        standardAnswer: null,
        fullSolution: null,
        tutorPhase: 'pending',
        attemptCount: 0,
        maxAttempts: config.maxHintAttempts,
        gradedAt: null,
        updatedAt: now,
      }))
      saveSession(store, { session, questions: records, turns: [] })
      return {
        sessionId,
        status: 'created' as const,
        questionCount: records.length,
        createdAt: now,
      }
    },
  }))

  register(defineTool({
    name: 'kidpilot_record_question_result',
    description:
      'Record grading and mistake attribution for one question. Validate canonical curriculum IDs (@<author>/<project>:<raw_id>) and gradingSource. standardAnswer/fullSolution are stored privately and must not be revealed to the learner until tutoring unlocks them.',
    parameters: {
      sessionId: { type: 'string', required: true, description: 'Homework session ID.' },
      questionKey: { type: 'string', required: true, description: 'Question key inside the session.' },
      isCorrect: { type: 'boolean', description: 'Whether the answer is correct; omit only when needsReview is true.' },
      needsReview: { type: 'boolean', description: 'Mark a subjective/unclear item as needing review.' },
      gradingSource: {
        type: 'string',
        enum: GRADING_SOURCES,
        required: true,
        description: '"deterministic" for question-bank check_answer, or "llm_inferred" for semantic grading.',
      },
      mistakeType: {
        type: 'string',
        enum: MISTAKE_TYPES,
        description: 'Mistake category: careless, calculation, concept, prerequisite_gap, or reading.',
      },
      topicIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'Canonical topic IDs matched from the curriculum; empty when no match exists.',
      },
      standardAnswer: { type: 'string', description: 'Reference answer stored privately behind the tutoring gate.' },
      fullSolution: { type: 'string', description: 'Full solution stored privately behind the tutoring gate.' },
      prerequisiteIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'Canonical prerequisite topic IDs for remediation focus.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          sessionId: { type: 'string', required: true },
          questionKey: { type: 'string', required: true },
          recorded: { type: 'boolean', required: true },
          tutorPhase: { type: 'string', enum: TUTOR_PHASES, required: true },
          sessionStatus: { type: 'string', enum: ['created', 'graded', 'tutoring', 'completed'], required: true },
        },
      },
      render: renderJson,
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const data = requireSession(store, args.sessionId)
      const question = requireQuestion(data, args.questionKey)
      assertSessionStatus(data, ['created', 'graded'], 'record a question result')

      const needsReview = args.needsReview === true
      if (!needsReview && args.isCorrect === undefined) {
        throw invalidInput('isCorrect is required unless needsReview is true.')
      }
      const isCorrect = needsReview ? (args.isCorrect ?? null) : args.isCorrect!
      const topicIds = validateCanonicalIds(args.topicIds, 'topicIds')
      const prerequisiteIds = validateCanonicalIds(args.prerequisiteIds, 'prerequisiteIds')
      const gradingSource = args.gradingSource as GradingSource
      const mistakeType = (args.mistakeType ?? null) as MistakeType | null
      const now = nowIso()

      question.resultRecorded = true
      question.isCorrect = isCorrect
      question.needsReview = needsReview
      question.gradingSource = gradingSource
      question.mistakeType = mistakeType
      question.topicIds = topicIds
      question.prerequisiteIds = prerequisiteIds
      question.standardAnswer = args.standardAnswer ?? null
      question.fullSolution = args.fullSolution ?? null
      question.tutorPhase = initialTutorPhase(isCorrect, needsReview)
      question.attemptCount = 0
      question.gradedAt = now
      question.updatedAt = now

      if (data.session.status === 'created') {
        data.session.status = 'graded'
      }
      data.session.updatedAt = now
      saveSession(store, data)

      return {
        sessionId: data.session.sessionId,
        questionKey: question.questionKey,
        recorded: true,
        tutorPhase: question.tutorPhase,
        sessionStatus: data.session.status,
      }
    },
  }))

  register(defineTool({
    name: 'kidpilot_get_tutor_context',
    description:
      'Get the current heuristic tutoring context for one question. Before reveal/done, standardAnswer and fullSolution are strictly omitted; only stem, student answer, mistake type, prerequisites, hints for the current phase, and progress are returned.',
    parameters: {
      sessionId: { type: 'string', required: true, description: 'Homework session ID.' },
      questionKey: { type: 'string', required: true, description: 'Question key inside the session.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          sessionId: { type: 'string', required: true },
          questionKey: { type: 'string', required: true },
          sessionStatus: {
            type: 'string',
            enum: ['created', 'graded', 'tutoring', 'completed'],
            required: true,
          },
          tutorPhase: { type: 'string', enum: TUTOR_PHASES, required: true },
          attemptCount: { type: 'integer', required: true },
          maxAttempts: { type: 'integer', required: true },
          promptHints: { type: 'array', items: { type: 'string' }, required: true },
          prerequisiteIds: { type: 'array', items: { type: 'string' }, required: true },
          topicIds: { type: 'array', items: { type: 'string' }, required: true },
          stem: { type: 'string', required: true },
          studentAnswer: { type: 'string', required: true },
          mistakeType: {
            oneOf: [{ type: 'string', enum: MISTAKE_TYPES }, { type: 'null' }],
            required: true,
          },
          gradingSource: {
            oneOf: [{ type: 'string', enum: GRADING_SOURCES }, { type: 'null' }],
            required: true,
          },
          unlockedSolution: { type: 'boolean', required: true },
          standardAnswer: { type: 'string' },
          fullSolution: { type: 'string' },
        },
      },
      render: renderJson,
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const data = requireSession(store, args.sessionId)
      const question = requireQuestion(data, args.questionKey)
      assertSessionStatus(data, ['graded', 'tutoring', 'completed'], 'get tutoring context')
      const now = nowIso()
      let mutated = false

      if (question.tutorPhase === 'pending') {
        question.tutorPhase = 'hint_1'
        question.updatedAt = now
        mutated = true
      }
      if (data.session.status === 'graded' && question.tutorPhase !== 'done') {
        data.session.status = 'tutoring'
        data.session.updatedAt = now
        mutated = true
      }
      if (mutated) saveSession(store, data)

      const unlocked = isSolutionUnlocked(question.tutorPhase)
      return {
        sessionId: data.session.sessionId,
        questionKey: question.questionKey,
        sessionStatus: data.session.status,
        tutorPhase: question.tutorPhase,
        attemptCount: question.attemptCount,
        maxAttempts: question.maxAttempts,
        promptHints: promptHintsForPhase(question, question.tutorPhase),
        prerequisiteIds: [...question.prerequisiteIds],
        topicIds: [...question.topicIds],
        stem: question.stem,
        studentAnswer: question.studentAnswer,
        mistakeType: question.mistakeType,
        gradingSource: question.gradingSource,
        unlockedSolution: unlocked,
        ...(unlocked && question.standardAnswer !== null ? { standardAnswer: question.standardAnswer } : {}),
        ...(unlocked && question.fullSolution !== null ? { fullSolution: question.fullSolution } : {}),
      }
    },
  }))

  register(defineTool({
    name: 'kidpilot_advance_tutor_step',
    description:
      'Record the student\'s turn and advance the question tutoring state machine. "correct" moves directly to done, "request_reveal" unlocks the solution, and repeated incorrect/partial attempts progress hint_1→hint_2→hint_3→reveal until maxAttempts is reached.',
    parameters: {
      sessionId: { type: 'string', required: true, description: 'Homework session ID.' },
      questionKey: { type: 'string', required: true, description: 'Question key inside the session.' },
      outcome: {
        type: 'string',
        enum: TUTOR_OUTCOMES,
        required: true,
        description: 'Student outcome for this turn: correct, partial, incorrect, or request_reveal.',
      },
      studentReplySummary: {
        type: 'string',
        description: 'Short summary of the student reply; never include images or sensitive personal data.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          sessionId: { type: 'string', required: true },
          questionKey: { type: 'string', required: true },
          previousPhase: { type: 'string', enum: TUTOR_PHASES, required: true },
          tutorPhase: { type: 'string', enum: TUTOR_PHASES, required: true },
          attemptCount: { type: 'integer', required: true },
          unlockedSolution: { type: 'boolean', required: true },
          sessionStatus: {
            type: 'string',
            enum: ['created', 'graded', 'tutoring', 'completed'],
            required: true,
          },
        },
      },
      render: renderJson,
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const data = requireSession(store, args.sessionId)
      const question = requireQuestion(data, args.questionKey)
      if (data.session.status === 'created') {
        throw kidpilotError(
          KIDPILOT_INVALID_STATE_TRANSITION,
          `Cannot advance tutoring before any question result is recorded in session "${data.session.sessionId}".`,
        )
      }
      if (data.session.status === 'completed' && !(question.tutorPhase === 'reveal' && args.outcome === 'correct')) {
        throw kidpilotError(
          KIDPILOT_INVALID_STATE_TRANSITION,
          `Session "${data.session.sessionId}" is already completed.`,
        )
      }
      const previousPhase = question.tutorPhase
      const transition = advanceQuestionPhase(
        question.tutorPhase,
        question.attemptCount,
        question.maxAttempts,
        args.outcome as TutorOutcome,
      )
      const now = nowIso()
      question.tutorPhase = transition.phase
      question.attemptCount = transition.attemptCount
      question.updatedAt = now
      data.session.status = data.session.status === 'graded' ? 'tutoring' : data.session.status
      data.session.updatedAt = now
      data.turns.push({
        sessionId: data.session.sessionId,
        questionKey: question.questionKey,
        outcome: args.outcome as TutorOutcome,
        studentReplySummary: args.studentReplySummary ?? null,
        phaseBefore: previousPhase,
        phaseAfter: transition.phase,
        attemptCount: transition.attemptCount,
        ts: now,
      })
      if (data.session.status !== 'completed' && shouldCompleteSession(data)) {
        data.session.status = 'completed'
        data.session.completedAt = now
      }
      saveSession(store, data)
      return {
        sessionId: data.session.sessionId,
        questionKey: question.questionKey,
        previousPhase,
        tutorPhase: question.tutorPhase,
        attemptCount: question.attemptCount,
        unlockedSolution: transition.unlockedSolution,
        sessionStatus: data.session.status,
      }
    },
  }))

  register(defineTool({
    name: 'kidpilot_get_session_summary',
    description:
      'Aggregate the current homework session: grading stats, mistake-type breakdown, weak canonical topic IDs, and the next focus prerequisites. Marks the session completed when all questions are graded and all tutoring is terminal.',
    parameters: {
      sessionId: { type: 'string', required: true, description: 'Homework session ID.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: {
            type: 'string',
            enum: ['created', 'graded', 'tutoring', 'completed'],
            required: true,
          },
          stats: {
            type: 'object',
            additionalProperties: false,
            required: true,
            properties: {
              total: { type: 'integer', required: true },
              correct: { type: 'integer', required: true },
              incorrect: { type: 'integer', required: true },
              needsReview: { type: 'integer', required: true },
            },
          },
          mistakeBreakdown: {
            type: 'object',
            additionalProperties: true,
            required: true,
            properties: {
              careless: { type: 'integer' },
              calculation: { type: 'integer' },
              concept: { type: 'integer' },
              prerequisite_gap: { type: 'integer' },
              reading: { type: 'integer' },
            },
          },
          weakTopics: { type: 'array', items: { type: 'string' }, required: true },
          nextFocus: { type: 'array', items: { type: 'string' }, required: true },
        },
      },
      render: renderJson,
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const data = requireSession(store, args.sessionId)
      const now = nowIso()
      if (data.session.status !== 'completed' && shouldCompleteSession(data)) {
        data.session.status = 'completed'
        data.session.completedAt = now
        data.session.updatedAt = now
        saveSession(store, data)
      }

      const summary = computeSessionSummary(data.questions)
      return {
        status: data.session.status,
        stats: summary.stats,
        mistakeBreakdown: summary.mistakeBreakdown,
        weakTopics: summary.weakTopics,
        nextFocus: summary.nextFocus,
      }
    },
  }))

  register(defineTool({
    name: 'kidpilot_upsert_mistake',
    description:
      'Create a v2 mistake-notebook item from a confirmed stem, or merge a similar existing item as a new re-error practice. With mergeIfDuplicate omitted, a duplicate match raises KIDPILOT_DUPLICATE_DETECTED with candidate details; pass false to save as a separate item after user confirmation.',
    parameters: {
      notebookId: { type: 'string', description: 'Notebook container ID; defaults to the first notebook.' },
      stem: { type: 'string', required: true, description: 'Question stem supporting Markdown and LaTeX.' },
      answer: { type: 'string', description: 'Reference answer shown in mistake detail.' },
      solution: { type: 'string', description: 'Worked solution kept for tutoring and exam answer pages.' },
      wrongAnswer: { type: 'string', description: 'The student wrong answer or error excerpt.' },
      mistakeType: { type: 'string', enum: MISTAKE_TYPES, description: 'Primary mistake category (legacy single value).' },
      mistakeTypes: {
        type: 'array',
        items: { type: 'string' },
        description: 'Mistake categories (multi-select): careless, calculation, concept, prerequisite_gap, reading.',
      },
      subject: { type: 'string', description: 'Subject label such as 数学 or 英语; defaults to the notebook subject.' },
      difficulty: { type: 'number', description: 'Difficulty from 1 (easiest) to 5 (hardest); defaults to 3.' },
      paperTier: { type: 'string', description: 'Difficulty group; defaults to 基础 for 1-3 stars and 提高 for 4-5 stars.' },
      gradeTerm: { type: 'string', description: 'Grade/term label such as 七年级上.' },
      topicTags: { type: 'array', items: { type: 'string' }, description: 'Friendly Chinese topic tags.' },
      canonicalTopicIds: { type: 'array', items: { type: 'string' }, description: 'Canonical curriculum topic IDs.' },
      prerequisiteIds: { type: 'array', items: { type: 'string' }, description: 'Canonical prerequisite IDs.' },
      gradingSource: {
        type: 'string',
        enum: GRADING_SOURCES,
        description: 'Transparent grading source: deterministic or llm_inferred.',
      },
      originalImageRef: { type: 'string', description: 'Relative filename in the managed uploads directory; never Base64.' },
      sourceSessionId: { type: 'string', description: 'Optional homework session that produced this item.' },
      masteryProb: { type: 'number', description: 'Optional initial AI mastery estimate (0-100).' },
      masteryNote: { type: 'string', description: 'Optional short human-readable mastery comment.' },
      mergeIfDuplicate: {
        type: 'boolean',
        description: 'True merges into the best similar item; false saves separately; omitted rejects duplicates.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', enum: ['created', 'merged'], required: true },
          mistakeId: { type: 'string', required: true },
          shortId: { type: 'string', required: true },
          reviewState: { type: 'string', enum: ['new', 'reviewing', 'mastered'], required: true },
          similarity: { type: 'number' },
        },
      },
      render: renderJson,
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      return upsertMistake(store, config, args as unknown as Record<string, unknown>)
    },
  }))

  register(defineTool({
    name: 'kidpilot_get_review_queue',
    description:
      'Get today\'s due spaced-repetition queue ordered earliest-due first. Returned items never include reference answers or full solutions.',
    parameters: {
      notebookId: { type: 'string', description: 'Optional notebook filter.' },
      limit: { type: 'number', description: 'Optional maximum number of items to return.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          dueCount: { type: 'integer', required: true },
          items: {
            type: 'array',
            required: true,
            items: {
              type: 'object',
              additionalProperties: true,
              properties: {
                id: { type: 'string', required: true },
                shortId: { type: 'string', required: true },
                stem: { type: 'string', required: true },
                reviewState: { type: 'string', enum: ['new', 'reviewing', 'mastered'], required: true },
                reviewRound: { type: 'integer', required: true },
                nextReviewAt: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true },
                masteryProb: { oneOf: [{ type: 'number' }, { type: 'null' }], required: true },
              },
            },
          },
        },
      },
      render: renderJson,
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      const preferences = store.getPreferences()
      const allItems = store.listMistakes().filter(
        (item) => args.notebookId === undefined || item.notebookId === args.notebookId,
      )
      const due = getDueReviewQueue(allItems, new Date())
      const limit = typeof args.limit === 'number' && Number.isFinite(args.limit)
        ? Math.max(0, Math.floor(args.limit))
        : undefined
      const selected = limit === undefined ? due : due.slice(0, limit)
      const allPractices = store.listPractices()
      const practicesByMistake = new Map<string, PracticeRecord[]>()
      for (const practice of allPractices) {
        const list = practicesByMistake.get(practice.mistakeId)
        if (list) list.push(practice)
        else practicesByMistake.set(practice.mistakeId, [practice])
      }
      return {
        dueCount: due.length,
        items: selected.map((item) => ({
          id: item.id,
          shortId: item.shortId,
          subject: item.subject ?? null,
          mistakeTypes: Array.isArray(item.mistakeTypes) ? item.mistakeTypes : (item.mistakeType ? [item.mistakeType] : []),
          notebookId: item.notebookId,
          stem: item.stem,
          mistakeType: item.mistakeType,
          difficulty: item.difficulty,
          paperTier: item.paperTier,
          gradeTerm: item.gradeTerm,
          topicTags: item.topicTags,
          masteryProb: item.masteryProb,
          masterySource: item.masterySource,
          masteryNote: item.masteryNote,
          reviewRound: item.reviewRound,
          nextReviewAt: item.nextReviewAt,
          createdAt: item.createdAt,
          reviewState: deriveReviewState(item, practicesByMistake.get(item.id) ?? [], preferences.masteryThreshold),
        })),
      }
    },
  }))

  register(defineTool({
    name: 'kidpilot_record_practice',
    description:
      'Record one tutor, variant, exam, manual, or duplicate re-error attempt. Updates rule-based mastery fallback and the 1/2/4/7/15/30-day review schedule, returning the derived review state.',
    parameters: {
      mistakeId: { type: 'string', required: true, description: 'Stable mistake ID or six-character short ID.' },
      source: {
        type: 'string',
        enum: ['tutor', 'variant', 'exam', 'manual', 'dedup_reerror'],
        required: true,
        description: 'Practice origin.',
      },
      result: {
        type: 'string',
        enum: ['correct', 'wrong', 'unknown'],
        required: true,
        description: 'Outcome of this attempt.',
      },
      variantStem: { type: 'string', description: 'Variant question stem, when practicing a variant.' },
      variantAnswer: { type: 'string', description: 'Variant reference answer.' },
      variantSolution: { type: 'string', description: 'Variant worked solution.' },
      gradingSource: {
        type: 'string',
        enum: GRADING_SOURCES,
        description: 'Deterministic answer comparison or AI semantic assessment.',
      },
      examId: { type: 'string', description: 'Paper exam ID when source is exam.' },
      note: { type: 'string', description: 'Short note; never include sensitive personal data.' },
      masteryProb: { type: 'number', description: 'Optional AI mastery estimate (0-100) overriding rule fallback.' },
      masterySource: { type: 'string', enum: ['ai', 'rule'], description: 'Optional mastery source.' },
      masteryNote: { type: 'string', description: 'Optional short mastery explanation.' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mistakeId: { type: 'string', required: true },
          shortId: { type: 'string', required: true },
          practiceId: { type: 'string', required: true },
          reviewState: { type: 'string', enum: ['new', 'reviewing', 'mastered'], required: true },
          masteryProb: { oneOf: [{ type: 'number' }, { type: 'null' }], required: true },
          masterySource: { oneOf: [{ type: 'string', enum: ['ai', 'rule'] }, { type: 'null' }], required: true },
          masteryNote: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true },
          reviewRound: { type: 'integer', required: true },
          nextReviewAt: { oneOf: [{ type: 'string' }, { type: 'null' }], required: true },
          ts: { type: 'string', required: true },
        },
      },
      render: renderJson,
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      return recordPractice(store, config, args as unknown as Record<string, unknown>)
    },
  }))

  register(defineTool({
    name: 'kidpilot_create_exam',
    description:
      'Create a generated paper exam snapshot from selected mistake IDs for A4 printing and later result backfill.',
    parameters: {
      title: { type: 'string', description: 'Optional exam title.' },
      mistakeIds: {
        type: 'array',
        items: { type: 'string' },
        required: true,
        description: 'Mistake IDs or short IDs in desired print order.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          examId: { type: 'string', required: true },
          status: { type: 'string', enum: ['generated'], required: true },
          itemCount: { type: 'integer', required: true },
          title: { type: 'string', required: true },
          createdAt: { type: 'string', required: true },
        },
      },
      render: renderJson,
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      return createExam(store, args as unknown as Record<string, unknown>)
    },
  }))

  register(defineTool({
    name: 'kidpilot_submit_exam_results',
    description:
      'Batch-record paper exam outcomes, write each result back to its source mistake timeline, refresh mastery/review scheduling, and mark the exam completed.',
    parameters: {
      examId: { type: 'string', required: true, description: 'Paper exam ID.' },
      results: {
        type: 'array',
        required: true,
        description: 'Per-mistake outcomes to backfill.',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            mistakeId: { type: 'string', required: true, description: 'Source mistake ID.' },
            result: {
              type: 'string',
              enum: ['correct', 'wrong', 'unknown'],
              required: true,
              description: 'Outcome of the paper attempt.',
            },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          examId: { type: 'string', required: true },
          status: { type: 'string', enum: ['completed'], required: true },
          updatedMistakeIds: { type: 'array', items: { type: 'string' }, required: true },
        },
      },
      render: renderJson,
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      return submitExamResults(store, config, args as unknown as Record<string, unknown>)
    },
  }))

  register(defineTool({
    name: 'kidpilot_set_mistake_topics',
    description:
      'Replace the knowledge points associated with an existing mistake item. Call mcp__kidpilot__search_topics first, then pass the matched canonical topic IDs (format @author/project:raw_id) here. Custom knowledge point names that are not in the curriculum data are also allowed via customKnowledgePoints.',
    parameters: {
      mistakeId: { type: 'string', required: true, description: 'Mistake ID or six-character short ID.' },
      canonicalTopicIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'Canonical curriculum topic IDs matched from mcp__kidpilot__search_topics; replaces the existing list.',
      },
      customKnowledgePoints: {
        type: 'array',
        items: { type: 'string' },
        description: 'Custom knowledge point names not present in the curriculum data; replaces the existing list.',
      },
      prerequisiteIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'Canonical prerequisite topic IDs; replaces the existing list when provided.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          mistakeId: { type: 'string', required: true },
          shortId: { type: 'string', required: true },
          canonicalTopicIds: { type: 'array', items: { type: 'string' }, required: true },
          customKnowledgePoints: { type: 'array', items: { type: 'string' }, required: true },
          prerequisiteIds: { type: 'array', items: { type: 'string' }, required: true },
        },
      },
      render: renderJson,
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      return setMistakeTopics(store, args as unknown as Record<string, unknown>)
    },
  }))

  return definitions
}
