import { describe, expect, it } from 'vitest'
import {
  buildActivityHeatmap,
  computeErrorStats,
  computePracticeStats,
} from '../apps/dsh-plugin/src/stats.js'
import type {
  MistakeItemRecord,
  NotebookRecord,
  PracticeRecord,
} from '../apps/dsh-plugin/src/types.js'

const notebooks: NotebookRecord[] = [
  { id: 'nb_math', name: '数学', stage: '上海五四制', subject: 'math', createdAt: '2026-01-01T00:00:00.000Z' },
  { id: 'nb_eng', name: '英语', stage: '上海五四制', subject: 'english', createdAt: '2026-01-01T00:00:00.000Z' },
]

function mistake(overrides: Partial<MistakeItemRecord> = {}): MistakeItemRecord {
  return {
    id: 'm1',
    shortId: 'abc234',
    notebookId: 'nb_math',
    stem: '1+1',
    answer: '2',
    solution: null,
    wrongAnswer: '3',
    mistakeType: 'calculation',
    difficulty: 2,
    paperTier: 'A卷',
    gradeTerm: '七年级上',
    topicTags: ['有理数运算'],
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
    createdAt: '2026-12-20T00:00:00.000Z',
    updatedAt: '2026-12-20T00:00:00.000Z',
    ...overrides,
  }
}

function practice(overrides: Partial<PracticeRecord> = {}): PracticeRecord {
  return {
    id: 'p1',
    mistakeId: 'm1',
    source: 'manual',
    result: 'correct',
    variantStem: null,
    variantAnswer: null,
    gradingSource: 'deterministic',
    examId: null,
    note: null,
    ts: '2026-12-21T10:00:00.000Z',
    ...overrides,
  }
}

describe('error statistics', () => {
  it('aggregates totals, three states, subject distribution and weak topics', () => {
    const mistakes = [
      mistake({ id: 'm1', masteryProb: 70, topicTags: ['有理数运算', '方程'] }),
      mistake({ id: 'm2', shortId: 'def567', notebookId: 'nb_eng', masteryProb: 30, topicTags: ['时态'] }),
      mistake({ id: 'm3', shortId: 'ghi789', masteryProb: null, topicTags: ['方程'] }),
    ]
    const practices = [
      practice({ id: 'p1', mistakeId: 'm1', result: 'correct', ts: '2026-12-21T10:00:00.000Z' }),
      practice({ id: 'p2', mistakeId: 'm2', result: 'wrong', ts: '2026-12-21T11:00:00.000Z' }),
    ]
    const stats = computeErrorStats(mistakes, practices, notebooks, {
      range: 'all',
      now: new Date('2026-12-22T08:00:00.000Z'),
      masteryThreshold: 50,
    })
    expect(stats.totalMistakes).toBe(3)
    expect(stats.masteredCount).toBe(1)
    expect(stats.reviewingCount).toBe(1)
    expect(stats.newCount).toBe(1)
    expect(stats.masteryRate).toBe(33)
    expect(stats.subjectDistribution.map((item) => item.label)).toEqual(['数学', '英语'])
    expect(stats.weakTopics.find((row) => row.tag === '方程')).toMatchObject({ count: 2 })
    expect(stats.trend.reduce((sum, point) => sum + point.added, 0)).toBe(3)
  })

  it('filters by subject and time range', () => {
    const old = mistake({ id: 'old', createdAt: '2026-01-01T00:00:00.000Z', notebookId: 'nb_math' })
    const recent = mistake({ id: 'recent', createdAt: '2026-12-21T00:00:00.000Z', notebookId: 'nb_eng' })
    const stats = computeErrorStats([old, recent], [], notebooks, {
      range: '7d',
      subject: 'english',
      now: new Date('2026-12-22T08:00:00.000Z'),
    })
    expect(stats.totalMistakes).toBe(1)
    expect(stats.subjectDistribution[0]?.subject).toBe('english')
  })
})

describe('practice statistics and heatmap', () => {
  it('builds a 26-week heatmap ending on the current week', () => {
    const heatmap = buildActivityHeatmap(
      [
        practice({ ts: '2026-12-22T01:00:00.000Z' }),
        practice({ id: 'p2', ts: '2026-12-22T02:00:00.000Z' }),
        practice({ id: 'p3', ts: '2026-12-21T03:00:00.000Z' }),
      ],
      { now: new Date('2026-12-22T08:00:00.000Z'), weeks: 26 },
    )
    expect(heatmap).toHaveLength(182)
    expect(heatmap.some((day) => day.count === 2 && day.level === 2)).toBe(true)
    expect(heatmap.every((day) => /^\d{4}-\d{2}-\d{2}$/.test(day.date))).toBe(true)
  })

  it('aggregates accuracy, active days and repeated wrong mistakes', () => {
    const mistakes = [mistake({ id: 'm1' }), mistake({ id: 'm2', shortId: 'def567' })]
    const practices = [
      practice({ id: 'p1', mistakeId: 'm1', result: 'wrong', ts: '2026-12-20T10:00:00.000Z' }),
      practice({ id: 'p2', mistakeId: 'm1', result: 'correct', ts: '2026-12-21T10:00:00.000Z' }),
      practice({ id: 'p3', mistakeId: 'm2', result: 'wrong', ts: '2026-12-21T11:00:00.000Z' }),
      practice({ id: 'p4', mistakeId: 'm2', result: 'wrong', ts: '2026-12-22T11:00:00.000Z' }),
    ]
    const stats = computePracticeStats(mistakes, practices, notebooks, {
      range: 'all',
      now: new Date('2026-12-22T08:00:00.000Z'),
    })
    expect(stats.totalPractices).toBe(4)
    expect(stats.correctCount).toBe(1)
    expect(stats.wrongCount).toBe(3)
    expect(stats.accuracy).toBe(25)
    expect(stats.activeDays).toBe(3)
    expect(stats.repeatedWrong[0]?.mistakeId).toBe('m2')
    expect(stats.repeatedWrong[0]?.wrongCount).toBe(2)
    expect(stats.heatmap).toHaveLength(182)
  })
})
