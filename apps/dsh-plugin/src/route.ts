import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import type { AiModelService } from './ai/model-service.js'
import type { AiRuntime } from './ai/runtime.js'
import { AI_FEATURE_IDS, isTerminalRunStatus, type AiFeatureId } from './ai/types.js'
import { isCanonicalId, validateCanonicalIds } from './canonical.js'
import { defaultPaperTier, findDuplicateMistake, wrongAnswersDiffer } from './dedup.js'
import {
  createExam,
  recordPractice,
  requireMistake,
  submitExamResults,
  upsertMistake,
  type DomainInput,
} from './domain.js'
import {
  KidPilotError,
  KIDPILOT_AI_ARTIFACT_NOT_FOUND,
  KIDPILOT_AI_BUSY,
  KIDPILOT_AI_RESULT_INVALID,
  KIDPILOT_AI_RUN_NOT_FOUND,
  KIDPILOT_AI_UNAVAILABLE,
  KIDPILOT_CURRICULUM_FAILED,
  KIDPILOT_CURRICULUM_UNAVAILABLE,
  KIDPILOT_EXAM_NOT_FOUND,
  KIDPILOT_INVALID_INPUT,
  KIDPILOT_LLM_UNAVAILABLE,
  KIDPILOT_MISTAKE_NOT_FOUND,
  KIDPILOT_NOTEBOOK_NOT_FOUND,
  KIDPILOT_OCR_FAILED,
  KIDPILOT_OCR_UNAVAILABLE,
  kidpilotError,
} from './errors.js'
import { buildIntakeDrafts, type BuildIntakeDraftsResult, type IntakeFigure, type IntakeOcrResult } from './intake.js'
import { deriveReviewState, getDueReviewQueue } from './review-engine.js'
import { generateSolution, gradeAnswer, MAX_GRADE_ANSWER_CHARS, MAX_SOLVE_STEM_CHARS, type LlmServiceLike } from './solve.js'
import { isBuiltinMistakeType, isSolutionUnlocked, normalizeMistakeTypeEntry } from './state-machine.js'
import {
  computeErrorStats,
  computePracticeStats,
  STATS_RANGES,
  type StatsRange,
} from './stats.js'
import type { HomeworkStore } from './store.js'
import { computeSessionSummary } from './summary.js'
import type {
  MistakeItemRecord,
  PracticeRecord,
  ResolvedKidPilotConfig,
  StoredHomeworkSession,
  UserPreferences,
} from './types.js'

/** HTTP route prefix served by the KidPilot workbench. */
export const ROUTE_PATH = '/kidpilot'
/** Alternate API prefix accepted by the same handler for direct API mounts. */
export const API_ROUTE_PATH = '/api/kidpilot'
const MAX_BODY_BYTES = 512 * 1024
const MAX_BACKUP_BYTES = 5 * 1024 * 1024
const MAX_UPLOAD_ENVELOPE_BYTES = 64 * 1024
const UPLOAD_REF_PATTERN = /^img_[A-Za-z0-9-]+\.(png|jpg|webp|gif)$/

interface WebRouteLike {
  kind: 'prefix'
  path: string
  auth: 'required'
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
}

interface WebServerLike {
  register(route: WebRouteLike): () => void
}

interface WebContextLike {
  webServer: WebServerLike
  effect(callback: () => (() => void) | void, label?: string): void
}

/** Dependencies used by the HTTP route handler. */
export interface KidPilotRouteDeps {
  store: HomeworkStore
  config: ResolvedKidPilotConfig
  tools: Record<string, ToolDefinition>
  /** Resolve a globally registered tool, such as an OCR MCP tool, by public name. */
  getTool?: (name: string) => ToolDefinition | undefined
  /** Resolve the host LLM service for optional solution generation. */
  getLlm?: () => LlmServiceLike | undefined
  /** Optional KidPilot AI runtime and KP-only model preference service. */
  ai?: {
    runtime: AiRuntime
    models: AiModelService
  }
  /** Optional sanitized host-log sink used for OCR failures. */
  log?: (level: 'warn' | 'error', message: string) => void
}

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.setHeader('x-content-type-options', 'nosniff')
  res.end(JSON.stringify(payload))
}

function sendBinary(res: ServerResponse, status: number, contentType: string, data: Buffer): void {
  res.statusCode = status
  res.setHeader('content-type', contentType)
  res.setHeader('cache-control', 'private, max-age=300')
  res.setHeader('x-content-type-options', 'nosniff')
  res.end(data)
}

function statusForCode(code: string | undefined): number {
  switch (code) {
    case 'KIDPILOT_SESSION_NOT_FOUND':
    case 'KIDPILOT_QUESTION_NOT_FOUND':
    case 'KIDPILOT_MISTAKE_NOT_FOUND':
    case 'KIDPILOT_EXAM_NOT_FOUND':
    case 'KIDPILOT_NOTEBOOK_NOT_FOUND':
    case 'KIDPILOT_AI_RUN_NOT_FOUND':
    case 'KIDPILOT_AI_ARTIFACT_NOT_FOUND':
      return 404
    case 'KIDPILOT_INVALID_CANONICAL_ID':
    case 'KIDPILOT_INVALID_INPUT':
    case 'INVALID_ARGS':
      return 400
    case 'KIDPILOT_DUPLICATE_DETECTED':
    case 'KIDPILOT_INVALID_STATE_TRANSITION':
      return 409
    case 'KIDPILOT_AI_RESULT_INVALID':
      return 422
    case 'KIDPILOT_AI_BUSY':
      return 429
    case 'KIDPILOT_STORAGE_ERROR':
    case 'KIDPILOT_OCR_UNAVAILABLE':
    case 'KIDPILOT_OCR_FAILED':
    case 'KIDPILOT_LLM_UNAVAILABLE':
    case 'KIDPILOT_LLM_FAILED':
    case 'KIDPILOT_CURRICULUM_UNAVAILABLE':
    case 'KIDPILOT_CURRICULUM_FAILED':
    case 'KIDPILOT_AI_UNAVAILABLE':
      return 503
    default:
      return 500
  }
}

interface BodyReadResult {
  value?: JsonRecord
  error?: string
  tooLarge?: boolean
}

async function readBody(req: IncomingMessage, maxBytes = MAX_BODY_BYTES): Promise<BodyReadResult> {
  const declared = req.headers['content-length']
  if (declared !== undefined) {
    const length = Number(declared)
    if (!Number.isSafeInteger(length) || length < 0) return { error: 'invalid content-length' }
    if (length > maxBytes) return { error: 'request body too large', tooLarge: true }
  }
  if (typeof req[Symbol.asyncIterator] !== 'function') return { value: {} }
  const chunks: Buffer[] = []
  let size = 0
  try {
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
      size += buffer.byteLength
      if (size > maxBytes) return { error: 'request body too large', tooLarge: true }
      chunks.push(buffer)
    }
  } catch {
    return { error: 'failed to read request body' }
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (text.length === 0) return { value: {} }
  try {
    const parsed: unknown = JSON.parse(text)
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { error: 'request body must be a JSON object' }
    }
    return { value: parsed as JsonRecord }
  } catch {
    return { error: 'request body is not valid JSON' }
  }
}

function decodeId(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  try {
    const value = decodeURIComponent(raw)
    if (
      value.length === 0
      || value.length > 200
      || value.includes('/')
      || value.includes('\\')
      || value.includes('..')
      || /[\u0000-\u001f]/.test(value)
    ) {
      return undefined
    }
    return value
  } catch {
    return undefined
  }
}

function queryString(url: URL, name: string): string | undefined {
  const value = url.searchParams.get(name)
  if (value === null) return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function queryBoolean(url: URL, name: string): boolean {
  const value = queryString(url, name)
  return value === '1' || value === 'true' || value === 'yes'
}

/** Check whether an ISO timestamp falls inside an inclusive local date window (YYYY-MM-DD). */
function inDateWindow(iso: string, from?: string, to?: string): boolean {
  if (!from && !to) return true
  const ts = Date.parse(iso)
  if (!Number.isFinite(ts)) return false
  if (from) {
    const start = new Date(`${from.slice(0, 10)}T00:00:00`)
    if (Number.isFinite(start.getTime()) && ts < start.getTime()) return false
  }
  if (to) {
    const end = new Date(`${to.slice(0, 10)}T23:59:59.999`)
    if (Number.isFinite(end.getTime()) && ts > end.getTime()) return false
  }
  return true
}

function sessionMetadata(data: StoredHomeworkSession): JsonRecord {
  return {
    sessionId: data.session.sessionId,
    title: data.session.title,
    grade: data.session.grade,
    sourceMeta: data.session.sourceMeta,
    status: data.session.status,
    createdAt: data.session.createdAt,
    updatedAt: data.session.updatedAt,
    completedAt: data.session.completedAt,
    questionCount: data.questions.length,
  }
}

function questionView(question: StoredHomeworkSession['questions'][number]): JsonRecord {
  const unlocked = isSolutionUnlocked(question.tutorPhase)
  return {
    questionKey: question.questionKey,
    order: question.order,
    stem: question.stem,
    studentAnswer: question.studentAnswer,
    ocrConfidence: question.ocrConfidence,
    resultRecorded: question.resultRecorded,
    isCorrect: question.isCorrect,
    needsReview: question.needsReview,
    gradingSource: question.gradingSource,
    mistakeType: question.mistakeType,
    topicIds: question.topicIds,
    prerequisiteIds: question.prerequisiteIds,
    tutorPhase: question.tutorPhase,
    attemptCount: question.attemptCount,
    maxAttempts: question.maxAttempts,
    ...(unlocked && question.standardAnswer !== null ? { standardAnswer: question.standardAnswer } : {}),
    ...(unlocked && question.fullSolution !== null ? { fullSolution: question.fullSolution } : {}),
  }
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

function mistakeView(
  item: MistakeItemRecord,
  practices: readonly PracticeRecord[],
  preferences: UserPreferences,
): JsonRecord {
  const lastPracticedAt = practices.length > 0
    ? practices.reduce((latest, practice) => (practice.ts > latest ? practice.ts : latest), practices[0]!.ts)
    : null
  const reviewState = deriveReviewState(item, practices, preferences.masteryThreshold)
  return {
    ...item,
    reviewState,
    practiceCount: practices.length,
    lastPracticedAt,
    answersHidden: false,
  }
}

function safeReviewItem(
  item: MistakeItemRecord,
  practices: readonly PracticeRecord[],
  preferences: UserPreferences,
): JsonRecord {
  return {
    id: item.id,
    shortId: item.shortId,
    notebookId: item.notebookId,
    stem: item.stem,
    wrongAnswer: item.wrongAnswer,
    mistakeType: item.mistakeType,
    mistakeTypes: Array.isArray(item.mistakeTypes) ? item.mistakeTypes : (item.mistakeType ? [item.mistakeType] : []),
    subject: item.subject ?? null,
    difficulty: item.difficulty,
    paperTier: item.paperTier,
    gradeTerm: item.gradeTerm,
    topicTags: item.topicTags,
    canonicalTopicIds: item.canonicalTopicIds ?? [],
    customKnowledgePoints: item.customKnowledgePoints ?? [],
    prerequisiteIds: item.prerequisiteIds ?? [],
    masteryProb: item.masteryProb,
    masterySource: item.masterySource,
    masteryNote: item.masteryNote,
    reviewRound: item.reviewRound,
    nextReviewAt: item.nextReviewAt,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    reviewState: deriveReviewState(item, practices, preferences.masteryThreshold),
  }
}

function buildPrerequisiteChain(
  item: MistakeItemRecord,
  allMistakes: readonly MistakeItemRecord[],
): Array<{ id: string; label: string }> {
  const labelById = new Map<string, string>()
  for (const mistake of allMistakes) {
    for (const id of mistake.canonicalTopicIds) {
      if (!labelById.has(id) && mistake.topicTags.length > 0) {
        labelById.set(id, mistake.topicTags[0]!)
      }
    }
  }
  return item.prerequisiteIds.map((id, index) => ({
    id,
    label: labelById.get(id) ?? `先修知识点 ${index + 1}`,
  }))
}

function parseRange(url: URL): StatsRange {
  const value = queryString(url, 'range')
  return value && (STATS_RANGES as readonly string[]).includes(value) ? value as StatsRange : 'all'
}

function imageKind(data: Buffer): { ext: 'png' | 'jpg' | 'webp' | 'gif'; mimeType: string } | null {
  if (
    data.length >= 8
    && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47
    && data[4] === 0x0d && data[5] === 0x0a && data[6] === 0x1a && data[7] === 0x0a
  ) {
    return { ext: 'png', mimeType: 'image/png' }
  }
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return { ext: 'jpg', mimeType: 'image/jpeg' }
  }
  if (
    data.length >= 12
    && data.subarray(0, 4).toString('ascii') === 'RIFF'
    && data.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mimeType: 'image/webp' }
  }
  if (data.length >= 6) {
    const signature = data.subarray(0, 6).toString('ascii')
    if (signature === 'GIF87a' || signature === 'GIF89a') return { ext: 'gif', mimeType: 'image/gif' }
  }
  return null
}

function mimeTypeForUpload(ref: string): string {
  if (ref.endsWith('.png')) return 'image/png'
  if (ref.endsWith('.jpg')) return 'image/jpeg'
  if (ref.endsWith('.webp')) return 'image/webp'
  return 'image/gif'
}

function uploadBodyLimit(maxImageBytes: number): number {
  // Base64 expands bytes by 4/3; leave room for the data-URL prefix and JSON envelope.
  return Math.ceil(maxImageBytes / 3) * 4 + MAX_UPLOAD_ENVELOPE_BYTES
}

function formatMegabytes(bytes: number): string {
  const megabytes = bytes / (1024 * 1024)
  return Number.isInteger(megabytes) ? `${megabytes} MB` : `${megabytes.toFixed(1)} MB`
}

function sanitizeLogMessage(value: unknown, limit = 500): string {
  let text = value instanceof Error ? value.message : String(value ?? '')
  text = text.replace(/\btoken\s+[^\s"']+/gi, 'token [redacted]')
  text = text.replace(/[A-Za-z0-9+/]{40,}={0,2}/g, '[redacted]')
  text = text.replace(/\s+/g, ' ').trim()
  return text.length > limit ? `${text.slice(0, limit)}…` : text
}

function readToolText(value: unknown): string | undefined {
  if (!isRecord(value) || !Array.isArray(value.content)) return undefined
  const text = value.content.find((block) => isRecord(block) && block.type === 'text' && typeof block.text === 'string')
  return isRecord(text) && typeof text.text === 'string' ? text.text : undefined
}

function readToolJson(value: unknown): unknown {
  if (isRecord(value) && isRecord(value.structuredContent) && Object.keys(value.structuredContent).length > 0) {
    return value.structuredContent
  }
  const text = readToolText(value)
  if (!text) {
    throw kidpilotError(KIDPILOT_OCR_FAILED, 'OCR tool returned no usable JSON result.')
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    throw kidpilotError(KIDPILOT_OCR_FAILED, 'OCR tool returned an invalid JSON result.', error)
  }
}

function readCurriculumToolJson(value: unknown): unknown {
  if (isRecord(value) && isRecord(value.structuredContent) && Object.keys(value.structuredContent).length > 0) {
    return value.structuredContent
  }
  const text = readToolText(value)
  if (!text) {
    throw kidpilotError(KIDPILOT_CURRICULUM_FAILED, '课程数据服务没有返回可用结果。')
  }
  try {
    return JSON.parse(text)
  } catch (error) {
    throw kidpilotError(KIDPILOT_CURRICULUM_FAILED, '课程数据服务返回的结果无法解析。', error)
  }
}

function readOcrResult(value: unknown): IntakeOcrResult {
  const parsed = readToolJson(value)
  if (!isRecord(parsed) || !Array.isArray(parsed.pages)) {
    throw kidpilotError(KIDPILOT_OCR_FAILED, 'OCR result does not contain pages.')
  }
  return parsed as IntakeOcrResult
}

const FIGURE_TOKEN_PATTERN = /(!\[[^\]]*\]\()kp-figure:([^)\s]+)(\))/g
const FIGURE_FETCH_TIMEOUT_MS = 15_000

/**
 * Persist OCR figure crops referenced by draft stems into managed uploads and
 * rewrite each `kp-figure:<key>` token into a Markdown image URL. Crops are
 * content-addressed so re-recognizing the same figure reuses one file. Values
 * may be data URLs (base64) or remote URLs returned by the OCR service; remote
 * URLs are downloaded server-side with a timeout and validated before storing.
 * Drafts with unresolvable crops fall back to the `[图]` placeholder with a
 * warning.
 */
async function persistIntakeFigures(
  built: BuildIntakeDraftsResult,
  config: ResolvedKidPilotConfig,
): Promise<BuildIntakeDraftsResult> {
  const uploadDir = join(config.storageDir, 'uploads')
  const urlByData = new Map<string, string>()
  let failed = 0
  const loadBytes = async (source: string): Promise<Buffer | undefined> => {
    const match = /^data:([^;,]+);base64,(.+)$/s.exec(source)
    if (match) return Buffer.from(match[2]!, 'base64')
    if (!/^https?:\/\//i.test(source)) return undefined
    try {
      const response = await fetch(source, { signal: AbortSignal.timeout(FIGURE_FETCH_TIMEOUT_MS) })
      if (!response.ok) return undefined
      return Buffer.from(await response.arrayBuffer())
    } catch {
      return undefined
    }
  }
  const persist = async (figure: IntakeFigure): Promise<string | undefined> => {
    if (!figure || typeof figure.dataUrl !== 'string') return undefined
    const cached = urlByData.get(figure.dataUrl)
    if (cached) return cached
    const data = await loadBytes(figure.dataUrl)
    if (!data || data.length === 0 || data.length > config.maxUploadImageBytes) return undefined
    const kind = imageKind(data)
    if (!kind) return undefined
    const digest = createHash('sha256').update(data).digest('hex').slice(0, 20)
    const ref = `img_fig-${digest}.${kind.ext}`
    const url = `${ROUTE_PATH}/api/uploads/${ref}`
    try {
      const target = join(uploadDir, ref)
      if (!existsSync(target)) {
        mkdirSync(uploadDir, { recursive: true })
        writeFileSync(target, data, { mode: 0o600 })
      }
    } catch {
      return undefined
    }
    urlByData.set(figure.dataUrl, url)
    return url
  }
  const drafts: BuildIntakeDraftsResult['drafts'] = []
  for (const draft of built.drafts) {
    const figures = Array.isArray(draft.figures) ? draft.figures : []
    const urlByKey = new Map<string, string>()
    for (const figure of figures) {
      const url = await persist(figure)
      if (url) urlByKey.set(figure.key, url)
      else failed += 1
    }
    const stem = String(draft.stem ?? '').replace(
      FIGURE_TOKEN_PATTERN,
      (match, head: string, key: string, tail: string) => {
        const url = urlByKey.get(key)
        return url ? `${head}${url}${tail}` : '[图]'
      },
    )
    const next = { ...draft, stem }
    delete next.figures
    drafts.push(next)
  }
  const warnings = built.warnings.slice()
  if (failed > 0) {
    warnings.push(`有 ${failed} 处插图未能保存为本地图片，已用 [图] 占位，请对照左侧原图核对。`)
  }
  return { ...built, drafts, warnings }
}

/**
 * Create the `/kidpilot` HTTP route handler used by the workbench page.
 * @param deps - store, resolved config, and registered tool definitions.
 * @returns Node HTTP request handler with same-origin auth enforced by WebServer.
 */
export function createKidPilotRouteHandler(deps: KidPilotRouteDeps): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const runTool = async (name: string, args: JsonRecord): Promise<JsonRecord> => {
    const tool = deps.tools[name]
    if (!tool) throw new Error(`KidPilot tool "${name}" is not registered.`)
    const value = await tool.execute(args, { signal: new AbortController().signal } as never)
    return value as JsonRecord
  }

  const getExternalTool = (name: string): ToolDefinition | undefined => {
    try {
      return deps.getTool?.(name)
    } catch {
      return undefined
    }
  }

  const executeOcrTool = async (
    rawName: string,
    args: JsonRecord,
    timeoutMs: number,
  ): Promise<unknown> => {
    const publicName = `mcp__${deps.config.ocrServerName}__${rawName}`
    const tool = getExternalTool(publicName)
    if (!tool) {
      throw kidpilotError(
        KIDPILOT_OCR_UNAVAILABLE,
        `OCR tool "${publicName}" is not available. Mount the OCR MCP server with eager tool loading, or use manual entry.`,
      )
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      return await tool.execute(args, { signal: controller.signal } as never)
    } catch (error) {
      const timedOut = controller.signal.aborted
      const detail = sanitizeLogMessage(error) || 'unknown OCR error'
      const message = timedOut
        ? `OCR tool "${publicName}" timed out after ${timeoutMs} ms.`
        : `OCR tool "${publicName}" failed: ${detail}`
      try {
        const logPath = join(deps.config.storageDir, 'ocr-errors.log')
        mkdirSync(deps.config.storageDir, { recursive: true })
        appendFileSync(
          logPath,
          `${JSON.stringify({ ts: new Date().toISOString(), tool: publicName, timedOut, message: sanitizeLogMessage(message) })}\n`,
          { mode: 0o600 },
        )
      } catch {
        // Logging must never replace the actionable OCR error.
      }
      deps.log?.('warn', `kidpilot: ${sanitizeLogMessage(message)}`)
      throw kidpilotError(KIDPILOT_OCR_FAILED, message, error, {
        ocrMessage: timedOut ? message : detail,
        timedOut,
        tool: publicName,
      })
    } finally {
      clearTimeout(timer)
    }
  }

  const CURRICULUM_SERVER_NAME = 'kidpilot'

  const executeCurriculumTool = async (rawName: string, args: JsonRecord): Promise<unknown> => {
    const publicName = `mcp__${CURRICULUM_SERVER_NAME}__${rawName}`
    const tool = getExternalTool(publicName)
    if (!tool) {
      throw kidpilotError(
        KIDPILOT_CURRICULUM_UNAVAILABLE,
        `Curriculum tool "${publicName}" is not available. Mount the curriculum MCP server (mcp-kidpilot) in DSH.`,
      )
    }
    try {
      return await tool.execute(args, { signal: new AbortController().signal } as never)
    } catch (error) {
      if (error instanceof KidPilotError) throw error
      const detail = sanitizeLogMessage(error) || 'unknown curriculum error'
      throw kidpilotError(KIDPILOT_CURRICULUM_FAILED, `Curriculum tool "${publicName}" failed: ${detail}`, error)
    }
  }

  const listSessions = (): JsonRecord[] => {
    const items: JsonRecord[] = deps.store.listSessions().map((data): JsonRecord => {
      const summary = computeSessionSummary(data.questions)
      return {
        ...sessionMetadata(data),
        stats: summary.stats,
        weakTopics: summary.weakTopics,
      }
    })
    return items.sort((a, b) => String(b.updatedAt ?? '').localeCompare(String(a.updatedAt ?? '')))
  }

  const overview = (): JsonRecord => {
    const now = new Date()
    const preferences = deps.store.getPreferences()
    const mistakes = deps.store.listMistakes()
    const practicesByMistake = groupPractices(deps.store.listPractices())
    const stateDistribution = { new: 0, reviewing: 0, mastered: 0 }
    for (const item of mistakes) {
      stateDistribution[deriveReviewState(item, practicesByMistake.get(item.id) ?? [], preferences.masteryThreshold)] += 1
    }
    const due = getDueReviewQueue(mistakes, now)
    return {
      notebookCount: deps.store.listNotebooks().length,
      notebooks: deps.store.listNotebooks(),
      mistakeCount: mistakes.length,
      totalMistakes: mistakes.length,
      dueCount: due.length,
      dueReviewCount: due.length,
      todayReviewCount: due.length,
      masteredCount: stateDistribution.mastered,
      reviewingCount: stateDistribution.reviewing,
      newCount: stateDistribution.new,
      masteryRate: mistakes.length > 0 ? Math.round((stateDistribution.mastered / mistakes.length) * 100) : 0,
      maxUploadImageBytes: deps.config.maxUploadImageBytes,
      maxIntakeImages: deps.config.maxIntakeImages,
      generatedAt: now.toISOString(),
    }
  }

  const listMistakes = (url: URL, preferences: UserPreferences): JsonRecord => {
    const q = queryString(url, 'q')?.toLowerCase()
    const gradeTerm = queryString(url, 'gradeTerm')
    const status = queryString(url, 'status')
    const tag = queryString(url, 'tag')
    const paperTier = queryString(url, 'paperTier')
    const notebookId = queryString(url, 'notebookId')
    const mistakeType = queryString(url, 'mistakeType')
    const knowledgePoint = queryString(url, 'knowledgePoint')
    const sortBy = queryString(url, 'sortBy') === 'updatedAt' ? 'updatedAt' : 'createdAt'
    const createdFrom = queryString(url, 'createdFrom')
    const createdTo = queryString(url, 'createdTo')
    const updatedFrom = queryString(url, 'updatedFrom')
    const updatedTo = queryString(url, 'updatedTo')
    const allPractices = deps.store.listPractices()
    const practicesByMistake = groupPractices(allPractices)
    const filtered = deps.store.listMistakes().filter((item) => {
      if (gradeTerm && item.gradeTerm !== gradeTerm) return false
      if (tag && !item.topicTags.includes(tag)) return false
      if (paperTier && item.paperTier !== paperTier) return false
      if (notebookId && item.notebookId !== notebookId) return false
      if (mistakeType && !(item.mistakeTypes ?? []).includes(mistakeType) && item.mistakeType !== mistakeType) return false
      if (knowledgePoint && !(item.customKnowledgePoints ?? []).includes(knowledgePoint) && !(item.canonicalTopicIds ?? []).includes(knowledgePoint)) return false
      if (!inDateWindow(item.createdAt, createdFrom, createdTo)) return false
      if (!inDateWindow(item.updatedAt, updatedFrom, updatedTo)) return false
      if (q) {
        const haystack = [item.stem, item.shortId, ...item.topicTags].join('\n').toLowerCase()
        if (!haystack.includes(q)) return false
      }
      if (status) {
        const state = deriveReviewState(item, practicesByMistake.get(item.id) ?? [], preferences.masteryThreshold)
        if (state !== status) return false
      }
      return true
    }).sort((a, b) => sortBy === 'updatedAt'
      ? b.updatedAt.localeCompare(a.updatedAt) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)
      : b.createdAt.localeCompare(a.createdAt) || b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
    return {
      items: filtered.map((item) => mistakeView(item, practicesByMistake.get(item.id) ?? [], preferences)),
      total: filtered.length,
    }
  }

  const mistakeDetail = (
    item: MistakeItemRecord,
    url: URL,
    preferences: UserPreferences,
  ): JsonRecord => {
    const role = queryString(url, 'role') === 'student' ? 'student' : 'parent'
    const practices = deps.store.listPractices(item.id)
    const view = mistakeView(item, practices, preferences)
    const allMistakes = deps.store.listMistakes()
    return {
      ...view,
      role,
      canRevealAnswers: false,
      practices,
      notebook: deps.store.getNotebook(item.notebookId) ?? null,
      prerequisiteChain: buildPrerequisiteChain(item, allMistakes),
      masteryThreshold: preferences.masteryThreshold,
      originalImagePath: item.originalImageRef
        ? join(deps.config.storageDir, 'uploads', item.originalImageRef)
        : null,
    }
  }

  const reviewToday = (url: URL, preferences: UserPreferences): JsonRecord => {
    const now = new Date()
    const notebookId = queryString(url, 'notebookId')
    const items = deps.store.listMistakes().filter((item) => !notebookId || item.notebookId === notebookId)
    const due = getDueReviewQueue(items, now)
    const practicesByMistake = groupPractices(deps.store.listPractices())
    return {
      dueCount: due.length,
      items: due.map((item) => safeReviewItem(item, practicesByMistake.get(item.id) ?? [], preferences)),
      generatedAt: now.toISOString(),
    }
  }

  const listExams = (): JsonRecord => {
    const exams = deps.store.listExams()
      .map((exam) => ({
        ...exam,
        itemCount: exam.items.length,
        answeredCount: exam.items.filter((item) => item.attempts.length > 0).length,
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    return { items: exams, total: exams.length }
  }

  const findOrCreateTutorSession = async (item: MistakeItemRecord, restart = false): Promise<string> => {
    if (!restart) {
      const existing = deps.store.listSessions()
        .filter((session) => session.session.sourceMeta?.kind === 'mistake_tutor'
          && session.session.sourceMeta?.mistakeId === item.id
          && session.session.status !== 'completed')
        .sort((a, b) => b.session.updatedAt.localeCompare(a.session.updatedAt))
      if (existing.length > 0) return existing[0]!.session.sessionId
    }
    const created = await runTool('kidpilot_create_homework_session', {
      title: `启发辅导 · ${item.shortId}`,
      sourceMeta: { kind: 'mistake_tutor', mistakeId: item.id },
      questions: [{
        questionKey: 'mistake',
        stem: item.stem,
        studentAnswer: item.wrongAnswer ?? '（未作答）',
      }],
    })
    const sessionId = String(created.sessionId)
    await runTool('kidpilot_record_question_result', {
      sessionId,
      questionKey: 'mistake',
      isCorrect: false,
      needsReview: false,
      gradingSource: item.gradingSource ?? 'llm_inferred',
      ...(item.mistakeType && isBuiltinMistakeType(item.mistakeType) ? { mistakeType: item.mistakeType } : {}),
      topicIds: item.canonicalTopicIds,
      prerequisiteIds: item.prerequisiteIds,
      ...(item.answer !== null ? { standardAnswer: item.answer } : {}),
      ...(item.solution !== null ? { fullSolution: item.solution } : {}),
    })
    return sessionId
  }

  const readTutorContext = async (sessionId: string): Promise<JsonRecord> => {
    const result = await runTool('kidpilot_get_tutor_context', { sessionId, questionKey: 'mistake' })
    return result
  }

  const oneShotModelOptions = async (): Promise<{ provider?: string; model?: string; reasoningEffort?: string }> => {
    if (!deps.ai) return {}
    try {
      const resolved = await deps.ai.models.resolve()
      if (!resolved) return {}
      return {
        provider: resolved.selection.provider,
        model: resolved.selection.model,
        ...(resolved.selection.reasoningEffort ? { reasoningEffort: resolved.selection.reasoningEffort } : {}),
      }
    } catch {
      return {}
    }
  }

  return async (req, res) => {
    const method = String(req.method ?? 'GET').toUpperCase()
    if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      sendJson(res, 405, { ok: false, code: 'method_not_allowed', message: 'Unsupported HTTP method.' })
      return
    }
    let url: URL
    try {
      url = new URL(req.url ?? '/', 'http://localhost')
    } catch {
      sendJson(res, 400, { ok: false, code: 'invalid_query', message: 'Invalid request URL.' })
      return
    }
    const pathname = url.pathname
    let suffix: string | null = null
    let newStyle = false
    if (pathname === API_ROUTE_PATH || pathname.startsWith(`${API_ROUTE_PATH}/`)) {
      suffix = pathname.slice(API_ROUTE_PATH.length) || '/'
      newStyle = true
    } else if (pathname === ROUTE_PATH || pathname.startsWith(`${ROUTE_PATH}/`)) {
      suffix = pathname.slice(ROUTE_PATH.length) || '/'
      if (suffix === '/api' || suffix.startsWith('/api/')) {
        suffix = suffix.slice(4) || '/'
        newStyle = true
      }
    }
    if (suffix === null) {
      sendJson(res, 404, { ok: false, code: 'not_found', message: 'Route not found.' })
      return
    }
    // Legacy homework-session routes keep their original flat envelope. Every
    // v2 workbench endpoint uses the documented { ok, data } / { ok, error }
    // shape whether it is reached through /kidpilot/api, /api/kidpilot, or /kidpilot.
    if (suffix !== '/health' && suffix !== '/sessions' && !suffix.startsWith('/sessions/')) {
      newStyle = true
    }

    const isUploadPost = method === 'POST'
      && (suffix === '/uploads' || suffix === '/intake/recognize-region')
    const isBackupImport = method === 'POST' && suffix === '/backup/import'
    const bodyLimit = isUploadPost
      ? uploadBodyLimit(deps.config.maxUploadImageBytes)
      : isBackupImport
        ? MAX_BACKUP_BYTES
        : MAX_BODY_BYTES
    const hasBody = method === 'POST' || method === 'PUT' || method === 'PATCH'
    const body = hasBody ? await readBody(req, bodyLimit) : { value: {} }
    if (body.error !== undefined) {
      if (newStyle) {
        sendJson(res, body.tooLarge ? 413 : 400, {
          ok: false,
          error: { code: KIDPILOT_INVALID_INPUT, message: body.error },
        })
      } else {
        sendJson(res, body.tooLarge ? 413 : 400, { ok: false, code: 'invalid_query', message: body.error })
      }
      return
    }
    const input = body.value ?? {}

    try {
      /* ----------------------------- Legacy routes ---------------------------- */
      if (!newStyle && method === 'GET' && suffix === '/health') {
        sendJson(res, 200, {
          ok: true,
          storageBackend: deps.config.storageBackend,
          maxHintAttempts: deps.config.maxHintAttempts,
          maxUploadImageBytes: deps.config.maxUploadImageBytes,
          sessionCount: deps.store.listSessions().length,
        })
        return
      }
      if (!newStyle && method === 'GET' && suffix === '/sessions') {
        sendJson(res, 200, { ok: true, sessions: listSessions() })
        return
      }
      if (!newStyle && method === 'POST' && suffix === '/sessions') {
        const result = await runTool('kidpilot_create_homework_session', input)
        sendJson(res, 200, { ok: true, ...result })
        return
      }
      if (!newStyle) {
        const match = /^\/sessions\/([^/]+)(?:\/([^/]+))?$/.exec(suffix)
        if (match) {
          const sessionId = decodeId(match[1])
          const action = match[2]
          if (!sessionId) {
            sendJson(res, 400, { ok: false, code: 'invalid_query', message: 'Invalid session id.' })
            return
          }
          if (action === undefined && method === 'GET') {
            const data = deps.store.readSession(sessionId)
            if (!data) {
              sendJson(res, 404, { ok: false, code: 'KIDPILOT_SESSION_NOT_FOUND', message: `Homework session "${sessionId}" was not found.` })
              return
            }
            sendJson(res, 200, {
              ok: true,
              session: sessionMetadata(data),
              questions: data.questions.map(questionView),
              turns: data.turns,
              summary: computeSessionSummary(data.questions),
            })
            return
          }
          if (method === 'POST' && (action === 'results' || action === 'result')) {
            const result = await runTool('kidpilot_record_question_result', { ...input, sessionId })
            sendJson(res, 200, { ok: true, ...result })
            return
          }
          if (method === 'GET' && action === 'context') {
            const questionKey = url.searchParams.get('questionKey') ?? ''
            const context = await runTool('kidpilot_get_tutor_context', { sessionId, questionKey })
            sendJson(res, 200, { ok: true, context })
            return
          }
          if (method === 'POST' && action === 'advance') {
            const result = await runTool('kidpilot_advance_tutor_step', { ...input, sessionId })
            sendJson(res, 200, { ok: true, ...result })
            return
          }
          if (method === 'GET' && action === 'summary') {
            const result = await runTool('kidpilot_get_session_summary', { sessionId })
            sendJson(res, 200, { ok: true, ...result })
            return
          }
        }
      }

      /* --------------------------- Shared API helpers ------------------------- */
      const ok = (data: unknown, status = 200): void => {
        if (newStyle) sendJson(res, status, { ok: true, data })
        else sendJson(res, status, { ok: true, ...(isRecord(data) ? data : { data }) })
      }

      if (method === 'GET' && suffix === '/health') {
        const data = {
          storageBackend: deps.config.storageBackend,
          maxHintAttempts: deps.config.maxHintAttempts,
          sessionCount: deps.store.listSessions().length,
        }
        ok(data)
        return
      }

      /* -------------------------------- Overview ------------------------------ */
      if (method === 'GET' && suffix === '/overview') {
        ok(overview())
        return
      }

      /* ------------------------------- Intake --------------------------------- */
      if (method === 'GET' && suffix === '/intake/config') {
        const parseTool = getExternalTool(`mcp__${deps.config.ocrServerName}__ocr_parse_page`)
        let health: JsonRecord | null = null
        if (parseTool && getExternalTool(`mcp__${deps.config.ocrServerName}__ocr_health`)) {
          try {
            const value = await executeOcrTool(
              'ocr_health',
              { response_format: 'json' },
              Math.min(deps.config.ocrTimeoutMs, 15_000),
            )
            const result = readToolJson(value)
            if (!isRecord(result)) throw kidpilotError(KIDPILOT_OCR_FAILED, 'OCR health result is not an object.')
            health = {
              ok: result.ok === true,
              backend: typeof result.backend === 'string' ? result.backend : undefined,
              engine: typeof result.engine === 'string' ? result.engine : undefined,
              endpointConfigured: result.endpointConfigured === true,
              tokenConfigured: result.tokenConfigured === true,
              allowedDirsCount: typeof result.allowedDirsCount === 'number' ? result.allowedDirsCount : 0,
              missingAllowedDirsCount: typeof result.missingAllowedDirsCount === 'number'
                ? result.missingAllowedDirsCount
                : 0,
            }
          } catch {
            health = null
          }
        }
        let llmAvailable = Boolean(deps.getLlm?.()?.stream)
        if (deps.ai) {
          try {
            llmAvailable = Boolean(await deps.ai.models.resolve())
          } catch {
            llmAvailable = false
          }
        }
        ok({
          maxImages: deps.config.maxIntakeImages,
          maxImageBytes: deps.config.maxUploadImageBytes,
          ocrServerName: deps.config.ocrServerName,
          ocrAvailable: Boolean(parseTool),
          llmAvailable,
          health,
        })
        return
      }
      if (method === 'POST' && suffix === '/intake/recognize') {
        const ref = typeof input.ref === 'string' ? input.ref.trim() : ''
        if (!UPLOAD_REF_PATTERN.test(ref)) {
          throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid upload reference.')
        }
        const sourcePath = join(deps.config.storageDir, 'uploads', ref)
        if (!existsSync(sourcePath)) {
          throw kidpilotError(KIDPILOT_INVALID_INPUT, `Uploaded image "${ref}" was not found.`)
        }
        const rawName = typeof input.fileName === 'string' ? input.fileName.trim() : ''
        const fileName = rawName.length > 0 ? rawName.slice(0, 200) : ref
        const parseName = 'ocr_parse_page'
        if (!getExternalTool(`mcp__${deps.config.ocrServerName}__${parseName}`)) {
          throw kidpilotError(
            KIDPILOT_OCR_UNAVAILABLE,
            `OCR tool "mcp__${deps.config.ocrServerName}__${parseName}" is not available. Mount the OCR MCP server with eager tool loading, or use manual entry.`,
          )
        }
        const stagedPath = join(deps.config.ocrInputDir, ref)
        const needsStage = resolve(sourcePath) !== resolve(stagedPath)
        let staged = false
        try {
          if (needsStage) {
            mkdirSync(deps.config.ocrInputDir, { recursive: true })
            writeFileSync(stagedPath, readFileSync(sourcePath), { mode: 0o600 })
            staged = true
          }
          const value = await executeOcrTool(
            parseName,
            { filePath: stagedPath, lowContrastHandwriting: true, response_format: 'json' },
            deps.config.ocrTimeoutMs,
          )
          const ocr = readOcrResult(value)
          const built = await persistIntakeFigures(buildIntakeDrafts({ imageRef: ref, fileName, ocr }), deps.config)
          ok({ imageRef: ref, fileName, ...built })
        } finally {
          if (staged) {
            try {
              unlinkSync(stagedPath)
            } catch {
              // Best-effort cleanup; the managed upload remains in storageDir.
            }
          }
        }
        return
      }
      if (method === 'POST' && suffix === '/intake/recognize-region') {
        const dataUrl = typeof input.dataUrl === 'string' ? input.dataUrl : ''
        const match = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl)
        if (!match) {
          throw kidpilotError(KIDPILOT_INVALID_INPUT, 'dataUrl must be a base64 image data URL.')
        }
        const base64 = match[2]!
        if (!/^[A-Za-z0-9+/=\r\n]+$/.test(base64)) {
          throw kidpilotError(KIDPILOT_INVALID_INPUT, 'dataUrl is not valid base64.')
        }
        const data = Buffer.from(base64, 'base64')
        if (data.length === 0) {
          throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Cropped image is empty.')
        }
        if (data.length > deps.config.maxUploadImageBytes) {
          throw kidpilotError(
            KIDPILOT_INVALID_INPUT,
            `Cropped image exceeds the ${formatMegabytes(deps.config.maxUploadImageBytes)} limit.`,
          )
        }
        const kind = imageKind(data)
        if (!kind || kind.ext === 'gif') {
          throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Only PNG, JPEG, and WebP crops are supported.')
        }
        const mode = typeof input.mode === 'string' && ['ocr', 'formula', 'table'].includes(input.mode)
          ? input.mode
          : 'ocr'
        const regionName = 'ocr_recognize_region'
        if (!getExternalTool(`mcp__${deps.config.ocrServerName}__${regionName}`)) {
          throw kidpilotError(
            KIDPILOT_OCR_UNAVAILABLE,
            `OCR tool "mcp__${deps.config.ocrServerName}__${regionName}" is not available. Mount the OCR MCP server with eager tool loading, or use manual entry.`,
          )
        }
        const tempPath = join(deps.config.ocrInputDir, `region-${randomUUID()}.${kind.ext}`)
        try {
          mkdirSync(deps.config.ocrInputDir, { recursive: true })
          writeFileSync(tempPath, data, { mode: 0o600 })
        } catch (error) {
          throw kidpilotError('KIDPILOT_STORAGE_ERROR', 'Failed to stage the cropped handwriting image.', error)
        }
        try {
          const value = await executeOcrTool(
            regionName,
            { filePath: tempPath, mode, response_format: 'json' },
            deps.config.ocrTimeoutMs,
          )
          const parsed = readToolJson(value)
          const text = isRecord(parsed) && typeof parsed.text === 'string' ? parsed.text.trim() : ''
          const confidence = isRecord(parsed)
            && typeof parsed.confidence === 'number'
            && Number.isFinite(parsed.confidence)
            ? parsed.confidence
            : null
          ok({ text, confidence, mode })
        } finally {
          try {
            unlinkSync(tempPath)
          } catch {
            // Best-effort cleanup; the crop is never kept as a managed upload.
          }
        }
        return
      }
      if (method === 'POST' && suffix === '/intake/solve') {
        const stem = typeof input.stem === 'string' ? input.stem.trim() : ''
        if (!stem) {
          throw kidpilotError(KIDPILOT_INVALID_INPUT, 'stem is required for solution generation.')
        }
        if (stem.length > MAX_SOLVE_STEM_CHARS) {
          throw kidpilotError(
            KIDPILOT_INVALID_INPUT,
            `stem is too long for solution generation (max ${MAX_SOLVE_STEM_CHARS} characters).`,
          )
        }
        const llm = deps.getLlm?.()
        if (!llm || typeof llm.stream !== 'function' || typeof llm.listProviders !== 'function') {
          throw kidpilotError(
            KIDPILOT_LLM_UNAVAILABLE,
            'No DSH LLM service is available for solution generation.',
          )
        }
        const generated = await generateSolution(llm, stem, { timeoutMs: deps.config.llmTimeoutMs, ...(await oneShotModelOptions()) })
        ok(generated)
        return
      }
      if (method === 'POST' && suffix === '/grade-answer') {
        const stem = typeof input.stem === 'string' ? input.stem.trim() : ''
        const studentAnswer = typeof input.studentAnswer === 'string' ? input.studentAnswer.trim() : ''
        const referenceAnswer = typeof input.referenceAnswer === 'string' ? input.referenceAnswer.trim() : ''
        if (!stem) {
          throw kidpilotError(KIDPILOT_INVALID_INPUT, 'stem is required for AI grading.')
        }
        if (!studentAnswer) {
          throw kidpilotError(KIDPILOT_INVALID_INPUT, 'studentAnswer is required for AI grading.')
        }
        if (stem.length > MAX_SOLVE_STEM_CHARS) {
          throw kidpilotError(
            KIDPILOT_INVALID_INPUT,
            `stem is too long for AI grading (max ${MAX_SOLVE_STEM_CHARS} characters).`,
          )
        }
        if (studentAnswer.length > MAX_GRADE_ANSWER_CHARS || referenceAnswer.length > MAX_GRADE_ANSWER_CHARS) {
          throw kidpilotError(
            KIDPILOT_INVALID_INPUT,
            `answer text is too long for AI grading (max ${MAX_GRADE_ANSWER_CHARS} characters).`,
          )
        }
        const llm = deps.getLlm?.()
        if (!llm || typeof llm.stream !== 'function' || typeof llm.listProviders !== 'function') {
          throw kidpilotError(
            KIDPILOT_LLM_UNAVAILABLE,
            'No DSH LLM service is available for AI grading.',
          )
        }
        const graded = await gradeAnswer(
          llm,
          { stem, studentAnswer, ...(referenceAnswer ? { referenceAnswer } : {}) },
          { timeoutMs: deps.config.llmTimeoutMs, ...(await oneShotModelOptions()) },
        )
        ok(graded)
        return
      }

      /* ------------------------------ AI workspace ---------------------------- */
      {
        const requireAi = () => {
          if (!deps.ai) {
            throw kidpilotError(KIDPILOT_AI_UNAVAILABLE, 'KidPilot AI runtime is not available in this composition.')
          }
          return deps.ai
        }
        if (method === 'GET' && suffix === '/ai/model') {
          ok(await requireAi().models.state())
          return
        }
        if (method === 'PUT' && suffix === '/ai/model') {
          if (!('model' in input)) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'model is required (an object or null).')
          ok(await requireAi().models.setPreference(input.model))
          return
        }
        if (method === 'POST' && suffix === '/ai/exam-typeset/runs') {
          const run = await requireAi().runtime.createRun('exam-typeset', input)
          ok({ run }, 201)
          return
        }
        if (method === 'POST' && suffix === '/ai/variant/runs') {
          const run = await requireAi().runtime.createRun('variant', input)
          ok({ run }, 201)
          return
        }
        if (method === 'GET' && suffix === '/ai/runs') {
          const featureRaw = (queryString(url, 'feature') ?? '').trim()
          if (featureRaw && !(AI_FEATURE_IDS as readonly string[]).includes(featureRaw)) {
            throw kidpilotError(KIDPILOT_INVALID_INPUT, `Unknown AI feature "${featureRaw}".`)
          }
          const limitRaw = Number(queryString(url, 'limit') ?? '30')
          ok(requireAi().runtime.listRunViews(featureRaw ? featureRaw as AiFeatureId : undefined, Number.isFinite(limitRaw) ? limitRaw : 30))
          return
        }
        const runEventsMatch = /^\/ai\/runs\/([^/]+)\/events$/.exec(suffix)
        if (runEventsMatch && method === 'GET') {
          const runId = decodeId(runEventsMatch[1])
          if (!runId) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid AI run id.')
          const { runtime } = requireAi()
          const existing = runtime.getRunView(runId)
          const afterRaw = Number(queryString(url, 'after') ?? '0')
          const after = Number.isFinite(afterRaw) ? Math.max(0, Math.trunc(afterRaw)) : 0
          const waitRaw = queryString(url, 'waitMs')
          const waitMs = waitRaw === undefined || waitRaw === '' ? 20_000 : Number(waitRaw)
          const run = (await runtime.waitForRunChange(runId, after, Number.isFinite(waitMs) ? waitMs : 20_000)) ?? existing
          ok({
            run,
            events: run.yields.filter((entry) => entry.seq > after),
            nextAfter: run.yields.length > 0 ? run.yields[run.yields.length - 1]!.seq : after,
            terminal: isTerminalRunStatus(run.status),
          })
          return
        }
        const runCancelMatch = /^\/ai\/runs\/([^/]+)\/cancel$/.exec(suffix)
        if (runCancelMatch && method === 'POST') {
          const runId = decodeId(runCancelMatch[1])
          if (!runId) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid AI run id.')
          ok({ run: await requireAi().runtime.cancelRun(runId) })
          return
        }
        const runDetailMatch = /^\/ai\/runs\/([^/]+)$/.exec(suffix)
        if (runDetailMatch && method === 'GET') {
          const runId = decodeId(runDetailMatch[1])
          if (!runId) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid AI run id.')
          ok({ run: requireAi().runtime.getRunView(runId) })
          return
        }
        const artifactMatch = /^\/ai\/artifacts\/([^/]+)\/content$/.exec(suffix)
        if (artifactMatch && method === 'GET') {
          const artifactId = decodeId(artifactMatch[1])
          if (!artifactId) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid AI artifact id.')
          const { artifact, data } = requireAi().runtime.readArtifact(artifactId)
          const download = queryBoolean(url, 'download')
          const baseName = artifact.path.split('/').pop() || 'artifact'
          const asciiName = baseName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_')
          res.statusCode = 200
          res.setHeader('content-type', artifact.mime)
          res.setHeader('content-length', String(data.length))
          res.setHeader('cache-control', 'private, max-age=60')
          res.setHeader('x-content-type-options', 'nosniff')
          res.setHeader(
            'content-disposition',
            `${download ? 'attachment' : 'inline'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(baseName)}`,
          )
          res.end(data)
          return
        }
      }

      /* ------------------------------ Curriculum ------------------------------ */
      if (method === 'GET' && suffix === '/curriculum/topics') {
        const query = (queryString(url, 'query') ?? '').trim()
        const subject = (queryString(url, 'subject') ?? '').trim()
        const gradeRaw = (queryString(url, 'grade') ?? '').trim()
        const limitParam = queryString(url, 'limit')
        const explicitLimit = limitParam !== undefined && limitParam !== ''
        const limitRaw = Number(limitParam ?? '50')
        const offsetRaw = Number(queryString(url, 'offset') ?? '0')
        const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(50, Math.trunc(limitRaw))) : 50
        const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.trunc(offsetRaw)) : 0
        const args: JsonRecord = { limit, offset, response_format: 'json' }
        if (query) args.query = query
        if (subject) args.subject = subject
        if (gradeRaw) args.grade = /^\d+$/.test(gradeRaw) ? Number(gradeRaw) : gradeRaw
        const readSearchResult = async (searchArgs: JsonRecord): Promise<{ items: JsonRecord[]; total: number; offset: number; nextOffset?: number }> => {
          const value = await executeCurriculumTool('search_topics', searchArgs)
          const parsed = readCurriculumToolJson(value)
          if (!isRecord(parsed) || !Array.isArray(parsed.items)) {
            throw kidpilotError(KIDPILOT_CURRICULUM_FAILED, '课程数据服务返回的知识点列表格式不正确。')
          }
          const items = parsed.items
            .filter(isRecord)
            .map((topic) => ({
              id: typeof topic.id === 'string' ? topic.id : '',
              name: typeof topic.name === 'string' ? topic.name : '',
              subject: typeof topic.subject === 'string' ? topic.subject : '',
              grade: topic.grade === undefined ? '' : String(topic.grade),
              semester: typeof topic.semester === 'string' ? topic.semester : '',
              domain: typeof topic.domain === 'string' ? topic.domain : '',
              chapter: typeof topic.chapter === 'string' ? topic.chapter : '',
              type: typeof topic.type === 'string' ? topic.type : '',
              description: typeof topic.description === 'string' ? topic.description : '',
            }))
            .filter((topic) => topic.id.length > 0)
          return {
            items,
            total: typeof parsed.total === 'number' ? parsed.total : items.length,
            offset: typeof parsed.offset === 'number' ? parsed.offset : offset,
            ...(typeof parsed.next_offset === 'number' ? { nextOffset: parsed.next_offset } : {}),
          }
        }
        // Without an explicit limit the picker needs every match, so page through
        // search_topics (which caps one page at 50) until all results are fetched.
        const readSearchResultAll = async (searchArgs: JsonRecord): Promise<{ items: JsonRecord[]; total: number; offset: number }> => {
          const first = await readSearchResult(searchArgs)
          if (explicitLimit) return first
          const items = first.items.slice()
          const seen = new Set(items.map((item) => item.id))
          let total = first.total
          let page = first
          let guard = 0
          while (items.length < total && page.items.length > 0 && guard < 1000) {
            guard += 1
            const nextOffset = typeof page.nextOffset === 'number' ? page.nextOffset : page.offset + page.items.length
            if (nextOffset <= page.offset) break
            page = await readSearchResult({ ...searchArgs, offset: nextOffset })
            if (page.total > total) total = page.total
            for (const item of page.items) {
              if (seen.has(item.id)) continue
              seen.add(item.id)
              items.push(item)
            }
            if (page.items.length === 0) break
          }
          return { items, total, offset: first.offset }
        }
        let result = await readSearchResultAll(args)
        let loosenedQuery: string | null = null
        // Long Chinese phrases (e.g. 乘法应用题) rarely match a single topic field verbatim:
        // when an exact query finds nothing, retry with 2-character chunks from the phrase.
        if (result.items.length === 0 && query.length >= 3) {
          const chunks: string[] = []
          for (let index = 0; index + 2 <= query.length && chunks.length < 4; index += 2) {
            const chunk = query.slice(index, index + 2).trim()
            if (chunk.length === 2 && chunk !== query && !chunks.includes(chunk)) chunks.push(chunk)
          }
          for (const chunk of chunks) {
            const loosened = await readSearchResultAll({ ...args, query: chunk })
            if (loosened.items.length > 0) {
              result = loosened
              loosenedQuery = chunk
              break
            }
          }
        }
        ok({
          available: true,
          items: result.items,
          total: result.total,
          offset: result.offset,
          returned: result.items.length,
          ...(loosenedQuery ? { loosenedQuery } : {}),
        })
        return
      }
      if (method === 'GET' && suffix === '/curriculum/resolve') {
        const ids = (queryString(url, 'ids') ?? '')
          .split(',')
          .map((id) => id.trim())
          .filter(Boolean)
        if (ids.length === 0) {
          ok({ items: [] })
          return
        }
        if (ids.length > 30) {
          throw kidpilotError(KIDPILOT_INVALID_INPUT, 'At most 30 topic ids can be resolved at once.')
        }
        const items = await Promise.all(ids.map(async (id) => {
          try {
            const value = await executeCurriculumTool('get_topic', { topic_id: id, response_format: 'json' })
            const parsed = readCurriculumToolJson(value)
            if (isRecord(parsed) && typeof parsed.name === 'string' && parsed.name.trim().length > 0) {
              return {
                id,
                name: parsed.name.trim(),
                subject: typeof parsed.subject === 'string' ? parsed.subject : '',
                grade: parsed.grade === undefined ? '' : String(parsed.grade),
                semester: typeof parsed.semester === 'string' ? parsed.semester : '',
                domain: typeof parsed.domain === 'string' ? parsed.domain : '',
              }
            }
          } catch (error) {
            // Unknown ids are still returned so the UI can show the raw id; a missing server must surface as 503.
            if (error instanceof KidPilotError && error.code === KIDPILOT_CURRICULUM_UNAVAILABLE) throw error
          }
          return { id, name: '', subject: '', grade: '', semester: '', domain: '' }
        }))
        ok({ items })
        return
      }

      /* ------------------------------- Notebooks ------------------------------ */
      if (method === 'GET' && suffix === '/notebooks') {
        const items = deps.store.listNotebooks()
        ok({ items, total: items.length })
        return
      }
      if (method === 'POST' && suffix === '/notebooks') {
        const notebook = deps.store.createNotebook({
          name: typeof input.name === 'string' ? input.name : '',
          stage: typeof input.stage === 'string' ? input.stage : '上海五四制',
          subject: typeof input.subject === 'string' ? input.subject : '',
          ...(typeof input.id === 'string' ? { id: input.id } : {}),
        })
        ok(notebook, 201)
        return
      }
      {
        const match = /^\/notebooks\/([^/]+)$/.exec(suffix)
        if (match && method === 'DELETE') {
          const id = decodeId(match[1])
          if (!id) {
            sendJson(res, 400, { ok: false, error: { code: KIDPILOT_INVALID_INPUT, message: 'Invalid notebook id.' } })
            return
          }
          const deleted = deps.store.deleteNotebook(id)
          if (!deleted) throw kidpilotError(KIDPILOT_NOTEBOOK_NOT_FOUND, `Notebook "${id}" was not found.`)
          ok({ deleted: true, id })
          return
        }
      }

      /* --------------------------- Mistake collection ------------------------- */
      if (method === 'POST' && suffix === '/mistakes/check-dup') {
        if (typeof input.stem !== 'string' || input.stem.trim().length === 0) {
          throw kidpilotError(KIDPILOT_INVALID_INPUT, 'stem must be a non-empty string.')
        }
        const preferences = deps.store.getPreferences()
        const match = findDuplicateMistake(input.stem, deps.store.listMistakes(), preferences.dedupThreshold)
        const incomingWrongAnswer = typeof input.wrongAnswer === 'string' ? input.wrongAnswer : ''
        ok({
          duplicate: match !== null,
          matched: match !== null,
          threshold: preferences.dedupThreshold,
          match: match
            ? {
              id: match.item.id,
              shortId: match.item.shortId,
              stem: match.item.stem,
              wrongAnswer: match.item.wrongAnswer,
              wrongAnswerSame: !wrongAnswersDiffer(match.item.wrongAnswer, incomingWrongAnswer),
              similarity: match.similarity,
            }
            : null,
          candidate: match
            ? {
              id: match.item.id,
              shortId: match.item.shortId,
              stem: match.item.stem,
              wrongAnswer: match.item.wrongAnswer,
              wrongAnswerSame: !wrongAnswersDiffer(match.item.wrongAnswer, incomingWrongAnswer),
              createdAt: match.item.createdAt,
              similarity: match.similarity,
            }
            : null,
        })
        return
      }
      if (method === 'POST' && suffix === '/mistakes') {
        const result = upsertMistake(deps.store, deps.config, input)
        ok(result, 201)
        return
      }
      if (method === 'GET' && suffix === '/mistakes') {
        ok(listMistakes(url, deps.store.getPreferences()))
        return
      }

      /* ------------------------------ Mistake item ---------------------------- */
      {
        const match = /^\/mistakes\/([^/]+)$/.exec(suffix)
        if (match) {
          const id = decodeId(match[1])
          if (!id) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid mistake id.')
          if (method === 'GET') {
            const item = requireMistake(deps.store, id)
            ok(mistakeDetail(item, url, deps.store.getPreferences()))
            return
          }
          if (method === 'PATCH') {
            const item = requireMistake(deps.store, id)
            const patch: Partial<MistakeItemRecord> = {}
            const textFields: Array<keyof Pick<MistakeItemRecord, 'stem' | 'answer' | 'solution' | 'wrongAnswer' | 'gradeTerm' | 'paperTier' | 'subject'>> = [
              'stem', 'answer', 'solution', 'wrongAnswer', 'gradeTerm', 'paperTier', 'subject',
            ]
            for (const field of textFields) {
              if (field in input) {
                if (field === 'stem' && (typeof input[field] !== 'string' || input[field].trim().length === 0)) {
                  throw kidpilotError(KIDPILOT_INVALID_INPUT, 'stem must be a non-empty string.')
                }
                if (input[field] !== null && typeof input[field] !== 'string') {
                  throw kidpilotError(KIDPILOT_INVALID_INPUT, `${field} must be a string or null.`)
                }
                if (field === 'stem' || field === 'gradeTerm' || field === 'paperTier' || field === 'subject') {
                  if (input[field] === null || String(input[field]).trim().length === 0) {
                    throw kidpilotError(KIDPILOT_INVALID_INPUT, `${field} must be a non-empty string.`)
                  }
                  ;(patch as Record<string, unknown>)[field] = String(input[field]).trim()
                } else {
                  ;(patch as Record<string, unknown>)[field] = input[field] === null ? null : String(input[field]).trim() || null
                }
              }
            }
            if ('difficulty' in input) {
              const value = input.difficulty
              if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) {
                throw kidpilotError(KIDPILOT_INVALID_INPUT, 'difficulty must be an integer from 1 to 5.')
              }
              patch.difficulty = value as MistakeItemRecord['difficulty']
              if (!('paperTier' in input)) {
                patch.paperTier = defaultPaperTier(value as MistakeItemRecord['difficulty'])
              }
            }
            if ('mistakeTypes' in input) {
              if (!Array.isArray(input.mistakeTypes)) {
                throw kidpilotError(KIDPILOT_INVALID_INPUT, 'mistakeTypes must be an array of supported mistake categories.')
              }
              const types: string[] = []
              for (const raw of input.mistakeTypes) {
                const normalized = normalizeMistakeTypeEntry(raw)
                if (normalized === null) {
                  throw kidpilotError(KIDPILOT_INVALID_INPUT, 'mistakeTypes must contain supported categories or 1-10 character custom labels.')
                }
                if (!types.includes(normalized)) types.push(normalized)
              }
              patch.mistakeTypes = types as MistakeItemRecord['mistakeTypes']
              patch.mistakeType = (types[0] ?? null) as MistakeItemRecord['mistakeType']
            } else if ('mistakeType' in input) {
              const value = input.mistakeType
              let types: string[] = []
              if (value !== null && value !== '') {
                const normalized = normalizeMistakeTypeEntry(value)
                if (normalized === null) {
                  throw kidpilotError(KIDPILOT_INVALID_INPUT, 'mistakeType is not a supported mistake category.')
                }
                types = [normalized]
              }
              patch.mistakeTypes = types as MistakeItemRecord['mistakeTypes']
              patch.mistakeType = (types[0] ?? null) as MistakeItemRecord['mistakeType']
            }
            if ('topicTags' in input) {
              if (!Array.isArray(input.topicTags) || input.topicTags.some((tag) => typeof tag !== 'string')) {
                throw kidpilotError(KIDPILOT_INVALID_INPUT, 'topicTags must be an array of strings.')
              }
              patch.topicTags = [...new Set((input.topicTags as string[]).map((tag) => tag.trim()).filter(Boolean))]
            }
            if ('customKnowledgePoints' in input) {
              if (!Array.isArray(input.customKnowledgePoints) || input.customKnowledgePoints.some((point) => typeof point !== 'string')) {
                throw kidpilotError(KIDPILOT_INVALID_INPUT, 'customKnowledgePoints must be an array of strings.')
              }
              const points = [...new Set((input.customKnowledgePoints as string[]).map((point) => point.trim()).filter(Boolean))]
              if (points.length > 30 || points.some((point) => point.length > 80)) {
                throw kidpilotError(KIDPILOT_INVALID_INPUT, 'customKnowledgePoints must contain at most 30 entries of 80 characters or fewer.')
              }
              patch.customKnowledgePoints = points
            }
            if ('canonicalTopicIds' in input || 'prerequisiteIds' in input) {
              if ('canonicalTopicIds' in input) {
                if (!Array.isArray(input.canonicalTopicIds)) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'canonicalTopicIds must be an array.')
                patch.canonicalTopicIds = validateCanonicalIds(input.canonicalTopicIds as string[], 'canonicalTopicIds')
              }
              if ('prerequisiteIds' in input) {
                if (!Array.isArray(input.prerequisiteIds)) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'prerequisiteIds must be an array.')
                patch.prerequisiteIds = validateCanonicalIds(input.prerequisiteIds as string[], 'prerequisiteIds')
              }
            }
            if ('masteryProb' in input) {
              const value = input.masteryProb
              if (value !== null && (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100)) {
                throw kidpilotError(KIDPILOT_INVALID_INPUT, 'masteryProb must be a number from 0 to 100 or null.')
              }
              patch.masteryProb = value === null ? null : Math.round((value as number) * 10) / 10
              patch.masterySource = value === null ? null : (input.masterySource === 'rule' ? 'rule' : 'ai')
              if (typeof input.masteryNote === 'string') patch.masteryNote = input.masteryNote.trim() || null
            }
            if ('originalImageRef' in input) {
              const value = input.originalImageRef
              if (value !== null && (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value) || value.includes('..'))) {
                throw kidpilotError(KIDPILOT_INVALID_INPUT, 'originalImageRef must be a safe relative filename.')
              }
              patch.originalImageRef = value as string | null
            }
            if ('cachedVariant' in input) {
              if (input.cachedVariant !== null) {
                if (!isRecord(input.cachedVariant) || typeof input.cachedVariant.stem !== 'string' || typeof input.cachedVariant.answer !== 'string') {
                  throw kidpilotError(KIDPILOT_INVALID_INPUT, 'cachedVariant must contain stem and answer strings.')
                }
                const variant = input.cachedVariant
                const patchVariant: Record<string, unknown> = {
                  stem: variant.stem,
                  answer: variant.answer,
                }
                if (typeof variant.solution === 'string') patchVariant.solution = variant.solution
                if (variant.difficulty !== undefined && variant.difficulty !== null) {
                  if (typeof variant.difficulty !== 'number' || !Number.isInteger(variant.difficulty) || variant.difficulty < 1 || variant.difficulty > 5) {
                    throw kidpilotError(KIDPILOT_INVALID_INPUT, 'cachedVariant.difficulty must be an integer from 1 to 5.')
                  }
                  patchVariant.difficulty = variant.difficulty
                }
                if (variant.knowledgePoints !== undefined && variant.knowledgePoints !== null) {
                  if (!Array.isArray(variant.knowledgePoints) || variant.knowledgePoints.length > 6) {
                    throw kidpilotError(KIDPILOT_INVALID_INPUT, 'cachedVariant.knowledgePoints must be up to 6 knowledge points.')
                  }
                  const points: Array<{ name: string; canonicalId?: string }> = []
                  for (const [pointIndex, entry] of variant.knowledgePoints.entries()) {
                    if (typeof entry === 'string') {
                      const name = entry.trim()
                      if (!name || name.length > 40) {
                        throw kidpilotError(KIDPILOT_INVALID_INPUT, `cachedVariant.knowledgePoints[${pointIndex}] must be a non-empty string of at most 40 characters.`)
                      }
                      points.push({ name })
                      continue
                    }
                    if (!isRecord(entry)) {
                      throw kidpilotError(KIDPILOT_INVALID_INPUT, `cachedVariant.knowledgePoints[${pointIndex}] must be a string or a knowledge point object.`)
                    }
                    for (const key of Object.keys(entry)) {
                      if (!['name', 'canonicalId'].includes(key)) {
                        throw kidpilotError(KIDPILOT_INVALID_INPUT, `cachedVariant.knowledgePoints[${pointIndex}] has unsupported field "${key}".`)
                      }
                    }
                    const name = typeof entry.name === 'string' ? entry.name.trim() : ''
                    if (!name || name.length > 40) {
                      throw kidpilotError(KIDPILOT_INVALID_INPUT, `cachedVariant.knowledgePoints[${pointIndex}].name must be a non-empty string of at most 40 characters.`)
                    }
                    if (entry.canonicalId !== undefined && entry.canonicalId !== null) {
                      const canonicalId = typeof entry.canonicalId === 'string' ? entry.canonicalId.trim() : ''
                      if (!isCanonicalId(canonicalId)) {
                        throw kidpilotError(KIDPILOT_INVALID_INPUT, `cachedVariant.knowledgePoints[${pointIndex}].canonicalId must be a canonical curriculum ID.`)
                      }
                      points.push({ name, canonicalId })
                    } else {
                      points.push({ name })
                    }
                  }
                  patchVariant.knowledgePoints = points
                }
                if (variant.rationale !== undefined && variant.rationale !== null) {
                  if (typeof variant.rationale !== 'string' || variant.rationale.length > 300) {
                    throw kidpilotError(KIDPILOT_INVALID_INPUT, 'cachedVariant.rationale must be a string of at most 300 characters.')
                  }
                  patchVariant.rationale = variant.rationale
                }
                if (variant.runId !== undefined && variant.runId !== null) {
                  if (typeof variant.runId !== 'string' || variant.runId.length > 120) {
                    throw kidpilotError(KIDPILOT_INVALID_INPUT, 'cachedVariant.runId must be a short string.')
                  }
                  patchVariant.runId = variant.runId
                }
                if (variant.createdAt !== undefined && variant.createdAt !== null) {
                  if (typeof variant.createdAt !== 'string' || variant.createdAt.length > 40) {
                    throw kidpilotError(KIDPILOT_INVALID_INPUT, 'cachedVariant.createdAt must be a short string.')
                  }
                  patchVariant.createdAt = variant.createdAt
                }
                patch.cachedVariant = patchVariant as never
              } else {
                patch.cachedVariant = null
              }
            }
            if (Object.keys(patch).length === 0) {
              throw kidpilotError(KIDPILOT_INVALID_INPUT, 'No editable mistake fields were provided.')
            }
            const updated = deps.store.updateMistake(item.id, patch)
            if (!updated) throw kidpilotError(KIDPILOT_MISTAKE_NOT_FOUND, `Mistake "${id}" was not found.`)
            ok(mistakeDetail(updated, url, deps.store.getPreferences()))
            return
          }
          if (method === 'DELETE') {
            const item = requireMistake(deps.store, id)
            deps.store.deleteMistake(item.id)
            ok({ deleted: true, id: item.id, shortId: item.shortId })
            return
          }
        }
      }

      /* --------------------------- Practices for item ------------------------- */
      {
        const match = /^\/mistakes\/([^/]+)\/practices$/.exec(suffix)
        if (match && method === 'POST') {
          const id = decodeId(match[1])
          if (!id) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid mistake id.')
          const item = requireMistake(deps.store, id)
          const result = recordPractice(deps.store, deps.config, { ...input, mistakeId: item.id })
          ok(result, 201)
          return
        }
      }

      /* --------------------------- Mistake tutor flow ------------------------- */
      {
        const match = /^\/mistakes\/([^/]+)\/tutor(?:\/(start|advance))?$/.exec(suffix)
        if (match) {
          const id = decodeId(match[1])
          if (!id) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid mistake id.')
          const item = requireMistake(deps.store, id)
          const action = match[2]
          if ((method === 'GET' && action === undefined) || (method === 'POST' && action === 'start')) {
            const requestedSession = action === undefined ? queryString(url, 'sessionId') : (typeof input.sessionId === 'string' ? input.sessionId : undefined)
            let sessionId: string
            if (requestedSession) {
              const session = deps.store.readSession(requestedSession)
              if (!session || session.session.sourceMeta?.mistakeId !== item.id) {
                throw kidpilotError(KIDPILOT_INVALID_INPUT, 'sessionId does not belong to this mistake.')
              }
              sessionId = requestedSession
            } else {
              sessionId = await findOrCreateTutorSession(item, action === 'start' && (input.restart === true || queryBoolean(url, 'restart')))
            }
            const context = await readTutorContext(sessionId)
            ok({ sessionId, questionKey: 'mistake', context })
            return
          }
          if (method === 'POST' && action === 'advance') {
            let sessionId: string
            if (typeof input.sessionId === 'string' && input.sessionId.length > 0) {
              const session = deps.store.readSession(input.sessionId)
              if (!session || session.session.sourceMeta?.mistakeId !== item.id) {
                throw kidpilotError(KIDPILOT_INVALID_INPUT, 'sessionId does not belong to this mistake.')
              }
              sessionId = input.sessionId
            } else {
              sessionId = await findOrCreateTutorSession(item)
            }
            const outcome = typeof input.outcome === 'string' ? input.outcome : ''
            const advance = await runTool('kidpilot_advance_tutor_step', {
              sessionId,
              questionKey: 'mistake',
              outcome,
              ...(typeof input.studentReplySummary === 'string' && input.studentReplySummary.trim().length > 0
                ? { studentReplySummary: input.studentReplySummary.trim() }
                : {}),
            })
            const context = await readTutorContext(sessionId)
            let practice: JsonRecord | null = null
            if (advance.unlockedSolution === true) {
              const result = outcome === 'correct' ? 'correct' : 'wrong'
              const note = `辅导会话 ${sessionId} · ${outcome}`
              const existingPractice = deps.store.listPractices(item.id).find(
                (entry) => entry.source === 'tutor' && entry.note === note,
              )
              if (!existingPractice) {
                practice = recordPractice(deps.store, deps.config, {
                  mistakeId: item.id,
                  source: 'tutor',
                  result,
                  note,
                }) as unknown as JsonRecord
              }
            }
            ok({ sessionId, questionKey: 'mistake', transition: advance, context, practice })
            return
          }
        }
      }

      /* ------------------------------ Review queue ---------------------------- */
      if (method === 'GET' && suffix === '/review/today') {
        ok(reviewToday(url, deps.store.getPreferences()))
        return
      }

      /* -------------------------------- Statistics ---------------------------- */
      if (method === 'GET' && suffix === '/stats/errors') {
        const preferences = deps.store.getPreferences()
        const data = computeErrorStats(
          deps.store.listMistakes(),
          deps.store.listPractices(),
          deps.store.listNotebooks(),
          {
            now: new Date(),
            range: parseRange(url),
            subject: queryString(url, 'subject'),
            masteryThreshold: preferences.masteryThreshold,
          },
        )
        ok(data)
        return
      }
      if (method === 'GET' && suffix === '/stats/practices') {
        const preferences = deps.store.getPreferences()
        const data = computePracticeStats(
          deps.store.listMistakes(),
          deps.store.listPractices(),
          deps.store.listNotebooks(),
          {
            now: new Date(),
            range: parseRange(url),
            subject: queryString(url, 'subject'),
            masteryThreshold: preferences.masteryThreshold,
          },
        )
        ok(data)
        return
      }

      /* ---------------------------------- Exams ------------------------------- */
      if (method === 'GET' && suffix === '/exams') {
        ok(listExams())
        return
      }
      if (method === 'POST' && suffix === '/exams') {
        const result = createExam(deps.store, input)
        const exam = deps.store.getExam(result.examId)
        ok({ ...result, exam }, 201)
        return
      }
      {
        const match = /^\/exams\/([^/]+)(?:\/(results))?$/.exec(suffix)
        if (match) {
          const examId = decodeId(match[1])
          const action = match[2]
          if (!examId) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid exam id.')
          if (action === undefined && method === 'GET') {
            const exam = deps.store.getExam(examId)
            if (!exam) throw kidpilotError(KIDPILOT_EXAM_NOT_FOUND, `Exam "${examId}" was not found.`)
            ok(exam)
            return
          }
          if (action === undefined && method === 'PATCH') {
            const exam = deps.store.getExam(examId)
            if (!exam) throw kidpilotError(KIDPILOT_EXAM_NOT_FOUND, `Exam "${examId}" was not found.`)
            const patch: { title?: string; items?: typeof exam.items } = {}
            if ('title' in input) {
              if (typeof input.title !== 'string' || input.title.trim().length === 0) {
                throw kidpilotError(KIDPILOT_INVALID_INPUT, 'title must be a non-empty string.')
              }
              patch.title = input.title.trim()
            }
            if ('items' in input) {
              if (!Array.isArray(input.items)) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'items must be an array.')
              const nextItems = exam.items.map((item) => ({ ...item }))
              for (const [index, raw] of input.items.entries()) {
                if (!isRecord(raw) || typeof raw.mistakeId !== 'string') {
                  throw kidpilotError(KIDPILOT_INVALID_INPUT, `items[${index}] must include mistakeId.`)
                }
                const target = typeof raw.order === 'number' && Number.isInteger(raw.order)
                  ? nextItems[raw.order]
                  : nextItems.find((item) => item.mistakeId === raw.mistakeId)
                if (!target || target.mistakeId !== raw.mistakeId) {
                  throw kidpilotError(KIDPILOT_INVALID_INPUT, `items[${index}].mistakeId is not in this exam.`)
                }
                if ('questionType' in raw) {
                  if (!['choice', 'fill', 'judge', 'essay'].includes(String(raw.questionType))) {
                    throw kidpilotError(KIDPILOT_INVALID_INPUT, `items[${index}].questionType is invalid.`)
                  }
                  target.questionType = raw.questionType as typeof target.questionType
                }
              }
              patch.items = nextItems
            }
            if (Object.keys(patch).length === 0) {
              throw kidpilotError(KIDPILOT_INVALID_INPUT, 'No editable exam fields were provided.')
            }
            const updated = deps.store.updateExam(examId, patch)
            ok(updated)
            return
          }
          if (action === undefined && method === 'DELETE') {
            const deleted = deps.store.deleteExam(examId)
            if (!deleted) throw kidpilotError(KIDPILOT_EXAM_NOT_FOUND, `Exam "${examId}" was not found.`)
            ok({ deleted: true, id: examId })
            return
          }
          if (action === 'results' && method === 'POST') {
            const result = submitExamResults(deps.store, deps.config, { ...input, examId })
            ok(result)
            return
          }
        }
      }

      /* ------------------------------ Preferences ----------------------------- */
      if (method === 'GET' && suffix === '/preferences') {
        ok(deps.store.getPreferences())
        return
      }
      if (method === 'PUT' && suffix === '/preferences') {
        const preferences = deps.store.savePreferences(input as Partial<UserPreferences>)
        ok(preferences)
        return
      }

      /* ------------------------------ Backup data ----------------------------- */
      if (method === 'GET' && suffix === '/backup/export') {
        ok(deps.store.exportBackup())
        return
      }
      if (method === 'POST' && suffix === '/backup/import') {
        const payload = isRecord(input.backup) && Object.keys(input).length === 1 ? input.backup : input
        const summary = deps.store.importBackup(payload)
        ok(summary)
        return
      }

      /* --------------------------- Managed image uploads ---------------------- */
      if (method === 'POST' && suffix === '/uploads') {
        let base64 = typeof input.dataBase64 === 'string' ? input.dataBase64 : ''
        if (!base64 && typeof input.dataUrl === 'string') {
          const match = /^data:([^;,]+);base64,(.+)$/s.exec(input.dataUrl)
          if (!match) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'dataUrl must be a base64 image data URL.')
          base64 = match[2]!
        }
        if (!base64) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'dataBase64 is required.')
        if (!/^[A-Za-z0-9+/=\r\n]+$/.test(base64)) {
          throw kidpilotError(KIDPILOT_INVALID_INPUT, 'dataBase64 is not valid base64.')
        }
        const data = Buffer.from(base64, 'base64')
        if (data.length === 0) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Uploaded image is empty.')
        if (data.length > deps.config.maxUploadImageBytes) {
          throw kidpilotError(
            KIDPILOT_INVALID_INPUT,
            `Uploaded image exceeds the ${formatMegabytes(deps.config.maxUploadImageBytes)} limit.`,
          )
        }
        const kind = imageKind(data)
        if (!kind) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Only PNG, JPEG, WebP, and GIF images are supported.')
        const uploadDir = join(deps.config.storageDir, 'uploads')
        const ref = `img_${randomUUID()}.${kind.ext}`
        try {
          mkdirSync(uploadDir, { recursive: true })
          writeFileSync(join(uploadDir, ref), data, { mode: 0o600 })
        } catch (error) {
          throw kidpilotError('KIDPILOT_STORAGE_ERROR', 'Failed to store the uploaded image.', error)
        }
        ok({ ref, url: `${ROUTE_PATH}/api/uploads/${ref}`, mimeType: kind.mimeType, byteLength: data.length }, 201)
        return
      }
      {
        const match = /^\/uploads\/([^/]+)$/.exec(suffix)
        if (match && method === 'GET') {
          const ref = decodeId(match[1])
          if (!ref || !UPLOAD_REF_PATTERN.test(ref)) {
            throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid upload reference.')
          }
          const target = join(deps.config.storageDir, 'uploads', ref)
          if (!existsSync(target)) {
            sendJson(res, 404, { ok: false, error: { code: 'not_found', message: 'Image was not found.' } })
            return
          }
          const data = readFileSync(target)
          sendBinary(res, 200, mimeTypeForUpload(ref), data)
          return
        }
      }

      sendJson(res, 404, {
        ok: false,
        ...(newStyle
          ? { error: { code: 'not_found', message: 'Route not found.' } }
          : { code: 'not_found', message: 'Route not found.' }),
      })
    } catch (error) {
      const code = error instanceof KidPilotError
        ? error.code
        : typeof error === 'object' && error !== null && 'code' in error && typeof (error as { code?: unknown }).code === 'string'
          ? (error as { code: string }).code
          : 'KIDPILOT_INTERNAL_ERROR'
      const message = error instanceof Error ? error.message : 'KidPilot request failed.'
      const details = error instanceof KidPilotError ? error.details : undefined
      if (newStyle) {
        sendJson(res, statusForCode(code), {
          ok: false,
          error: {
            code,
            message,
            ...(details !== undefined ? { details } : {}),
          },
        })
      } else {
        sendJson(res, statusForCode(code), {
          ok: false,
          code,
          message,
          ...(details !== undefined ? { details } : {}),
        })
      }
    }
  }
}

/**
 * Mount the `/kidpilot` route when the web server service is available.
 * @param ctx - plugin context.
 * @param deps - route dependencies.
 */
export function registerKidPilotRoute(ctx: Context, deps: KidPilotRouteDeps): void {
  ctx.inject(['webServer'], (webCtx) => {
    const scope = webCtx as unknown as WebContextLike
    scope.effect(() => {
      const dispose = scope.webServer.register({
        kind: 'prefix',
        path: ROUTE_PATH,
        auth: 'required',
        handler: createKidPilotRouteHandler(deps),
      })
      return () => {
        if (typeof dispose === 'function') dispose()
      }
    }, 'kidpilot: route')
  })
}
