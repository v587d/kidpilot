import type {
  MistakeItemRecord,
  PracticeRecord,
  PracticeResult,
  ReviewState,
} from './types.js'

/** Spaced-repetition intervals in days for rounds 1 through 6. */
export const REVIEW_INTERVAL_DAYS = [1, 2, 4, 7, 15, 30] as const

/** Maximum Ebbinghaus review round before an item graduates from the due queue. */
export const MAX_REVIEW_ROUND = REVIEW_INTERVAL_DAYS.length

const MS_PER_DAY = 24 * 60 * 60 * 1000

/**
 * Derive the review state strictly from effective practice records and mastery probability.
 *
 * - `new`: no `correct` or `wrong` practice records exist yet.
 * - `reviewing`: has records, and mastery is unknown (`null`) or below `masteryThreshold`.
 * - `mastered`: has records, and mastery is at or above `masteryThreshold`.
 */
export function deriveReviewState(
  item: Pick<MistakeItemRecord, 'masteryProb'>,
  practices: readonly Pick<PracticeRecord, 'result'>[],
  masteryThreshold = 50,
): ReviewState {
  const effectiveCount = practices.filter(
    (p) => p.result === 'correct' || p.result === 'wrong',
  ).length
  if (effectiveCount === 0) return 'new'
  if (item.masteryProb === null || item.masteryProb < masteryThreshold) {
    return 'reviewing'
  }
  return 'mastered'
}

/**
 * Estimate mastery probability deterministically when AI evaluation is unavailable.
 * Uses exponentially recency-weighted accuracy with gentle confidence shrinkage
 * so a single correct attempt does not jump straight to 100%.
 */
export function estimateMasteryFallback(
  practices: readonly Pick<PracticeRecord, 'result' | 'ts'>[],
): number | null {
  const effective = practices
    .filter((p) => p.result === 'correct' || p.result === 'wrong')
    .slice()
    .sort((a, b) => a.ts.localeCompare(b.ts))

  if (effective.length === 0) return null

  let weightedSum = 0
  let totalWeight = 0
  // Older attempts still inform the estimate, but the latest attempt dominates.
  const decay = 0.3

  for (let i = 0; i < effective.length; i += 1) {
    const rec = effective[i]!
    const distanceFromLatest = effective.length - 1 - i
    const weight = Math.pow(decay, distanceFromLatest)
    const value = rec.result === 'correct' ? 1 : 0
    weightedSum += value * weight
    totalWeight += weight
  }

  const rawRate = weightedSum / totalWeight
  // Confidence shrinkage: one correct attempt is about 56%, never 100%.
  const confidence = effective.length / (effective.length + 0.8)
  const estimated = Math.round(rawRate * confidence * 100)
  return Math.max(5, Math.min(96, estimated))
}

/** Updated spaced-repetition schedule computed after one practice result. */
export interface ReviewScheduleUpdate {
  reviewRound: number
  nextReviewAt: string | null
}

/**
 * Compute the next spaced-repetition round and due timestamp after one attempt.
 *
 * - `correct`: advances one round; after completing round 6 (6 consecutive successes
 *   from round 0), graduates with `nextReviewAt = null`.
 * - `wrong`: resets back to round 1, due in 1 day.
 * - `unknown`: leaves schedule unchanged.
 */
export function scheduleNextReview(
  currentRound: number,
  result: PracticeResult,
  now: Date = new Date(),
  currentNextReviewAt: string | null = null,
): ReviewScheduleUpdate {
  if (result === 'unknown') {
    return {
      reviewRound: Math.max(0, Math.min(MAX_REVIEW_ROUND, currentRound)),
      nextReviewAt: currentNextReviewAt,
    }
  }

  if (result === 'wrong') {
    return {
      reviewRound: 1,
      nextReviewAt: new Date(now.getTime() + REVIEW_INTERVAL_DAYS[0] * MS_PER_DAY).toISOString(),
    }
  }

  // result === 'correct'
  const clamped = Math.max(0, currentRound)
  const nextRound = Math.min(MAX_REVIEW_ROUND, clamped + 1)
  if (clamped >= MAX_REVIEW_ROUND - 1) {
    // Completed the 6th round — graduate from the due queue.
    return {
      reviewRound: MAX_REVIEW_ROUND,
      nextReviewAt: null,
    }
  }

  const days = REVIEW_INTERVAL_DAYS[nextRound - 1] ?? REVIEW_INTERVAL_DAYS[0]
  return {
    reviewRound: nextRound,
    nextReviewAt: new Date(now.getTime() + days * MS_PER_DAY).toISOString(),
  }
}

/**
 * Return mistake items currently due for review, ordered earliest-due first.
 * Items with `nextReviewAt === null` (graduated or unscheduled) are excluded.
 */
export function getDueReviewQueue(
  items: readonly MistakeItemRecord[],
  now: Date = new Date(),
  limit?: number,
): MistakeItemRecord[] {
  const cutoffMs = endOfLocalDay(now).getTime()
  const due = items
    .filter((item) => {
      if (item.nextReviewAt === null) return false
      const dueMs = Date.parse(item.nextReviewAt)
      return Number.isFinite(dueMs) && dueMs <= cutoffMs
    })
    .sort((a, b) => {
      const cmp = (a.nextReviewAt ?? '').localeCompare(b.nextReviewAt ?? '')
      if (cmp !== 0) return cmp
      return a.createdAt.localeCompare(b.createdAt)
    })

  if (limit !== undefined && limit >= 0) {
    return due.slice(0, limit)
  }
  return due
}

/**
 * Return the last millisecond of the local calendar day containing `now`.
 * Due queues are day-based so an item scheduled for later today is already due.
 */
export function endOfLocalDay(now: Date = new Date()): Date {
  const end = new Date(now.getTime())
  end.setHours(23, 59, 59, 999)
  return end
}
