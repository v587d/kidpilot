import { describe, expect, it } from 'vitest'
import {
  buildActivityHeatmap,
  buildReviewActivityStats,
  computeErrorStats,
  computePracticeStats,
} from '../apps/dsh-plugin/src/stats.js'
import type {
  MistakeItemRecord,
  NotebookRecord,
  PracticeRecord,
  ReviewActivity,
  ReviewAttempt,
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

describe('review execution heatmap', () => {
  const localTs = (day: number, hour = 10) => new Date(2026, 11, day, hour, 0, 0).toISOString()
  const activity = (id: string, kind: ReviewActivity['kind'], day: number, extra: Partial<ReviewActivity> = {}): ReviewActivity => ({
    id, kind, ts: localTs(day), date: `2026-12-${String(day).padStart(2, '0')}`, ...extra,
  })
  const attempt = (id: string, day: number): ReviewAttempt => ({
    id, planId: 'rp_1', planItemId: 'pi_1', topicId: 't1', result: 'correct', refKind: 'bank', source: 'bank', ts: localTs(day),
  })

  it('counts login, task starts, answers and prints, applying per-day dedupe and streaks', () => {
    const activities = [
      activity('a1', 'login', 28), activity('a2', 'login', 28),
      activity('a3', 'login', 29), activity('a4', 'login', 30),
      activity('a5', 'task_start', 30, { planItemId: 'pi_1' }),
      activity('a6', 'task_start', 30, { planItemId: 'pi_1' }),
      activity('a7', 'task_start', 30, { planItemId: 'pi_2' }),
      activity('a8', 'task_start', 29, { planItemId: 'pi_1' }),
      activity('a9', 'print', 30, { questionCount: 2 }),
      activity('a10', 'print', 30, { questionCount: 1 }),
    ]
    const attempts = [attempt('ra1', 29), attempt('ra2', 30)]
    const stats = buildReviewActivityStats(activities, attempts, { now: new Date(2026, 11, 30, 12, 0, 0), weeks: 53 })
    expect(stats.days).toHaveLength(371)
    expect(stats.today).toBe('2026-12-30')
    expect(stats.days[0]!.date).toBe('2025-12-29')
    expect(stats.days[stats.days.length - 1]!.date).toBe('2027-01-03')
    const todayCell = stats.days.find((day) => day.date === '2026-12-30')!
    expect(todayCell.count).toBe(6)
    expect(todayCell.level).toBe(3)
    expect(todayCell.kinds).toEqual({ login: 1, task_start: 2, answer: 1, print: 2 })
    expect(stats.kindTotals).toEqual({ login: 3, task_start: 3, answer: 2, print: 2 })
    expect(stats.totalCount).toBe(10)
    expect(stats.activeDays).toBe(3)
    expect(stats.todayCount).toBe(6)
    expect(stats.currentStreak).toBe(3)
    expect(stats.longestStreak).toBe(3)
    expect(stats.rangeLabel).toBe('近一年')
  })

  it('keeps a current streak alive through yesterday and caps at 53 weeks', () => {
    const activities = [activity('a1', 'login', 28), activity('a2', 'login', 29)]
    const stats = buildReviewActivityStats(activities, [], { now: new Date(2026, 11, 30, 9, 0, 0), weeks: 99 })
    expect(stats.weeks).toBe(53)
    expect(stats.todayCount).toBe(0)
    expect(stats.currentStreak).toBe(2)
    expect(stats.days.every((day) => ['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03'].includes(day.date) ? day.count === 0 : true)).toBe(true)
  })
})
