/**
 * Pure domain logic for stage-review plans: term stages, knowledge-point state,
 * deterministic rule scheduling, hard-constraint validation, today resolution
 * and automatic replan detection (PRD §5 / ADR 0007).
 * @module
 */
import { randomUUID } from 'node:crypto'
import { KIDPILOT_INVALID_INPUT, kidpilotError } from './errors.js'
import type {
  PlanContext,
  PlanContextMaterial,
  PlanItem,
  PlanTaskKind,
  QuestionRef,
  ReviewAttempt,
  ReviewAutonomy,
  ReviewMaterialKind,
  ReviewPlan,
  ReviewPlanMode,
  ReviewPlanPhase,
  ReviewPlanTier,
  ReviewSprint,
  ReviewState,
  ReviewMaterial,
  TermProgress,
  TopicOverride,
  TopicState,
  UserPreferences,
} from './types.js'

/** Maximum manual replans allowed per plan per day. */
export const REVIEW_PLAN_MAX_REPLANS = 3
/** Inclusive bounds for `preferences.reviewPlanSize`. */
export const REVIEW_PLAN_SIZE_MIN = 1
export const REVIEW_PLAN_SIZE_MAX = 100
/** Inclusive bounds for `preferences.reviewPlanMinutes`. */
export const REVIEW_PLAN_MINUTES_MIN = 5
export const REVIEW_PLAN_MINUTES_MAX = 120
/** Global per-day safety caps when several active plans merge (GLOBAL_DAILY_TASKS counts questions). */
export const GLOBAL_DAILY_MINUTES = REVIEW_PLAN_MINUTES_MAX
export const GLOBAL_DAILY_TASKS = REVIEW_PLAN_SIZE_MAX
/** Maximum inclusive span of one plan, in calendar days. */
export const REVIEW_PLAN_HORIZON_DAYS = 60
/** Legacy mastered-topic review window (kept for compatibility; newer plans practice daily). */
export const MASTERED_REVIEW_WINDOW_DAYS = 7
/** Maximum kid-readable reason length. */
export const REVIEW_REASON_MAX = 24
/** Maximum bonus items in one sprint. */
export const REVIEW_BONUS_MAX = 2
/** Material kinds shown in the UI. */
export const REVIEW_MATERIAL_KINDS: readonly ReviewMaterialKind[] = ['supplement', 'handout', 'exam', 'worksheet', 'notes', 'other']

const MS_PER_DAY = 24 * 60 * 60 * 1000

/** Local calendar day key `YYYY-MM-DD`. */
export function localDateKey(now: Date | string): string {
  if (typeof now === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(now)) return now
    const parsed = new Date(now)
    if (!Number.isNaN(parsed.getTime())) return localDateKey(parsed)
    return now.slice(0, 10)
  }
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function isDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

/** Add calendar days to a `YYYY-MM-DD` key. */
export function addDaysKey(key: string, days: number): string {
  const date = new Date(`${key}T00:00:00Z`)
  return new Date(date.getTime() + days * MS_PER_DAY).toISOString().slice(0, 10)
}

/** Whole-day difference `b - a` for `YYYY-MM-DD` keys. */
export function diffDaysKey(a: string, b: string): number {
  return Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / MS_PER_DAY)
}

/** Weekday (0 = Sunday) of a `YYYY-MM-DD` key. */
export function weekdayOfKey(key: string): number {
  return new Date(`${key}T00:00:00Z`).getUTCDay()
}

/** Grade band used by default autonomy: grades 1-2 (and unknown) are lower; grade 3+ upper. */
export function gradeBand(gradeTerm: string | null | undefined): 'lower' | 'upper' {
  const text = String(gradeTerm ?? '').trim()
  if (!text) return 'lower'
  if (/高[一二三]/.test(text)) return 'upper'
  const match = /([一二三四五六七八九]|\d{1,2})\s*年级/.exec(text)
  if (!match) return 'lower'
  const token = match[1]!
  if (token === '一' || token === '二' || token === '1' || token === '2') return 'lower'
  return 'upper'
}

/** Derive who performs a review task by default. */
export function deriveReviewMode(preferences: Pick<UserPreferences, 'reviewAutonomy'>, gradeTerm: string | null | undefined): ReviewPlanMode {
  if (preferences.reviewAutonomy === 'together' || preferences.reviewAutonomy === 'solo') return preferences.reviewAutonomy
  return gradeBand(gradeTerm) === 'lower' ? 'together' : 'solo'
}

/** Clamp and default plan quota values from preferences. */
export function planQuotaFromPreferences(preferences: Pick<UserPreferences, 'reviewPlanSize' | 'reviewPlanMinutes'>): {
  dailyTasks: number
  dailyMinutes: number
} {
  const dailyTasks = Number.isInteger(preferences.reviewPlanSize)
    ? Math.max(REVIEW_PLAN_SIZE_MIN, Math.min(REVIEW_PLAN_SIZE_MAX, preferences.reviewPlanSize))
    : 3
  const dailyMinutes = Number.isInteger(preferences.reviewPlanMinutes)
    ? Math.max(REVIEW_PLAN_MINUTES_MIN, Math.min(REVIEW_PLAN_MINUTES_MAX, preferences.reviewPlanMinutes))
    : 10
  return { dailyTasks, dailyMinutes }
}

/** Derived stage entry from a term progress. */
export interface DerivedStage {
  /** 1 = before midterm / single stage; 2 = after midterm. */
  stage: 1 | 2
  label: string
  startDate: string
  endDate: string
  status: 'upcoming' | 'active' | 'ended'
  /** Days until the next node (stage end while active, start while upcoming). */
  daysToNext: number
  elapsedDays: number
  totalDays: number
}

/**
 * Derive learning stages from a manually configured term progress.
 * @param progress - term progress record.
 * @param today - injectable clock or local date key.
 * @returns stages in chronological order.
 */
export function deriveStages(progress: Pick<TermProgress, 'dates'>, today: Date | string): DerivedStage[] {
  const todayKey = localDateKey(today)
  const { start, midterm, end } = progress.dates
  const ranges: Array<{ stage: 1 | 2; label: string; startDate: string; endDate: string }> = midterm
    ? [
      { stage: 1, label: '期中前', startDate: start, endDate: midterm },
      { stage: 2, label: '期中后', startDate: midterm, endDate: end },
    ]
    : [{ stage: 1, label: '本学期', startDate: start, endDate: end }]
  return ranges.map((range) => {
    const totalDays = Math.max(1, diffDaysKey(range.startDate, range.endDate))
    const status: DerivedStage['status'] = todayKey < range.startDate
      ? 'upcoming'
      : (todayKey > range.endDate ? 'ended' : 'active')
    const daysToNext = status === 'upcoming'
      ? diffDaysKey(todayKey, range.startDate)
      : (status === 'active' ? Math.max(0, diffDaysKey(todayKey, range.endDate)) : 0)
    const elapsedDays = status === 'ended'
      ? totalDays
      : Math.max(0, Math.min(totalDays, diffDaysKey(range.startDate, todayKey)))
    return { ...range, status, daysToNext, elapsedDays, totalDays }
  })
}

/**
 * Derive one knowledge point's state from answer evidence and parent overrides.
 * Mastered requires two consecutive correct attempts on different natural days.
 * @param topicId - topic identifier (canonical ID or custom key).
 * @param attempts - answer evidence, any order.
 * @param overrides - parent manual overrides.
 * @returns derived knowledge-point state.
 */
export function deriveTopicState(
  topicId: string,
  attempts: readonly ReviewAttempt[],
  overrides: readonly TopicOverride[] = [],
): TopicState {
  const ordered = attempts
    .filter((attempt) => attempt.topicId === topicId)
    .slice()
    .sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id))
  const last = ordered[ordered.length - 1]
  const override = overrides.find((entry) => entry.topicId === topicId)
  const overrideTs = override?.createdAt ?? ''
  if (override && (!last || last.ts <= overrideTs)) return 'mastered'
  if (!last) return 'not_started'
  if (last.result === 'wrong' || last.result === 'partial') return 'learning'
  // Latest is correct.
  const previous = ordered[ordered.length - 2]
  if (previous && previous.result === 'correct') {
    const lastDay = localDateKey(new Date(last.ts))
    const prevDay = localDateKey(new Date(previous.ts))
    if (lastDay !== prevDay) return 'mastered'
  }
  return 'consolidating'
}

/**
 * Priority of a question reference (lower comes first): required material,
 * other material, mistake, bank. Material sources are not distinguished.
 * @param ref - question reference.
 * @returns numeric sort priority.
 */
export function materialPriority(ref: Pick<QuestionRef, 'refKind' | 'required'>): number {
  if (ref.refKind === 'material') return ref.required ? 0 : 10
  if (ref.refKind === 'mistake') return 20
  return 30
}

function questionKey(ref: Pick<QuestionRef, 'refKind' | 'materialId' | 'materialQuestionId' | 'questionId' | 'mistakeId'>): string {
  if (ref.refKind === 'material') return `material:${ref.materialId ?? ''}:${ref.materialQuestionId ?? ''}`
  if (ref.refKind === 'mistake') return `mistake:${ref.mistakeId ?? ''}`
  return `bank:${ref.questionId ?? ''}`
}

function isMasteredTopic(state: TopicState | undefined): boolean {
  return state === 'mastered'
}

/** One topic candidate for schedule building / validation. */
export interface RuleScheduleTopic {
  id: string
  name: string
  order?: number
  unitId?: string
  state?: TopicState
  questions?: QuestionRef[]
}

/** Input accepted by rule scheduling and plan-draft validation. */
export interface RuleScheduleInput {
  startDate: string
  endDate: string
  today?: Date | string
  dailyMinutes: number
  /** Daily question quota: total questions scheduled per day (not item count). */
  dailyTasks: number
  skipWeekdays?: number[]
  gradeTerm?: string
  autonomy?: ReviewAutonomy
  topics?: RuleScheduleTopic[]
  context?: PlanContext
  topicStates?: Record<string, TopicState>
  /** Material/bank question keys that must not be scheduled again (used on replan). */
  excludeQuestionKeys?: string[]
  /** Topics already completed before a replan; counted as covered by validation. */
  completedTopicIds?: string[]
  /** Required material questions already placed before a replan. */
  completedQuestionKeys?: string[]
}

/** Normalized schedule input with topics, questions and states resolved. */
export interface NormalizedSchedule {
  startDate: string
  endDate: string
  horizonEnd: string
  today: string
  dailyMinutes: number
  dailyTasks: number
  skipWeekdays: number[]
  mode: ReviewPlanMode
  topics: Array<{ id: string; name: string; order: number; unitId?: string; state: TopicState; questions: QuestionRef[] }>
  topicsWithQuestions: Array<{ id: string; name: string; order: number; unitId?: string; state: TopicState; questions: QuestionRef[] }>
}

function buildQuestionRefsFromContext(context: PlanContext, topicId: string, topicState: TopicState): QuestionRef[] {
  const refs: QuestionRef[] = []
  for (const material of context.materials ?? []) {
    for (const question of material.questions ?? []) {
      if ((question.knowledgePointIds ?? []).includes(topicId)) {
        refs.push({
          ...question,
          refKind: 'material',
          materialId: material.materialId,
          materialQuestionId: question.materialQuestionId,
          materialTitle: material.title,
          materialKind: material.kind,
        })
      }
    }
  }
  for (const mistake of context.mistakes ?? []) {
    if (mistake.topicId !== topicId) continue
    // Mistake is auxiliary: only for learning topics.
    if (topicState !== 'learning') continue
    refs.push({
      refKind: 'mistake',
      mistakeId: mistake.mistakeId,
      stem: mistake.stem,
      answer: mistake.answer,
      solution: mistake.solution,
      knowledgePointIds: [topicId],
      required: false,
    })
  }
  for (const bank of context.bankQuestions ?? []) {
    if (bank.refKind !== 'bank') continue
    if ((bank.knowledgePointIds ?? []).includes(topicId)) refs.push({ ...bank })
  }
  return refs.sort((a, b) => materialPriority(a) - materialPriority(b))
}

function normalizeScheduleInput(input: RuleScheduleInput): NormalizedSchedule {
  const todayKey = localDateKey(input.today ?? new Date())
  const startDate = isDateKey(input.startDate) ? input.startDate : todayKey
  const endDate = isDateKey(input.endDate) ? input.endDate : startDate
  const effectiveStart = startDate < todayKey ? todayKey : startDate
  const horizonEnd = addDaysKey(effectiveStart, REVIEW_PLAN_HORIZON_DAYS - 1) < endDate
    ? addDaysKey(effectiveStart, REVIEW_PLAN_HORIZON_DAYS - 1)
    : endDate
  const dailyMinutes = Math.max(1, Math.floor(input.dailyMinutes || 10))
  const dailyTasks = Math.max(1, Math.floor(input.dailyTasks || 3))
  const skipWeekdays = [...new Set((input.skipWeekdays ?? []).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))]
  const mode: ReviewPlanMode = input.autonomy === 'together' || input.autonomy === 'solo'
    ? input.autonomy
    : (gradeBand(input.gradeTerm) === 'lower' ? 'together' : 'solo')

  let rawTopics: RuleScheduleTopic[] = input.topics ?? []
  const context = input.context
  if (rawTopics.length === 0 && context) {
    rawTopics = (context.topics ?? []).map((topic) => ({
      id: topic.id,
      name: topic.name,
      order: topic.order,
      unitId: topic.unitId,
      state: input.topicStates?.[topic.id] ?? 'not_started',
    }))
  }
  const excluded = new Set(input.excludeQuestionKeys ?? [])
  const topics = rawTopics
    .slice()
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id))
    .map((topic, index) => {
      const state = topic.state ?? input.topicStates?.[topic.id] ?? 'not_started'
      let questions = topic.questions
      if (!questions && context) questions = buildQuestionRefsFromContext(context, topic.id, state)
      const filtered = (questions ?? [])
        .filter((ref) => !(ref.refKind !== 'mistake' && excluded.has(questionKey(ref))))
        .slice()
        .sort((a, b) => materialPriority(a) - materialPriority(b))
      return { id: topic.id, name: topic.name, order: topic.order ?? index, ...(topic.unitId ? { unitId: topic.unitId } : {}), state, questions: filtered }
    })
  return {
    startDate,
    endDate,
    horizonEnd,
    today: todayKey,
    dailyMinutes,
    dailyTasks,
    skipWeekdays,
    mode,
    topics,
    topicsWithQuestions: topics.filter((topic) => topic.questions.length > 0),
  }
}

function availableDates(schedule: Pick<NormalizedSchedule, 'today' | 'startDate' | 'endDate' | 'horizonEnd' | 'skipWeekdays'>): string[] {
  const first = schedule.startDate < schedule.today ? schedule.today : schedule.startDate
  if (first > schedule.endDate) return []
  const dates: string[] = []
  let cursor = first
  let guard = 0
  while (cursor <= schedule.horizonEnd && guard < 400) {
    guard += 1
    if (!schedule.skipWeekdays.includes(weekdayOfKey(cursor))) dates.push(cursor)
    cursor = addDaysKey(cursor, 1)
  }
  return dates
}

function reasonFor(kind: PlanTaskKind, required: boolean): { reason: string; codes: string[] } {
  if (kind === 'mistake-fix') return { reason: '上次这道题没做对，再看一遍', codes: ['mistake_fix'] }
  if (kind === 'check') return { reason: '隔了一天，再确认一下', codes: ['check'] }
  if (kind === 'diagnose') return { reason: '先摸底，看看哪里还不清楚', codes: ['diagnose'] }
  if (required) return { reason: '教辅材料，标了必做', codes: ['material_required'] }
  return { reason: '这个知识点再练一次', codes: ['practice'] }
}

function clipReason(reason: string): string {
  const chars = Array.from(reason)
  return chars.length <= REVIEW_REASON_MAX ? reason : chars.slice(0, REVIEW_REASON_MAX).join('')
}

function estimateMinutes(questions: QuestionRef[], kind: PlanTaskKind): number {
  const base = Math.max(2, Math.ceil(questions.length * 1.5))
  return kind === 'mistake-fix' ? base + 1 : base
}

function makeItem(
  topic: { id: string; name: string },
  taskKind: PlanTaskKind,
  questions: QuestionRef[],
  tier: ReviewPlanTier,
  mode: ReviewPlanMode,
  reasonInfo: { reason: string; codes: string[] },
): PlanItem {
  return {
    id: `pi_${randomUUID()}`,
    topicId: topic.id,
    topicName: topic.name,
    taskKind,
    questions: questions.map((question) => ({ ...question })),
    tier,
    mode,
    reason: clipReason(reasonInfo.reason),
    reasonCodes: reasonInfo.codes,
    estMinutes: estimateMinutes(questions, taskKind),
    state: 'pending',
    result: null,
  }
}

interface PlannedTask {
  topic: { id: string; name: string; order: number; unitId?: string; state: TopicState }
  taskKind: PlanTaskKind
  questions: QuestionRef[]
  priority: number
  requiredMaterial: boolean
}

function buildTaskPool(schedule: NormalizedSchedule): PlannedTask[] {
  const tasks: PlannedTask[] = []
  const usedMaterialKeys = new Set<string>()
  const usedOtherKeys = new Set<string>()
  const pendingRequired: Array<{ topic: NormalizedSchedule['topics'][number]; refs: QuestionRef[] }> = []
  const maxPerTask = Math.max(1, Math.min(2, schedule.dailyTasks))

  // 1. Required material questions grouped by topic; never exceed the daily question quota.
  for (const topic of schedule.topicsWithQuestions) {
    const requiredRefs = topic.questions.filter((ref) => ref.refKind === 'material' && ref.required)
    if (requiredRefs.length > 0) pendingRequired.push({ topic, refs: requiredRefs })
  }
  for (const entry of pendingRequired) {
    const requiredKind: PlanTaskKind = entry.topic.state === 'not_started'
      ? 'diagnose'
      : (entry.topic.state === 'mastered' ? 'check' : 'practice')
    const groupSize = Math.max(1, Math.min(schedule.dailyTasks, requiredKind === 'practice' ? 2 : 1))
    for (let index = 0; index < entry.refs.length; index += groupSize) {
      const group = entry.refs.slice(index, index + groupSize)
      for (const ref of group) usedMaterialKeys.add(questionKey(ref))
      tasks.push({
        topic: entry.topic,
        taskKind: requiredKind,
        questions: group,
        priority: 0,
        requiredMaterial: true,
      })
    }
  }

  const takeQuestion = (topic: NormalizedSchedule['topics'][number], taskKind: PlanTaskKind): QuestionRef[] => {
    const candidates = topic.questions.filter((ref) => {
      const key = questionKey(ref)
      if (ref.refKind === 'material') return !usedMaterialKeys.has(key)
      return !usedOtherKeys.has(key)
    })
    if (candidates.length === 0) return []
    // Material priority; mistakes only for learning topics and at most one mistake per task.
    const ordered = candidates.slice().sort((a, b) => materialPriority(a) - materialPriority(b))
    const questionForKind = taskKind === 'mistake-fix'
      ? ordered.find((ref) => ref.refKind === 'mistake')
      : ordered.find((ref) => ref.refKind !== 'mistake') ?? ordered[0]
    if (!questionForKind) return []
    const picked = [questionForKind]
    if (questionForKind.refKind !== 'mistake' && taskKind === 'practice' && maxPerTask >= 2) {
      const second = ordered.find((ref) => ref !== questionForKind && ref.refKind !== 'mistake' && materialPriority(ref) === materialPriority(questionForKind))
      if (second) picked.push(second)
    }
    // Mark every picked question before any early return so initial coverage never
    // repeats the same question by accident. Later days may deliberately recycle it.
    for (const ref of picked) {
      if (ref.refKind === 'material') usedMaterialKeys.add(questionKey(ref))
      else usedOtherKeys.add(questionKey(ref))
    }
    return picked
  }

  // 2. Per-topic task plan. Range order is respected; mastered topics only in review window.
  const maxRounds: Record<TopicState, number> = { learning: 3, consolidating: 2, not_started: 2, mastered: 1 }
  for (const topic of schedule.topicsWithQuestions) {
    const rounds = maxRounds[topic.state] ?? 1
    let made = 0
    for (let round = 0; round < rounds + 4 && made < rounds; round += 1) {
      let taskKind: PlanTaskKind
      if (topic.state === 'mastered') taskKind = 'check'
      else if (topic.state === 'learning' && made === 0 && topic.questions.some((ref) => ref.refKind === 'mistake')) taskKind = 'mistake-fix'
      else if (topic.state === 'not_started' && made === 0) taskKind = 'diagnose'
      else taskKind = made >= 1 && (topic.state === 'learning' || topic.state === 'consolidating') ? (made % 2 === 1 ? 'practice' : 'check') : 'practice'
      if (taskKind === 'check' && topic.state === 'not_started') taskKind = 'practice'
      const questions = takeQuestion(topic, taskKind)
      if (questions.length === 0) break
      tasks.push({
        topic,
        taskKind,
        questions,
        priority: topic.state === 'learning' ? 1 : (topic.state === 'consolidating' ? 2 : (topic.state === 'not_started' ? 3 : 4)),
        requiredMaterial: questions.every((ref) => ref.refKind === 'material' && ref.required),
      })
      made += 1
    }
  }
  return tasks
}

/** Build phase labels for a plan draft. */
export function buildPlanPhases(startDate: string, endDate: string): ReviewPlanPhase[] {
  const total = Math.max(0, diffDaysKey(startDate, endDate))
  if (total <= 4) {
    return [
      { name: '摸底与练习', startDate, endDate: addDaysKey(startDate, Math.max(0, Math.floor(total / 2))) },
      { name: '回炉与复测', startDate: addDaysKey(startDate, Math.max(0, Math.floor(total / 2)) + 1), endDate },
    ].filter((phase) => phase.startDate <= phase.endDate)
  }
  const p1 = addDaysKey(startDate, Math.floor(total * 0.25))
  const p2 = addDaysKey(startDate, Math.floor(total * 0.65))
  const p3 = addDaysKey(startDate, Math.floor(total * 0.85))
  return [
    { name: '摸底与专项', startDate, endDate: p1 },
    { name: '材料与错题回炉', startDate: addDaysKey(p1, 1), endDate: p2 },
    { name: '综合复测', startDate: addDaysKey(p2, 1), endDate: p3 },
    { name: '考前缓冲', startDate: addDaysKey(p3, 1), endDate },
  ].filter((phase) => phase.startDate <= phase.endDate)
}

/**
 * Build a deterministic rule schedule respecting the same hard constraints as AI drafts:
 * dates in range, skipped weekdays excluded, budget caps, one task per topic per day,
 * topic coverage in range order, required material questions all placed, mastered only
 * as `check` inside the review window, and mistake-fix not as focus.
 * @param input - plan parameters and topic/question candidates.
 * @returns phases and sprints.
 */
export function buildRuleSchedule(input: RuleScheduleInput): { phases: ReviewPlanPhase[]; sprints: ReviewSprint[] } {
  const schedule = normalizeScheduleInput(input)
  const dates = availableDates(schedule)
  const phases = buildPlanPhases(schedule.startDate, schedule.horizonEnd)
  if (dates.length === 0) return { phases, sprints: [] }
  const tasks = buildTaskPool(schedule)
  if (tasks.length === 0) return { phases, sprints: [] }

  const maxDay = dates[dates.length - 1]!
  const dayItems = new Map<string, PlanItem[]>()
  const dayMinutes = new Map<string, number>()
  for (const date of dates) {
    dayItems.set(date, [])
    dayMinutes.set(date, 0)
  }
  const topicDates = new Map<string, Set<string>>()
  const firstDateByTopic = new Map<string, string>()
  const requiredTasks = tasks.filter((task) => task.priority === 0)
  const generalTasks = tasks.filter((task) => task.priority !== 0)

  const canPlace = (task: PlannedTask, date: string): boolean => {
    if (date < schedule.today || date > maxDay) return false
    if (schedule.skipWeekdays.includes(weekdayOfKey(date))) return false
    if (task.topic.state === 'mastered' && task.taskKind !== 'check') return false
    const datesForTopic = topicDates.get(task.topic.id)
    if (datesForTopic?.has(date)) return false
    const items = dayItems.get(date) ?? []
    const dayQuestions = items.reduce((sum, item) => sum + item.questions.length, 0)
    if (dayQuestions + task.questions.length > schedule.dailyTasks) return false
    if ((dayMinutes.get(date) ?? 0) + estimateMinutes(task.questions, task.taskKind) > schedule.dailyMinutes) return false
    const requiredItems = items.filter((item) => item.tier !== 'bonus')
    const requiredCount = requiredItems.length + 1
    const mistakeFixCount = requiredItems.filter((item) => item.taskKind === 'mistake-fix').length + (task.taskKind === 'mistake-fix' ? 1 : 0)
    if (task.taskKind === 'mistake-fix' && mistakeFixCount > Math.ceil(requiredCount / 2)) return false
    return true
  }

  const place = (task: PlannedTask, date: string, forceFocusEligible: boolean): boolean => {
    if (!canPlace(task, date)) return false
    const items = dayItems.get(date) ?? []
    const hasFocus = items.some((item) => item.tier === 'focus')
    let tier: ReviewPlanTier = 'core'
    if (!hasFocus && forceFocusEligible && task.topic.state === 'learning' && task.taskKind !== 'mistake-fix') tier = 'focus'
    const reasonInfo = reasonFor(task.taskKind, task.requiredMaterial)
    const item = makeItem(task.topic, task.taskKind, task.questions, tier, schedule.mode, reasonInfo)
    items.push(item)
    dayItems.set(date, items)
    dayMinutes.set(date, (dayMinutes.get(date) ?? 0) + item.estMinutes)
    if (!topicDates.has(task.topic.id)) topicDates.set(task.topic.id, new Set())
    topicDates.get(task.topic.id)!.add(date)
    const first = firstDateByTopic.get(task.topic.id)
    if (!first || date < first) firstDateByTopic.set(task.topic.id, date)
    return true
  }

  // Place required material tasks first, in topic order, earliest feasible date.
  let requiredCursor = 0
  for (const task of requiredTasks) {
    let placed = false
    for (let index = Math.min(requiredCursor, dates.length - 1); index < dates.length && !placed; index += 1) {
      const date = dates[index]!
      if (canPlace(task, date) && place(task, date, true)) {
        requiredCursor = index
        placed = true
      }
    }
    if (!placed) {
      throw kidpilotError(
        KIDPILOT_INVALID_INPUT,
        '必做材料题在当前日期范围和每日题量/时长内放不下，请延长计划日期、提高每日预算，或减少必做材料题。',
      )
    }
  }

  // Place general tasks in range order, preferring earliest feasible day while
  // preserving the invariant that later topics never start before earlier ones.
  const boundaryFor = (task: PlannedTask): string => {
    let boundary = dates[0]!
    for (const other of schedule.topicsWithQuestions) {
      if (other.order >= task.topic.order) break
      const first = firstDateByTopic.get(other.id)
      if (first && first > boundary) boundary = first
    }
    return boundary
  }

  for (const task of generalTasks) {
    const earliestBoundary = boundaryFor(task)
    const startIndex = Math.max(0, dates.findIndex((date) => date >= earliestBoundary))
    let placed = false
    for (let index = startIndex; index < dates.length && !placed; index += 1) {
      const date = dates[index]!
      if (canPlace(task, date) && place(task, date, true)) placed = true
    }
    if (!placed) {
      // Try any feasible date ignoring the ordering boundary, to maximize coverage.
      for (const date of dates) {
        if (date >= earliestBoundary && canPlace(task, date) && place(task, date, false)) {
          placed = true
          break
        }
      }
    }
  }

  // Repeated-practice plans must not leave empty days. Fill every remaining
  // non-skipped day with one spaced review task built from available questions.
  if (schedule.topicsWithQuestions.length > 0) {
    const fillTopics = schedule.topicsWithQuestions
    const questionCursor = new Map<string, number>()
    let topicCursor = 0
    for (const date of dates) {
      if ((dayItems.get(date) ?? []).length > 0) continue
      for (let tries = 0; tries < fillTopics.length; tries += 1) {
        const topic = fillTopics[topicCursor % fillTopics.length]!
        topicCursor += 1
        if (topic.questions.length === 0 || topicDates.get(topic.id)?.has(date)) continue
        const seenCount = questionCursor.get(topic.id) ?? 0
        const question = topic.questions[seenCount % topic.questions.length]!
        questionCursor.set(topic.id, seenCount + 1)
        const first = firstDateByTopic.get(topic.id)
        const taskKind: PlanTaskKind = topic.state === 'mastered'
          ? 'check'
          : (first ? 'check' : (topic.state === 'not_started' ? 'diagnose' : 'practice'))
        const filler: PlannedTask = {
          topic,
          taskKind,
          questions: [question],
          priority: 100,
          requiredMaterial: false,
        }
        if (canPlace(filler, date) && place(filler, date, false)) break
      }
    }
  }

  // Top up every day toward the daily question quota. A topic keeps at most one
  // item per day, so extra questions are appended to that day's item; the same
  // question is never repeated within one day.
  if (schedule.topicsWithQuestions.length > 0) {
    const fillTopics = schedule.topicsWithQuestions
    const questionCursor = new Map<string, number>()
    for (const date of dates) {
      for (let guard = 0; guard < 400; guard += 1) {
        const items = dayItems.get(date) ?? []
        const dayQuestions = items.reduce((sum, item) => sum + item.questions.length, 0)
        if (dayQuestions >= schedule.dailyTasks) break
        const usedKeys = new Set(items.flatMap((item) => item.questions.map((question) => questionKey(question))))
        let progressed = false
        for (const topic of fillTopics) {
          const topicQuestions = topic.questions
          if (topicQuestions.length === 0) continue
          const existing = items.find((item) => item.topicId === topic.id)
          const start = questionCursor.get(topic.id) ?? 0
          let candidate: QuestionRef | null = null
          for (let offset = 0; offset < topicQuestions.length; offset += 1) {
            const ref = topicQuestions[(start + offset) % topicQuestions.length]!
            if (!usedKeys.has(questionKey(ref))) { candidate = ref; break }
          }
          if (!candidate) continue
          if (existing) {
            const nextQuestions = [...existing.questions, { ...candidate }]
            const nextEstimate = estimateMinutes(nextQuestions, existing.taskKind)
            const nextMinutes = (dayMinutes.get(date) ?? 0) - existing.estMinutes + nextEstimate
            if (nextMinutes > schedule.dailyMinutes) continue
            existing.questions = nextQuestions
            existing.estMinutes = nextEstimate
            dayMinutes.set(date, nextMinutes)
            questionCursor.set(topic.id, (start + 1) % topicQuestions.length)
            progressed = true
            break
          }
          const first = firstDateByTopic.get(topic.id)
          const taskKind: PlanTaskKind = topic.state === 'mastered'
            ? 'check'
            : (first ? 'check' : (topic.state === 'not_started' ? 'diagnose' : 'practice'))
          const filler: PlannedTask = {
            topic,
            taskKind,
            questions: [{ ...candidate }],
            priority: 100,
            requiredMaterial: false,
          }
          if (canPlace(filler, date) && place(filler, date, false)) {
            questionCursor.set(topic.id, (start + 1) % topicQuestions.length)
            progressed = true
            break
          }
        }
        if (!progressed) break
      }
    }
  }

  // Ensure every day with any task has at least one required item; demote extra focus to core when needed.
  const sprints: ReviewSprint[] = []
  for (const date of dates) {
    const items = (dayItems.get(date) ?? []).slice().sort((a, b) => {
      const rank = (tier: ReviewPlanTier) => (tier === 'focus' ? 0 : (tier === 'core' ? 1 : 2))
      return rank(a.tier) - rank(b.tier)
    })
    let focusSeen = false
    for (const item of items) {
      if (item.tier === 'focus') {
        if (focusSeen || item.taskKind === 'mistake-fix') item.tier = 'core'
        else focusSeen = true
      }
      if (item.taskKind === 'mistake-fix' && item.tier === 'focus') item.tier = 'core'
    }
    if (items.length > 0) sprints.push({ date, items })
  }
  return { phases, sprints }
}

/** Result of validating an AI or rule draft against hard constraints. */
export type PlanDraftValidation =
  | { ok: true; sprints: ReviewSprint[]; phases?: ReviewPlanPhase[] }
  | { ok: false; message: string; errors: string[] }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeDraftQuestion(raw: unknown, pool: Map<string, QuestionRef>): QuestionRef | null {
  if (!isRecord(raw)) return null
  const refKind = raw.refKind
  if (refKind !== 'material' && refKind !== 'bank' && refKind !== 'mistake') return null
  const key = questionKey({
    refKind,
    materialId: typeof raw.materialId === 'string' ? raw.materialId : undefined,
    materialQuestionId: typeof raw.materialQuestionId === 'string' ? raw.materialQuestionId : undefined,
    questionId: typeof raw.questionId === 'string' ? raw.questionId : undefined,
    mistakeId: typeof raw.mistakeId === 'string' ? raw.mistakeId : undefined,
  })
  const found = pool.get(key)
  if (!found) return null
  return { ...found }
}

/**
 * Validate a plan draft against every hard constraint in ADR 0007 §2.2.
 * Question snapshots are resolved strictly from the server-side whitelist.
 * @param draft - untrusted `{ phases?, sprints }` draft.
 * @param input - plan parameters, topics and context whitelist.
 * @returns normalized sprints or precise errors.
 */
export function validatePlanDraft(draft: unknown, input: RuleScheduleInput): PlanDraftValidation {
  const schedule = normalizeScheduleInput(input)
  const errors: string[] = []
  if (!isRecord(draft)) return { ok: false, message: '计划草稿必须是对象。', errors: ['计划草稿必须是对象。'] }
  const rawSprints = draft.sprints
  if (!Array.isArray(rawSprints)) return { ok: false, message: 'sprints 必须是数组。', errors: ['sprints 必须是数组。'] }
  let phases: ReviewPlanPhase[] | undefined
  if (draft.phases !== undefined) {
    if (!Array.isArray(draft.phases)) {
      errors.push('phases 必须是数组。')
    } else {
      phases = []
      for (const rawPhase of draft.phases) {
        if (!isRecord(rawPhase) || typeof rawPhase.name !== 'string' || typeof rawPhase.startDate !== 'string' || typeof rawPhase.endDate !== 'string') {
          errors.push('phases 项必须包含 name、startDate、endDate。')
          continue
        }
        phases.push({ name: rawPhase.name.slice(0, 40), startDate: rawPhase.startDate, endDate: rawPhase.endDate })
      }
    }
  }

  const pool = new Map<string, QuestionRef>()
  const topicById = new Map<string, NormalizedSchedule['topics'][number]>()
  for (const topic of schedule.topics) {
    topicById.set(topic.id, topic)
    for (const ref of topic.questions) pool.set(questionKey(ref), ref)
  }
  // Also whitelist all context material/bank refs so mistakes/coverage checks can map them.
  const allMaterialKeys = new Set<string>()
  for (const topic of schedule.topics) {
    for (const ref of topic.questions) if (ref.refKind === 'material') allMaterialKeys.add(questionKey(ref))
  }
  const requiredMaterialKeys = new Set<string>()
  for (const topic of schedule.topics) {
    for (const ref of topic.questions) if (ref.refKind === 'material' && ref.required) requiredMaterialKeys.add(questionKey(ref))
  }

  const sprints: ReviewSprint[] = []
  const seenDates = new Set<string>()
  const firstDateByOrder = new Map<number, string>()
  const coveredTopics = new Set<string>(input.completedTopicIds ?? [])
  const coveredRequired = new Set<string>(input.completedQuestionKeys ?? [])
  const orderedTopics = schedule.topicsWithQuestions

  for (const [sprintIndex, rawSprint] of rawSprints.entries()) {
    const label = `sprints[${sprintIndex}]`
    if (!isRecord(rawSprint) || typeof rawSprint.date !== 'string' || !isDateKey(rawSprint.date)) {
      errors.push(`${label}.date 必须是 YYYY-MM-DD。`)
      continue
    }
    const date = rawSprint.date
    if (seenDates.has(date)) errors.push(`${label}.date ${date} 重复。`)
    seenDates.add(date)
    if (date < schedule.today || date < schedule.startDate || date > schedule.endDate || date > schedule.horizonEnd) {
      errors.push(`${label}.date ${date} 不在可排期范围内（单次最多 ${REVIEW_PLAN_HORIZON_DAYS} 天）。`)
    }
    if (schedule.skipWeekdays.includes(weekdayOfKey(date))) {
      errors.push(`${label}.date ${date} 落在不排课的星期。`)
    }
    if (!Array.isArray(rawSprint.items)) {
      errors.push(`${label}.items 必须是数组。`)
      continue
    }
    const items: PlanItem[] = []
    const dayTopicIds = new Set<string>()
    const dayQuestionKeys = new Set<string>()
    let dayMinutes = 0
    let dayQuestions = 0
    let requiredCount = 0
    let mistakeFixCount = 0
    let focusCount = 0
    for (const [itemIndex, rawItem] of rawSprint.items.entries()) {
      const itemLabel = `${label}.items[${itemIndex}]`
      if (!isRecord(rawItem)) { errors.push(`${itemLabel} 必须是对象。`); continue }
      const topicId = typeof rawItem.topicId === 'string' ? rawItem.topicId : ''
      const topic = topicById.get(topicId)
      if (!topic) { errors.push(`${itemLabel}.topicId 不在计划范围内。`); continue }
      const taskKind = rawItem.taskKind
      if (taskKind !== 'diagnose' && taskKind !== 'practice' && taskKind !== 'mistake-fix' && taskKind !== 'check') {
        errors.push(`${itemLabel}.taskKind 无效。`); continue
      }
      const tier = rawItem.tier
      if (tier !== 'focus' && tier !== 'core' && tier !== 'bonus') { errors.push(`${itemLabel}.tier 无效。`); continue }
      const mode = rawItem.mode === 'together' ? 'together' : (rawItem.mode === 'solo' ? 'solo' : null)
      if (!mode) { errors.push(`${itemLabel}.mode 无效。`); continue }
      const reason = typeof rawItem.reason === 'string' ? rawItem.reason.trim() : ''
      if (!reason || Array.from(reason).length > REVIEW_REASON_MAX) {
        errors.push(`${itemLabel}.reason 必须为 1–${REVIEW_REASON_MAX} 字。`)
      }
      if (!Array.isArray(rawItem.reasonCodes) || rawItem.reasonCodes.some((code) => typeof code !== 'string')) {
        errors.push(`${itemLabel}.reasonCodes 必须是字符串数组。`)
      }
      const estMinutes = rawItem.estMinutes
      if (typeof estMinutes !== 'number' || !Number.isInteger(estMinutes) || estMinutes <= 0) {
        errors.push(`${itemLabel}.estMinutes 必须为正整数。`)
      }
      if (!Array.isArray(rawItem.questions) || rawItem.questions.length < 1 || rawItem.questions.length > 10) {
        errors.push(`${itemLabel}.questions 必须包含 1–10 道题。`)
        continue
      }
      if (dayTopicIds.has(topicId)) errors.push(`${itemLabel} 同一知识点同一天最多 1 个练习。`)
      dayTopicIds.add(topicId)
      const questions: QuestionRef[] = []
      for (const rawQuestion of rawItem.questions) {
        const resolved = normalizeDraftQuestion(rawQuestion, pool)
        if (!resolved) {
          errors.push(`${itemLabel}.questions 包含白名单外的题目或编造的题目。`)
          continue
        }
        const key = questionKey(resolved)
        if (dayQuestionKeys.has(key)) errors.push(`${itemLabel} 同一天重复排了同一道题 ${key}。`)
        dayQuestionKeys.add(key)
        if (resolved.refKind === 'material' && resolved.required) coveredRequired.add(key)
        questions.push(resolved)
      }
      if (questions.length !== rawItem.questions.length) continue
      dayQuestions += questions.length
      if (topic.state === 'mastered' && taskKind !== 'check') {
        errors.push(`${itemLabel} 已掌握知识点只能排复测（check）。`)
      }
      if (taskKind === 'mistake-fix' && tier === 'focus') errors.push(`${itemLabel} 错题回炉不能作为主攻。`)
      if (tier !== 'bonus') {
        requiredCount += 1
        if (taskKind === 'mistake-fix') mistakeFixCount += 1
        if (tier === 'focus') focusCount += 1
      }
      if (typeof estMinutes === 'number' && Number.isFinite(estMinutes)) dayMinutes += estMinutes
      coveredTopics.add(topicId)
      if (!firstDateByOrder.has(topic.order)) firstDateByOrder.set(topic.order, date)
      const reasonInfo = { reason: clipReason(reason || '按计划练这个知识点'), codes: Array.isArray(rawItem.reasonCodes) ? rawItem.reasonCodes.filter((code): code is string => typeof code === 'string').slice(0, 8) : [] }
      items.push({
        id: typeof rawItem.id === 'string' && rawItem.id ? rawItem.id : `pi_${randomUUID()}`,
        topicId,
        topicName: topic.name,
        taskKind: taskKind as PlanTaskKind,
        questions,
        tier,
        mode,
        reason: reasonInfo.reason,
        reasonCodes: reasonInfo.codes,
        estMinutes: typeof estMinutes === 'number' && estMinutes > 0 ? estMinutes : estimateMinutes(questions, taskKind),
        state: 'pending',
        result: null,
      })
    }
    if (dayQuestions > schedule.dailyTasks) errors.push(`${label} 超过每日题量上限 ${schedule.dailyTasks} 道题。`)
    if (dayMinutes > schedule.dailyMinutes) errors.push(`${label} 超过每日时长上限 ${schedule.dailyMinutes} 分钟。`)
    if (items.length > 0 && requiredCount === 0) errors.push(`${label} 至少需要 1 个必做项（focus/core）。`)
    if (focusCount > 1) errors.push(`${label} focus（今日主攻）每天最多 1 项。`)
    if (mistakeFixCount > Math.ceil(requiredCount / 2)) errors.push(`${label} 错题回炉不能超过必做项的一半。`)
    if (items.filter((item) => item.tier === 'bonus').length > REVIEW_BONUS_MAX) errors.push(`${label} 加餐最多 ${REVIEW_BONUS_MAX} 项。`)
    sprints.push({ date, items })
  }

  // Coverage: every in-range topic with available questions must appear.
  for (const topic of orderedTopics) {
    if (input.completedTopicIds?.includes(topic.id)) continue
    if (!coveredTopics.has(topic.id)) errors.push(`知识点「${topic.name}」有可用题但没有被覆盖。`)
  }
  for (const key of requiredMaterialKeys) {
    if (!coveredRequired.has(key)) errors.push(`必做材料题 ${key} 没有进入计划。`)
  }
  // Repeated-practice plans must give every non-skipped day at least one task.
  if (orderedTopics.length > 0) {
    const byDate = new Map(sprints.map((sprint) => [sprint.date, sprint]))
    const missingDates = availableDates(schedule).filter((date) => (byDate.get(date)?.items.length ?? 0) === 0)
    if (missingDates.length > 0) {
      const preview = missingDates.slice(0, 4).join('、')
      errors.push(`计划需要每天都有练习（跳过日除外），以下日期没有任务：${preview}${missingDates.length > 4 ? ` 等 ${missingDates.length} 天` : ''}。`)
    }
  }
  // Order: a later topic must not start before an earlier topic with questions.
  let previousFirst: string | null = null
  for (const topic of orderedTopics) {
    const first = firstDateByOrder.get(topic.order)
    if (!first) continue
    if (previousFirst && first < previousFirst) {
      errors.push(`知识点「${topic.name}」排在靠前的知识点之前。`)
    }
    if (!previousFirst || first > previousFirst) previousFirst = first
  }

  if (errors.length > 0) {
    const unique = [...new Set(errors)]
    return { ok: false, message: unique.slice(0, 6).join('；'), errors: unique }
  }
  return { ok: true, sprints, ...(phases ? { phases } : {}) }
}

/** One enriched today task merged from all active plans. */
export interface TodayPlanItem extends PlanItem {
  planId: string
  planTitle: string
  planKind: ReviewPlan['kind']
  subject: string
  gradeTerm: string
  planEndDate: string
  daysLeft: number
  /** Derived view flag for past-date pending tasks (not stored). */
  expired?: boolean
  /** Per-question attempts already recorded for this item. */
  answeredQuestionKeys?: string[]
}

/** Resolved today view across active plans. */
export interface TodayPlanView {
  date: string
  items: TodayPlanItem[]
  plans: Array<{
    planId: string
    title: string
    kind: ReviewPlan['kind']
    subject: string
    endDate: string
    daysLeft: number
    itemCount: number
    questionCount: number
    pendingRequiredCount: number
    pendingRequiredQuestionCount: number
    totalMinutes: number
    truncated: number
  }>
  badgeCount: number
  totalMinutes: number
  truncatedCount: number
  autoReplanNotice: boolean
}

/** Badge count = pending focus/core items in today's resolved plan. */
export function reviewBadgeCount(items: readonly Pick<PlanItem, 'tier' | 'state'>[]): number {
  return items.filter((item) => (item.tier === 'focus' || item.tier === 'core') && item.state === 'pending').length
}

/**
 * Merge all active plans' sprint for today and apply global safety caps
 * (120 minutes / 100 questions, main plans before custom, earlier created first).
 * @param plans - all persisted plans.
 * @param attempts - answer evidence (used to annotate answered question keys).
 * @param preferences - user preferences (paused subjects).
 * @param today - injectable clock or local date key.
 * @returns merged today view with badge count.
 */
export function resolveTodayPlan(
  plans: readonly ReviewPlan[],
  attempts: readonly ReviewAttempt[],
  preferences: Pick<UserPreferences, 'reviewPausedSubjects'>,
  today: Date | string,
): TodayPlanView {
  const todayKey = localDateKey(today)
  const paused = new Set((preferences.reviewPausedSubjects ?? []).map((subject) => String(subject).trim()))
  const active = plans
    .filter((plan) => !plan.paused && !paused.has(plan.subject) && (
      plan.status === 'active'
      || (plan.status === 'completed' && (plan.sprints ?? []).some((sprint) => sprint.date === todayKey && sprint.items.length > 0))
    ))
    .slice()
    .sort((a, b) => {
      const rank = (kind: ReviewPlan['kind']) => (kind === 'custom' ? 1 : 0)
      return rank(a.kind) - rank(b.kind) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
    })
  interface Candidate {
    key: string
    planId: string
    plan: ReviewPlan
    item: PlanItem
    view: TodayPlanItem
    summary: TodayPlanView['plans'][number]
  }
  const planSummaries: TodayPlanView['plans'] = []
  const candidates: Candidate[] = []
  const accepted = new Set<string>()
  let totalMinutes = 0
  let totalQuestions = 0
  let truncatedCount = 0
  for (const plan of active) {
    const sprint = (plan.sprints ?? []).find((entry) => entry.date === todayKey)
    const daysLeft = Math.max(0, diffDaysKey(todayKey, plan.endDate))
    const sprintItems = (sprint ? sprint.items : []).slice().sort((a, b) => {
      const rank = (tier: ReviewPlanTier) => tier === 'bonus' ? 1 : 0
      return rank(a.tier) - rank(b.tier)
    })
    const summary = {
      planId: plan.id,
      title: plan.title,
      kind: plan.kind,
      subject: plan.subject,
      endDate: plan.endDate,
      daysLeft,
      itemCount: 0,
      questionCount: 0,
      pendingRequiredCount: 0,
      pendingRequiredQuestionCount: 0,
      totalMinutes: 0,
      truncated: 0,
    }
    planSummaries.push(summary)
    for (const item of sprintItems) {
      const answered = attempts
        .filter((attempt) => attempt.planId === plan.id && attempt.planItemId === item.id && attempt.questionKey)
        .map((attempt) => attempt.questionKey!)
      const view: TodayPlanItem = {
        ...item,
        planId: plan.id,
        planTitle: plan.title,
        planKind: plan.kind,
        subject: plan.subject,
        gradeTerm: plan.gradeTerm,
        planEndDate: plan.endDate,
        daysLeft,
        ...(answered.length > 0 ? { answeredQuestionKeys: answered } : {}),
      }
      candidates.push({ key: `${plan.id}\u0000${item.id}`, planId: plan.id, plan, item, view, summary })
    }
  }
  const tryAccept = (candidate: Candidate, allowBonus: boolean): boolean => {
    const isBonus = candidate.item.tier === 'bonus'
    if (isBonus && !allowBonus) return false
    const wouldMinutes = totalMinutes + candidate.item.estMinutes
    const itemQuestions = Math.max(1, candidate.item.questions.length)
    const wouldQuestions = totalQuestions + itemQuestions
    if (wouldMinutes > GLOBAL_DAILY_MINUTES || wouldQuestions > GLOBAL_DAILY_TASKS) {
      candidate.summary.truncated += itemQuestions
      truncatedCount += itemQuestions
      return false
    }
    totalMinutes = wouldMinutes
    totalQuestions = wouldQuestions
    accepted.add(candidate.key)
    return true
  }
  // Pass 1: every plan's focus/core tasks compete for the global budget first.
  for (const candidate of candidates) tryAccept(candidate, false)
  // Pass 2: bonus tasks may only use leftovers after all required tasks are placed.
  for (const candidate of candidates) {
    if (candidate.item.tier === 'bonus') tryAccept(candidate, true)
  }
  const items: TodayPlanItem[] = []
  for (const candidate of candidates) {
    if (!accepted.has(candidate.key)) continue
    items.push(candidate.view)
    candidate.summary.itemCount += 1
    candidate.summary.questionCount += Math.max(1, candidate.item.questions.length)
    candidate.summary.totalMinutes += candidate.item.estMinutes
    if ((candidate.item.tier === 'focus' || candidate.item.tier === 'core') && candidate.item.state === 'pending') {
      candidate.summary.pendingRequiredCount += 1
      candidate.summary.pendingRequiredQuestionCount += Math.max(1, candidate.item.questions.length)
    }
  }
  const autoReplanNotice = active.some((plan) => plan.autoReplanNotice === true && plan.autoReplanDate === todayKey)
  return {
    date: todayKey,
    items,
    plans: planSummaries,
    badgeCount: reviewBadgeCount(items),
    totalMinutes,
    truncatedCount,
    autoReplanNotice,
  }
}

/** Answer evidence key identifying one question inside one task. */
export function itemQuestionKey(planId: string, planItemId: string, question: QuestionRef): string {
  return `${planId}:${planItemId}:${questionKey(question)}`
}

/** Public question reference key used for idempotent answer submissions. */
export function questionRefKey(question: Pick<QuestionRef, 'refKind' | 'materialId' | 'materialQuestionId' | 'questionId' | 'mistakeId'>): string {
  return questionKey(question)
}

/** One topic coverage row. */
export interface PlanCoverageRow {
  topicId: string
  topicName: string
  state: TopicState
  plannedCount: number
  doneCount: number
  skippedCount: number
  sources: Array<QuestionRef['refKind']>
  hasQuestions: boolean
  covered: boolean
}

/**
 * Derive coverage and per-topic status for one plan.
 * @param plan - stage-review plan.
 * @param attempts - answer evidence; omitted means no evidence.
 * @param overrides - parent overrides.
 * @returns one row per in-context topic.
 */
export function derivePlanCoverage(
  plan: Pick<ReviewPlan, 'context' | 'sprints'>,
  attempts: readonly ReviewAttempt[] = [],
  overrides: readonly TopicOverride[] = [],
): PlanCoverageRow[] {
  const rows = new Map<string, PlanCoverageRow>()
  for (const topic of plan.context?.topics ?? []) {
    const hasMaterial = (plan.context.materials ?? []).some((material) => material.questions.some((question) => (question.knowledgePointIds ?? []).includes(topic.id)))
    const hasMistake = (plan.context.mistakes ?? []).some((mistake) => mistake.topicId === topic.id)
    const hasBank = (plan.context.bankQuestions ?? []).some((question) => (question.knowledgePointIds ?? []).includes(topic.id))
    const planned = (plan.sprints ?? []).flatMap((sprint) => sprint.items).filter((item) => item.topicId === topic.id)
    rows.set(topic.id, {
      topicId: topic.id,
      topicName: topic.name,
      state: deriveTopicState(topic.id, attempts, overrides),
      plannedCount: planned.length,
      doneCount: planned.filter((item) => item.state === 'done').length,
      skippedCount: planned.filter((item) => item.state === 'skipped').length,
      sources: [...new Set(planned.flatMap((item) => item.questions.map((question) => question.refKind)))],
      hasQuestions: hasMaterial || hasMistake || hasBank,
      covered: planned.length > 0,
    })
  }
  return [...rows.values()]
}

/**
 * Detect whether remaining content can no longer be covered before the plan end.
 * Past pending tasks are not carried over; tomorrow-to-end capacity is compared
 * against topics that have neither been done nor scheduled in future sprints.
 * @param plan - active or generating plan.
 * @param today - injectable clock or local date key.
 * @param topicStates - optional current states keyed by topic ID.
 * @returns true when an automatic replan of tomorrow-onward sprints is needed.
 */
export function needsReplan(plan: Pick<ReviewPlan, 'status' | 'endDate' | 'dailyTasks' | 'dailyMinutes' | 'skipWeekdays' | 'context' | 'sprints'>, today: Date | string, topicStates: Record<string, TopicState> = {}): boolean {
  if (plan.status !== 'active') return false
  const todayKey = localDateKey(today)
  if (todayKey >= plan.endDate) return false
  const tomorrow = addDaysKey(todayKey, 1)
  const context = plan.context
  const topicIds = new Set<string>()
  for (const material of context?.materials ?? []) {
    for (const question of material.questions ?? []) {
      for (const topicId of question.knowledgePointIds ?? []) topicIds.add(topicId)
    }
  }
  for (const mistake of context?.mistakes ?? []) topicIds.add(mistake.topicId)
  for (const bank of context?.bankQuestions ?? []) {
    for (const topicId of bank.knowledgePointIds ?? []) topicIds.add(topicId)
  }
  if (topicIds.size === 0) return false

  const doneTopics = new Set<string>()
  const futureScheduledTopics = new Set<string>()
  let futureQuestions = 0
  let futureMinutes = 0
  for (const sprint of plan.sprints ?? []) {
    for (const item of sprint.items ?? []) {
      if (item.state === 'done') doneTopics.add(item.topicId)
      if (sprint.date >= tomorrow && item.state !== 'skipped') {
        futureScheduledTopics.add(item.topicId)
        futureQuestions += Math.max(1, item.questions.length)
        futureMinutes += Number(item.estMinutes) || 3
      }
    }
  }
  const uncovered = [...topicIds].filter((topicId) => {
    if (doneTopics.has(topicId)) return false
    if (topicStates[topicId] === 'mastered') return false
    return !futureScheduledTopics.has(topicId)
  })
  if (uncovered.length === 0) return false
  let availableDays = 0
  let cursor = tomorrow
  let guard = 0
  while (cursor <= plan.endDate && guard < 400) {
    guard += 1
    if (!(plan.skipWeekdays ?? []).includes(weekdayOfKey(cursor))) availableDays += 1
    cursor = addDaysKey(cursor, 1)
  }
  if (availableDays <= 0) return true
  const questionCapacity = availableDays * Math.max(1, plan.dailyTasks) - futureQuestions
  const minuteCapacity = availableDays * Math.max(1, plan.dailyMinutes) - futureMinutes
  const questionsNeeded = uncovered.length
  const minutesNeeded = uncovered.length * 2
  return questionsNeeded > Math.max(0, questionCapacity) || minutesNeeded > Math.max(0, minuteCapacity)
}

/**
 * Replan only from tomorrow onward, preserving today's sprint and every already
 * completed/skipped future item. Used by manual replan and automatic catch-up.
 * @param plan - current plan.
 * @param input - schedule input built from the plan and fresh topic states.
 * @param today - injectable clock or local date key.
 * @returns updated sprints (caller bumps revision/meta).
 */
export function replanRemaining(
  plan: Pick<ReviewPlan, 'context' | 'sprints' | 'startDate' | 'endDate' | 'skipWeekdays'> & Partial<Pick<ReviewPlan, 'dailyTasks' | 'dailyMinutes' | 'gradeTerm'>>,
  input: RuleScheduleInput,
  today: Date | string,
): { phases: ReviewPlanPhase[]; sprints: ReviewSprint[] } {
  const todayKey = localDateKey(today)
  const tomorrow = addDaysKey(todayKey, 1)
  const preservedBefore = (plan.sprints ?? [])
    .filter((sprint) => sprint.date <= todayKey)
    .map((sprint) => ({ date: sprint.date, items: sprint.items.map((item) => ({ ...item, questions: item.questions.map((question) => ({ ...question })) })) }))
  const preservedFutureDone = (plan.sprints ?? [])
    .filter((sprint) => sprint.date > todayKey)
    .flatMap((sprint) => sprint.items
      .filter((item) => item.state === 'done' || item.state === 'skipped')
      .map((item) => ({ date: sprint.date, item })))
  if (tomorrow > plan.endDate) {
    return { phases: buildPlanPhases(plan.startDate, plan.endDate), sprints: preservedBefore }
  }
  const generated = buildRuleSchedule({
    ...input,
    today: todayKey,
    startDate: tomorrow,
    endDate: plan.endDate,
  })
  const futureByDate = new Map<string, ReviewSprint>()
  for (const sprint of generated.sprints) {
    futureByDate.set(sprint.date, { date: sprint.date, items: sprint.items.slice() })
  }
  for (const entry of preservedFutureDone) {
    const existing = futureByDate.get(entry.date)
    if (existing) {
      if (!existing.items.some((item) => item.id === entry.item.id)) existing.items.push(entry.item)
    } else {
      futureByDate.set(entry.date, { date: entry.date, items: [entry.item] })
    }
  }
  const future = [...futureByDate.values()].sort((a, b) => a.date.localeCompare(b.date))
  return { phases: generated.phases, sprints: [...preservedBefore, ...future] }
}

/**
 * Build the schedule input for an existing plan from its immutable context and
 * current knowledge-point evidence. Shared by rule scheduling and AI prepare.
 * @param plan - plan record.
 * @param attempts - answer evidence.
 * @param overrides - parent overrides.
 * @param prefs - preferences for autonomy mode.
 * @param today - injectable clock or local date key.
 * @returns rule schedule input.
 */
export function buildScheduleInputForPlan(
  plan: Pick<ReviewPlan, 'startDate' | 'endDate' | 'dailyMinutes' | 'dailyTasks' | 'skipWeekdays' | 'gradeTerm' | 'context'>,
  attempts: readonly ReviewAttempt[],
  overrides: readonly TopicOverride[],
  prefs: Pick<UserPreferences, 'reviewAutonomy'>,
  today: Date | string,
): RuleScheduleInput {
  const topicStates: Record<string, TopicState> = {}
  for (const topic of plan.context.topics) topicStates[topic.id] = deriveTopicState(topic.id, attempts, overrides)
  return {
    startDate: plan.startDate,
    endDate: plan.endDate,
    today,
    dailyMinutes: plan.dailyMinutes,
    dailyTasks: plan.dailyTasks,
    skipWeekdays: plan.skipWeekdays,
    gradeTerm: plan.gradeTerm,
    autonomy: prefs.reviewAutonomy,
    context: plan.context,
    topicStates,
    topics: plan.context.topics
      .slice()
      .sort((a, b) => a.order - b.order)
      .map((topic) => {
        const state = topicStates[topic.id] ?? 'not_started'
        return {
          id: topic.id,
          name: topic.name,
          order: topic.order,
          ...(topic.unitId ? { unitId: topic.unitId } : {}),
          state,
          questions: buildQuestionRefsFromContext(plan.context, topic.id, state),
        }
      }),
  }
}

/** Strip answers/explanations from a question ref for client delivery before grading. */
export function publicQuestion(question: QuestionRef): Omit<QuestionRef, 'answer' | 'solution' | 'accept'> {
  const { answer: _answer, solution: _solution, accept: _accept, ...rest } = question
  return rest
}

/**
 * Build a material snapshot for a plan context from the material's latest version.
 * @param material - material record.
 * @param topicIdFor - resolve canonical/custom knowledge point to a context topic ID.
 * @returns immutable context material snapshot.
 */
export function buildMaterialSnapshot(
  material: ReviewMaterial,
  topicIdFor: (point: { name: string; canonicalId?: string }) => string,
): PlanContextMaterial {
  const parsed = material.parsed
  const kind = parsed?.kind ?? material.kind
  const points = parsed?.knowledgePoints ?? []
  return {
    materialId: material.id,
    version: parsed?.version ?? 0,
    title: parsed?.title ?? material.title,
    kind,
    summary: parsed?.summary ?? null,
    required: material.required,
    note: material.note,
    knowledgePoints: points,
    questions: (parsed?.questions ?? []).map((question) => ({
      refKind: 'material',
      materialId: material.id,
      materialQuestionId: question.id,
      materialTitle: parsed?.title ?? material.title,
      materialKind: kind,
      stem: question.stem,
      ...(question.choices ? { choices: question.choices } : {}),
      answer: question.answer ?? null,
      solution: question.solution ?? null,
      ...(question.accept ? { accept: question.accept } : {}),
      ...(question.type ? { type: question.type } : {}),
      knowledgePointIds: (question.knowledgePoints.length > 0 ? question.knowledgePoints : points).map(topicIdFor),
      required: question.required || material.required,
    })),
  }
}

/** Convert legacy mistake mastery state into a knowledge-point state (unused by stage review). */
export function legacyReviewStateToTopicState(_state: ReviewState): TopicState {
  return 'not_started'
}
