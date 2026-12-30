import { deriveReviewState, estimateMasteryFallback, MAX_REVIEW_ROUND } from './review-engine.js'
import type {
  MistakeItemRecord,
  MistakeType,
  NotebookRecord,
  PracticeRecord,
  ReviewActivity,
  ReviewAttempt,
  ReviewState,
} from './types.js'

/** Time range accepted by statistics queries. */
export type StatsRange = '7d' | '30d' | '6m' | 'all'

/** Supported statistics range values. */
export const STATS_RANGES: readonly StatsRange[] = ['7d', '30d', '6m', 'all']

/** Options shared by statistics aggregation functions. */
export interface StatsOptions {
  now?: Date
  range?: StatsRange
  subject?: string
  masteryThreshold?: number
}

/** One bucket of the new-vs-mastered trend chart. */
export interface TrendPoint {
  label: string
  start: string
  added: number
  mastered: number
}

/** Subject distribution slice. */
export interface SubjectSlice {
  subject: string
  label: string
  count: number
  percent: number
}

/** Mistake-type distribution row. */
export interface MistakeTypeSlice {
  type: MistakeType | 'unknown'
  count: number
}

/** Difficulty distribution row. */
export interface DifficultySlice {
  difficulty: number
  count: number
}

/** Weak knowledge-tag ranking row. */
export interface WeakTopicRow {
  tag: string
  count: number
  masteredCount: number
  wrongCount: number
  masteryRate: number
}

/** Error-ledger statistics (the "stock" view). */
export interface ErrorStats {
  totalMistakes: number
  masteredCount: number
  reviewingCount: number
  newCount: number
  masteryRate: number
  stateDistribution: Record<ReviewState, number>
  subjectDistribution: SubjectSlice[]
  trend: TrendPoint[]
  mistakeTypeDistribution: MistakeTypeSlice[]
  difficultyDistribution: DifficultySlice[]
  weakTopics: WeakTopicRow[]
}

/** One cell of the 26-week activity heatmap. */
export interface HeatmapDay {
  date: string
  count: number
  level: 0 | 1 | 2 | 3 | 4
}

/** Execution kinds counted by the review-module activity heatmap. */
export const REVIEW_EXECUTION_KINDS = ['login', 'task_start', 'answer', 'print'] as const

/** One execution kind in the review activity heatmap. */
export type ReviewExecutionKind = typeof REVIEW_EXECUTION_KINDS[number]

/** One day cell in the review execution heatmap. */
export interface ReviewActivityDay {
  date: string
  count: number
  level: 0 | 1 | 2 | 3 | 4
  kinds: Record<ReviewExecutionKind, number>
}

/** Review-module execution statistics for the `计划` page heatmap. */
export interface ReviewActivityStats {
  weeks: number
  today: string
  startDate: string
  endDate: string
  rangeLabel: string
  totalCount: number
  activeDays: number
  todayCount: number
  currentStreak: number
  longestStreak: number
  kindTotals: Record<ReviewExecutionKind, number>
  days: ReviewActivityDay[]
}

/** Repeated-wrong ranking row. */
export interface RepeatedWrongRow {
  mistakeId: string
  shortId: string
  stem: string
  wrongCount: number
  practiceCount: number
  masteryProb: number | null
  reviewState: ReviewState
}

/** Practice statistics (the "action" view). */
export interface PracticeStats {
  totalPractices: number
  correctCount: number
  wrongCount: number
  unknownCount: number
  accuracy: number
  activeDays: number
  heatmap: HeatmapDay[]
  repeatedWrong: RepeatedWrongRow[]
}

const MS_PER_DAY = 24 * 60 * 60 * 1000

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function startOfLocalDay(date: Date): Date {
  const value = new Date(date.getTime())
  value.setHours(0, 0, 0, 0)
  return value
}

function rangeStart(range: StatsRange, now: Date): Date | null {
  if (range === 'all') return null
  const start = startOfLocalDay(now)
  if (range === '7d') start.setDate(start.getDate() - 6)
  else if (range === '30d') start.setDate(start.getDate() - 29)
  else start.setMonth(start.getMonth() - 6)
  return start
}

function inRange(iso: string, start: Date | null): boolean {
  if (!start) return true
  const ts = Date.parse(iso)
  return Number.isFinite(ts) && ts >= start.getTime()
}

function subjectLabel(subject: string, fallback?: string): string {
  const normalized = subject.trim().toLowerCase()
  const labels: Record<string, string> = {
    math: '数学',
    mathematics: '数学',
    english: '英语',
    chinese: '语文',
    physics: '物理',
    chemistry: '化学',
    biology: '生物',
    history: '历史',
    geography: '地理',
  }
  return labels[normalized] ?? fallback ?? (subject.trim() || '其他')
}

function filterMistakes(
  mistakes: readonly MistakeItemRecord[],
  notebooks: readonly NotebookRecord[],
  options: StatsOptions,
): MistakeItemRecord[] {
  const now = options.now ?? new Date()
  const start = rangeStart(options.range ?? 'all', now)
  const notebookById = new Map(notebooks.map((notebook) => [notebook.id, notebook]))
  const subject = options.subject?.trim()
  return mistakes.filter((mistake) => {
    if (!inRange(mistake.createdAt, start)) return false
    if (subject && subject !== 'all') {
      const notebook = notebookById.get(mistake.notebookId)
      if (mistake.subject !== subject && (notebook?.subject ?? '') !== subject) return false
    }
    return true
  })
}

function mistakeTypesOf(mistake: MistakeItemRecord): MistakeType[] {
  if (Array.isArray(mistake.mistakeTypes) && mistake.mistakeTypes.length > 0) return mistake.mistakeTypes
  return mistake.mistakeType ? [mistake.mistakeType] : []
}

function groupPractices(practices: readonly PracticeRecord[]): Map<string, PracticeRecord[]> {
  const map = new Map<string, PracticeRecord[]>()
  for (const practice of practices) {
    const list = map.get(practice.mistakeId)
    if (list) list.push(practice)
    else map.set(practice.mistakeId, [practice])
  }
  return map
}

function buildTrend(
  mistakes: readonly MistakeItemRecord[],
  practicesByMistake: ReadonlyMap<string, PracticeRecord[]>,
  range: StatsRange,
  now: Date,
  masteryThreshold: number,
): TrendPoint[] {
  let start = rangeStart(range, now) ?? new Date(now.getTime() - 365 * MS_PER_DAY)
  if (range === 'all' && mistakes.length > 0) {
    const earliest = mistakes.reduce((min, item) => item.createdAt < min ? item.createdAt : min, mistakes[0]!.createdAt)
    const earliestDate = new Date(earliest)
    if (Number.isFinite(earliestDate.getTime()) && earliestDate.getTime() < start.getTime()) start = earliestDate
  }
  const points: TrendPoint[] = []
  const cursor = startOfLocalDay(start)
  const end = startOfLocalDay(now)

  if (range === '7d' || range === '30d') {
    while (cursor.getTime() <= end.getTime()) {
      const key = localDateKey(cursor)
      points.push({ label: key.slice(5), start: cursor.toISOString(), added: 0, mastered: 0 })
      cursor.setDate(cursor.getDate() + 1)
    }
  } else {
    // Weekly buckets keep the 6-month / all-time trend readable.
    while (cursor.getTime() <= end.getTime()) {
      const next = new Date(cursor.getTime())
      next.setDate(next.getDate() + 7)
      points.push({
        label: `${cursor.getMonth() + 1}/${cursor.getDate()}`,
        start: cursor.toISOString(),
        added: 0,
        mastered: 0,
      })
      cursor.setTime(next.getTime())
    }
  }
  if (points.length === 0) {
    points.push({ label: localDateKey(end).slice(5), start: end.toISOString(), added: 0, mastered: 0 })
  }

  const bucketIndex = (iso: string): number => {
    const ts = Date.parse(iso)
    if (!Number.isFinite(ts)) return -1
    for (let i = points.length - 1; i >= 0; i -= 1) {
      const point = points[i]!
      const pointStart = Date.parse(point.start)
      const nextStart = i + 1 < points.length ? Date.parse(points[i + 1]!.start) : end.getTime() + MS_PER_DAY
      if (ts >= pointStart && ts < nextStart) return i
    }
    return -1
  }

  for (const mistake of mistakes) {
    const index = bucketIndex(mistake.createdAt)
    if (index >= 0) points[index]!.added += 1
  }
  for (const mistake of mistakes) {
    const practices = [...(practicesByMistake.get(mistake.id) ?? [])]
      .filter((practice) => practice.result === 'correct' || practice.result === 'wrong')
      .sort((a, b) => a.ts.localeCompare(b.ts))
    let firstMastered: PracticeRecord | undefined
    for (let index = 0; index < practices.length; index += 1) {
      const history = practices.slice(0, index + 1)
      const masteryProb = estimateMasteryFallback(history)
      if (deriveReviewState({ masteryProb }, history, masteryThreshold) === 'mastered') {
        firstMastered = practices[index]
        break
      }
    }
    if (firstMastered) {
      const index = bucketIndex(firstMastered.ts)
      if (index >= 0) points[index]!.mastered += 1
    }
  }
  return points
}

/**
 * Aggregate mistake-ledger ("stock") statistics.
 * @param mistakes - all mistake items.
 * @param practices - all practice records.
 * @param notebooks - notebook metadata for subject grouping.
 * @param options - range, subject, clock and mastery threshold.
 * @returns dashboard-ready error statistics.
 */
export function computeErrorStats(
  mistakes: readonly MistakeItemRecord[],
  practices: readonly PracticeRecord[],
  notebooks: readonly NotebookRecord[],
  options: StatsOptions = {},
): ErrorStats {
  const now = options.now ?? new Date()
  const threshold = options.masteryThreshold ?? 50
  const filtered = filterMistakes(mistakes, notebooks, options)
  const filteredIds = new Set(filtered.map((item) => item.id))
  const scopedPractices = practices.filter((practice) => filteredIds.has(practice.mistakeId))
  const practicesByMistake = groupPractices(scopedPractices)
  const notebookById = new Map(notebooks.map((notebook) => [notebook.id, notebook]))

  const stateDistribution: Record<ReviewState, number> = { new: 0, reviewing: 0, mastered: 0 }
  const typeCounts = new Map<MistakeType | 'unknown', number>()
  const difficultyCounts = new Map<number, number>()
  const subjectCounts = new Map<string, { count: number; label: string }>()
  const tagStats = new Map<string, { count: number; masteredCount: number; wrongCount: number }>()

  for (const mistake of filtered) {
    const itemPractices = practicesByMistake.get(mistake.id) ?? []
    const state = deriveReviewState(mistake, itemPractices, threshold)
    stateDistribution[state] += 1

    const types = mistakeTypesOf(mistake)
    if (types.length === 0) {
      typeCounts.set('unknown', (typeCounts.get('unknown') ?? 0) + 1)
    } else {
      for (const type of types) typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1)
    }
    difficultyCounts.set(mistake.difficulty, (difficultyCounts.get(mistake.difficulty) ?? 0) + 1)

    const notebook = notebookById.get(mistake.notebookId)
    const subjectKey = mistake.subject || notebook?.subject || 'other'
    const currentSubject = subjectCounts.get(subjectKey)
    const label = mistake.subject || subjectLabel(notebook?.subject ?? '', notebook?.name)
    if (currentSubject) currentSubject.count += 1
    else subjectCounts.set(subjectKey, { count: 1, label })

    for (const tag of new Set(mistake.topicTags)) {
      const entry = tagStats.get(tag) ?? { count: 0, masteredCount: 0, wrongCount: 0 }
      entry.count += 1
      if (state === 'mastered') entry.masteredCount += 1
      entry.wrongCount += itemPractices.filter((practice) => practice.result === 'wrong').length
      tagStats.set(tag, entry)
    }
  }

  const totalMistakes = filtered.length
  const subjectDistribution: SubjectSlice[] = [...subjectCounts.entries()]
    .map(([subject, value]) => ({
      subject,
      label: value.label,
      count: value.count,
      percent: totalMistakes > 0 ? Math.round((value.count / totalMistakes) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))

  const mistakeTypeDistribution: MistakeTypeSlice[] = [...typeCounts.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type))

  const difficultyDistribution: DifficultySlice[] = [1, 2, 3, 4, 5].map((difficulty) => ({
    difficulty,
    count: difficultyCounts.get(difficulty) ?? 0,
  }))

  const weakTopics: WeakTopicRow[] = [...tagStats.entries()]
    .map(([tag, value]) => ({
      tag,
      count: value.count,
      masteredCount: value.masteredCount,
      wrongCount: value.wrongCount,
      masteryRate: value.count > 0 ? Math.round((value.masteredCount / value.count) * 100) : 0,
    }))
    .sort((a, b) => b.wrongCount - a.wrongCount || b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, 10)

  return {
    totalMistakes,
    masteredCount: stateDistribution.mastered,
    reviewingCount: stateDistribution.reviewing,
    newCount: stateDistribution.new,
    masteryRate: totalMistakes > 0 ? Math.round((stateDistribution.mastered / totalMistakes) * 100) : 0,
    stateDistribution,
    subjectDistribution,
    trend: buildTrend(filtered, practicesByMistake, options.range ?? 'all', now, threshold),
    mistakeTypeDistribution,
    difficultyDistribution,
    weakTopics,
  }
}

/**
 * Build a 26-week daily activity heatmap ending on the local day of `now`.
 * @param practices - practice records to count.
 * @param options - optional clock and week count (defaults to 26).
 * @returns 7 × weeks cells ordered oldest to newest.
 */
export function buildActivityHeatmap(
  practices: readonly PracticeRecord[],
  options: { now?: Date; weeks?: number } = {},
): HeatmapDay[] {
  const now = options.now ?? new Date()
  const weeks = Math.max(1, Math.min(53, Math.floor(options.weeks ?? 26)))
  const today = startOfLocalDay(now)
  // End on the Saturday of the current week so the grid has seven rows.
  const end = new Date(today.getTime())
  end.setDate(end.getDate() + (6 - end.getDay()))
  const start = new Date(end.getTime())
  start.setDate(start.getDate() - (weeks * 7 - 1))

  const counts = new Map<string, number>()
  for (const practice of practices) {
    const date = new Date(practice.ts)
    if (!Number.isFinite(date.getTime())) continue
    const key = localDateKey(date)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }

  const days: HeatmapDay[] = []
  const cursor = new Date(start.getTime())
  for (let i = 0; i < weeks * 7; i += 1) {
    const key = localDateKey(cursor)
    const count = counts.get(key) ?? 0
    const level: HeatmapDay['level'] = count >= 7 ? 4 : count >= 4 ? 3 : count >= 2 ? 2 : count >= 1 ? 1 : 0
    days.push({ date: key, count, level })
    cursor.setDate(cursor.getDate() + 1)
  }
  return days
}

/**
 * Aggregate practice-action statistics.
 * @param mistakes - all mistake items.
 * @param practices - all practice records.
 * @param notebooks - notebook metadata for subject filtering.
 * @param options - range, subject, clock and mastery threshold.
 * @returns dashboard-ready practice statistics.
 */
export function computePracticeStats(
  mistakes: readonly MistakeItemRecord[],
  practices: readonly PracticeRecord[],
  notebooks: readonly NotebookRecord[],
  options: StatsOptions = {},
): PracticeStats {
  const now = options.now ?? new Date()
  const threshold = options.masteryThreshold ?? 50
  const start = rangeStart(options.range ?? 'all', now)
  const notebookById = new Map(notebooks.map((notebook) => [notebook.id, notebook]))
  const mistakeById = new Map(mistakes.map((mistake) => [mistake.id, mistake]))
  const subject = options.subject?.trim()

  const scopedMistakeIds = new Set(
    mistakes
      .filter((mistake) => {
        if (!subject || subject === 'all') return true
        return (notebookById.get(mistake.notebookId)?.subject ?? '') === subject
      })
      .map((mistake) => mistake.id),
  )
  const scopedPractices = practices.filter((practice) => {
    if (!scopedMistakeIds.has(practice.mistakeId)) return false
    return inRange(practice.ts, start)
  })

  const correctCount = scopedPractices.filter((practice) => practice.result === 'correct').length
  const wrongCount = scopedPractices.filter((practice) => practice.result === 'wrong').length
  const unknownCount = scopedPractices.filter((practice) => practice.result === 'unknown').length
  const effective = correctCount + wrongCount
  const activeDayKeys = new Set(
    scopedPractices
      .filter((practice) => Number.isFinite(Date.parse(practice.ts)))
      .map((practice) => localDateKey(new Date(practice.ts))),
  )
  const allByMistake = groupPractices(practices)
  const scopedByMistake = groupPractices(scopedPractices)

  const repeatedWrong: RepeatedWrongRow[] = []
  for (const [mistakeId, itemPractices] of scopedByMistake.entries()) {
    const mistake = mistakeById.get(mistakeId)
    if (!mistake) continue
    const itemWrong = itemPractices.filter((practice) => practice.result === 'wrong').length
    if (itemWrong === 0) continue
    repeatedWrong.push({
      mistakeId,
      shortId: mistake.shortId,
      stem: mistake.stem,
      wrongCount: itemWrong,
      practiceCount: itemPractices.length,
      masteryProb: mistake.masteryProb,
      reviewState: deriveReviewState(mistake, allByMistake.get(mistakeId) ?? [], threshold),
    })
  }
  repeatedWrong.sort((a, b) => b.wrongCount - a.wrongCount || b.practiceCount - a.practiceCount || a.shortId.localeCompare(b.shortId))

  return {
    totalPractices: scopedPractices.length,
    correctCount,
    wrongCount,
    unknownCount,
    accuracy: effective > 0 ? Math.round((correctCount / effective) * 100) : 0,
    activeDays: activeDayKeys.size,
    heatmap: buildActivityHeatmap(scopedPractices, { now, weeks: 26 }),
    repeatedWrong: repeatedWrong.slice(0, 10),
  }
}

function emptyExecutionKinds(): Record<ReviewExecutionKind, number> {
  return { login: 0, task_start: 0, answer: 0, print: 0 }
}

/** Monday-based local week start for heatmap columns. */
function startOfLocalWeek(date: Date): Date {
  const value = startOfLocalDay(date)
  const offset = (value.getDay() + 6) % 7
  value.setDate(value.getDate() - offset)
  return value
}

function addDaysToLocalDay(date: Date, days: number): Date {
  const value = new Date(date.getTime())
  value.setDate(value.getDate() + days)
  return value
}

function isNextLocalDay(previousKey: string, nextKey: string): boolean {
  const [py, pm, pd] = previousKey.split('-').map(Number)
  const [ny, nm, nd] = nextKey.split('-').map(Number)
  if (!py || !pm || !pd || !ny || !nm || !nd) return false
  const previous = new Date(py, pm - 1, pd)
  const next = new Date(ny, nm - 1, nd)
  return localDateKey(addDaysToLocalDay(previous, 1)) === localDateKey(next)
}

function heatLevel(count: number): 0 | 1 | 2 | 3 | 4 {
  return count >= 8 ? 4 : count >= 5 ? 3 : count >= 3 ? 2 : count >= 1 ? 1 : 0
}

/**
 * Build the review execution heatmap from stored interaction events plus answer evidence.
 * Login counts at most once per day and `task_start` at most once per task per day;
 * each review attempt counts as one completed answer and each print event as one print.
 * @param activities - stored login / task_start / print events.
 * @param attempts - review answer-evidence records (historical answers included).
 * @param options - clock and visible week count (defaults to 53 weeks, capped at 53).
 * @returns daily cells, totals, kind breakdowns, active days and streaks.
 */
export function buildReviewActivityStats(
  activities: readonly ReviewActivity[],
  attempts: readonly ReviewAttempt[],
  options: { now?: Date; weeks?: number } = {},
): ReviewActivityStats {
  const now = options.now ?? new Date()
  const weeks = Math.max(1, Math.min(53, Math.floor(options.weeks ?? 53)))
  const today = startOfLocalDay(now)
  const weekStart = startOfLocalWeek(today)
  const start = addDaysToLocalDay(weekStart, -(weeks - 1) * 7)
  const end = addDaysToLocalDay(weekStart, 6)

  const byDate = new Map<string, Record<ReviewExecutionKind, number>>()
  const totalFor = (key: string): Record<ReviewExecutionKind, number> => {
    let counts = byDate.get(key)
    if (!counts) {
      counts = emptyExecutionKinds()
      byDate.set(key, counts)
    }
    return counts
  }
  const add = (key: string, kind: ReviewExecutionKind, amount = 1): void => {
    if (amount <= 0) return
    totalFor(key)[kind] += amount
  }

  const loginDays = new Set<string>()
  const startedTasks = new Set<string>()
  for (const activity of activities) {
    const date = new Date(activity.ts)
    if (!Number.isFinite(date.getTime())) continue
    const key = localDateKey(date)
    if (activity.kind === 'login') {
      if (loginDays.has(key)) continue
      loginDays.add(key)
      add(key, 'login')
    } else if (activity.kind === 'task_start') {
      const taskKey = `${key}|${activity.planItemId || '*'}`
      if (startedTasks.has(taskKey)) continue
      startedTasks.add(taskKey)
      add(key, 'task_start')
    } else if (activity.kind === 'print') {
      add(key, 'print')
    }
  }
  for (const attempt of attempts) {
    const date = new Date(attempt.ts)
    if (!Number.isFinite(date.getTime())) continue
    add(localDateKey(date), 'answer')
  }

  const dayCount = (date: Date): number => {
    const counts = byDate.get(localDateKey(date))
    return counts ? REVIEW_EXECUTION_KINDS.reduce((sum, kind) => sum + counts[kind], 0) : 0
  }

  const kindTotals = emptyExecutionKinds()
  const days: ReviewActivityDay[] = []
  let totalCount = 0
  let activeDays = 0
  for (let cursor = new Date(start.getTime()); cursor.getTime() <= end.getTime(); cursor = addDaysToLocalDay(cursor, 1)) {
    const key = localDateKey(cursor)
    const counts = byDate.get(key) || emptyExecutionKinds()
    const count = REVIEW_EXECUTION_KINDS.reduce((sum, kind) => sum + counts[kind], 0)
    if (count > 0) {
      activeDays += 1
      totalCount += count
      for (const kind of REVIEW_EXECUTION_KINDS) kindTotals[kind] += counts[kind]
    }
    days.push({ date: key, count, level: heatLevel(count), kinds: counts })
  }

  const todayCount = dayCount(today)
  let streakCursor = today
  if (dayCount(streakCursor) === 0) streakCursor = addDaysToLocalDay(streakCursor, -1)
  let currentStreak = 0
  while (dayCount(streakCursor) > 0) {
    currentStreak += 1
    streakCursor = addDaysToLocalDay(streakCursor, -1)
  }

  const activeKeys = [...byDate.entries()]
    .filter(([, counts]) => REVIEW_EXECUTION_KINDS.some((kind) => counts[kind] > 0))
    .map(([key]) => key)
    .sort()
  let longestStreak = 0
  let running = 0
  let previousKey = ''
  for (const key of activeKeys) {
    if (previousKey && isNextLocalDay(previousKey, key)) running += 1
    else running = 1
    if (running > longestStreak) longestStreak = running
    previousKey = key
  }

  return {
    weeks,
    today: localDateKey(today),
    startDate: localDateKey(start),
    endDate: localDateKey(end),
    rangeLabel: weeks >= 52 ? '近一年' : `近 ${weeks} 周`,
    totalCount,
    activeDays,
    todayCount,
    currentStreak,
    longestStreak,
    kindTotals,
    days,
  }
}

/**
 * Convenience export for callers that only need the weak-topic ranking.
 * @param mistakes - all mistake items.
 * @param practices - all practice records.
 * @param notebooks - notebook metadata.
 * @param options - statistics filters.
 * @returns top ten weak topics.
 */
export function getWeakTopics(
  mistakes: readonly MistakeItemRecord[],
  practices: readonly PracticeRecord[],
  notebooks: readonly NotebookRecord[],
  options: StatsOptions = {},
): WeakTopicRow[] {
  return computeErrorStats(mistakes, practices, notebooks, options).weakTopics
}

/** Exposed for UI/tests that label the review-round cap. */
export const REVIEW_ROUND_CAP = MAX_REVIEW_ROUND
/** Aliases for callers that name the aggregators or heatmap by shorter verbs. */
export const aggregateErrorStats = computeErrorStats
export const aggregatePracticeStats = computePracticeStats
export const buildHeatmap = buildActivityHeatmap
