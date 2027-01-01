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
    // Every non-skipped day gets at least one task, including repeated practice.
    expect(draft.sprints).toHaveLength(7)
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

  it('places every required material question and repeats practice on every non-skipped day', () => {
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
    for (const sprint of draft.sprints) {
      expect(new Date(`${sprint.date}T00:00:00Z`).getUTCDay()).not.toBe(0)
      expect(sprint.items.length).toBeGreaterThan(0)
    }
    const expectedDates = [0, 1, 2, 3, 4, 5].map((offset) => addDaysKey(TODAY, offset))
      .filter((date) => new Date(`${date}T00:00:00Z`).getUTCDay() !== 0)
    expect(draft.sprints.map((sprint) => sprint.date)).toEqual(expectedDates)
    const referenced = draft.sprints.flatMap((sprint) => sprint.items).flatMap((item) => item.questions).filter((q) => q.refKind === 'material')
    expect(referenced.length).toBeGreaterThanOrEqual(1)
    expect(referenced.every((q) => q.materialQuestionId === 'mq_1')).toBe(true)
    expect(validatePlanDraft(draft, input).ok).toBe(true)
  })

  it('fills a 60-day single-topic repetition plan without blank days', () => {
    const input = scheduleInput({
      startDate: TODAY,
      endDate: addDaysKey(TODAY, 59),
      skipWeekdays: [0],
      dailyTasks: 1,
      dailyMinutes: 5,
      topics: [
        { id: 't1', name: '英语单词 apple', order: 0, state: 'not_started', questions: [bankQuestion('word-1', 't1')] },
      ],
    })
    const draft = buildRuleSchedule(input)
    const expectedDates = []
    for (let offset = 0; offset < 60; offset += 1) {
      const date = addDaysKey(TODAY, offset)
      if (new Date(`${date}T00:00:00Z`).getUTCDay() !== 0) expectedDates.push(date)
    }
    expect(draft.sprints.map((sprint) => sprint.date)).toEqual(expectedDates)
    for (const sprint of draft.sprints) {
      expect(sprint.items).toHaveLength(1)
      expect(sprint.items[0]!.topicId).toBe('t1')
      expect(sprint.items[0]!.questions).toHaveLength(1)
    }
    const questionUses = draft.sprints.map((sprint) => sprint.items[0]!.questions[0]!.questionId)
    expect(new Set(questionUses)).toEqual(new Set(['word-1']))
    expect(validatePlanDraft(draft, input).ok).toBe(true)
  })

  it('respects daily caps when many required material questions exist and rejects infeasible plans', () => {
    const required = (index: number): QuestionRef => ({
      refKind: 'material', materialId: 'rm_1', materialQuestionId: `mq_${index}`, stem: `必做 ${index}`, answer: '1', solution: null,
      knowledgePointIds: ['t1'], required: true,
    })
    const questions = [1, 2, 3, 4].map(required)
    const feasible = scheduleInput({
      startDate: TODAY,
      endDate: addDaysKey(TODAY, 6),
      dailyTasks: 1,
      dailyMinutes: 5,
      topics: [{ id: 't1', name: '分数的意义', order: 0, state: 'learning', questions }],
    })
    const draft = buildRuleSchedule(feasible)
    expect(validatePlanDraft(draft, feasible).ok).toBe(true)
    for (const sprint of draft.sprints) {
      expect(sprint.items.length).toBeLessThanOrEqual(1)
      expect(sprint.items.reduce((sum, item) => sum + item.estMinutes, 0)).toBeLessThanOrEqual(5)
      expect(new Set(sprint.items.map((item) => item.topicId)).size).toBe(sprint.items.length)
    }
    const placedRequired = draft.sprints.flatMap((sprint) => sprint.items).flatMap((item) => item.questions)
      .filter((q) => q.refKind === 'material' && q.required).map((q) => q.materialQuestionId)
    expect(new Set(placedRequired)).toEqual(new Set(['mq_1', 'mq_2', 'mq_3', 'mq_4']))

    const impossible = scheduleInput({
      startDate: TODAY,
      endDate: TODAY,
      dailyTasks: 1,
      dailyMinutes: 5,
      topics: [{ id: 't1', name: '分数的意义', order: 0, state: 'learning', questions }],
    })
    expect(() => buildRuleSchedule(impossible)).toThrow(/放不下/)
  })

  it('never repeats the same non-required material question within initial coverage or one day', () => {
    const material = (index: number): QuestionRef => ({
      refKind: 'material', materialId: 'rm_1', materialQuestionId: `mq_${index}`, stem: `材料题 ${index}`, answer: '1', solution: null,
      knowledgePointIds: ['t1'], required: false,
    })
    const input = scheduleInput({
      startDate: TODAY,
      endDate: addDaysKey(TODAY, 3),
      topics: [{ id: 't1', name: '分数的意义', order: 0, state: 'not_started', questions: [material(1), material(2)] }],
    })
    const draft = buildRuleSchedule(input)
    for (const sprint of draft.sprints) {
      const keys = sprint.items.flatMap((item) => item.questions).map((q) => `${q.refKind}:${q.materialId}:${q.materialQuestionId}`)
      expect(new Set(keys).size).toBe(keys.length)
    }
    // First two days cover distinct questions before later days recycle them.
    const firstTwo = draft.sprints.slice(0, 2).map((sprint) => sprint.items[0]!.questions[0]!.materialQuestionId)
    expect(new Set(firstTwo)).toEqual(new Set(['mq_1', 'mq_2']))
    expect(validatePlanDraft(draft, input).ok).toBe(true)
  })

  it('treats dailyTasks as a daily question quota and fills it across topics', () => {
    const topics = Array.from({ length: 5 }, (_, index) => ({
      id: `t${index + 1}`, name: `知识点 ${index + 1}`, order: index, state: 'not_started' as const,
      questions: [1, 2, 3, 4].map((n) => bankQuestion(`t${index + 1}-q${n}`, `t${index + 1}`)),
    }))
    const input = scheduleInput({
      startDate: TODAY, endDate: addDaysKey(TODAY, 2), dailyTasks: 15, dailyMinutes: 25, topics,
    })
    const draft = buildRuleSchedule(input)
    expect(draft.sprints).toHaveLength(3)
    for (const sprint of draft.sprints) {
      const questions = sprint.items.flatMap((item) => item.questions)
      expect(questions).toHaveLength(15)
      expect(new Set(questions.map((q) => q.questionId)).size).toBe(questions.length)
      expect(new Set(sprint.items.map((item) => item.topicId)).size).toBe(sprint.items.length)
      expect(sprint.items.reduce((sum, item) => sum + item.estMinutes, 0)).toBeLessThanOrEqual(25)
    }
    expect(validatePlanDraft(draft, input).ok).toBe(true)
  })

  it('validates daily limits by total question count', () => {
    const threeTopics = [
      { id: 't1', name: '知识点一', order: 0, state: 'not_started' as const, questions: [bankQuestion('q1', 't1'), bankQuestion('q2', 't1')] },
      { id: 't2', name: '知识点二', order: 1, state: 'not_started' as const, questions: [bankQuestion('q3', 't2')] },
      { id: 't3', name: '知识点三', order: 2, state: 'not_started' as const, questions: [bankQuestion('q4', 't3')] },
    ]
    const input = scheduleInput({ endDate: TODAY, dailyTasks: 2, dailyMinutes: 10, topics: threeTopics.slice(0, 2) })
    const item = (topicId: string, questionId: string) => ({
      topicId, taskKind: 'practice', tier: 'core', mode: 'solo', reason: '练一下', reasonCodes: ['practice'], estMinutes: 2,
      questions: [{ refKind: 'bank', questionId }],
    })
    expect(validatePlanDraft({ sprints: [{ date: TODAY, items: [item('t1', 'q1'), item('t2', 'q3')] }] }, input).ok).toBe(true)
    const threeTopicInput = scheduleInput({ endDate: TODAY, dailyTasks: 2, dailyMinutes: 10, topics: threeTopics })
    const tooMany = validatePlanDraft({ sprints: [{ date: TODAY, items: [item('t1', 'q1'), item('t2', 'q3'), item('t3', 'q4')] }] }, threeTopicInput)
    expect(tooMany.ok).toBe(false)
    if (!tooMany.ok) expect(tooMany.errors.some((message) => message.includes('超过每日题量上限'))).toBe(true)
  })

  it('rejects fabricated questions, out-of-range dates, budget overruns, duplicate topics and missed required questions', () => {
    const requiredQuestion: QuestionRef = {
      refKind: 'material', materialId: 'rm_1', materialQuestionId: 'mq_1', stem: '必做题', answer: '1', solution: null,
      knowledgePointIds: ['t1'], required: true,
    }
    const input = scheduleInput({
      endDate: TODAY,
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
    // Mastered topics must still be check tasks, but repetition plans may use them on any day.
    const masteredInput = scheduleInput({
      endDate: TODAY,
      topics: [{ id: 't1', name: '分数的意义', order: 0, state: 'mastered', questions: [bankQuestion('q1', 't1')] }],
    })
    expect(validatePlanDraft({ sprints: [{ date: TODAY, items: [{ ...baseItem, topicId: 't1', taskKind: 'check', questions: [{ refKind: 'bank', questionId: 'q1' }] }] }] }, masteredInput).ok).toBe(true)
    expect(validatePlanDraft({ sprints: [{ date: TODAY, items: [{ ...baseItem, topicId: 't1', taskKind: 'practice', questions: [{ refKind: 'bank', questionId: 'q1' }] }] }] }, masteredInput).ok).toBe(false)
    // Missing a required available date is rejected even when another day is present.
    const twoDayInput = scheduleInput({ endDate: addDaysKey(TODAY, 1), topics: input.topics })
    expect(validatePlanDraft({ sprints: [{ date: TODAY, items: [baseItem] }] }, twoDayInput).ok).toBe(false)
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
    const big = plan({ id: 'rp_big', kind: 'custom', sprints: [{ date: TODAY, items: Array.from({ length: 13 }, (_, n) => ({ ...hugeItem, id: `pi_${n}` })) }] })
    const capped = resolveTodayPlan([big], [], { reviewPausedSubjects: [] }, TODAY)
    expect(capped.totalMinutes).toBeLessThanOrEqual(120)
    expect(capped.items).toHaveLength(12)
    expect(capped.truncatedCount).toBe(1)
  })

  it('allocates required tasks across all plans before any bonus task', () => {
    const makeItem = (id: string, tier: 'focus' | 'core' | 'bonus', estMinutes: number) => ({
      id, topicId: `t-${id}`, topicName: id, taskKind: 'practice' as const, questions: [bankQuestion(`q-${id}`, `t-${id}`)],
      tier, mode: 'solo' as const, reason: '练习', reasonCodes: ['practice'], estMinutes, state: 'pending' as const, result: null,
    })
    const math = plan({
      id: 'rp_math', subject: '数学', kind: 'midterm', createdAt: '2026-12-01T00:00:00.000Z',
      sprints: [{ date: TODAY, items: [makeItem('a1', 'focus', 40), makeItem('a2', 'core', 30), makeItem('a3', 'bonus', 40)] }],
    })
    const chinese = plan({
      id: 'rp_cn', subject: '语文', kind: 'final', createdAt: '2026-12-02T00:00:00.000Z',
      sprints: [{ date: TODAY, items: [makeItem('b1', 'focus', 20), makeItem('b2', 'core', 10)] }],
    })
    const resolved = resolveTodayPlan([math, chinese], [], { reviewPausedSubjects: [] }, TODAY)
    expect(resolved.items.map((item) => item.id)).toEqual(['a1', 'a2', 'b1', 'b2'])
    expect(resolved.items.some((item) => item.tier === 'bonus')).toBe(false)
    expect(resolved.truncatedCount).toBe(1)
    expect(resolved.totalMinutes).toBe(100)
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

  it('attaches all matching mistakes as candidates regardless of topic state (no cap, no learning-only filter)', () => {
    const mistakes = Array.from({ length: 6 }, (_, index) => ({
      mistakeId: `mis_${index}`,
      shortId: `s${index}`,
      topicId: 't1',
      stem: `错题题干 ${index}`,
      wrongAnswer: '错答',
      answer: '正答',
      solution: null,
      knowledgePointNames: ['分数的意义'],
    }))
    const withMistakes = plan({
      context: {
        materials: [],
        mistakes,
        topics: [{ id: 't1', name: '分数的意义', order: 0 }],
        bankQuestions: [bankQuestion('q1', 't1')],
        syncedAt: '2026-12-28T00:00:00.000Z',
      },
    })
    const input = buildScheduleInputForPlan(withMistakes, [], [], DEFAULT_USER_PREFERENCES, TODAY)
    expect(input.topics?.[0]?.state).toBe('not_started')
    const mistakeRefs = (input.topics?.[0]?.questions ?? []).filter((question) => question.refKind === 'mistake')
    expect(mistakeRefs.map((question) => question.mistakeId)).toEqual(['mis_0', 'mis_1', 'mis_2', 'mis_3', 'mis_4', 'mis_5'])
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
