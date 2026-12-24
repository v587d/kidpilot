import { MISTAKE_TYPES } from './state-machine.js'
import type { HomeworkQuestionRecord } from './types.js'

/** Aggregated grading and remediation summary for one homework session. */
export interface SessionSummaryData {
  stats: {
    total: number
    correct: number
    incorrect: number
    needsReview: number
  }
  /** Counts keyed by built-in category code or custom mistake label. */
  mistakeBreakdown: Record<string, number>
  weakTopics: string[]
  nextFocus: string[]
}

/**
 * Aggregate persisted questions into session stats, mistake breakdown, weak
 * topics, and prerequisite-focused next steps.
 * @param questions - persisted question records for one session.
 * @returns deterministic summary data.
 */
export function computeSessionSummary(questions: readonly HomeworkQuestionRecord[]): SessionSummaryData {
  let correct = 0
  let incorrect = 0
  let needsReview = 0
  const mistakeBreakdown: Record<string, number> = {}
  for (const type of MISTAKE_TYPES) {
    const count = questions.filter((question) => question.mistakeType === type).length
    if (count > 0) mistakeBreakdown[type] = count
  }
  for (const question of questions) {
    const type = question.mistakeType
    if (!type || Object.prototype.hasOwnProperty.call(mistakeBreakdown, type)) continue
    mistakeBreakdown[type] = questions.filter((entry) => entry.mistakeType === type).length
  }
  for (const question of questions) {
    if (!question.resultRecorded) continue
    if (question.needsReview) {
      needsReview += 1
    } else if (question.isCorrect === true) {
      correct += 1
    } else if (question.isCorrect === false) {
      incorrect += 1
    }
  }

  const attention = questions.filter(
    (question) => question.resultRecorded && (question.needsReview || question.isCorrect === false),
  )
  const topicCounts = new Map<string, number>()
  const topicOrder: string[] = []
  for (const question of attention) {
    for (const topicId of question.topicIds) {
      if (!topicCounts.has(topicId)) topicOrder.push(topicId)
      topicCounts.set(topicId, (topicCounts.get(topicId) ?? 0) + 1)
    }
  }
  const weakTopics = topicOrder.sort((a, b) => (topicCounts.get(b) ?? 0) - (topicCounts.get(a) ?? 0))

  const orderedAttention = [
    ...attention.filter((question) => question.mistakeType === 'prerequisite_gap'),
    ...attention.filter((question) => question.mistakeType !== 'prerequisite_gap'),
  ]
  const prerequisiteIds: string[] = []
  for (const question of orderedAttention) {
    for (const id of question.prerequisiteIds) {
      if (!prerequisiteIds.includes(id)) prerequisiteIds.push(id)
    }
  }
  const nextFocus = prerequisiteIds.length > 0 ? prerequisiteIds : [...weakTopics]

  return {
    stats: {
      total: questions.length,
      correct,
      incorrect,
      needsReview,
    },
    mistakeBreakdown,
    weakTopics,
    nextFocus,
  }
}
