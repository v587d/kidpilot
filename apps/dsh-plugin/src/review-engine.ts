import type {
  MistakeItemRecord,
  PracticeRecord,
  PracticeResult,
  ReviewMemoryState,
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
  /** Present only when the memory scheduler produced this update. */
  memory?: ReviewMemoryState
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

/* ============================================================================
 * Memory-model scheduler (PRD 今日复习计划 §5.6 / ADR 0006 §2.1)
 * ========================================================================== */

/** Target recall probability at the next due date. */
export const DEFAULT_TARGET_RECALL = 0.9
/** Retention curve factor from the FSRS-style power law: R(t, S) = (1 + F * t / S) ^ -0.5. */
export const MEMORY_RETENTION_FACTOR = 19 / 81
/** Upper bound for stability (days) so intervals never explode. */
export const MAX_MEMORY_STABILITY = 365
/** Lower bound for stability (days). */
export const MIN_MEMORY_STABILITY = 1

function clampMemoryStability(value: number): number {
  if (!Number.isFinite(value)) return MIN_MEMORY_STABILITY
  return Math.min(MAX_MEMORY_STABILITY, Math.max(MIN_MEMORY_STABILITY, Math.round(value * 100) / 100))
}

/** Review outcome plus the next memory state after one graded attempt. */
export interface MemoryScheduleUpdate {
  reviewRound: number
  nextReviewAt: string | null
  memory: ReviewMemoryState
}

/**
 * Estimate initial memory state for a record saved before the memory model existed.
 * Uses the legacy round (interval days) and item difficulty; never resets history.
 */
export function initialMemoryFor(
  item: Pick<MistakeItemRecord, 'reviewRound' | 'nextReviewAt' | 'difficulty'>,
): ReviewMemoryState {
  const level = typeof item.difficulty === 'number' && Number.isFinite(item.difficulty)
    ? Math.max(1, Math.min(5, Math.round(item.difficulty)))
    : 3
  const difficulty = Math.max(1, Math.min(10, 4 + level))
  const round = Math.max(0, Math.min(MAX_REVIEW_ROUND, Math.round(item.reviewRound)))
  let stability = 1
  if (round >= MAX_REVIEW_ROUND && item.nextReviewAt === null) stability = 60
  else if (round >= 1) stability = REVIEW_INTERVAL_DAYS[round - 1] ?? 1
  return { stability, difficulty, lastReviewedAt: null }
}

/** Resolve the effective memory state: stored `memory` or a legacy estimate. */
export function resolveMemory(
  item: Pick<MistakeItemRecord, 'reviewRound' | 'nextReviewAt' | 'difficulty' | 'memory'>,
): ReviewMemoryState {
  const memory = item.memory
  if (
    memory
    && typeof memory.stability === 'number' && Number.isFinite(memory.stability) && memory.stability > 0
    && typeof memory.difficulty === 'number' && Number.isFinite(memory.difficulty)
  ) {
    return {
      stability: clampMemoryStability(memory.stability),
      difficulty: Math.max(1, Math.min(10, memory.difficulty)),
      lastReviewedAt: typeof memory.lastReviewedAt === 'string' ? memory.lastReviewedAt : null,
    }
  }
  return initialMemoryFor(item)
}

/** Power-law forgetting curve: recall probability after `elapsedDays` at stability `stability`. */
export function memoryRetrievability(memory: ReviewMemoryState, now: Date, anchorIso?: string | null): number {
  const anchor = anchorIso ?? memory.lastReviewedAt
  if (!anchor) return 1
  const anchorMs = Date.parse(anchor)
  if (!Number.isFinite(anchorMs)) return 1
  const elapsedDays = Math.max(0, (now.getTime() - anchorMs) / MS_PER_DAY)
  const r = Math.pow(1 + MEMORY_RETENTION_FACTOR * elapsedDays / memory.stability, -0.5)
  return Math.max(0, Math.min(1, r))
}

/** Days from now until recall probability decays to `target` (default 0.9 => stability days). */
export function memoryIntervalDays(stability: number, target: number = DEFAULT_TARGET_RECALL): number {
  const clampedTarget = Math.max(0.5, Math.min(0.99, target))
  const days = stability / MEMORY_RETENTION_FACTOR * (Math.pow(clampedTarget, -2) - 1)
  return Math.max(0.5, days)
}

/**
 * Compute the next review schedule from the memory state after one attempt.
 * - `correct`: stability grows (less for hard items, more when overdue), due after the new stability.
 * - `wrong`: stability collapses toward 1 day, due about 1 day later, round resets to 1.
 * - `unknown`: schedule and memory unchanged.
 */
export function scheduleNextReviewWithMemory(
  item: Pick<MistakeItemRecord, 'reviewRound' | 'nextReviewAt' | 'difficulty' | 'memory'>,
  result: PracticeResult,
  now: Date = new Date(),
  target: number = DEFAULT_TARGET_RECALL,
): MemoryScheduleUpdate {
  const current = resolveMemory(item)
  const round = Math.max(0, Math.min(MAX_REVIEW_ROUND, item.reviewRound))

  if (result === 'unknown') {
    return { reviewRound: round, nextReviewAt: item.nextReviewAt, memory: current }
  }

  const timestamp = now.toISOString()

  if (result === 'wrong') {
    const stability = clampMemoryStability(Math.min(3, Math.max(MIN_MEMORY_STABILITY, current.stability * 0.3)))
    const days = Math.max(1, Math.round(memoryIntervalDays(stability, target)))
    return {
      reviewRound: 1,
      nextReviewAt: new Date(now.getTime() + days * MS_PER_DAY).toISOString(),
      memory: { stability, difficulty: current.difficulty, lastReviewedAt: timestamp },
    }
  }

  // result === 'correct'
  const nextRound = Math.min(MAX_REVIEW_ROUND, round + 1)
  const dueMs = item.nextReviewAt ? Date.parse(item.nextReviewAt) : Number.NaN
  const overdueDays = Number.isFinite(dueMs) ? Math.max(0, (now.getTime() - dueMs) / MS_PER_DAY) : 0
  const retrievability = memoryRetrievability(current, now)
  let growth = Math.max(1.3, 3.2 - 0.2 * current.difficulty)
  if (item.nextReviewAt !== null && Number.isFinite(dueMs) && overdueDays > 0) growth *= 1.15
  else if (round > 0 && retrievability > 0.97) growth *= 0.9
  const stability = clampMemoryStability(current.stability * growth)
  const days = Math.max(1, memoryIntervalDays(stability, target))
  return {
    reviewRound: nextRound,
    nextReviewAt: new Date(now.getTime() + days * MS_PER_DAY).toISOString(),
    memory: { stability, difficulty: current.difficulty, lastReviewedAt: timestamp },
  }
}
