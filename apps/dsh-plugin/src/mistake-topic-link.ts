/** Intake-time automatic knowledge-point linking driven by the decision model. @module */
import { isCanonicalId } from './canonical.js'
import type { DecisionModelClient } from './decision-model.js'
import type { HomeworkStore } from './store.js'

/** One candidate knowledge point offered to the decision model. */
export interface MistakeTopicCandidate {
  /** Canonical curriculum topic ID. */
  id: string
  /** Display name from the curriculum catalog. */
  name: string
  /** Ready-made catalog description (when available). */
  description?: string
}

/** Parsed grade/term filter derived from a mistake's `gradeTerm`. */
export interface ParsedGradeTerm {
  grade: number | '学前'
  term?: 1 | 2
  semester?: '上' | '下'
}

/** Outcome of attempting to auto-link one mistake. */
export type MistakeTopicLinkResult =
  | { status: 'linked'; topicId: string; topicName: string; confidence: number }
  | { status: 'skipped'; reason: 'disabled' | 'missing' | 'has_topics' | 'missing_scope' }
  | { status: 'unmatched'; reason: 'no_candidates' | 'none' | 'invalid_choice' | 'low_confidence'; confidence?: number }
  | { status: 'failed'; reason: string }

/** Options for {@link createMistakeTopicLinker}. */
export interface MistakeTopicLinkerOptions {
  store: HomeworkStore
  decision?: DecisionModelClient
  /** Minimum choice confidence required to write a canonical topic ID (number or per-call resolver). */
  minConfidence: number | (() => number | Promise<number>)
  /** Parsed JSON response from the curriculum MCP `search_topics` tool. */
  searchTopics: (args: Record<string, unknown>) => Promise<unknown>
  /** Parsed JSON response from the curriculum MCP `get_study_outline` tool. */
  getStudyOutline: (args: Record<string, unknown>) => Promise<unknown>
  /** Injectable clock for updatedAt. */
  now?: () => Date
  /** Optional logger (sanitized messages only). */
  log?: (level: 'info' | 'warn' | 'error', message: string) => void
  /** Maximum concurrent background link jobs; defaults to 2. */
  maxConcurrent?: number
}

/** Latest in-memory auto-link state for one mistake. */
export type MistakeTopicLinkSnapshot = { status: 'unknown' } | { status: 'pending' } | MistakeTopicLinkResult

/** Background intake topic linker bound to one route handler. */
export interface MistakeTopicLinker {
  /** Resolve candidate topics for one subject + grade term (cached in memory). */
  candidatesFor(subject: string, gradeTerm: string): Promise<MistakeTopicCandidate[]>
  /** Link one mistake synchronously; never throws. */
  link(mistakeId: string): Promise<MistakeTopicLinkResult>
  /** Queue one mistake for background linking (deduplicated while queued/running). */
  schedule(mistakeId: string): void
  /** Read the latest scheduled/linked outcome for client polling (in-memory only). */
  statusOf(mistakeId: string): MistakeTopicLinkSnapshot
  /** Resolve when every scheduled job has finished. */
  whenIdle(): Promise<void>
}

const SUBJECT_ALIASES: Record<string, string> = {
  '数学': 'math',
  math: 'math',
  mathematics: 'math',
  '语文': 'chinese',
  chinese: 'chinese',
  '英语': 'english',
  english: 'english',
  '生物': 'biology',
  biology: 'biology',
  '物理': 'physics',
  physics: 'physics',
  '化学': 'chemistry',
  chemistry: 'chemistry',
  '政治': 'politics',
  '道德与法治': 'politics',
  '道法': 'politics',
  politics: 'politics',
  morality: 'politics',
  '历史': 'history',
  history: 'history',
  '地理': 'geography',
  geography: 'geography',
  '科学': 'science',
  science: 'science',
}

const NONE_CHOICE = '__none__'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Normalize a subject label to the curriculum MCP canonical subject key. */
export function curriculumSubjectSubject(subject: string | null | undefined): string {
  const text = String(subject ?? '').trim()
  if (!text) return ''
  return SUBJECT_ALIASES[text] ?? SUBJECT_ALIASES[text.toLowerCase()] ?? text.toLowerCase()
}

/**
 * Parse a mistake `gradeTerm` such as `二年级上` into curriculum search filters.
 * @param gradeTerm - free-form grade/term label from the mistake record.
 * @returns grade and optional term/semester, or null when no grade can be recognized.
 */
export function parseGradeTermForCurriculum(gradeTerm: string | null | undefined): ParsedGradeTerm | null {
  const text = String(gradeTerm ?? '').trim()
  if (!text) return null
  let semester: '上' | '下' | undefined
  if (/(?:下|第二学期|下学期|下册)/.test(text)) semester = '下'
  else if (/(?:上|第一学期|上学期|上册)/.test(text)) semester = '上'
  const term = semester === '下' ? 2 : (semester === '上' ? 1 : undefined)
  if (text.includes('学前')) return { grade: '学前', ...(term ? { term, semester } : {}) }
  const numerals: Record<string, number> = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 }
  const chinese = /([一二三四五六七八九])\s*年级/.exec(text)
  if (chinese) return { grade: numerals[chinese[1]!]!, ...(term ? { term, semester } : {}) }
  const digits = /(\d{1,2})\s*年级/.exec(text)
  if (digits) return { grade: Number(digits[1]), ...(term ? { term, semester } : {}) }
  const junior = /初([一二三])/.exec(text)
  if (junior) return { grade: 6 + numerals[junior[1]!]!, ...(term ? { term, semester } : {}) }
  const senior = /高([一二三])/.exec(text)
  if (senior) return { grade: 9 + numerals[senior[1]!]!, ...(term ? { term, semester } : {}) }
  return null
}

function cleanDescription(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.trim()
  return text ? text : undefined
}

function outlineCandidates(outline: unknown): MistakeTopicCandidate[] {
  if (!isRecord(outline) || !Array.isArray(outline.books)) return []
  const seen = new Map<string, MistakeTopicCandidate>()
  for (const book of outline.books) {
    if (!isRecord(book) || !Array.isArray(book.nodes)) continue
    for (const node of book.nodes) {
      if (!isRecord(node) || !Array.isArray(node.topics)) continue
      for (const topic of node.topics) {
        if (!isRecord(topic) || topic.unresolved === true) continue
        if (typeof topic.id !== 'string' || typeof topic.name !== 'string') continue
        if (!isCanonicalId(topic.id) || !topic.name.trim() || seen.has(topic.id)) continue
        const description = cleanDescription(topic.description)
        seen.set(topic.id, { id: topic.id, name: topic.name.trim(), ...(description ? { description } : {}) })
      }
    }
  }
  return [...seen.values()]
}

function searchPageCandidates(page: unknown): { items: MistakeTopicCandidate[]; total: number | null; nextOffset: number | null } {
  if (!isRecord(page) || !Array.isArray(page.items)) return { items: [], total: null, nextOffset: null }
  const items: MistakeTopicCandidate[] = []
  for (const item of page.items) {
    if (!isRecord(item)) continue
    if (typeof item.id !== 'string' || typeof item.name !== 'string') continue
    if (!isCanonicalId(item.id) || !item.name.trim()) continue
    const description = cleanDescription(item.description)
    items.push({ id: item.id, name: item.name.trim(), ...(description ? { description } : {}) })
  }
  const total = typeof page.total === 'number' && Number.isFinite(page.total) ? page.total : null
  const nextOffset = typeof page.next_offset === 'number' && Number.isFinite(page.next_offset) ? page.next_offset : null
  return { items, total, nextOffset }
}

function candidateCriteriaEntry(candidate: MistakeTopicCandidate): string {
  return candidate.description ? `${candidate.name}：${candidate.description}` : candidate.name
}

/**
 * Create a background linker that fills empty `canonicalTopicIds` from the decision model.
 * @param options - store, decision client, curriculum callbacks, and confidence threshold.
 * @returns linker with cached candidates and a bounded background queue.
 */
export function createMistakeTopicLinker(options: MistakeTopicLinkerOptions): MistakeTopicLinker {
  const maxConcurrent = Math.max(1, Math.trunc(options.maxConcurrent ?? 2))
  const now = options.now ?? (() => new Date())
  const candidateCache = new Map<string, Promise<MistakeTopicCandidate[]>>()
  const queue: string[] = []
  const queued = new Set<string>()
  const statuses = new Map<string, MistakeTopicLinkSnapshot>()
  const idleWaiters: Array<() => void> = []
  let active = 0

  const remember = (mistakeId: string, snapshot: MistakeTopicLinkSnapshot): void => {
    statuses.delete(mistakeId)
    statuses.set(mistakeId, snapshot)
    while (statuses.size > 200) {
      const oldest = statuses.keys().next().value
      if (oldest === undefined) break
      statuses.delete(oldest)
    }
  }

  const candidatesFor = async (subject: string, gradeTerm: string): Promise<MistakeTopicCandidate[]> => {
    const subjectKey = curriculumSubjectSubject(subject)
    const parsed = parseGradeTermForCurriculum(gradeTerm)
    if (!subjectKey || !parsed) return []
    const cacheKey = `${subjectKey}|${gradeTerm.trim()}`
    const cached = candidateCache.get(cacheKey)
    if (cached) return cached
    const pending = (async (): Promise<MistakeTopicCandidate[]> => {
      let outline: MistakeTopicCandidate[] = []
      try {
        outline = outlineCandidates(await options.getStudyOutline({
          subject: subjectKey,
          grade: parsed.grade,
          ...(parsed.term ? { term: parsed.term } : {}),
          response_format: 'json',
        }))
      } catch (error) {
        options.log?.('warn', `kidpilot: decision topic outline unavailable: ${error instanceof Error ? error.message : String(error)}`)
      }
      const searchCards = new Map<string, MistakeTopicCandidate>()
      let offset = 0
      let total: number | null = null
      for (let pageIndex = 0; pageIndex < 50; pageIndex += 1) {
        const page = await options.searchTopics({
          subject: subjectKey,
          grade: parsed.grade,
          ...(parsed.semester ? { semester: parsed.semester } : {}),
          limit: 50,
          offset,
          response_format: 'json',
        })
        const parsedPage = searchPageCandidates(page)
        for (const item of parsedPage.items) {
          if (!searchCards.has(item.id)) searchCards.set(item.id, item)
        }
        if (parsedPage.total !== null) total = parsedPage.total
        const nextOffset = parsedPage.nextOffset ?? (parsedPage.items.length > 0 ? offset + parsedPage.items.length : null)
        if (!nextOffset || nextOffset <= offset) break
        if (total !== null && nextOffset >= total) break
        if (parsedPage.items.length === 0) break
        offset = nextOffset
      }
      if (outline.length > 0) {
        return outline.map((topic) => {
          const described = searchCards.get(topic.id)
          const description = topic.description ?? described?.description
          return { ...topic, ...(description ? { description } : {}) }
        })
      }
      return [...searchCards.values()]
    })()
    candidateCache.set(cacheKey, pending)
    try {
      return await pending
    } catch (error) {
      candidateCache.delete(cacheKey)
      throw error
    }
  }

  const linkOne = async (mistakeId: string): Promise<MistakeTopicLinkResult> => {
    const mistake = options.store.getMistake(mistakeId)
    if (!mistake) return { status: 'skipped', reason: 'missing' }
    if ((mistake.canonicalTopicIds ?? []).length > 0) return { status: 'skipped', reason: 'has_topics' }
    if (!options.decision) return { status: 'skipped', reason: 'disabled' }
    if (!mistake.subject || !mistake.gradeTerm) return { status: 'skipped', reason: 'missing_scope' }
    let candidates: MistakeTopicCandidate[]
    try {
      candidates = await candidatesFor(mistake.subject, mistake.gradeTerm)
    } catch (error) {
      return { status: 'failed', reason: error instanceof Error ? error.message : String(error) }
    }
    if (candidates.length === 0) return { status: 'unmatched', reason: 'no_candidates' }
    const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]))
    const criteria: Record<string, string> = Object.fromEntries(candidates.map((candidate) => [candidate.id, candidateCriteriaEntry(candidate)]))
    criteria[NONE_CHOICE] = '不属于以上任何知识点，或无法判断'
    const state: Record<string, unknown> = {
      subject: mistake.subject,
      gradeTerm: mistake.gradeTerm,
      stem: mistake.stem,
      ...(mistake.wrongAnswer ? { wrongAnswer: mistake.wrongAnswer } : {}),
      ...(mistake.answer ? { answer: mistake.answer } : {}),
    }
    let answers
    try {
      answers = await options.decision.classify({
        state,
        questions: {
          primary_topic: {
            type: 'choice',
            instructions: '这道错题主要考查哪个知识点？只选题目直接考查的知识点；如果都不符合或无法判断，选择 __none__。',
            criteria,
          },
        },
      })
    } catch (error) {
      return { status: 'failed', reason: error instanceof Error ? error.message : String(error) }
    }
    const answer = answers.primary_topic
    if (!answer || answer.type !== 'choice') return { status: 'failed', reason: 'invalid_answer' }
    if (answer.choice === NONE_CHOICE) return { status: 'unmatched', reason: 'none', confidence: answer.confidence }
    const chosen = byId.get(answer.choice)
    if (!chosen) return { status: 'unmatched', reason: 'invalid_choice', confidence: answer.confidence }
    const minConfidence = typeof options.minConfidence === 'function'
      ? await options.minConfidence()
      : options.minConfidence
    if (!Number.isFinite(answer.confidence) || answer.confidence < minConfidence) {
      return { status: 'unmatched', reason: 'low_confidence', confidence: answer.confidence }
    }
    const fresh = options.store.getMistake(mistakeId)
    if (!fresh) return { status: 'skipped', reason: 'missing' }
    if ((fresh.canonicalTopicIds ?? []).length > 0) return { status: 'skipped', reason: 'has_topics' }
    const updated = options.store.updateMistake(mistakeId, {
      canonicalTopicIds: [chosen.id],
      updatedAt: now().toISOString(),
    })
    if (!updated) return { status: 'skipped', reason: 'missing' }
    return { status: 'linked', topicId: chosen.id, topicName: chosen.name, confidence: answer.confidence }
  }

  const link = async (mistakeId: string): Promise<MistakeTopicLinkResult> => {
    remember(mistakeId, { status: 'pending' })
    const result = await linkOne(mistakeId)
    remember(mistakeId, result)
    if (result.status === 'linked') {
      options.log?.('info', `kidpilot: decision topic linked for ${mistakeId}`)
    } else if (result.status === 'unmatched') {
      options.log?.('info', `kidpilot: decision topic unmatched for ${mistakeId}: ${result.reason}`)
    } else if (result.status === 'failed') {
      options.log?.('warn', `kidpilot: decision topic link skipped for ${mistakeId}: ${result.reason}`)
    }
    return result
  }

  const notifyIdle = (): void => {
    if (active > 0 || queue.length > 0) return
    for (const resolve of idleWaiters.splice(0)) resolve()
  }

  const drain = (): void => {
    while (active < maxConcurrent && queue.length > 0) {
      const mistakeId = queue.shift()!
      active += 1
      void link(mistakeId)
        .catch(() => { /* link() already catches; keep the queue alive */ })
        .finally(() => {
          active -= 1
          queued.delete(mistakeId)
          drain()
          notifyIdle()
        })
    }
    notifyIdle()
  }

  return {
    candidatesFor,
    link,
    schedule(mistakeId: string): void {
      if (!mistakeId || queued.has(mistakeId)) return
      queued.add(mistakeId)
      remember(mistakeId, { status: 'pending' })
      queue.push(mistakeId)
      drain()
    },
    statusOf(mistakeId: string): MistakeTopicLinkSnapshot {
      return statuses.get(mistakeId) ?? { status: 'unknown' }
    },
    whenIdle(): Promise<void> {
      if (active === 0 && queue.length === 0) return Promise.resolve()
      return new Promise((resolve) => { idleWaiters.push(resolve) })
    },
  }
}
