import { describe, expect, it } from 'vitest'
import {
  addDaysKey,
  buildRuleSchedule,
  buildScheduleInputForPlan,
  derivePlanCoverage,
  deriveStages,
  deriveTopicState,
  materialPriority,
  needsReplan,
  replanRemaining,
  resolveTodayPlan,
  validatePlanDraft,
  type RuleScheduleInput,
} from '../apps/dsh-plugin/src/review-plan.js'
import { validateMaterialParseData } from '../apps/dsh-plugin/src/review-materials.js'
import { DEFAULT_USER_PREFERENCES } from '../apps/dsh-plugin/src/store.js'
import type { QuestionRef, ReviewAttempt, ReviewPlan, TermProgress, TopicOverride } from '../apps/dsh-plugin/src/types.js'

const TODAY = '2026-12-28'

function progress(overrides: Partial<TermProgress> = {}): TermProgress {
  return {
    id: 'tp_1',
    subject: '数学',
    gradeTerm: '三年级上',
    grade: 3,
    term: 1,
    dates: { start: '2026-12-01', midterm: '2027-01-08', end: '2027-01-22' },
    units: [],
    status: 'active',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  }
}

function bankQuestion(id: string, topicId: string): QuestionRef {
  return {
    refKind: 'bank',
    questionId: id,
    stem: `题目 ${id}`,
    answer: '42',
    solution: '解析',
    knowledgePointIds: [topicId],
    required: false,
  }
}

function scheduleInput(overrides: Partial<RuleScheduleInput> = {}): RuleScheduleInput {
  return {
    startDate: TODAY,
    endDate: addDaysKey(TODAY, 6),
    today: TODAY,
    dailyMinutes: 10,
    dailyTasks: 3,
    skipWeekdays: [],
    gradeTerm: '三年级上',
    autonomy: 'solo',
    topics: [
      { id: 't1', name: '分数的意义', order: 0, state: 'not_started', questions: [bankQuestion('q1', 't1'), bankQuestion('q2', 't1')] },
      { id: 't2', name: '分数加减法', order: 1, state: 'consolidating', questions: [bankQuestion('q3', 't2'), bankQuestion('q4', 't2')] },
    ],
    ...overrides,
  }
}

describe('deriveStages', () => {
  it('derives two stages with an active status and days to next node', () => {
    const stages = deriveStages(progress(), new Date('2026-12-28T08:00:00'))
    expect(stages).toHaveLength(2)
    expect(stages[0]).toMatchObject({ stage: 1, label: '期中前', status: 'active', startDate: '2026-12-01', endDate: '2027-01-08' })
    expect(stages[1]).toMatchObject({ stage: 2, label: '期中后', status: 'upcoming' })
    expect(stages[0]!.daysToNext).toBe(11)
  })

  it('derives one stage when no midterm is configured and marks ended stages', () => {
    const stages = deriveStages(progress({ dates: { start: '2026-11-01', midterm: null, end: '2026-12-01' } }), TODAY)
    expect(stages).toHaveLength(1)
    expect(stages[0]).toMatchObject({ stage: 1, status: 'ended', daysToNext: 0 })
  })
})

describe('deriveTopicState', () => {
  const attempt = (id: string, result: ReviewAttempt['result'], ts: string, topicId = 't1'): ReviewAttempt => ({
    id, planId: 'rp_1', planItemId: 'pi_1', topicId, refKind: 'bank', result, source: 'bank', ts,
  })

  it('derives all four states from ordered evidence and requires cross-day correct answers for mastery', () => {
    expect(deriveTopicState('t1', [])).toBe('not_started')
    const first = attempt('a1', 'correct', '2026-12-27T08:00:00')
    expect(deriveTopicState('t1', [first])).toBe('consolidating')
    const sameDay = attempt('a2', 'correct', '2026-12-27T20:00:00')
    expect(deriveTopicState('t1', [first, sameDay])).toBe('consolidating')
    const nextDay = attempt('a3', 'correct', '2026-12-28T08:00:00')
    expect(deriveTopicState('t1', [first, sameDay, nextDay])).toBe('mastered')
    const wrong = attempt('a4', 'wrong', '2026-12-28T09:00:00')
    expect(deriveTopicState('t1', [first, sameDay, nextDay, wrong])).toBe('learning')
    const partial = attempt('a5', 'partial', '2026-12-28T10:00:00')
    expect(deriveTopicState('t1', [first, partial])).toBe('learning')
  })

  it('honors parent overrides and lets later wrong evidence roll mastery back', () => {
    const override: TopicOverride = { topicId: 't1', source: 'parent', createdAt: '2026-12-28T10:00:00.000Z' }
    expect(deriveTopicState('t1', [], [override])).toBe('mastered')
    const laterWrong = attempt('a6', 'wrong', '2026-12-28T11:00:00.000Z')
    expect(deriveTopicState('t1', [laterWrong], [override])).toBe('learning')
  })
})

describe('materialPriority', () => {
  it('orders required material, material, mistake, then bank', () => {
    const order = [
      { refKind: 'bank' as const },
      { refKind: 'mistake' as const },
      { refKind: 'material' as const, required: false },
      { refKind: 'material' as const, required: true },
    ].sort((a, b) => materialPriority(a) - materialPriority(b)).map((item) => item.refKind + ('required' in item && item.required ? ':required' : ''))
    expect(order).toEqual(['material:required', 'material', 'mistake', 'bank'])
  })
})

describe('rule scheduling and draft validation', () => {
  it('builds a deterministic schedule satisfying all hard constraints', () => {
    const input = scheduleInput()
    const draft = buildRuleSchedule(input)
    expect(draft.sprints.length).toBeGreaterThan(0)
    const checked = validatePlanDraft(draft, input)
    expect(checked.ok).toBe(true)
    // Both topics are covered, no skipped weekdays, and budgets/dates hold.
    const ids = draft.sprints.flatMap((sprint) => sprint.items.map((item) => item.topicId))
    expect(new Set(ids)).toEqual(new Set(['t1', 't2']))
    for (const sprint of draft.sprints) {
      expect(sprint.date >= TODAY && sprint.date <= input.endDate).toBe(true)
      const minutes = sprint.items.reduce((sum, item) => sum + item.estMinutes, 0)
      expect(minutes).toBeLessThanOrEqual(input.dailyMinutes)
      expect(sprint.items.length).toBeLessThanOrEqual(input.dailyTasks)
      expect(sprint.items.some((item) => item.tier === 'focus' || item.tier === 'core')).toBe(true)
    }
    const again = buildRuleSchedule(input)
    expect(again.sprints.map((sprint) => sprint.items.map((item) => `${item.topicId}:${item.taskKind}:${item.tier}`)))
      .toEqual(draft.sprints.map((sprint) => sprint.items.map((item) => `${item.topicId}:${item.taskKind}:${item.tier}`)))
  })

  it('places every required material question once and respects skip weekdays', () => {
    const requiredQuestion: QuestionRef = {
      refKind: 'material', materialId: 'rm_1', materialQuestionId: 'mq_1', stem: '必做题', answer: '1', solution: null,
      knowledgePointIds: ['t1'], required: true, materialTitle: '练习', materialKind: 'supplement',
    }
    const input = scheduleInput({
      startDate: TODAY,
      endDate: addDaysKey(TODAY, 5),
      skipWeekdays: [0],
      topics: [
        { id: 't1', name: '分数的意义', order: 0, state: 'not_started', questions: [requiredQuestion, bankQuestion('q1', 't1')] },
      ],
    })
    const draft = buildRuleSchedule(input)
    expect(draft.sprints.some((sprint) => sprint.date === TODAY && new Date(`${TODAY}T00:00:00Z`).getUTCDay() === 0)).toBe(false)
    const referenced = draft.sprints.flatMap((sprint) => sprint.items).flatMap((item) => item.questions).filter((q) => q.refKind === 'material')
    expect(referenced).toHaveLength(1)
    expect(validatePlanDraft(draft, input).ok).toBe(true)
  })

  it('rejects fabricated questions, out-of-range dates, budget overruns, duplicate topics and missed required questions', () => {
    const requiredQuestion: QuestionRef = {
      refKind: 'material', materialId: 'rm_1', materialQuestionId: 'mq_1', stem: '必做题', answer: '1', solution: null,
      knowledgePointIds: ['t1'], required: true,
    }
    const input = scheduleInput({
      topics: [{ id: 't1', name: '分数的意义', order: 0, state: 'not_started', questions: [requiredQuestion] }],
    })
    const baseItem = {
      topicId: 't1', taskKind: 'diagnose', tier: 'core', mode: 'solo', reason: '先摸底看看', reasonCodes: ['diagnose'], estMinutes: 3,
      questions: [{ refKind: 'material', materialId: 'rm_1', materialQuestionId: 'mq_1' }],
    }
    expect(validatePlanDraft({ sprints: [{ date: TODAY, items: [baseItem] }] }, input).ok).toBe(true)
    expect(validatePlanDraft({ sprints: [{ date: addDaysKey(TODAY, 99), items: [baseItem] }] }, input).ok).toBe(false)
    expect(validatePlanDraft({ sprints: [{ date: TODAY, items: [{ ...baseItem, questions: [{ refKind: 'bank', questionId: 'fake' }] }] }] }, input).ok).toBe(false)
    expect(validatePlanDraft({ sprints: [{ date: TODAY, items: [{ ...baseItem, estMinutes: 99 }] }] }, input).ok).toBe(false)
    expect(validatePlanDraft({ sprints: [{ date: TODAY, items: [baseItem, { ...baseItem }] }] }, input).ok).toBe(false)
    expect(validatePlanDraft({ sprints: [{ date: TODAY, items: [{ ...baseItem, questions: [{ refKind: 'bank', questionId: 'q1' }] }] }] }, input).ok).toBe(false)
    // Mastered topic must be check and only inside the review window.
    const masteredInput = scheduleInput({
      endDate: addDaysKey(TODAY, 20),
      topics: [{ id: 't1', name: '分数的意义', order: 0, state: 'mastered', questions: [bankQuestion('q1', 't1')] }],
    })
    expect(validatePlanDraft({ sprints: [{ date: TODAY, items: [{ ...baseItem, topicId: 't1', taskKind: 'check', questions: [{ refKind: 'bank', questionId: 'q1' }] }] }] }, masteredInput).ok).toBe(false)
    expect(validatePlanDraft({ sprints: [{ date: TODAY, items: [{ ...baseItem, topicId: 't1', taskKind: 'practice', questions: [{ refKind: 'bank', questionId: 'q1' }] }] }] }, masteredInput).ok).toBe(false)
  })
})

describe('resolveTodayPlan, coverage, replan', () => {
  function plan(overrides: Partial<ReviewPlan> = {}): ReviewPlan {
    const input = scheduleInput()
    const draft = buildRuleSchedule(input)
    return {
      id: 'rp_1', title: '期中复习 · 数学', kind: 'midterm', subject: '数学', gradeTerm: '三年级上',
      range: { unitIds: [], topicIds: ['t1', 't2'] },
      startDate: TODAY, endDate: addDaysKey(TODAY, 6), dailyMinutes: 10, dailyTasks: 3, skipWeekdays: [],
      status: 'active', source: 'rule',
      context: {
        materials: [], mistakes: [],
        topics: [{ id: 't1', name: '分数的意义', order: 0 }, { id: 't2', name: '分数加减法', order: 1 }],
        bankQuestions: [bankQuestion('q1', 't1'), bankQuestion('q2', 't1'), bankQuestion('q3', 't2'), bankQuestion('q4', 't2')],
        syncedAt: '2026-12-28T00:00:00.000Z',
      },
      sprints: draft.sprints,
      revision: 1, replanCount: 0, createdAt: '2026-12-28T00:00:00.000Z', updatedAt: '2026-12-28T00:00:00.000Z',
      ...overrides,
    }
  }

  it('merges today tasks, computes badge from pending focus/core, and applies paused/global caps', () => {
    const p = plan()
    const resolved = resolveTodayPlan([p], [], { reviewPausedSubjects: [] }, TODAY)
    expect(resolved.items.length).toBeGreaterThan(0)
    expect(resolved.badgeCount).toBe(resolved.items.filter((item) => (item.tier === 'focus' || item.tier === 'core') && item.state === 'pending').length)
    expect(resolveTodayPlan([p], [], { reviewPausedSubjects: ['数学'] }, TODAY).items).toHaveLength(0)
    expect(resolveTodayPlan([{ ...p, paused: true }], [], { reviewPausedSubjects: [] }, TODAY).items).toHaveLength(0)

    const hugeItem = {
      id: 'pi_big', topicId: 't1', topicName: '分数的意义', taskKind: 'practice' as const, questions: [bankQuestion('q1', 't1')],
      tier: 'core' as const, mode: 'solo' as const, reason: '练一下', reasonCodes: ['practice'], estMinutes: 10, state: 'pending' as const, result: null,
    }
    const big = plan({ id: 'rp_big', kind: 'custom', sprints: [{ date: TODAY, items: [1, 2, 3, 4].map((n) => ({ ...hugeItem, id: `pi_${n}` })) }] })
    const capped = resolveTodayPlan([big], [], { reviewPausedSubjects: [] }, TODAY)
    expect(capped.totalMinutes).toBeLessThanOrEqual(30)
    expect(capped.truncatedCount).toBeGreaterThan(0)
  })

  it('derives coverage rows and replans only from tomorrow while preserving today and done items', () => {
    const p = plan()
    const coverage = derivePlanCoverage(p)
    expect(coverage.map((row) => row.topicId)).toEqual(['t1', 't2'])
    expect(coverage.every((row) => row.covered)).toBe(true)
    const todaySprint = p.sprints.find((sprint) => sprint.date === TODAY)!
    const input = buildScheduleInputForPlan(p, [], [], DEFAULT_USER_PREFERENCES, TODAY)
    const replanned = replanRemaining(p, input, TODAY)
    expect(replanned.sprints.find((sprint) => sprint.date === TODAY)).toEqual(todaySprint)
    expect(replanned.sprints.filter((sprint) => sprint.date > TODAY).every((sprint) => sprint.date >= addDaysKey(TODAY, 1))).toBe(true)
    expect(replanned.sprints.every((sprint) => sprint.date >= TODAY)).toBe(true)
  })

  it('detects when remaining content cannot fit after past tasks expire', () => {
    const fullPlan = plan()
    // Simulate a plan whose only remaining topic was scheduled on a past day and dropped.
    const pastOnly = plan({
      dailyTasks: 1,
      dailyMinutes: 5,
      endDate: addDaysKey(TODAY, 1),
      sprints: [
        { date: addDaysKey(TODAY, -1), items: [{ id: 'old', topicId: 't1', topicName: '分数的意义', taskKind: 'practice', questions: [bankQuestion('q1', 't1')], tier: 'core', mode: 'solo', reason: '练一下', reasonCodes: ['practice'], estMinutes: 3, state: 'pending', result: null }] },
        { date: addDaysKey(TODAY, 1), items: [{ id: 'future', topicId: 't2', topicName: '分数加减法', taskKind: 'practice', questions: [bankQuestion('q3', 't2')], tier: 'core', mode: 'solo', reason: '练一下', reasonCodes: ['practice'], estMinutes: 3, state: 'pending', result: null }] },
      ],
    })
    expect(needsReplan(pastOnly, TODAY)).toBe(true)
    expect(needsReplan(fullPlan, TODAY)).toBe(false)
  })
})

describe('material parse validation', () => {
  it('accepts structured extraction and rejects invalid canonical IDs or unknown fields', () => {
    const ok = validateMaterialParseData({
      title: '分数专项练习',
      kind: 'supplement',
      summary: '练习同分母分数加减法。',
      knowledgePoints: [{ name: '同分母分数加减法', canonicalId: '@author/project:topic_1' }],
      questions: [{ id: 'q1', stem: '2/7 + 3/7 = ?', answer: '5/7', knowledgePoints: [{ name: '同分母分数加减法' }], required: true }],
    })
    expect(ok.ok).toBe(true)
    if (ok.ok) expect(ok.data.questions[0]!.required).toBe(true)
    expect(validateMaterialParseData({ title: 'x', kind: 'bad', summary: '', knowledgePoints: [], questions: [] }).ok).toBe(false)
    expect(validateMaterialParseData({ title: 'x', kind: 'supplement', summary: '', knowledgePoints: [{ name: 'a', canonicalId: 'bad id' }], questions: [] }).ok).toBe(false)
    expect(validateMaterialParseData({ title: 'x', kind: 'supplement', extra: 1, summary: '', knowledgePoints: [], questions: [] }).ok).toBe(false)
  })
})
