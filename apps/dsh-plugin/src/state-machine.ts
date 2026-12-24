import { KIDPILOT_INVALID_STATE_TRANSITION, kidpilotError } from './errors.js'
import type {
  HomeworkQuestionRecord,
  MistakeType,
  SessionStatus,
  StoredHomeworkSession,
  TutorOutcome,
  TutorPhase,
} from './types.js'

/** All supported session statuses. */
export const SESSION_STATUSES: readonly SessionStatus[] = ['created', 'graded', 'tutoring', 'completed']
/** All supported question tutoring phases. */
export const TUTOR_PHASES: readonly TutorPhase[] = ['pending', 'hint_1', 'hint_2', 'hint_3', 'reveal', 'done']
/** All supported grading sources. */
export const GRADING_SOURCES = ['deterministic', 'llm_inferred'] as const
/** All supported built-in mistake category codes. */
export const MISTAKE_TYPES = ['careless', 'calculation', 'concept', 'prerequisite_gap', 'reading'] as const
/** Maximum length (Unicode code points) of a user-defined mistake label. */
export const CUSTOM_MISTAKE_TYPE_MAX_LENGTH = 10

/**
 * Whether a value is one of the built-in mistake category codes.
 * @param value - candidate mistake category.
 * @returns true for built-in codes only.
 */
export function isBuiltinMistakeType(value: unknown): value is (typeof MISTAKE_TYPES)[number] {
  return typeof value === 'string' && (MISTAKE_TYPES as readonly string[]).includes(value)
}

/**
 * Normalize a built-in code or custom label; custom labels are trimmed and
 * limited to 10 characters without control characters.
 * @param value - untrusted mistake category value.
 * @returns normalized value, or null when invalid.
 */
export function normalizeMistakeTypeEntry(value: unknown): MistakeType | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return null
  if (isBuiltinMistakeType(trimmed)) return trimmed
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null
  if ([...trimmed].length > CUSTOM_MISTAKE_TYPE_MAX_LENGTH) return null
  return trimmed
}
/** All supported tutoring turn outcomes. */
export const TUTOR_OUTCOMES: readonly TutorOutcome[] = ['correct', 'partial', 'incorrect', 'request_reveal']

/**
 * Determine the initial tutor phase after a grading result is recorded.
 * Correct questions are done immediately; wrong questions open at the first
 * hint; items that still need review stay pending until tutoring starts.
 * @param isCorrect - whether the answer was judged correct.
 * @param needsReview - whether the item needs a review pass.
 * @returns initial phase for the question.
 */
export function initialTutorPhase(isCorrect: boolean | null, needsReview: boolean): TutorPhase {
  if (needsReview) return 'pending'
  if (isCorrect === true) return 'done'
  return 'hint_1'
}

/**
 * Whether a phase has unlocked the reference answer and full solution.
 * @param phase - current tutor phase.
 * @returns true only for `reveal` and `done`.
 */
export function isSolutionUnlocked(phase: TutorPhase): boolean {
  return phase === 'reveal' || phase === 'done'
}

/**
 * Whether a question still needs tutoring before a session can complete.
 * @param question - persisted question record.
 * @returns true when the question is wrong or awaiting review.
 */
export function needsTutoring(question: Pick<HomeworkQuestionRecord, 'resultRecorded' | 'isCorrect' | 'needsReview'>): boolean {
  return question.resultRecorded && (question.needsReview || question.isCorrect === false)
}

/**
 * Whether every graded question has reached a terminal tutoring phase.
 * @param data - complete session state.
 * @returns true when all questions have results and none still needs hints.
 */
export function shouldCompleteSession(data: StoredHomeworkSession): boolean {
  if (data.questions.length === 0) return false
  return data.questions.every((question) =>
    question.resultRecorded && (question.tutorPhase === 'done' || question.tutorPhase === 'reveal'),
  )
}

/** Result of applying one tutoring turn to a question. */
export interface TutorStepResult {
  phase: TutorPhase
  attemptCount: number
  unlockedSolution: boolean
}

/**
 * Pure question-level tutoring state transition.
 * @param current - current tutoring phase.
 * @param attemptCount - attempts recorded so far.
 * @param maxAttempts - configured maximum attempts before automatic reveal.
 * @param outcome - student outcome for this turn.
 * @returns the next phase, attempt count, and unlock flag.
 * @throws KidPilotError with `KIDPILOT_INVALID_STATE_TRANSITION` when already done.
 */
export function advanceQuestionPhase(
  current: TutorPhase,
  attemptCount: number,
  maxAttempts: number,
  outcome: TutorOutcome,
): TutorStepResult {
  if (current === 'done') {
    throw kidpilotError(
      KIDPILOT_INVALID_STATE_TRANSITION,
      `Question tutoring is already done; cannot apply outcome "${outcome}".`,
    )
  }

  if (outcome === 'request_reveal') {
    return { phase: 'reveal', attemptCount, unlockedSolution: true }
  }

  const nextAttempts = Math.min(attemptCount + 1, maxAttempts)

  if (outcome === 'correct') {
    return { phase: 'done', attemptCount: nextAttempts, unlockedSolution: true }
  }

  // Once the solution has been revealed it never re-locks; retries stay in reveal.
  if (current === 'reveal') {
    return { phase: 'reveal', attemptCount: nextAttempts, unlockedSolution: true }
  }

  if (nextAttempts >= maxAttempts) {
    return { phase: 'reveal', attemptCount: nextAttempts, unlockedSolution: true }
  }

  switch (current) {
    case 'pending':
      return { phase: 'hint_1', attemptCount: nextAttempts, unlockedSolution: false }
    case 'hint_1':
      return { phase: 'hint_2', attemptCount: nextAttempts, unlockedSolution: false }
    case 'hint_2':
      return { phase: 'hint_3', attemptCount: nextAttempts, unlockedSolution: false }
    case 'hint_3':
      return { phase: 'hint_3', attemptCount: nextAttempts, unlockedSolution: false }
    default:
      return { phase: 'reveal', attemptCount: nextAttempts, unlockedSolution: true }
  }
}
