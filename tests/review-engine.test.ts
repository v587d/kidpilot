import { describe, expect, it } from 'vitest'
import {
  deriveReviewState,
  estimateMasteryFallback,
  getDueReviewQueue,
  MAX_REVIEW_ROUND,
  REVIEW_INTERVAL_DAYS,
  scheduleNextReview,
} from '../apps/dsh-plugin/src/review-engine.js'
import type { MistakeItemRecord, PracticeRecord } from '../apps/dsh-plugin/src/types.js'

function makePractice(
  result: PracticeRecord['result'],
  ts: string,
): Pick<PracticeRecord, 'result' | 'ts'> {
  return { result, ts }
}

function makeMistake(overrides: Partial<MistakeItemRecord> = {}): MistakeItemRecord {
  return {
    id: 'm1',
    shortId: 'k8P2mQ',
    notebookId: 'nb-math',
    stem: '1 + 1 = ?',
    answer: '2',
    solution: null,
    wrongAnswer: null,
    mistakeType: 'calculation',
    difficulty: 2,
    paperTier: 'A卷',
    gradeTerm: '一年级上',
    topicTags: ['加法'],
    canonicalTopicIds: [],
    prerequisiteIds: [],
    gradingSource: 'deterministic',
    originalImageRef: null,
    sourceSessionId: null,
    masteryProb: null,
    masterySource: null,
    masteryNote: null,
    reviewRound: 0,
    nextReviewAt: null,
    cachedVariant: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

describe('deriveReviewState', () => {
  it('returns new when there are no effective practice records', () => {
    expect(deriveReviewState({ masteryProb: 80 }, [])).toBe('new')
    expect(deriveReviewState({ masteryProb: null }, [{ result: 'unknown' }])).toBe('new')
  })

  it('returns reviewing when records exist but mastery is null or below threshold', () => {
    expect(deriveReviewState({ masteryProb: null }, [{ result: 'correct' }], 50)).toBe('reviewing')
    expect(deriveReviewState({ masteryProb: 49 }, [{ result: 'correct' }], 50)).toBe('reviewing')
  })

  it('returns mastered when records exist and mastery meets or exceeds threshold', () => {
    expect(deriveReviewState({ masteryProb: 50 }, [{ result: 'correct' }], 50)).toBe('mastered')
    expect(deriveReviewState({ masteryProb: 78 }, [{ result: 'wrong' }], 50)).toBe('mastered')
    expect(deriveReviewState({ masteryProb: 65 }, [{ result: 'correct' }], 70)).toBe('reviewing')
  })
})

describe('estimateMasteryFallback', () => {
  it('returns null without effective attempts', () => {
    expect(estimateMasteryFallback([])).toBeNull()
    expect(estimateMasteryFallback([makePractice('unknown', '2026-12-01T00:00:00.000Z')])).toBeNull()
  })

  it('weights recent correct attempts higher than older errors', () => {
    const singleCorrect = estimateMasteryFallback([makePractice('correct', '2026-12-02T00:00:00.000Z')])
    expect(singleCorrect).not.toBeNull()
    expect(singleCorrect!).toBeGreaterThanOrEqual(55)
    expect(singleCorrect!).toBeLessThanOrEqual(60)
    const wrongFirst = estimateMasteryFallback([
      makePractice('wrong', '2026-12-01T00:00:00.000Z'),
      makePractice('correct', '2026-12-02T00:00:00.000Z'),
    ])
    const wrongLast = estimateMasteryFallback([
      makePractice('correct', '2026-12-01T00:00:00.000Z'),
      makePractice('wrong', '2026-12-02T00:00:00.000Z'),
    ])
    expect(wrongFirst).not.toBeNull()
    expect(wrongLast).not.toBeNull()
    expect(wrongFirst!).toBeGreaterThan(wrongLast!)
  })
})

describe('scheduleNextReview', () => {
  const baseNow = new Date('2026-12-10T00:00:00.000Z')

  it('advances across 1, 2, 4, 7, 15 days and graduates on round 6', () => {
    expect(REVIEW_INTERVAL_DAYS).toEqual([1, 2, 4, 7, 15, 30])
    expect(MAX_REVIEW_ROUND).toBe(6)

    const r1 = scheduleNextReview(0, 'correct', baseNow)
    expect(r1.reviewRound).toBe(1)
    expect(r1.nextReviewAt).toBe('2026-12-11T00:00:00.000Z')

    const r2 = scheduleNextReview(1, 'correct', baseNow)
    expect(r2.reviewRound).toBe(2)
    expect(r2.nextReviewAt).toBe('2026-12-12T00:00:00.000Z')

    const r5 = scheduleNextReview(4, 'correct', baseNow)
    expect(r5.reviewRound).toBe(5)
    expect(r5.nextReviewAt).toBe('2026-12-25T00:00:00.000Z')

    const r6 = scheduleNextReview(5, 'correct', baseNow)
    expect(r6.reviewRound).toBe(6)
    expect(r6.nextReviewAt).toBeNull()
  })

  it('resets back to round 1 due in 1 day on wrong answer', () => {
    const res = scheduleNextReview(4, 'wrong', baseNow)
    expect(res.reviewRound).toBe(1)
    expect(res.nextReviewAt).toBe('2026-12-11T00:00:00.000Z')
  })

  it('keeps schedule unchanged on unknown result', () => {
    const res = scheduleNextReview(3, 'unknown', baseNow, '2026-12-14T00:00:00.000Z')
    expect(res).toEqual({ reviewRound: 3, nextReviewAt: '2026-12-14T00:00:00.000Z' })
  })
})

describe('getDueReviewQueue', () => {
  it('filters graduated/future items and sorts earliest due first', () => {
    const now = new Date('2026-12-22T08:00:00.000Z')
    const items = [
      makeMistake({ id: 'future', nextReviewAt: '2026-12-25T00:00:00.000Z' }),
      makeMistake({ id: 'graduated', nextReviewAt: null }),
      makeMistake({ id: 'due-late', nextReviewAt: '2026-12-22T07:00:00.000Z' }),
      makeMistake({ id: 'due-early', nextReviewAt: '2026-12-19T00:00:00.000Z' }),
    ]
    const queue = getDueReviewQueue(items, now)
    expect(queue.map((i) => i.id)).toEqual(['due-early', 'due-late'])
    expect(getDueReviewQueue(items, now, 1).map((i) => i.id)).toEqual(['due-early'])
  })
})
