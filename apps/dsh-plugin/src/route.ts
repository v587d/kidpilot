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
  KIDPILOT_REVIEW_MATERIAL_NOT_FOUND,
  KIDPILOT_REVIEW_PLAN_NOT_FOUND,
  KIDPILOT_REVIEW_PROGRESS_NOT_FOUND,
  kidpilotError,
} from './errors.js'
import { buildIntakeDrafts, type BuildIntakeDraftsResult, type IntakeFigure, type IntakeOcrResult } from './intake.js'
import type { DecisionModelClient } from './decision-model.js'
import { createMistakeTopicLinker } from './mistake-topic-link.js'
import { fetchRemoteImageBytes } from './net-guard.js'
import { deriveReviewState } from './review-engine.js'
import {
  REVIEW_MATERIAL_KINDS,
  REVIEW_PLAN_HORIZON_DAYS,
  REVIEW_PLAN_MAX_REPLANS,
  REVIEW_PLAN_MINUTES_MAX,
  REVIEW_PLAN_MINUTES_MIN,
  REVIEW_PLAN_SIZE_MAX,
  REVIEW_PLAN_SIZE_MIN,
  addDaysKey,
  buildMaterialSnapshot,
  buildRuleSchedule,
  buildScheduleInputForPlan,
  derivePlanCoverage,
  deriveReviewMode,
  deriveStages,
  deriveTopicState,
  diffDaysKey,
  itemQuestionKey,
  localDateKey,
  needsReplan,
  planQuotaFromPreferences,
  publicQuestion,
  questionRefKey,
  replanRemaining,
  resolveTodayPlan,
  validatePlanDraft,
  type RuleScheduleInput,
} from './review-plan.js'
import {
  MAX_MATERIAL_TEXT_CHARS,
  normalizeKnowledgePoints,
  normalizeMaterialKind,
  normalizeMaterialQuestions,
} from './review-materials.js'
import type {
  MaterialQuestion,
  PlanContext,
  PlanContextMistake,
  PlanContextTopic,
  PlanItem,
  QuestionRef,
  ReviewActivity,
  ReviewAttempt,
  ReviewMaterial,
  ReviewPlan,
  ReviewSprint,
  TermProgress,
  TermUnit,
  TopicOverride,
  TopicState,
} from './types.js'
import { generateSolution, gradeAnswer, MAX_GRADE_ANSWER_CHARS, MAX_SOLVE_STEM_CHARS, type LlmServiceLike } from './solve.js'
import { isSolutionUnlocked, normalizeMistakeTypeEntry } from './state-machine.js'
import {
  buildReviewActivityStats,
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
  /** Optional lightweight decision-model client for intake topic linking. */
  decision?: DecisionModelClient
  /** Optional sanitized host-log sink used for OCR failures. */
  log?: (level: 'info' | 'warn' | 'error', message: string) => void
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
    case 'KIDPILOT_REVIEW_PLAN_NOT_FOUND':
    case 'KIDPILOT_REVIEW_MATERIAL_NOT_FOUND':
    case 'KIDPILOT_REVIEW_PROGRESS_NOT_FOUND':
    case 'KIDPILOT_AI_RUN_NOT_FOUND':
    case 'KIDPILOT_AI_ARTIFACT_NOT_FOUND':
      return 404
    case 'KIDPILOT_INVALID_CANONICAL_ID':
    case 'KIDPILOT_INVALID_INPUT':
    case 'INVALID_ARGS':
      return 400
    case 'KIDPILOT_DUPLICATE_DETECTED':
    case 'KIDPILOT_INVALID_STATE_TRANSITION':
    case 'KIDPILOT_AI_TURN_BUSY':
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
    const match = /^data:image\/(?:png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(source.trim())
    if (match) {
      const data = Buffer.from(match[1]!.replace(/\s+/g, ''), 'base64')
      return data.length > 0 && data.length <= config.maxUploadImageBytes ? data : undefined
    }
    if (!/^https?:\/\//i.test(source)) return undefined
    try {
      const data = await fetchRemoteImageBytes(source, {
        maxBytes: config.maxUploadImageBytes,
        timeoutMs: FIGURE_FETCH_TIMEOUT_MS,
      })
      return data.length > 0 ? data : undefined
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

  const readParsedCurriculumTool = async (rawName: string, args: JsonRecord): Promise<JsonRecord> => {
    const value = await executeCurriculumTool(rawName, { ...args, response_format: 'json' })
    const parsed = readCurriculumToolJson(value)
    if (!isRecord(parsed)) {
      throw kidpilotError(KIDPILOT_CURRICULUM_FAILED, `课程数据服务返回的 ${rawName} 结果格式不正确。`)
    }
    return parsed
  }

  const effectiveDecisionModel = (): string => {
    try {
      const name = deps.store.getPreferences().decisionModelName
      return name && name.trim() ? name.trim() : deps.config.decisionModelName
    } catch {
      return deps.config.decisionModelName
    }
  }
  const effectiveDecisionMinConfidence = (): number => {
    try {
      const value = deps.store.getPreferences().decisionTopicMinConfidence
      return typeof value === 'number' && Number.isFinite(value) ? value : deps.config.decisionTopicMinConfidence
    } catch {
      return deps.config.decisionTopicMinConfidence
    }
  }
  const runtimeDecision: DecisionModelClient | undefined = deps.config.decisionModelEnabled && deps.decision
    ? {
        classify: (input) => deps.decision!.classify({ ...input, model: effectiveDecisionModel() }),
      }
    : undefined
  const mistakeTopicLinker = createMistakeTopicLinker({
    store: deps.store,
    decision: runtimeDecision,
    minConfidence: effectiveDecisionMinConfidence,
    searchTopics: (args) => readParsedCurriculumTool('search_topics', args),
    getStudyOutline: (args) => readParsedCurriculumTool('get_study_outline', args),
    log: (level, message) => deps.log?.(level, message),
  })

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
    const plans = finalizePlans(now)
    const today = resolveTodayPlan(plans, deps.store.listReviewAttempts(), preferences, now)
    return {
      notebookCount: deps.store.listNotebooks().length,
      notebooks: deps.store.listNotebooks(),
      mistakeCount: mistakes.length,
      totalMistakes: mistakes.length,
      reviewBadgeCount: today.badgeCount,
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

  /* --------------------- Stage review: shared helpers --------------------- */

  function invalid(message: string): never {
    throw kidpilotError(KIDPILOT_INVALID_INPUT, message)
  }
  const isValidDateKey = (value: string): boolean => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
    const date = new Date(`${value}T00:00:00Z`)
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  }
  const requireDateKey = (value: unknown, label: string): string => {
    if (typeof value !== 'string' || !isValidDateKey(value.trim())) invalid(`${label} must be a YYYY-MM-DD date.`)
    return value.trim()
  }
  const requestRole = (url: URL): 'parent' | 'student' => queryString(url, 'role') === 'student' ? 'student' : 'parent'
  const decodeTopicId = (raw: string | undefined): string | undefined => {
    if (!raw) return undefined
    try {
      const value = decodeURIComponent(raw)
      if (!value || value.length > 200 || value.includes('\\') || value.includes('..') || /[\u0000-\u001f]/.test(value)) return undefined
      return value
    } catch {
      return undefined
    }
  }

  const parseGradeTerm = (gradeTerm: string): { grade: number | string; term: 1 | 2 } => {
    const text = gradeTerm.trim()
    const gradeMatch = /([一二三四五六七八九]|\d{1,2})\s*年级/.exec(text)
    const chinese: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
    const token = gradeMatch?.[1]
    const grade = token ? (chinese[token] ?? Number(token)) : (/高[一二三]/.test(text) ? text.slice(0, 2) : '未指定')
    const term: 1 | 2 = /下/.test(text) ? 2 : 1
    return { grade, term }
  }

  const normalizeProgressInput = (raw: JsonRecord, existing: TermProgress | undefined, now: Date): TermProgress => {
    if (!isRecord(raw)) invalid('progress must be an object.')
    const subject = typeof raw.subject === 'string' ? raw.subject.trim() : (existing?.subject ?? '')
    if (!subject || subject.length > 40) invalid('subject is required.')
    const gradeTerm = typeof raw.gradeTerm === 'string' ? raw.gradeTerm.trim() : (existing?.gradeTerm ?? '')
    if (!gradeTerm || gradeTerm.length > 40) invalid('gradeTerm is required.')
    const parsedGT = parseGradeTerm(gradeTerm)
    const grade = raw.grade === undefined ? (existing?.grade ?? parsedGT.grade) : raw.grade
    if (typeof grade !== 'number' && typeof grade !== 'string') invalid('grade must be a number or string.')
    const term = raw.term === undefined ? (existing?.term ?? parsedGT.term) : raw.term
    if (term !== 1 && term !== 2) invalid('term must be 1 or 2.')
    const rawDates = isRecord(raw.dates) ? raw.dates : existing?.dates
    if (!rawDates) invalid('dates are required.')
    const start = requireDateKey(rawDates.start, 'dates.start')
    const end = requireDateKey(rawDates.end, 'dates.end')
    const midterm = rawDates.midterm === null || rawDates.midterm === undefined || rawDates.midterm === ''
      ? null
      : requireDateKey(rawDates.midterm, 'dates.midterm')
    if (!(start < end)) invalid('dates.start must be earlier than dates.end.')
    if (midterm && !(start < midterm && midterm < end)) invalid('dates.midterm must be between start and end.')

    let textbook: TermProgress['textbook']
    const rawTextbook = raw.textbook === undefined ? existing?.textbook : raw.textbook
    if (rawTextbook !== undefined && rawTextbook !== null) {
      if (!isRecord(rawTextbook) || typeof rawTextbook.textbookId !== 'string' || !rawTextbook.textbookId.trim()) {
        invalid('textbook.textbookId is required when textbook is provided.')
      }
      textbook = {
        textbookId: rawTextbook.textbookId.trim(),
        ...(typeof rawTextbook.dataset === 'string' ? { dataset: rawTextbook.dataset } : {}),
        ...(typeof rawTextbook.title === 'string' ? { title: rawTextbook.title } : {}),
        ...(typeof rawTextbook.publisher === 'string' ? { publisher: rawTextbook.publisher } : {}),
        ...(typeof rawTextbook.edition === 'string' ? { edition: rawTextbook.edition } : {}),
        ...(typeof rawTextbook.volumeLabel === 'string' ? { volumeLabel: rawTextbook.volumeLabel } : {}),
      }
    } else {
      textbook = rawTextbook === null ? null : undefined
    }

    const rawUnits = raw.units === undefined ? existing?.units : raw.units
    if (rawUnits !== undefined && !Array.isArray(rawUnits)) invalid('units must be an array.')
    const units: TermUnit[] = []
    for (const [index, rawUnit] of (rawUnits ?? []).entries()) {
      if (!isRecord(rawUnit)) invalid(`units[${index}] must be an object.`)
      const chapterId = typeof rawUnit.chapterId === 'string' ? rawUnit.chapterId.trim() : ''
      const title = typeof rawUnit.title === 'string' ? rawUnit.title.trim() : ''
      if (!chapterId || !title) invalid(`units[${index}] requires chapterId and title.`)
      const stageRaw = rawUnit.stage
      if (stageRaw !== undefined && stageRaw !== null && stageRaw !== 1 && stageRaw !== 2) {
        invalid(`units[${index}].stage must be 1, 2, or null.`)
      }
      const rawTopics = Array.isArray(rawUnit.topics) ? rawUnit.topics : []
      const topics: TermUnit['topics'] = []
      for (const [topicIndex, rawTopic] of rawTopics.entries()) {
        if (!isRecord(rawTopic)) invalid(`units[${index}].topics[${topicIndex}] must be an object.`)
        const id = typeof rawTopic.id === 'string' ? rawTopic.id.trim() : ''
        const name = typeof rawTopic.name === 'string' ? rawTopic.name.trim() : ''
        if (!id || !name) invalid(`units[${index}].topics[${topicIndex}] requires id and name.`)
        topics.push({
          id,
          name,
          ...(rawTopic.hasDiagnostic === true ? { hasDiagnostic: true } : {}),
          ...(typeof rawTopic.questionCount === 'number' && rawTopic.questionCount >= 0 ? { questionCount: rawTopic.questionCount } : {}),
          ...(typeof rawTopic.caveat === 'string' ? { caveat: rawTopic.caveat } : {}),
        })
      }
      units.push({
        chapterId,
        title,
        order: typeof rawUnit.order === 'number' && Number.isFinite(rawUnit.order) ? rawUnit.order : index,
        ...(typeof rawUnit.pageCount === 'number' && rawUnit.pageCount >= 0 ? { pageCount: rawUnit.pageCount } : {}),
        ...(typeof rawUnit.questionCount === 'number' && rawUnit.questionCount >= 0 ? { questionCount: rawUnit.questionCount } : {}),
        ...(typeof rawUnit.dataNote === 'string' ? { dataNote: rawUnit.dataNote } : {}),
        ...(rawUnit.dataNote === null ? { dataNote: null } : {}),
        stage: stageRaw === undefined ? null : stageRaw as 1 | 2 | null,
        topics,
      })
    }
    units.sort((a, b) => a.order - b.order)
    // Default stage allocation when stages were omitted: proportional by page weight.
    const needsAuto = (rawUnits ?? []).some((rawUnit) => isRecord(rawUnit) && rawUnit.stage === undefined)
    if (needsAuto && units.length > 0 && midterm) {
      const weights = units.map((unit) => Math.max(1, unit.pageCount ?? 1))
      const total = weights.reduce((sum, value) => sum + value, 0)
      let cumulative = 0
      for (const [index, unit] of units.entries()) {
        const original = (rawUnits ?? [])[index]
        if (isRecord(original) && original.stage !== undefined) continue
        cumulative += weights[index]!
        unit.stage = cumulative <= total / 2 ? 1 : 2
      }
    }
    if (!midterm) {
      for (const unit of units) {
        if (unit.stage === 2) unit.stage = 1
        if (unit.stage === null || unit.stage === undefined) unit.stage = 1
      }
    }
    if (units.length > 0 && !units.some((unit) => unit.stage !== null)) {
      invalid('at least one unit must be included in a stage.')
    }
    const timestamp = now.toISOString()
    const progress: TermProgress = {
      id: existing?.id ?? `tp_${randomUUID()}`,
      subject,
      gradeTerm,
      grade,
      term,
      dates: { start, midterm, end },
      ...(textbook !== undefined ? { textbook } : {}),
      units,
      status: existing?.status ?? 'active',
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    }
    return progress
  }

  const activeProgresses = (): TermProgress[] => deps.store.listTermProgresses().filter((entry) => entry.status === 'active')

  const normalizeMaterialInput = (raw: JsonRecord, existing: ReviewMaterial | undefined, now: Date): ReviewMaterial => {
    const titleRaw = typeof raw.title === 'string' ? raw.title.trim() : ''
    const textRaw = typeof raw.text === 'string' ? raw.text : undefined
    if (textRaw !== undefined && textRaw.length > MAX_MATERIAL_TEXT_CHARS) invalid(`text is too long (max ${MAX_MATERIAL_TEXT_CHARS} characters).`)
    const fallbackTitle = (textRaw ?? '').trim().split(/\r?\n/)[0]?.slice(0, 40) || '未命名材料'
    const title = (titleRaw || existing?.title || fallbackTitle).slice(0, 120)
    const kind = raw.kind === undefined ? (existing?.kind ?? 'supplement') : normalizeMaterialKind(raw.kind)
    if (raw.kind !== undefined && (typeof raw.kind !== 'string' || !(REVIEW_MATERIAL_KINDS as readonly string[]).includes(raw.kind))) {
      invalid('kind is invalid.')
    }
    const subject = typeof raw.subject === 'string' ? raw.subject.trim().slice(0, 40) : (existing?.subject ?? '')
    const gradeTerm = typeof raw.gradeTerm === 'string' ? raw.gradeTerm.trim().slice(0, 40) : (existing?.gradeTerm ?? '')
    const imageRefsRaw = raw.imageRefs === undefined ? (existing?.imageRefs ?? []) : raw.imageRefs
    if (!Array.isArray(imageRefsRaw)) invalid('imageRefs must be an array.')
    const imageRefs: string[] = []
    for (const entry of imageRefsRaw) {
      if (typeof entry !== 'string' || !UPLOAD_REF_PATTERN.test(entry)) invalid('imageRefs contains an invalid upload reference.')
      if (!existsSync(join(deps.config.storageDir, 'uploads', entry))) invalid(`Uploaded image "${entry}" was not found.`)
      if (!imageRefs.includes(entry)) imageRefs.push(entry)
    }
    const required = raw.required === undefined ? (existing?.required ?? false) : raw.required
    if (typeof required !== 'boolean') invalid('required must be a boolean.')
    const note = raw.note === undefined
      ? (existing?.note ?? null)
      : (raw.note === null ? null : (typeof raw.note === 'string' ? (raw.note.trim().slice(0, 200) || null) : invalid('note must be a string or null.')))
    const text = textRaw === undefined ? (existing?.text ?? '') : textRaw
    const timestamp = now.toISOString()
    return {
      id: existing?.id ?? `rm_${randomUUID()}`,
      title,
      kind,
      subject,
      gradeTerm,
      text,
      imageRefs,
      required,
      note,
      parsed: existing?.parsed ?? null,
      createdAt: existing?.createdAt ?? timestamp,
      updatedAt: timestamp,
    }
  }

  const stripMaterialForRole = (material: ReviewMaterial, role: 'parent' | 'student'): JsonRecord => {
    if (role === 'parent') return { ...material }
    return {
      ...material,
      parsed: material.parsed ? {
        ...material.parsed,
        questions: material.parsed.questions.map((question) => {
          const { answer: _answer, solution: _solution, accept: _accept, ...rest } = question
          return rest
        }),
      } : null,
    }
  }

  const materialWithRunStatus = (material: ReviewMaterial): ReviewMaterial => {
    const parsed = material.parsed
    if (!parsed || parsed.status !== 'parsing' || !parsed.parseRunId) return material
    if (!deps.ai) {
      const updated = { ...material, parsed: { ...parsed, status: 'failed' as const, error: 'AI 服务暂时不可用。' } }
      return deps.store.saveReviewMaterial(updated)
    }
    try {
      const run = deps.ai.runtime.getRunView(parsed.parseRunId)
      if (run.status === 'failed' || run.status === 'cancelled') {
        const message = run.error?.message || (run.status === 'cancelled' ? '已取消解析。' : '材料解析没有完成。')
        const updated = { ...material, parsed: { ...parsed, status: 'failed' as const, error: message } }
        return deps.store.saveReviewMaterial(updated)
      }
      if (run.status === 'succeeded') {
        // ApplyResult normally persisted the parsed version; if not, surface a retryable failure.
        const fresh = deps.store.getReviewMaterial(material.id)
        if (fresh && fresh.parsed && fresh.parsed.parseRunId === parsed.parseRunId && fresh.parsed.status === 'parsing') {
          const updated = { ...fresh, parsed: { ...fresh.parsed, status: 'failed' as const, error: '解析结果没有写回，请重新解析。' } }
          return deps.store.saveReviewMaterial(updated)
        }
        return fresh ?? material
      }
      return material
    } catch {
      const updated = { ...material, parsed: { ...parsed, status: 'failed' as const, error: '找不到这次解析记录，请重新解析。' } }
      return deps.store.saveReviewMaterial(updated)
    }
  }

  const triggerMaterialParse = async (materialId: string, textOverride: string | undefined, now: Date): Promise<JsonRecord> => {
    const material = deps.store.getReviewMaterial(materialId)
    if (!material) throw kidpilotError(KIDPILOT_REVIEW_MATERIAL_NOT_FOUND, `Material "${materialId}" was not found.`)
    const text = (textOverride !== undefined ? textOverride : material.text).trim()
    if (!text) invalid('材料还没有文本：请先 OCR 或手动粘贴文本。')
    if (text.length > MAX_MATERIAL_TEXT_CHARS) invalid(`text is too long (max ${MAX_MATERIAL_TEXT_CHARS} characters).`)
    const nowIso = now.toISOString()
    const prev = material.parsed
    const baseParsed: ReviewMaterial['parsed'] = {
      version: prev?.version ?? 0,
      text,
      title: prev?.title ?? material.title,
      kind: prev?.kind ?? material.kind,
      summary: prev?.summary ?? null,
      knowledgePoints: prev?.knowledgePoints ?? [],
      questions: prev?.questions ?? [],
      parseRunId: null,
      status: 'parsing',
      parsedAt: prev?.parsedAt ?? null,
      error: null,
    }
    let updated = deps.store.saveReviewMaterial({
      ...material,
      text,
      parsed: baseParsed,
      updatedAt: nowIso,
    })
    if (!deps.ai) {
      updated = deps.store.saveReviewMaterial({
        ...updated,
        parsed: { ...baseParsed, status: 'failed', error: 'AI 服务暂时不可用，可以先手动编辑文本与题目。' },
        updatedAt: new Date().toISOString(),
      })
      return { material: stripMaterialForRole(updated, 'parent'), aiStatus: 'failed', pendingAiRunId: null, materialRaw: updated }
    }
    try {
      const run = await deps.ai.runtime.createRun('material-parse', {
        materialId: updated.id,
        text,
        subject: updated.subject,
        gradeTerm: updated.gradeTerm,
      }, {
        onCreated: (runId) => {
          // Persist the owning run id before the agent starts, so applyResult
          // can always verify that it is still writing the newest parse.
          updated = deps.store.saveReviewMaterial({
            ...updated,
            parsed: { ...baseParsed, parseRunId: runId, status: 'parsing' },
            updatedAt: new Date().toISOString(),
          })
        },
      })
      return { material: stripMaterialForRole(updated, 'parent'), aiStatus: 'running', pendingAiRunId: run.id, materialRaw: updated }
    } catch (error) {
      const message = error instanceof Error && error.message ? error.message : '材料解析没能开始。'
      updated = deps.store.saveReviewMaterial({
        ...updated,
        parsed: { ...baseParsed, status: 'failed', error: message },
        updatedAt: new Date().toISOString(),
      })
      return { material: stripMaterialForRole(updated, 'parent'), aiStatus: 'failed', pendingAiRunId: null, materialRaw: updated }
    }
  }

  const ocrMaterialImages = async (material: ReviewMaterial): Promise<string> => {
    const parseName = 'ocr_parse_page'
    if (!getExternalTool(`mcp__${deps.config.ocrServerName}__${parseName}`)) {
      throw kidpilotError(KIDPILOT_OCR_UNAVAILABLE, 'OCR tool is not available. Mount the OCR MCP server or paste text manually.')
    }
    const chunks: string[] = []
    for (const ref of material.imageRefs) {
      const sourcePath = join(deps.config.storageDir, 'uploads', ref)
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
        const pages = Array.isArray(ocr.pages) ? ocr.pages : []
        const pageText = pages.map((page) => page.markdown ?? (page.blocks ?? []).map((block) => block.text ?? '').join('\n')).filter(Boolean).join('\n\n')
        if (pageText.trim()) chunks.push(pageText.trim())
      } finally {
        if (staged) {
          try { unlinkSync(stagedPath) } catch { /* best-effort cleanup */ }
        }
      }
    }
    return chunks.join('\n\n')
  }

  const resolveMaterialTopicId = (
    point: { name: string; canonicalId?: string },
    topics: PlanContextTopic[],
    nextOrder: { value: number },
  ): string => {
    const existing = topics.find((topic) => (point.canonicalId && topic.id === point.canonicalId) || topic.name === point.name)
    if (existing) return existing.id
    const id = point.canonicalId && isCanonicalId(point.canonicalId) ? point.canonicalId : `custom:${point.name}`
    topics.push({ id, name: point.name, order: nextOrder.value })
    nextOrder.value += 1
    return id
  }

  const fetchBankQuestionsForContext = async (
    topics: PlanContextTopic[],
    progress: TermProgress | undefined,
    allowUnreviewed: boolean,
  ): Promise<QuestionRef[]> => {
    if (topics.length === 0) return []
    const caveatByTopic = new Map<string, string | null>()
    for (const unit of progress?.units ?? []) {
      for (const topic of unit.topics) caveatByTopic.set(topic.id, topic.caveat ?? null)
    }
    const canonical = topics.filter((topic) => isCanonicalId(topic.id) && (
      allowUnreviewed || !caveatByTopic.get(topic.id)
    ))
    if (canonical.length === 0) return []
    const refs: QuestionRef[] = []
    const seen = new Set<string>()
    for (let index = 0; index < canonical.length; index += 20) {
      const chunk = canonical.slice(index, index + 20)
      try {
        const value = await executeCurriculumTool('get_questions', {
          topic_ids: chunk.map((topic) => topic.id),
          include_answers: true,
          include_figures: false,
          limit: 20,
          response_format: 'json',
        })
        const parsed = readCurriculumToolJson(value)
        const items = isRecord(parsed) && Array.isArray(parsed.items) ? parsed.items : []
        for (const raw of items) {
          if (!isRecord(raw) || typeof raw.id !== 'string' || typeof raw.prompt !== 'string') continue
          const topic = chunk.find((entry) => entry.id === raw.topic_id)
            ?? chunk.find((entry) => typeof raw.topic_id === 'string' && String(raw.topic_id).endsWith(`:${entry.id.split(':').pop()}`))
          if (!topic) continue
          const key = `${raw.id}:${topic.id}`
          if (seen.has(key)) continue
          seen.add(key)
          const choices = Array.isArray(raw.choices)
            ? raw.choices.filter(isRecord).map((choice) => ({
              key: typeof choice.key === 'string' ? choice.key : String(choice.key ?? ''),
              text: typeof choice.text === 'string' ? choice.text : '',
            })).filter((choice) => choice.key && choice.text)
            : undefined
          const answer = raw.answer === undefined || raw.answer === null ? null : String(raw.answer)
          refs.push({
            refKind: 'bank',
            questionId: String(raw.id),
            stem: raw.prompt,
            ...(choices && choices.length > 0 ? { choices } : {}),
            answer,
            solution: typeof raw.explanation === 'string' ? raw.explanation : null,
            ...(Array.isArray(raw.accept) ? { accept: raw.accept.map(String) } : {}),
            ...(typeof raw.type === 'string' ? { type: raw.type } : {}),
            knowledgePointIds: [topic.id],
            required: false,
          })
        }
      } catch {
        // Curriculum MCP is optional; no bank questions simply means material/mistake tasks only.
      }
    }
    return refs
  }

  interface PlanCreateInput extends JsonRecord {
    kind?: unknown
    template?: unknown
    subject?: unknown
    gradeTerm?: unknown
    progressId?: unknown
    range?: unknown
    startDate?: unknown
    endDate?: unknown
    dailyMinutes?: unknown
    dailyTasks?: unknown
    skipWeekdays?: unknown
    materialIds?: unknown
    materials?: unknown
    allowUnreviewedQuestions?: unknown
    title?: unknown
  }

  const createReviewPlan = async (raw: PlanCreateInput): Promise<JsonRecord> => {
    const now = new Date()
    const todayKey = localDateKey(now)
    const prefs = deps.store.getPreferences()
    const kindRaw = raw.kind ?? raw.template
    const kind: ReviewPlan['kind'] = kindRaw === 'midterm' || kindRaw === 'final' || kindRaw === 'custom' ? kindRaw : invalid('kind must be midterm, final, or custom.')
    let progress: TermProgress | undefined
    if (typeof raw.progressId === 'string' && raw.progressId.trim()) {
      progress = deps.store.getTermProgress(raw.progressId.trim())
      if (!progress) throw kidpilotError(KIDPILOT_REVIEW_PROGRESS_NOT_FOUND, `Term progress "${raw.progressId}" was not found.`)
    }
    const inputSubject = typeof raw.subject === 'string' ? raw.subject.trim() : ''
    if (!progress && (kind === 'midterm' || kind === 'final' || !inputSubject)) {
      progress = activeProgresses()
        .filter((entry) => !inputSubject || entry.subject === inputSubject)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
    }
    if (!progress && kind === 'midterm') invalid('期中复习需要先设置学期进度。')
    if (!progress && kind === 'final') invalid('期末复习需要先设置学期进度。')
    const subject = progress && (kind !== 'custom' || !inputSubject) ? progress.subject : (inputSubject || progress?.subject || '')
    if (!subject) invalid('subject is required.')
    const gradeTerm = (typeof raw.gradeTerm === 'string' && raw.gradeTerm.trim()) || progress?.gradeTerm || '未指定'

    let defaultStart = todayKey
    let defaultEnd = addDaysKey(todayKey, 6)
    if (kind === 'midterm') {
      if (!progress) invalid('期中复习需要先设置学期进度。')
      // Midterm/final no longer depend on a user-entered exam date; the plan
      // kind now only narrows which units/topics are selected.
      defaultEnd = progress.dates.end
    } else if (kind === 'final') {
      if (!progress) invalid('期末复习需要先设置学期进度。')
      defaultEnd = progress.dates.end
    }
    const startDate = raw.startDate === undefined || raw.startDate === null || raw.startDate === ''
      ? defaultStart
      : requireDateKey(raw.startDate, 'startDate')
    const endDate = raw.endDate === undefined || raw.endDate === null || raw.endDate === ''
      ? defaultEnd
      : requireDateKey(raw.endDate, 'endDate')
    if (!(startDate <= endDate)) invalid('startDate must not be later than endDate.')
    if (endDate < todayKey) invalid('endDate must not be in the past.')
    if (diffDaysKey(startDate, endDate) >= REVIEW_PLAN_HORIZON_DAYS) {
      invalid(`计划最长支持 ${REVIEW_PLAN_HORIZON_DAYS} 天，请缩短日期范围。`)
    }
    const quota = planQuotaFromPreferences(prefs)
    let dailyMinutes = raw.dailyMinutes === undefined ? quota.dailyMinutes : Number(raw.dailyMinutes)
    let dailyTasks = raw.dailyTasks === undefined ? quota.dailyTasks : Number(raw.dailyTasks)
    if (!Number.isInteger(dailyMinutes) || dailyMinutes < REVIEW_PLAN_MINUTES_MIN || dailyMinutes > REVIEW_PLAN_MINUTES_MAX) {
      invalid(`dailyMinutes must be an integer from ${REVIEW_PLAN_MINUTES_MIN} to ${REVIEW_PLAN_MINUTES_MAX}.`)
    }
    if (!Number.isInteger(dailyTasks) || dailyTasks < REVIEW_PLAN_SIZE_MIN || dailyTasks > REVIEW_PLAN_SIZE_MAX) {
      invalid(`dailyTasks must be an integer from ${REVIEW_PLAN_SIZE_MIN} to ${REVIEW_PLAN_SIZE_MAX}.`)
    }
    const rawSkip = raw.skipWeekdays === undefined ? [] : raw.skipWeekdays
    if (!Array.isArray(rawSkip)) invalid('skipWeekdays must be an array of weekday numbers.')
    const skipWeekdays: number[] = []
    for (const entry of rawSkip) {
      if (typeof entry !== 'number' || !Number.isInteger(entry) || entry < 0 || entry > 6) invalid('skipWeekdays values must be integers from 0 to 6.')
      if (!skipWeekdays.includes(entry)) skipWeekdays.push(entry)
    }
    skipWeekdays.sort((a, b) => a - b)

    const rawRange = isRecord(raw.range) ? raw.range : {}
    const rangeUnitIds: string[] = []
    const rangeTopicIds: string[] = []
    const asStringArray = (value: unknown, label: string): string[] => {
      if (value === undefined || value === null) return []
      if (!Array.isArray(value)) invalid(`${label} must be an array of strings.`)
      return value.map((entry, index) => {
        if (typeof entry !== 'string' || !entry.trim()) invalid(`${label}[${index}] must be a non-empty string.`)
        return entry.trim()
      })
    }
    let unitIdsInput = asStringArray(rawRange.unitIds, 'range.unitIds')
    let topicIdsInput = asStringArray(rawRange.topicIds, 'range.topicIds')
    if (progress && unitIdsInput.length === 0 && kind !== 'custom') {
      unitIdsInput = progress.units.filter((unit) => unit.stage !== null).map((unit) => unit.chapterId)
    }
    const topics: PlanContextTopic[] = []
    let order = 0
    const addTopic = (id: string, name: string, unitId?: string): void => {
      if (topics.some((topic) => topic.id === id)) return
      topics.push({ id, name, order, ...(unitId ? { unitId } : {}) })
      order += 1
    }
    if (progress) {
      const chosenUnits = progress.units.filter((unit) => unitIdsInput.includes(unit.chapterId))
      if (unitIdsInput.length > 0 && chosenUnits.length === 0 && kind !== 'custom') invalid('range.unitIds does not match this term progress.')
      for (const unit of chosenUnits) {
        for (const topic of unit.topics) addTopic(topic.id, topic.name, unit.chapterId)
      }
      if (chosenUnits.length === 0 && kind !== 'custom' && unitIdsInput.length === 0) {
        // Template with no units selected: allow empty range only if materials are provided.
      }
    }
    if (progress && topicIdsInput.length > 0) {
      for (const topicId of topicIdsInput) {
        const found = progress.units.flatMap((unit) => unit.topics).find((topic) => topic.id === topicId)
        addTopic(topicId, found?.name ?? topicId, found ? progress.units.find((unit) => unit.topics.includes(found))?.chapterId : undefined)
      }
    } else if (progress && unitIdsInput.length > 0) {
      for (const unit of progress.units.filter((entry) => unitIdsInput.includes(entry.chapterId))) {
        if (!bitsAllCovered(topics, unit.topics)) for (const topic of unit.topics) addTopic(topic.id, topic.name, unit.chapterId)
      }
      for (const topicId of topicIdsInput) {
        const found = progress.units.flatMap((unit) => unit.topics).find((topic) => topic.id === topicId)
        addTopic(topicId, found?.name ?? topicId)
      }
    } else if (!progress) {
      for (const topicId of [...unitIdsInput, ...topicIdsInput]) addTopic(topicId, topicId)
    }

    const materialIdsRequested: string[] = []
    for (const entry of asStringArray(raw.materialIds, 'materialIds')) if (!materialIdsRequested.includes(entry)) materialIdsRequested.push(entry)
    if (raw.materials !== undefined) {
      if (!Array.isArray(raw.materials)) invalid('materials must be an array.')
      for (const entry of raw.materials) {
        const id = typeof entry === 'string' ? entry.trim() : (isRecord(entry) && typeof entry.materialId === 'string' ? entry.materialId.trim() : '')
        if (!id) invalid('materials entries must be material IDs or { materialId }.')
        if (!materialIdsRequested.includes(id)) materialIdsRequested.push(id)
      }
    }
    const materialsForContext: ReviewMaterial[] = []
    for (const materialId of materialIdsRequested) {
      const material = deps.store.getReviewMaterial(materialId)
      if (!material) throw kidpilotError(KIDPILOT_REVIEW_MATERIAL_NOT_FOUND, `Material "${materialId}" was not found.`)
      if (!material.parsed || material.parsed.version < 1 || material.parsed.status !== 'parsed') {
        invalid(`材料「${material.title}」还没有解析完成，不能加入计划。`)
      }
      materialsForContext.push(material)
    }
    if (kind === 'custom' && topics.length === 0 && materialsForContext.length === 0) {
      invalid('专项计划需要选择范围或材料。')
    }

    const nextOrder = { value: order }
    const pointToTopic = new Map<string, string>()
    for (const material of materialsForContext) {
      const points = [...(material.parsed?.knowledgePoints ?? []), ...(material.parsed?.questions ?? []).flatMap((question) => question.knowledgePoints)]
      for (const point of points) {
        const key = `${point.canonicalId ?? ''}|${point.name}`
        if (pointToTopic.has(key)) continue
        pointToTopic.set(key, resolveMaterialTopicId(point, topics, nextOrder))
      }
    }
    const resolvePoint = (point: { name: string; canonicalId?: string }): string => {
      const key = `${point.canonicalId ?? ''}|${point.name}`
      const known = pointToTopic.get(key)
      if (known) return known
      const id = resolveMaterialTopicId(point, topics, nextOrder)
      pointToTopic.set(key, id)
      return id
    }
    const contextMaterials = materialsForContext.map((material) => buildMaterialSnapshot(material, resolvePoint))

    const contextMistakes: PlanContextMistake[] = []
    const mistakeTopic = (mistake: MistakeItemRecord): string | null => {
      for (const id of mistake.canonicalTopicIds ?? []) {
        if (topics.some((topic) => topic.id === id)) return id
      }
      const names = new Set([...(mistake.topicTags ?? []), ...(mistake.customKnowledgePoints ?? [])])
      const byName = topics.find((topic) => names.has(topic.name))
      return byName?.id ?? null
    }
    for (const mistake of deps.store.listMistakes()) {
      const topicId = mistakeTopic(mistake)
      if (!topicId) continue
      if ((mistake.subject ?? '') && mistake.subject && mistake.subject !== subject && subject !== '数学') {
        // Prefer same-subject mistakes; keep unknown-subject legacy records eligible.
        if (mistake.subject !== subject) continue
      }
      contextMistakes.push({
        mistakeId: mistake.id,
        shortId: mistake.shortId,
        topicId,
        stem: mistake.stem,
        wrongAnswer: mistake.wrongAnswer,
        answer: mistake.answer,
        solution: mistake.solution,
        knowledgePointNames: [topics.find((topic) => topic.id === topicId)?.name ?? topicId],
      })
    }

    const bankQuestions = await fetchBankQuestionsForContext(topics, progress, raw.allowUnreviewedQuestions === true)
    const context: PlanContext = {
      materials: contextMaterials,
      mistakes: contextMistakes,
      topics,
      bankQuestions,
      syncedAt: now.toISOString(),
    }

    const kindLabel = kind === 'midterm' ? '期中复习' : (kind === 'final' ? '期末复习' : '专项训练')
    const title = (typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : `${kindLabel} · ${subject}`).slice(0, 80)
    const timestamp = now.toISOString()
    const sameSubjectActive = deps.store.listReviewPlans().filter((plan) => plan.status === 'active' || plan.status === 'generating').filter((plan) => plan.subject === subject)
    if (kind === 'midterm' || kind === 'final') {
      if (sameSubjectActive.some((plan) => plan.kind === 'midterm' || plan.kind === 'final')) {
        invalid('同一学科同时只能有 1 份期中/期末主计划。')
      }
    } else if (sameSubjectActive.filter((plan) => plan.kind === 'custom').length >= 2) {
      invalid('同一学科同时最多 2 份专项计划。')
    }

    let plan: ReviewPlan = {
      id: `rp_${randomUUID()}`,
      title,
      kind,
      subject,
      gradeTerm,
      range: { unitIds: unitIdsInput, topicIds: topicIdsInput },
      startDate,
      endDate,
      dailyMinutes,
      dailyTasks,
      skipWeekdays,
      status: 'generating',
      context,
      sprints: [],
      revision: 0,
      aiRunId: null,
      replanRunId: null,
      generatedAt: null,
      replannedAt: null,
      replanCount: 0,
      replanDate: null,
      autoReplanDate: null,
      autoReplanNotice: false,
      createdAt: timestamp,
      updatedAt: timestamp,
    }
    const scheduleInput = buildScheduleInputForPlan(plan, deps.store.listReviewAttempts(), deps.store.listTopicOverrides(), prefs, now)
    // Preflight the deterministic schedule so an infeasible plan (for example,
    // more required material questions than the daily budget can hold) fails
    // before anything is persisted.
    const ruleDraft = buildRuleSchedule(scheduleInput)
    deps.store.saveReviewPlan(plan)

    if (deps.ai) {
      try {
        const run = await deps.ai.runtime.createRun('review-plan', { planId: plan.id, mode: 'generate' }, {
          onCreated: (runId) => {
            plan = deps.store.saveReviewPlan({ ...plan, aiRunId: runId, updatedAt: new Date().toISOString() })
          },
        })
        return {
          plan: planView(plan, 'parent', new Date()),
          aiStatus: 'running',
          pendingAiRunId: run.id,
          runId: run.id,
          source: null,
        }
      } catch (error) {
        const message = error instanceof Error && error.message ? error.message : ''
        const draft = ruleDraft
        plan = deps.store.saveReviewPlan({
          ...plan,
          sprints: draft.sprints,
          phases: draft.phases,
          status: 'active',
          source: 'rule',
          generatedAt: new Date().toISOString(),
          revision: plan.revision + 1,
          updatedAt: new Date().toISOString(),
        })
        return {
          plan: planView(plan, 'parent', new Date()),
          aiStatus: 'failed',
          pendingAiRunId: null,
          source: 'rule',
          ...(message ? { fallbackReason: message } : {}),
        }
      }
    }
    const draft = ruleDraft
    plan = deps.store.saveReviewPlan({
      ...plan,
      sprints: draft.sprints,
      phases: draft.phases,
      status: 'active',
      source: 'rule',
      generatedAt: new Date().toISOString(),
      revision: plan.revision + 1,
      updatedAt: new Date().toISOString(),
    })
    return { plan: planView(plan, 'parent', new Date()), aiStatus: 'none', pendingAiRunId: null, source: 'rule' }
  }

  // Small helper kept local to avoid duplicate topic insertion in plan range assembly.
  function bitsAllCovered(existing: PlanContextTopic[], unitTopics: Array<{ id: string }>): boolean {
    return unitTopics.every((topic) => existing.some((entry) => entry.id === topic.id))
  }

  const planRunInfo = (plan: ReviewPlan): { aiStatus: 'none' | 'running' | 'succeeded' | 'failed'; pendingAiRunId: string | null } => {
    const runId = plan.replanRunId || (plan.status === 'generating' ? plan.aiRunId : plan.aiRunId) || null
    if (!runId || !deps.ai) {
      return {
        aiStatus: plan.source === 'ai' ? 'succeeded' : (plan.status === 'generating' ? 'failed' : 'none'),
        pendingAiRunId: null,
      }
    }
    try {
      const run = deps.ai.runtime.getRunView(runId)
      if (run.status === 'queued' || run.status === 'running') {
        return { aiStatus: 'running', pendingAiRunId: run.id }
      }
      if (run.status === 'succeeded') return { aiStatus: 'succeeded', pendingAiRunId: null }
      return { aiStatus: 'failed', pendingAiRunId: null }
    } catch {
      return { aiStatus: plan.source === 'ai' ? 'succeeded' : 'none', pendingAiRunId: null }
    }
  }

  const planView = (plan: ReviewPlan, role: 'parent' | 'student', now: Date): JsonRecord => {
    const todayKey = localDateKey(now)
    const attempts = deps.store.listReviewAttempts(plan.id)
    const overrides = deps.store.listTopicOverrides()
    const isParent = role === 'parent'
    const coverage = derivePlanCoverage(plan, attempts, overrides)
    const sanitizedSprints = (plan.sprints ?? []).map((sprint) => ({
      date: sprint.date,
      expired: sprint.date < todayKey,
      items: sprint.items.map((item) => ({
        ...item,
        expired: sprint.date < todayKey && item.state === 'pending',
        questions: item.questions.map((question) => isParent ? { ...question } : publicQuestion(question)),
        ...(isParent ? {} : { reasonCodes: [] }),
      })),
    }))
    const sanitizedContext = {
      ...plan.context,
      materials: (plan.context?.materials ?? []).map((material) => ({
        ...material,
        questions: material.questions.map((question) => isParent ? { ...question } : publicQuestion(question)),
      })),
      ...(isParent ? {} : { mistakes: [], bankQuestions: [] }),
    }
    const effectiveReplans = plan.replanDate === todayKey ? plan.replanCount : 0
    const info = planRunInfo(plan)
    const base: JsonRecord = {
      ...plan,
      context: sanitizedContext,
      sprints: sanitizedSprints,
      aiStatus: info.aiStatus,
      pendingAiRunId: info.pendingAiRunId,
      replansToday: effectiveReplans,
      replanRemaining: Math.max(0, REVIEW_PLAN_MAX_REPLANS - effectiveReplans),
      canReplan: plan.status === 'active' && todayKey < plan.endDate && effectiveReplans < REVIEW_PLAN_MAX_REPLANS,
      autoReplanNoticeToday: plan.autoReplanNotice === true && plan.autoReplanDate === todayKey,
      role,
    }
    if (!isParent) return base
    return {
      ...base,
      coverage,
      topicStates: Object.fromEntries(coverage.map((row) => [row.topicId, row.state])),
      basis: {
        topics: plan.context?.topics ?? [],
        materialsCount: plan.context?.materials?.length ?? 0,
        requiredQuestions: (plan.context?.materials ?? []).flatMap((material) => material.questions).filter((question) => question.required).length,
        mistakesCount: plan.context?.mistakes?.length ?? 0,
        bankQuestionsCount: plan.context?.bankQuestions?.length ?? 0,
        reasonCodes: [...new Set((plan.sprints ?? []).flatMap((sprint) => sprint.items).flatMap((item) => item.reasonCodes))],
      },
    }
  }

  const replanInputForPlan = (plan: ReviewPlan, now: Date): RuleScheduleInput => {
    const attempts = deps.store.listReviewAttempts(plan.id)
    const overrides = deps.store.listTopicOverrides()
    const prefs = deps.store.getPreferences()
    const base = buildScheduleInputForPlan(plan, attempts, overrides, prefs, now)
    const context = plan.context
    const topicStates: Record<string, TopicState> = {}
    for (const topic of context.topics) topicStates[topic.id] = deriveTopicState(topic.id, attempts, overrides)
    return {
      ...base,
      topicStates,
      // Repetition plans keep every topic in rotation even after a completed day.
      topics: (base.topics ?? [])
        .map((topic) => ({ ...topic, state: topicStates[topic.id] ?? topic.state ?? 'not_started' })),
    }
  }

  const ruleReplan = (plan: ReviewPlan, now: Date, opts: { auto?: boolean } = {}): ReviewPlan => {
    const todayKey = localDateKey(now)
    const input = replanInputForPlan(plan, now)
    const draft = replanRemaining(plan, input, now)
    const nowIso = now.toISOString()
    const effectiveReplans = plan.replanDate === todayKey ? plan.replanCount : 0
    const next: ReviewPlan = {
      ...plan,
      sprints: draft.sprints,
      phases: draft.phases,
      status: 'active',
      source: 'rule',
      replannedAt: nowIso,
      replanRunId: null,
      revision: plan.revision + 1,
      updatedAt: nowIso,
      ...(opts.auto
        ? { autoReplanDate: todayKey, autoReplanNotice: true }
        : { replanCount: effectiveReplans + 1, replanDate: todayKey }),
    }
    return deps.store.saveReviewPlan(next)
  }

  const finalizePlans = (now: Date = new Date()): ReviewPlan[] => {
    const todayKey = localDateKey(now)
    const prefs = deps.store.getPreferences()
    const attempts = deps.store.listReviewAttempts()
    const overrides = deps.store.listTopicOverrides()
    let plans = deps.store.listReviewPlans()
    for (const stored of plans) {
      let plan = stored
      if (plan.status === 'generating') {
        let runStatus: string | null = null
        if (plan.aiRunId && deps.ai) {
          try { runStatus = deps.ai.runtime.getRunView(plan.aiRunId).status } catch { runStatus = 'missing' }
        }
        if (!plan.aiRunId || !deps.ai || runStatus === 'failed' || runStatus === 'cancelled' || runStatus === 'missing') {
          const input = buildScheduleInputForPlan(plan, attempts, overrides, prefs, now)
          const draft = buildRuleSchedule(input)
          plan = deps.store.saveReviewPlan({
            ...plan,
            sprints: draft.sprints,
            phases: draft.phases,
            status: 'active',
            source: 'rule',
            generatedAt: now.toISOString(),
            revision: plan.revision + 1,
            updatedAt: now.toISOString(),
          })
        } else if (runStatus === 'succeeded') {
          // applyResult should have activated the plan; if the stored copy still says generating, fall back safely.
          const fresh = deps.store.getReviewPlan(plan.id)
          if (fresh && fresh.status !== 'generating') plan = fresh
          else {
            const input = buildScheduleInputForPlan(plan, attempts, overrides, prefs, now)
            const draft = buildRuleSchedule(input)
            plan = deps.store.saveReviewPlan({
              ...plan,
              sprints: draft.sprints,
              phases: draft.phases,
              status: 'active',
              source: 'rule',
              generatedAt: now.toISOString(),
              revision: plan.revision + 1,
              updatedAt: now.toISOString(),
            })
          }
        } else {
          continue
        }
      }
      if (plan.status === 'active' && plan.replanRunId) {
        let runStatus: string | null = null
        if (deps.ai) {
          try { runStatus = deps.ai.runtime.getRunView(plan.replanRunId).status } catch { runStatus = 'missing' }
        }
        if (!deps.ai || runStatus === 'failed' || runStatus === 'cancelled' || runStatus === 'missing') {
          plan = ruleReplan(plan, now)
        } else if (runStatus === 'succeeded') {
          const fresh = deps.store.getReviewPlan(plan.id)
          if (fresh && !fresh.replanRunId) plan = fresh
          else {
            plan = deps.store.saveReviewPlan({ ...plan, replanRunId: null, updatedAt: now.toISOString() })
          }
        } else {
          continue
        }
      }
      if (plan.status === 'active') {
        const allSettled = plan.sprints.length > 0
          && plan.sprints.every((sprint) => sprint.date <= todayKey && sprint.items.every((item) => item.state !== 'pending'))
        if (todayKey > plan.endDate || allSettled) {
          plan = deps.store.saveReviewPlan({ ...plan, status: 'completed', updatedAt: now.toISOString() })
          continue
        }
        const topicStates: Record<string, TopicState> = {}
        for (const topic of plan.context.topics) topicStates[topic.id] = deriveTopicState(topic.id, attempts, overrides)
        if (plan.autoReplanDate !== todayKey && needsReplan(plan, now, topicStates)) {
          plan = ruleReplan(plan, now, { auto: true })
        }
      }
    }
    return deps.store.listReviewPlans()
  }

  const progressPayload = (progress: TermProgress, now: Date): JsonRecord => ({
    ...progress,
    stages: deriveStages(progress, now),
  })

  const materialPayload = (material: ReviewMaterial, role: 'parent' | 'student'): JsonRecord => {
    const freshest = materialWithRunStatus(material)
    const view = stripMaterialForRole(freshest, role)
    const usedByPlans = deps.store.listReviewPlans()
      .filter((plan) => plan.context?.materials?.some((entry) => entry.materialId === freshest.id))
      .map((plan) => ({ planId: plan.id, title: plan.title, status: plan.status }))
    const parsing = freshest.parsed?.status === 'parsing'
    return {
      ...view,
      usedByPlans,
      aiStatus: parsing ? 'running' : (freshest.parsed?.status === 'failed' ? 'failed' : (freshest.parsed?.status === 'parsed' ? 'succeeded' : 'none')),
      pendingAiRunId: parsing ? freshest.parsed?.parseRunId ?? null : null,
    }
  }

  const nextSprintPayload = (plans: ReviewPlan[], prefs: UserPreferences, todayKey: string): JsonRecord | null => {
    const pausedSubjects = new Set((prefs.reviewPausedSubjects ?? []).map((subject) => String(subject).trim()))
    const activePlans = plans
      .filter((plan) => plan.status === 'active' && !plan.paused && !pausedSubjects.has(plan.subject))
      .slice()
      .sort((a, b) => {
        const rank = (kind: ReviewPlan['kind']) => (kind === 'custom' ? 1 : 0)
        return rank(a.kind) - rank(b.kind) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)
      })
    const nextByPlan: Array<{ plan: ReviewPlan; sprint: ReviewSprint }> = []
    let nextDate: string | null = null
    for (const plan of activePlans) {
      const sprint = (plan.sprints ?? [])
        .filter((entry) => entry.date > todayKey && entry.items.length > 0)
        .sort((a, b) => a.date.localeCompare(b.date))[0]
      if (!sprint) continue
      nextByPlan.push({ plan, sprint })
      if (!nextDate || sprint.date < nextDate) nextDate = sprint.date
    }
    if (!nextDate) return null
    const entries = nextByPlan.filter((entry) => entry.sprint.date === nextDate)
    const tierRank = (tier: PlanItem['tier']): number => (tier === 'focus' ? 0 : (tier === 'core' ? 1 : 2))
    const items = entries
      .flatMap((entry) => entry.sprint.items.map((item) => ({ plan: entry.plan, item })))
      .sort((a, b) => tierRank(a.item.tier) - tierRank(b.item.tier))
    return {
      date: nextDate,
      daysUntil: diffDaysKey(todayKey, nextDate),
      planCount: entries.length,
      itemCount: items.length,
      questionCount: items.reduce((sum, entry) => sum + Math.max(1, entry.item.questions.length), 0),
      totalMinutes: items.reduce((sum, entry) => sum + entry.item.estMinutes, 0),
      items: items.slice(0, 6).map(({ plan, item }) => ({
        id: item.id,
        planId: plan.id,
        planTitle: plan.title,
        planKind: plan.kind,
        subject: plan.subject,
        topicName: item.topicName,
        taskKind: item.taskKind,
        tier: item.tier,
        estMinutes: item.estMinutes,
        questionCount: Math.max(1, item.questions.length),
      })),
    }
  }

  const todayPayload = (role: 'parent' | 'student', now: Date): JsonRecord => {
    const prefs = deps.store.getPreferences()
    const plans = finalizePlans(now)
    const attempts = deps.store.listReviewAttempts()
    const resolved = resolveTodayPlan(plans, attempts, prefs, now)
    const publicItems = resolved.items.map((item) => ({
      ...item,
      questions: item.questions.map((question) => role === 'parent' ? { ...question } : publicQuestion(question)),
      ...(role === 'parent' ? {} : { reasonCodes: [] }),
    }))
    return {
      ...resolved,
      items: publicItems,
      nextSprint: nextSprintPayload(plans, prefs, localDateKey(now)),
      generatingPlans: plans
        .filter((plan) => plan.status === 'generating')
        .map((plan) => {
          const info = planRunInfo(plan)
          return { planId: plan.id, title: plan.title, aiStatus: info.aiStatus, pendingAiRunId: info.pendingAiRunId }
        }),
      activePlanCount: plans.filter((plan) => plan.status === 'active' || plan.status === 'generating').length,
      progressCount: activeProgresses().length,
      materialCount: deps.store.listReviewMaterials().length,
      role,
    }
  }

  const reviewToday = async (url: URL): Promise<JsonRecord> => {
    const now = new Date()
    return todayPayload(requestRole(url), now)
  }

  const locateTodayItem = (itemId: string, now: Date): { plan: ReviewPlan; item: PlanItem; date: string } => {
    const todayKey = localDateKey(now)
    for (const plan of deps.store.listReviewPlans()) {
      for (const sprint of plan.sprints ?? []) {
        const item = sprint.items.find((entry) => entry.id === itemId)
        if (!item) continue
        if (sprint.date !== todayKey) invalid('只能完成今天的题。')
        return { plan, item, date: sprint.date }
      }
    }
    invalid(`Review task "${itemId}" was not found.`)
  }

  const normalizeAnswerText = (value: string): string => value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[。．.!！,，;；：:]+$/g, '')

  const deterministicVerdict = (question: QuestionRef, studentAnswer: string): 'correct' | 'wrong' | null => {
    if (question.answer === null || question.answer === undefined || !String(question.answer).trim()) return null
    const submitted = normalizeAnswerText(studentAnswer)
    if (!submitted) return 'wrong'
    const accepted = [String(question.answer), ...(question.accept ?? [])].map((entry) => normalizeAnswerText(String(entry))).filter(Boolean)
    if (accepted.includes(submitted)) return 'correct'
    if (question.choices && question.choices.length > 0) {
      for (const candidate of [String(question.answer), ...(question.accept ?? [])]) {
        const matchedChoice = question.choices.find((choice) => normalizeAnswerText(choice.key) === normalizeAnswerText(candidate) || normalizeAnswerText(choice.text) === normalizeAnswerText(candidate))
        if (matchedChoice && (submitted === normalizeAnswerText(matchedChoice.key) || submitted === normalizeAnswerText(matchedChoice.text))) return 'correct'
      }
      const submittedChoice = question.choices.find((choice) => normalizeAnswerText(choice.key) === submitted || normalizeAnswerText(choice.text) === submitted)
      if (submittedChoice) return 'wrong'
    }
    return 'wrong'
  }

  const taskAttempts = (planId: string, itemId: string): ReviewAttempt[] =>
    deps.store.listReviewAttempts(planId).filter((attempt) => attempt.planItemId === itemId)

  const publicItem = (item: PlanItem, role: 'parent' | 'student'): JsonRecord => ({
    ...item,
    questions: item.questions.map((question) => role === 'parent' ? { ...question } : publicQuestion(question)),
    ...(role === 'parent' ? {} : { reasonCodes: [] }),
  })

  const answerTask = async (
    itemId: string,
    input: JsonRecord,
    role: 'parent' | 'student',
    now: Date,
  ): Promise<JsonRecord> => {
    const { plan, item } = locateTodayItem(itemId, now)
    const questionIndex = input.questionIndex === undefined ? 0 : Number(input.questionIndex)
    if (!Number.isInteger(questionIndex) || questionIndex < 0 || questionIndex >= item.questions.length) {
      invalid('questionIndex is out of range.')
    }
    const question = item.questions[questionIndex]!
    const studentAnswer = typeof input.answer === 'string' ? input.answer.trim() : (typeof input.studentAnswer === 'string' ? input.studentAnswer.trim() : '')
    const verdictRaw = typeof input.verdict === 'string' ? input.verdict : (typeof input.result === 'string' ? input.result : '')
    const verdictInput = verdictRaw === 'correct' || verdictRaw === 'partial' || verdictRaw === 'wrong' ? verdictRaw : null
    if (verdictRaw && !verdictInput) invalid('verdict must be correct, partial, or wrong.')
    if (!verdictInput && !studentAnswer) invalid('answer is required.')
    if (studentAnswer.length > 4000) invalid('answer is too long.')
    const key = questionRefKey(question)
    const existing = taskAttempts(plan.id, item.id).find((attempt) => attempt.questionKey === key)
    const allOverrides = deps.store.listTopicOverrides()
    const buildResponse = (attempt: ReviewAttempt, opts: { idempotent: boolean; gradedBy: string; reason: string; collectedMistakeId?: string | null; wrongCollected: boolean; updatedPlan: ReviewPlan; updatedItem: PlanItem }): JsonRecord => {
      const attempts = deps.store.listReviewAttempts(opts.updatedPlan.id)
      const topicState = deriveTopicState(opts.updatedItem.topicId, attempts, allOverrides)
      const badgeCount = resolveTodayPlan(deps.store.listReviewPlans(), deps.store.listReviewAttempts(), deps.store.getPreferences(), now).badgeCount
      return {
        attempt,
        result: attempt.result,
        gradedBy: opts.gradedBy,
        reason: opts.reason,
        idempotent: opts.idempotent,
        answer: question.answer,
        solution: question.solution,
        answerSource: question.refKind === 'material'
          ? '答案来自上传材料，请核对'
          : (question.refKind === 'mistake' ? '答案来自错题本' : '答案来自课标题库'),
        planItem: publicItem(opts.updatedItem, role),
        item: publicItem(opts.updatedItem, role),
        topicId: opts.updatedItem.topicId,
        topicState,
        mistakeId: opts.collectedMistakeId ?? question.mistakeId ?? null,
        wrongCollected: opts.wrongCollected,
        badgeCount,
        planRevision: opts.updatedPlan.revision,
      }
    }

    if (existing) {
      return buildResponse(existing, {
        idempotent: true,
        gradedBy: 'existing',
        reason: '这道题已经判定过，保留第一次结果。',
        wrongCollected: false,
        updatedPlan: plan,
        updatedItem: item,
      })
    }

    let result: 'correct' | 'partial' | 'wrong'
    let gradedBy: 'parent' | 'deterministic' | 'ai'
    let reason = ''
    if (verdictInput) {
      result = verdictInput
      gradedBy = input.gradedBy === 'ai' ? 'ai' : 'parent'
      reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 200) : ''
    } else {
      const deterministic = deterministicVerdict(question, studentAnswer)
      if (deterministic) {
        result = deterministic
        gradedBy = 'deterministic'
        reason = deterministic === 'correct' ? '答对了。' : '再检查一下，参考答案在这里。'
      } else {
        const llm = deps.getLlm?.()
        if (!llm || typeof llm.stream !== 'function' || typeof llm.listProviders !== 'function') {
          throw kidpilotError(KIDPILOT_LLM_UNAVAILABLE, '这道题需要 AI 或家长判定，请让家长点「对 / 差一点 / 错」。')
        }
        const graded = await gradeAnswer(
          llm,
          {
            stem: question.stem,
            studentAnswer,
            ...(question.answer ? { referenceAnswer: question.answer } : {}),
          },
          { timeoutMs: deps.config.llmTimeoutMs, ...(await oneShotModelOptions()) },
        )
        result = graded.verdict === 'correct' ? 'correct' : (graded.verdict === 'partial' ? 'partial' : 'wrong')
        gradedBy = 'ai'
        reason = graded.reason
      }
    }

    const ts = now.toISOString()
    let practiceId: string | null = null
    let collectedMistakeId: string | null = null
    let wrongCollected = false
    if (question.refKind === 'mistake' && question.mistakeId) {
      if (deps.store.getMistake(question.mistakeId)) {
        const practice = recordPractice(deps.store, deps.config, {
          mistakeId: question.mistakeId,
          source: 'manual',
          result: result === 'correct' ? 'correct' : 'wrong',
          gradingSource: gradedBy === 'ai' ? 'llm_inferred' : undefined,
          note: result === 'partial'
            ? `阶段复习 · ${plan.title}（部分正确，按做错记录）`
            : `阶段复习 · ${plan.title}`,
        }, now)
        practiceId = practice.practiceId
      }
    } else if (result !== 'correct') {
      const canonicalTopicIds = [...new Set([item.topicId, ...(question.knowledgePointIds ?? [])].filter(isCanonicalId))]
      const customPoints = isCanonicalId(item.topicId) ? [] : [item.topicName]
      try {
        const created = upsertMistake(deps.store, deps.config, {
          stem: question.stem,
          answer: question.answer,
          solution: question.solution,
          wrongAnswer: studentAnswer || null,
          mistakeTypes: ['concept'],
          subject: plan.subject,
          gradeTerm: plan.gradeTerm,
          difficulty: 3,
          topicTags: [item.topicName],
          canonicalTopicIds,
          customKnowledgePoints: customPoints,
          prerequisiteIds: [],
          mergeIfDuplicate: true,
          source: '阶段复习',
          origin: {
            kind: 'stage-review',
            planId: plan.id,
            planItemId: item.id,
            ...(question.materialId ? { materialId: question.materialId } : {}),
          },
        }, now)
        collectedMistakeId = created.mistakeId
        wrongCollected = true
      } catch {
        wrongCollected = false
      }
    }
    const attempt: ReviewAttempt = {
      id: `ra_${randomUUID()}`,
      planId: plan.id,
      planItemId: item.id,
      topicId: item.topicId,
      questionKey: key,
      refKind: question.refKind,
      ...(question.questionId ? { questionId: question.questionId } : {}),
      ...(question.materialId ? { materialId: question.materialId } : {}),
      ...(question.materialQuestionId ? { materialQuestionId: question.materialQuestionId } : {}),
      ...(question.mistakeId ? { mistakeId: question.mistakeId } : {}),
      result,
      wrongAnswer: result === 'correct' ? null : (studentAnswer || null),
      source: question.refKind,
      ...(practiceId ? { practiceId } : {}),
      ts,
    }
    deps.store.addReviewAttempt(attempt)

    // Update the plan item from all recorded question attempts.
    const attemptsForItem = taskAttempts(plan.id, item.id)
    const answeredKeys = new Set(attemptsForItem.map((entry) => entry.questionKey).filter(Boolean))
    const allAnswered = item.questions.every((entry) => answeredKeys.has(questionRefKey(entry)))
    const latestResult = attemptsForItem[attemptsForItem.length - 1]?.result ?? result
    const hasWrong = attemptsForItem.some((entry) => entry.result === 'wrong')
    const hasPartial = attemptsForItem.some((entry) => entry.result === 'partial')
    const aggregate: PlanItem['result'] = allAnswered
      ? (item.questions.every((entry) => taskAttempts(plan.id, item.id).find((a) => a.questionKey === questionRefKey(entry))?.result === 'correct')
        ? 'correct'
        : (hasWrong ? 'wrong' : (hasPartial ? 'partial' : latestResult)))
      : (hasWrong ? 'wrong' : (hasPartial ? 'partial' : 'correct'))
    const updatedItem: PlanItem = {
      ...item,
      state: allAnswered ? 'done' : 'pending',
      result: allAnswered ? aggregate : item.result,
      attemptId: attempt.id,
    }
    const nowIso = now.toISOString()
    const nextSprints = plan.sprints.map((sprint) => ({
      ...sprint,
      items: sprint.items.map((entry) => entry.id === item.id ? updatedItem : entry),
    }))
    let updatedPlan = deps.store.saveReviewPlan({
      ...plan,
      sprints: nextSprints,
      revision: plan.revision + 1,
      updatedAt: nowIso,
    })
    // Complete the plan if every sprint is settled and the last sprint date has passed.
    const todayKey = localDateKey(now)
    if (
      updatedPlan.status === 'active'
      && updatedPlan.sprints.length > 0
      && updatedPlan.sprints.every((sprint) => sprint.date <= todayKey && sprint.items.every((entry) => entry.state !== 'pending'))
    ) {
      updatedPlan = deps.store.saveReviewPlan({ ...updatedPlan, status: 'completed', updatedAt: nowIso })
    }
    return buildResponse(attempt, {
      idempotent: false,
      gradedBy,
      reason,
      collectedMistakeId,
      wrongCollected,
      updatedPlan,
      updatedItem,
    })
  }

  const skipTask = (itemId: string, now: Date): JsonRecord => {
    const { plan, item } = locateTodayItem(itemId, now)
    if (item.state !== 'pending') invalid('这组题已经完成或跳过。')
    const updatedItem: PlanItem = { ...item, state: 'skipped', skippedOnce: true }
    const next = deps.store.saveReviewPlan({
      ...plan,
      sprints: plan.sprints.map((sprint) => ({
        ...sprint,
        items: sprint.items.map((entry) => entry.id === item.id ? updatedItem : entry),
      })),
      revision: plan.revision + 1,
      updatedAt: now.toISOString(),
    })
    return {
      plan: planView(next, 'parent', now),
      item: publicItem(updatedItem, 'parent'),
      today: todayPayload('parent', now),
    }
  }

  const alternateTask = (itemId: string, now: Date): JsonRecord => {
    const { plan, item } = locateTodayItem(itemId, now)
    if (item.state !== 'pending') invalid('这组题已经完成或跳过，不能换一道。')
    const usedKeys = new Set<string>()
    for (const sprint of plan.sprints) {
      for (const entry of sprint.items) {
        for (const question of entry.questions) usedKeys.add(questionRefKey(question))
      }
    }
    const backups: QuestionRef[] = []
    for (const material of plan.context.materials) {
      for (const question of material.questions) {
        if ((question.knowledgePointIds ?? []).includes(item.topicId)) backups.push(question)
      }
    }
    for (const bank of plan.context.bankQuestions) {
      if (bank.refKind === 'bank' && (bank.knowledgePointIds ?? []).includes(item.topicId)) backups.push(bank)
    }
    const currentKeys = new Set(item.questions.map((question) => questionRefKey(question)))
    const candidates = backups
      // Repetition plans reuse questions across days, so prefer a question not
      // used anywhere yet but still allow swapping to another known question.
      .filter((question) => !currentKeys.has(questionRefKey(question)))
      .sort((a, b) => {
        const seenDelta = Number(usedKeys.has(questionRefKey(a))) - Number(usedKeys.has(questionRefKey(b)))
        if (seenDelta !== 0) return seenDelta
        const priority = (ref: QuestionRef) => ref.refKind === 'material' ? (ref.required ? 0 : 10) : 30
        return priority(a) - priority(b)
      })
    if (candidates.length === 0) {
      return {
        swapped: false,
        available: false,
        plan: planView(plan, 'parent', now),
        item: publicItem(item, 'parent'),
      }
    }
    const replacement = candidates[0]!
    const updatedItem: PlanItem = {
      ...item,
      questions: [{ ...replacement }],
      state: 'pending',
      result: null,
      attemptId: undefined,
      skippedOnce: undefined,
    }
    const next = deps.store.saveReviewPlan({
      ...plan,
      sprints: plan.sprints.map((sprint) => ({
        ...sprint,
        items: sprint.items.map((entry) => entry.id === item.id ? updatedItem : entry),
      })),
      revision: plan.revision + 1,
      updatedAt: now.toISOString(),
    })
    return {
      swapped: true,
      available: true,
      plan: planView(next, 'parent', now),
      item: publicItem(updatedItem, 'parent'),
    }
  }

  const requireReviewPlan = (id: string): ReviewPlan => {
    const plan = deps.store.getReviewPlan(id)
    if (!plan) throw kidpilotError(KIDPILOT_REVIEW_PLAN_NOT_FOUND, `Review plan "${id}" was not found.`)
    return plan
  }

  const syncPlanContext = (plan: ReviewPlan, requestedMaterialIds: string[] | undefined, now: Date): ReviewPlan => {
    const materialIds = requestedMaterialIds ?? plan.context.materials.map((material) => material.materialId)
    const topics: PlanContextTopic[] = plan.context.topics.map((topic) => ({ ...topic }))
    let nextOrder = topics.reduce((max, topic) => Math.max(max, topic.order), -1) + 1
    const pointToTopic = new Map<string, string>()
    const resolvePoint = (point: { name: string; canonicalId?: string }): string => {
      const key = `${point.canonicalId ?? ''}|${point.name}`
      const known = pointToTopic.get(key)
      if (known) return known
      const existing = topics.find((topic) => (point.canonicalId && topic.id === point.canonicalId) || topic.name === point.name)
      if (existing) {
        pointToTopic.set(key, existing.id)
        return existing.id
      }
      const id = point.canonicalId && isCanonicalId(point.canonicalId) ? point.canonicalId : `custom:${point.name}`
      if (!topics.some((topic) => topic.id === id)) {
        topics.push({ id, name: point.name, order: nextOrder })
        nextOrder += 1
      }
      pointToTopic.set(key, id)
      return id
    }
    const materials: PlanContext['materials'] = []
    for (const materialId of materialIds) {
      const material = deps.store.getReviewMaterial(materialId)
      if (!material) continue // deleted materials drop out on explicit sync
      if (!material.parsed || material.parsed.version < 1 || material.parsed.status !== 'parsed') continue
      const points = [...(material.parsed.knowledgePoints ?? []), ...(material.parsed.questions ?? []).flatMap((question) => question.knowledgePoints)]
      for (const point of points) resolvePoint(point)
      materials.push(buildMaterialSnapshot(material, resolvePoint))
    }
    // Refresh the complete candidate mistake list for context topics (no per-topic cap).
    const mistakes: PlanContextMistake[] = []
    for (const mistake of deps.store.listMistakes()) {
      let topicId: string | null = null
      for (const id of mistake.canonicalTopicIds ?? []) {
        if (topics.some((topic) => topic.id === id)) { topicId = id; break }
      }
      if (!topicId) {
        const names = new Set([...(mistake.topicTags ?? []), ...(mistake.customKnowledgePoints ?? [])])
        topicId = topics.find((topic) => names.has(topic.name))?.id ?? null
      }
      if (!topicId) continue
      mistakes.push({
        mistakeId: mistake.id,
        shortId: mistake.shortId,
        topicId,
        stem: mistake.stem,
        wrongAnswer: mistake.wrongAnswer,
        answer: mistake.answer,
        solution: mistake.solution,
        knowledgePointNames: [topics.find((topic) => topic.id === topicId)?.name ?? topicId],
      })
    }
    return deps.store.saveReviewPlan({
      ...plan,
      context: { ...plan.context, materials, topics, mistakes, syncedAt: now.toISOString() },
      revision: plan.revision + 1,
      updatedAt: now.toISOString(),
    })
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
          const questionCount = Array.isArray(input.questions) ? input.questions.length : 0
          if (questionCount > 0) {
            const now = new Date()
            deps.store.addReviewActivity({
              id: `ract_${randomUUID()}`,
              kind: 'print',
              ts: now.toISOString(),
              date: localDateKey(now),
              role: requestRole(url),
              questionCount,
            })
          }
          ok({ run }, 201)
          return
        }
        if (method === 'POST' && suffix === '/ai/variant/runs') {
          const run = await requireAi().runtime.createRun('variant', input)
          ok({ run }, 201)
          return
        }
        if (method === 'POST' && suffix === '/ai/topics/runs') {
          const run = await requireAi().runtime.createRun('topics', input)
          ok({ run }, 201)
          return
        }
        if (method === 'POST' && suffix === '/ai/topic-explain/runs') {
          const run = await requireAi().runtime.createRun('topic-explain', input)
          ok({ run }, 201)
          return
        }
        if (method === 'POST' && suffix === '/ai/mastery/runs') {
          const run = await requireAi().runtime.createRun('mastery', input)
          ok({ run }, 201)
          return
        }
        if (method === 'POST' && suffix === '/ai/solution/runs') {
          const run = await requireAi().runtime.createRun('solution', input)
          ok({ run }, 201)
          return
        }
        if (method === 'POST' && suffix === '/ai/tutor/runs') {
          if (input.restart !== undefined && typeof input.restart !== 'boolean') {
            throw kidpilotError(KIDPILOT_INVALID_INPUT, 'restart must be a boolean when provided.')
          }
          const item = requireMistake(deps.store, input.mistakeId)
          const { runtime } = requireAi()
          const activeRuns = runtime.listRunViews('tutor', 100).items
            .filter((entry) => !isTerminalRunStatus(entry.status) && entry.input.mistakeId === item.id)
          if (input.restart !== true && activeRuns.length > 0) {
            const existing = activeRuns[0]!
            const sessionId = typeof existing.input.sessionId === 'string' ? existing.input.sessionId : ''
            ok({ run: existing, tutorSessionId: sessionId, questionKey: 'mistake', reused: true })
            return
          }
          for (const oldRun of activeRuns) {
            await runtime.completeConversationRun(oldRun.id)
          }
          const run = await runtime.createConversationRun('tutor', { mistakeId: item.id })
          const tutorSessionId = typeof run.input.sessionId === 'string' ? run.input.sessionId : ''
          ok({ run, tutorSessionId, questionKey: 'mistake', reused: false }, 201)
          return
        }
        const tutorTurnsMatch = /^\/ai\/tutor\/runs\/([^/]+)\/turns$/.exec(suffix)
        if (tutorTurnsMatch && method === 'POST') {
          const runId = decodeId(tutorTurnsMatch[1])
          if (!runId) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid AI run id.')
          const { runtime } = requireAi()
          const run = runtime.getRunView(runId)
          if (run.feature !== 'tutor' || run.mode !== 'conversation') {
            throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Only tutor conversation runs accept tutoring turns.')
          }
          const action = input.action === undefined ? 'message' : input.action
          if (action === 'reveal' && run.status === 'waiting_user') {
            const payload = runtime.getConversationPayload(runId)
            if (payload.phase === 'reveal') {
              ok({ run, turnToken: null, skipped: true })
              return
            }
          }
          const { run: nextRun, turnToken } = await runtime.sendConversationTurn(runId, {
            action,
            ...(input.text !== undefined ? { text: input.text } : {}),
          })
          ok({ run: nextRun, turnToken }, 202)
          return
        }
        const tutorCompleteMatch = /^\/ai\/tutor\/runs\/([^/]+)\/complete$/.exec(suffix)
        if (tutorCompleteMatch && method === 'POST') {
          const runId = decodeId(tutorCompleteMatch[1])
          if (!runId) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid AI run id.')
          ok({ run: await requireAi().runtime.completeConversationRun(runId) })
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
            ...(run.mode === 'conversation' ? { conversation: runtime.getConversationPayload(runId) } : {}),
          })
          return
        }
        const runInterruptMatch = /^\/ai\/runs\/([^/]+)\/interrupt$/.exec(suffix)
        if (runInterruptMatch && method === 'POST') {
          const runId = decodeId(runInterruptMatch[1])
          if (!runId) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid AI run id.')
          ok({ run: await requireAi().runtime.interruptConversationTurn(runId) })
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
      if (method === 'GET' && suffix === '/curriculum/study-outline') {
        const subject = (queryString(url, 'subject') ?? '').trim()
        const gradeRaw = (queryString(url, 'grade') ?? '').trim()
        const termRaw = (queryString(url, 'term') ?? '').trim()
        const textbookId = (queryString(url, 'textbookId') ?? '').trim()
        if (!subject) invalid('subject is required.')
        const args: JsonRecord = { subject, response_format: 'json' }
        if (gradeRaw) args.grade = /^\d+$/.test(gradeRaw) ? Number(gradeRaw) : gradeRaw
        if (termRaw) {
          const term = Number(termRaw)
          if (term !== 1 && term !== 2) invalid('term must be 1 or 2.')
          args.term = term
        }
        if (textbookId) args.textbook_id = textbookId
        const value = await executeCurriculumTool('get_study_outline', args)
        const parsed = readCurriculumToolJson(value)
        if (!isRecord(parsed)) throw kidpilotError(KIDPILOT_CURRICULUM_FAILED, '课程数据服务返回的学习大纲格式不正确。')
        ok({
          ...parsed,
          books: Array.isArray(parsed.books) ? parsed.books : [],
          filters: isRecord(parsed.filters) ? parsed.filters : {},
          summary: isRecord(parsed.summary) ? parsed.summary : {},
        })
        return
      }
      if (method === 'GET' && suffix === '/curriculum/textbook-source') {
        const textbookId = (queryString(url, 'textbookId') ?? '').trim()
        const chapterId = (queryString(url, 'chapterId') ?? '').trim()
        if (!textbookId) invalid('textbookId is required.')
        const args: JsonRecord = { textbook_id: textbookId, response_format: 'json' }
        if (chapterId) args.chapter_id = chapterId
        const value = await executeCurriculumTool('get_textbook_source', args)
        const parsed = readCurriculumToolJson(value)
        if (!isRecord(parsed)) throw kidpilotError(KIDPILOT_CURRICULUM_FAILED, '课程数据服务返回的本地教材状态格式不正确。')
        ok(parsed)
        return
      }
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
        const mistakeId = typeof result.mistakeId === 'string' ? result.mistakeId : ''
        if (mistakeId) mistakeTopicLinker.schedule(mistakeId)
        return
      }
      if (method === 'GET' && suffix === '/mistakes') {
        ok(listMistakes(url, deps.store.getPreferences()))
        return
      }
      {
        const statusMatch = /^\/mistakes\/([^/]+)\/topic-link$/.exec(suffix)
        if (method === 'GET' && statusMatch) {
          const id = decodeId(statusMatch[1])
          if (!id) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid mistake id.')
          const item = requireMistake(deps.store, id)
          const snapshot = mistakeTopicLinker.statusOf(item.id)
          if (snapshot.status === 'unknown' && (item.canonicalTopicIds ?? []).length > 0) {
            ok({ status: 'linked', topicIds: (item.canonicalTopicIds ?? []).slice(), confidence: 1 })
            return
          }
          ok(snapshot)
          return
        }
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
            if ((updated.canonicalTopicIds ?? []).length === 0 && (
              'stem' in patch || 'subject' in patch || 'gradeTerm' in patch
            )) {
              mistakeTopicLinker.schedule(updated.id)
            }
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

      /* --------------------------- Stage review: progress --------------------- */
      if (method === 'GET' && suffix === '/review/progress') {
        const now = new Date()
        const items = deps.store.listTermProgresses().map((progress) => progressPayload(progress, now))
        ok({ items, progresses: items, total: items.length })
        return
      }
      if (method === 'POST' && suffix === '/review/progress') {
        const now = new Date()
        const id = typeof input.id === 'string' ? input.id.trim() : ''
        const existing = id ? deps.store.getTermProgress(id) : undefined
        if (id && !existing) throw kidpilotError(KIDPILOT_REVIEW_PROGRESS_NOT_FOUND, `Term progress "${id}" was not found.`)
        const progress = normalizeProgressInput(input, existing, now)
        if (progress.status === 'active') {
          for (const other of deps.store.listTermProgresses()) {
            if (other.id !== progress.id && other.subject === progress.subject && other.status === 'active') {
              deps.store.saveTermProgress({ ...other, status: 'archived', updatedAt: now.toISOString() })
            }
          }
        }
        const saved = deps.store.saveTermProgress(progress)
        const payload = progressPayload(saved, now)
        ok({ ...payload, progress: payload }, existing ? 200 : 201)
        return
      }
      {
        const progressMatch = /^\/review\/progress\/([^/]+)(?:\/(archive))?$/.exec(suffix)
        if (progressMatch) {
          const id = decodeId(progressMatch[1])
          if (!id) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid progress id.')
          const existing = deps.store.getTermProgress(id)
          if (!existing) throw kidpilotError(KIDPILOT_REVIEW_PROGRESS_NOT_FOUND, `Term progress "${id}" was not found.`)
          const now = new Date()
          if (progressMatch[2] === 'archive' && method === 'POST') {
            const saved = deps.store.saveTermProgress({ ...existing, status: 'archived', updatedAt: now.toISOString() })
            const payload = progressPayload(saved, now)
            ok({ ...payload, progress: payload })
            return
          }
          if (progressMatch[2] === undefined && method === 'GET') {
            ok({ ...progressPayload(existing, now), progress: progressPayload(existing, now) })
            return
          }
          if (progressMatch[2] === undefined && method === 'PATCH') {
            const merged = isRecord(input.dates) ? { ...input, dates: { ...existing.dates, ...input.dates } } : input
            const progress = normalizeProgressInput(merged, existing, now)
            if (progress.status === 'active') {
              for (const other of deps.store.listTermProgresses()) {
                if (other.id !== progress.id && other.subject === progress.subject && other.status === 'active') {
                  deps.store.saveTermProgress({ ...other, status: 'archived', updatedAt: now.toISOString() })
                }
              }
            }
            const saved = deps.store.saveTermProgress(progress)
            const payload = progressPayload(saved, now)
            ok({ ...payload, progress: payload })
            return
          }
          if (progressMatch[2] === undefined && method === 'DELETE') {
            const deleted = deps.store.deleteTermProgress(id)
            ok({ deleted, id })
            return
          }
        }
      }

      /* ---------------------------- Stage review: plans ----------------------- */
      if (method === 'GET' && suffix === '/review/plans') {
        const now = new Date()
        const role = requestRole(url)
        const plans = finalizePlans(now)
          .slice()
          .sort((a, b) => {
            const rank = (plan: ReviewPlan) => plan.status === 'active' ? 0 : (plan.status === 'generating' ? 1 : 2)
            return rank(a) - rank(b) || b.updatedAt.localeCompare(a.updatedAt)
          })
        const items = plans.map((plan) => planView(plan, role, now))
        ok({
          items,
          plans: items,
          total: items.length,
          activeCount: plans.filter((plan) => plan.status === 'active' || plan.status === 'generating').length,
          date: localDateKey(now),
        })
        return
      }
      if (method === 'POST' && suffix === '/review/plans') {
        const result = await createReviewPlan(input)
        const plan = result.plan as JsonRecord | undefined
        ok({ ...result, planId: typeof plan?.id === 'string' ? plan.id : null }, 201)
        return
      }
      {
        const replanMatch = /^\/review\/plans\/([^/]+)\/(replan|pause|resume|archive|sync-context)$/.exec(suffix)
        if (replanMatch && method === 'POST') {
          const id = decodeId(replanMatch[1])
          if (!id) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid plan id.')
          const action = replanMatch[2]
          let plan = requireReviewPlan(id)
          const now = new Date()
          const todayKey = localDateKey(now)
          if (action === 'pause' || action === 'resume') {
            if (plan.status === 'archived') invalid('已归档的计划不能暂停或恢复。')
            const saved = deps.store.saveReviewPlan({ ...plan, paused: action === 'pause', updatedAt: now.toISOString() })
            ok({ plan: planView(saved, 'parent', now) })
            return
          }
          if (action === 'archive') {
            const saved = deps.store.saveReviewPlan({ ...plan, status: 'archived', paused: false, replanRunId: null, updatedAt: now.toISOString() })
            ok({ plan: planView(saved, 'parent', now) })
            return
          }
          if (action === 'sync-context') {
            const materialIds = input.materialIds === undefined ? undefined : (() => {
              if (!Array.isArray(input.materialIds)) invalid('materialIds must be an array.')
              return input.materialIds.map((entry) => {
                if (typeof entry !== 'string' || !entry.trim()) invalid('materialIds entries must be strings.')
                return entry.trim()
              })
            })()
            let updated = syncPlanContext(plan, materialIds, now)
            if (input.replan === true && updated.status === 'active' && todayKey < updated.endDate) {
              updated = ruleReplan(updated, now)
            }
            ok({ plan: planView(updated, 'parent', now) })
            return
          }
          // replan
          if (plan.status !== 'active') invalid('只有进行中的计划可以重排剩余。')
          if (todayKey >= plan.endDate) invalid('没有可重排的剩余天数。')
          const effectiveReplans = plan.replanDate === todayKey ? plan.replanCount : 0
          if (effectiveReplans >= REVIEW_PLAN_MAX_REPLANS) invalid(`今天手动重排已满 ${REVIEW_PLAN_MAX_REPLANS} 次。`)
          const wantsAi = input.mode !== 'rule' && Boolean(deps.ai)
          if (wantsAi && deps.ai) {
            try {
              const run = await deps.ai.runtime.createRun('review-plan', { planId: plan.id, mode: 'replan' }, {
                onCreated: (runId) => {
                  plan = deps.store.saveReviewPlan({ ...plan, replanRunId: runId, updatedAt: new Date().toISOString() })
                },
              })
              ok({ plan: planView(plan, 'parent', now), aiStatus: 'running', pendingAiRunId: run.id, runId: run.id })
              return
            } catch (error) {
              const message = error instanceof Error && error.message ? error.message : ''
              const next = ruleReplan(plan, now)
              ok({
                plan: planView(next, 'parent', now),
                aiStatus: 'failed',
                pendingAiRunId: null,
                source: 'rule',
                ...(message ? { fallbackReason: message } : {}),
              })
              return
            }
          }
          const next = ruleReplan(plan, now)
          ok({ plan: planView(next, 'parent', now), aiStatus: 'none', pendingAiRunId: null, source: 'rule' })
          return
        }
      }
      {
        const planMatch = /^\/review\/plans\/([^/]+)$/.exec(suffix)
        if (planMatch) {
          const id = decodeId(planMatch[1])
          if (!id) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid plan id.')
          const role = requestRole(url)
          const now = new Date()
          if (method === 'GET') {
            finalizePlans(now)
            const plan = requireReviewPlan(id)
            ok({ plan: planView(plan, role, now) })
            return
          }
          if (method === 'DELETE') {
            requireReviewPlan(id)
            const deleted = deps.store.deleteReviewPlan(id)
            ok({ deleted, id })
            return
          }
          if (method === 'PATCH') {
            let plan = requireReviewPlan(id)
            if (plan.status === 'archived') invalid('已归档的计划是只读的。')
            const nowIso = now.toISOString()
            let materialChanged = false
            let requestedMaterialIds: string[] | undefined
            if (input.materialIds !== undefined || input.materials !== undefined) {
              const ids: string[] = []
              const collect = (value: unknown): void => {
                if (value === undefined) return
                if (!Array.isArray(value)) invalid('materialIds must be an array.')
                for (const entry of value) {
                  const materialId = typeof entry === 'string' ? entry.trim() : (isRecord(entry) && typeof entry.materialId === 'string' ? entry.materialId.trim() : '')
                  if (!materialId) invalid('materialIds entries must be material IDs.')
                  if (!ids.includes(materialId)) ids.push(materialId)
                }
              }
              collect(input.materialIds)
              collect(input.materials)
              requestedMaterialIds = ids
              materialChanged = true
            }
            if (materialChanged) plan = syncPlanContext(plan, requestedMaterialIds, now)
            const patch: Partial<ReviewPlan> = {}
            if (input.title !== undefined) {
              if (typeof input.title !== 'string' || !input.title.trim() || input.title.trim().length > 80) invalid('title must be 1–80 characters.')
              patch.title = input.title.trim()
            }
            if (input.startDate !== undefined) patch.startDate = requireDateKey(input.startDate, 'startDate')
            if (input.endDate !== undefined) patch.endDate = requireDateKey(input.endDate, 'endDate')
            if (input.dailyMinutes !== undefined) {
              const value = Number(input.dailyMinutes)
              if (!Number.isInteger(value) || value < REVIEW_PLAN_MINUTES_MIN || value > REVIEW_PLAN_MINUTES_MAX) {
                invalid(`dailyMinutes must be an integer from ${REVIEW_PLAN_MINUTES_MIN} to ${REVIEW_PLAN_MINUTES_MAX}.`)
              }
              patch.dailyMinutes = value
            }
            if (input.dailyTasks !== undefined) {
              const value = Number(input.dailyTasks)
              if (!Number.isInteger(value) || value < REVIEW_PLAN_SIZE_MIN || value > REVIEW_PLAN_SIZE_MAX) {
                invalid(`dailyTasks must be an integer from ${REVIEW_PLAN_SIZE_MIN} to ${REVIEW_PLAN_SIZE_MAX}.`)
              }
              patch.dailyTasks = value
            }
            if (input.skipWeekdays !== undefined) {
              if (!Array.isArray(input.skipWeekdays)) invalid('skipWeekdays must be an array.')
              const days: number[] = []
              for (const entry of input.skipWeekdays) {
                if (typeof entry !== 'number' || !Number.isInteger(entry) || entry < 0 || entry > 6) invalid('skipWeekdays values must be integers from 0 to 6.')
                if (!days.includes(entry)) days.push(entry)
              }
              patch.skipWeekdays = days.sort((a, b) => a - b)
            }
            if (input.range !== undefined) {
              if (!isRecord(input.range)) invalid('range must be an object.')
              const unitIds = Array.isArray(input.range.unitIds) ? input.range.unitIds.map(String) : plan.range.unitIds
              const topicIds = Array.isArray(input.range.topicIds) ? input.range.topicIds.map(String) : plan.range.topicIds
              patch.range = { unitIds, topicIds }
            }
            const nextDates = { startDate: patch.startDate ?? plan.startDate, endDate: patch.endDate ?? plan.endDate }
            if (!(nextDates.startDate <= nextDates.endDate)) invalid('startDate must not be later than endDate.')
            if (nextDates.endDate < localDateKey(now)) invalid('endDate must not be in the past.')
            if (diffDaysKey(nextDates.startDate, nextDates.endDate) >= REVIEW_PLAN_HORIZON_DAYS) {
              invalid(`计划最长支持 ${REVIEW_PLAN_HORIZON_DAYS} 天，请缩短日期范围。`)
            }
            const todayKey = localDateKey(now)
            let updated: ReviewPlan = {
              ...plan,
              ...patch,
              revision: plan.revision + 1,
              updatedAt: nowIso,
            }
            const scheduleEdited = materialChanged || ['startDate', 'endDate', 'dailyMinutes', 'dailyTasks', 'skipWeekdays', 'range']
              .some((key) => key in patch)
            const manualReplan = (input.replanRemaining === true || input.replanNow === true)
              && updated.status === 'active' && todayKey < updated.endDate
            const autoReplan = !manualReplan && scheduleEdited && input.replanRemaining !== false && updated.status === 'active'
            if (manualReplan) {
              // ruleReplan persists the candidate once; a failure leaves the old plan untouched.
              updated = ruleReplan(updated, now)
            } else if (autoReplan) {
              // Editing dates/budget/scope must never leave tomorrow-onward days
              // empty or over budget; reflow them without consuming manual quota.
              updated = ruleReplan(updated, now, { auto: true })
            } else if (Object.keys(patch).length > 0 || materialChanged) {
              updated = deps.store.saveReviewPlan(updated)
            }
            ok({ plan: planView(updated, 'parent', now) })
            return
          }
        }
      }

      /* ----------------------- Stage review: execution ------------------------ */
      if (method === 'GET' && suffix === '/review/activity') {
        const weeksRaw = Number(queryString(url, 'weeks') ?? '53')
        const weeks = Number.isFinite(weeksRaw) ? weeksRaw : 53
        ok(buildReviewActivityStats(
          deps.store.listReviewActivities(),
          deps.store.listReviewAttempts(),
          { now: new Date(), weeks },
        ))
        return
      }
      if (method === 'POST' && suffix === '/review/activity') {
        const kind = typeof input.kind === 'string' ? input.kind : ''
        const now = new Date()
        const nowIso = now.toISOString()
        const date = localDateKey(now)
        const role = requestRole(url)
        if (kind === 'login') {
          const existing = deps.store.listReviewActivities().find((entry) => entry.kind === 'login' && entry.date === date)
          if (existing) {
            ok({ recorded: false, activity: existing })
            return
          }
          const activity: ReviewActivity = { id: `ract_${randomUUID()}`, kind: 'login', ts: nowIso, date, role }
          ok({ recorded: true, activity: deps.store.addReviewActivity(activity) }, 201)
          return
        }
        if (kind === 'task_start') {
          const planItemId = typeof input.planItemId === 'string' ? input.planItemId.trim() : ''
          if (!planItemId || planItemId.length > 160) invalid('planItemId is required for task_start.')
          const existing = deps.store.listReviewActivities().find((entry) => entry.kind === 'task_start' && entry.date === date && entry.planItemId === planItemId)
          if (existing) {
            ok({ recorded: false, activity: existing })
            return
          }
          const planId = typeof input.planId === 'string' && input.planId.trim() ? input.planId.trim().slice(0, 160) : undefined
          const activity: ReviewActivity = {
            id: `ract_${randomUUID()}`,
            kind: 'task_start',
            ts: nowIso,
            date,
            role,
            planItemId,
            ...(planId ? { planId } : {}),
          }
          ok({ recorded: true, activity: deps.store.addReviewActivity(activity) }, 201)
          return
        }
        invalid('kind must be login or task_start.')
      }

      /* --------------------------- Stage review: today ------------------------ */
      if (method === 'GET' && suffix === '/review/today') {
        ok(await reviewToday(url))
        return
      }
      {
        const itemMatch = /^\/review\/items\/([^/]+)\/(answer|skip|alternate)$/.exec(suffix)
        if (itemMatch && method === 'POST') {
          const itemId = decodeId(itemMatch[1])
          if (!itemId) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid task id.')
          const now = new Date()
          const role = requestRole(url)
          if (itemMatch[2] === 'answer') ok(await answerTask(itemId, input, role, now))
          else if (itemMatch[2] === 'skip') ok(skipTask(itemId, now))
          else ok(alternateTask(itemId, now))
          return
        }
      }
      {
        const topicOverrideMatch = /^\/review\/topics\/([^/]+)\/override$/.exec(suffix)
        if (topicOverrideMatch && (method === 'POST' || method === 'DELETE')) {
          const topicId = decodeTopicId(topicOverrideMatch[1])
          if (!topicId) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid topic id.')
          const now = new Date()
          if (method === 'DELETE' || input.mastered === false) {
            const deleted = deps.store.deleteTopicOverride(topicId)
            ok({ topicId, overridden: false, deleted })
            return
          }
          const topicName = typeof input.topicName === 'string' ? input.topicName.trim().slice(0, 80) : undefined
          const override: TopicOverride = {
            topicId,
            ...(topicName ? { topicName } : {}),
            source: 'parent',
            createdAt: typeof input.createdAt === 'string' && input.createdAt ? input.createdAt : now.toISOString(),
          }
          const saved = deps.store.saveTopicOverride(override)
          const state = deriveTopicState(topicId, deps.store.listReviewAttempts(), deps.store.listTopicOverrides())
          ok({ topicId, overridden: true, override: saved, state })
          return
        }
      }

      /* ------------------------- Stage review: materials ---------------------- */
      if (method === 'GET' && suffix === '/review/materials') {
        const role = requestRole(url)
        const subject = queryString(url, 'subject')
        const kind = queryString(url, 'kind')
        const q = queryString(url, 'q')?.toLowerCase()
        const items = deps.store.listReviewMaterials()
          .filter((material) => !subject || material.subject === subject)
          .filter((material) => !kind || material.kind === kind)
          .filter((material) => {
            if (!q) return true
            const haystack = [material.title, material.text, material.parsed?.title ?? '', material.parsed?.summary ?? ''].join('\n').toLowerCase()
            return haystack.includes(q)
          })
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .map((material) => materialPayload(material, role))
        ok({ items, total: items.length })
        return
      }
      if (method === 'POST' && suffix === '/review/materials') {
        const now = new Date()
        let material = normalizeMaterialInput(input, undefined, now)
        if (!material.text.trim() && material.imageRefs.length === 0) invalid('材料需要文本或图片。')
        material = deps.store.saveReviewMaterial(material)
        let outcome: JsonRecord = { material: stripMaterialForRole(material, 'parent'), aiStatus: 'none', pendingAiRunId: null }
        if (input.parse !== false) {
          if (material.text.trim()) {
            outcome = await triggerMaterialParse(material.id, material.text, now)
          } else {
            try {
              const ocrText = await ocrMaterialImages(material)
              if (!ocrText.trim()) throw kidpilotError(KIDPILOT_OCR_FAILED, 'OCR returned no text.')
              material = deps.store.saveReviewMaterial({ ...material, text: ocrText, updatedAt: new Date().toISOString() })
              outcome = await triggerMaterialParse(material.id, ocrText, now)
            } catch (error) {
              const message = error instanceof Error && error.message ? error.message : 'OCR 失败。'
              material = deps.store.saveReviewMaterial({
                ...material,
                parsed: {
                  version: 0,
                  text: '',
                  title: material.title,
                  kind: material.kind,
                  summary: null,
                  knowledgePoints: [],
                  questions: [],
                  parseRunId: null,
                  status: 'failed',
                  parsedAt: null,
                  error: message,
                },
                updatedAt: new Date().toISOString(),
              })
              outcome = { material: stripMaterialForRole(material, 'parent'), aiStatus: 'failed', pendingAiRunId: null, error: message }
            }
          }
        }
        const raw = outcome.materialRaw
        void raw
        ok({
          material: outcome.material,
          aiStatus: outcome.aiStatus,
          pendingAiRunId: outcome.pendingAiRunId,
          ...(typeof outcome.error === 'string' ? { error: outcome.error } : {}),
        }, 201)
        return
      }
      {
        const parseMatch = /^\/review\/materials\/([^/]+)\/parse$/.exec(suffix)
        if (parseMatch && method === 'POST') {
          const id = decodeId(parseMatch[1])
          if (!id) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid material id.')
          const existing = deps.store.getReviewMaterial(id)
          if (!existing) throw kidpilotError(KIDPILOT_REVIEW_MATERIAL_NOT_FOUND, `Material "${id}" was not found.`)
          const now = new Date()
          let material = existing
          let textOverride: string | undefined = typeof input.text === 'string' ? input.text : undefined
          if (typeof input.title === 'string' && input.title.trim()) {
            material = deps.store.saveReviewMaterial({ ...material, title: input.title.trim().slice(0, 120), updatedAt: now.toISOString() })
          }
          if (textOverride !== undefined) {
            if (textOverride.length > MAX_MATERIAL_TEXT_CHARS) invalid(`text is too long (max ${MAX_MATERIAL_TEXT_CHARS} characters).`)
            material = deps.store.saveReviewMaterial({ ...material, text: textOverride, updatedAt: now.toISOString() })
          } else if ((input.ocr === true || !material.text.trim()) && material.imageRefs.length > 0) {
            try {
              const ocrText = await ocrMaterialImages(material)
              if (!ocrText.trim()) throw kidpilotError(KIDPILOT_OCR_FAILED, 'OCR returned no text.')
              textOverride = ocrText
              material = deps.store.saveReviewMaterial({ ...material, text: ocrText, updatedAt: new Date().toISOString() })
            } catch (error) {
              const message = error instanceof Error && error.message ? error.message : 'OCR 失败。'
              const prev = material.parsed
              material = deps.store.saveReviewMaterial({
                ...material,
                parsed: {
                  version: prev?.version ?? 0,
                  text: prev?.text ?? '',
                  title: prev?.title ?? material.title,
                  kind: prev?.kind ?? material.kind,
                  summary: prev?.summary ?? null,
                  knowledgePoints: prev?.knowledgePoints ?? [],
                  questions: prev?.questions ?? [],
                  parseRunId: prev?.parseRunId ?? null,
                  status: 'failed',
                  parsedAt: prev?.parsedAt ?? null,
                  error: message,
                },
                updatedAt: new Date().toISOString(),
              })
              ok({ material: stripMaterialForRole(material, 'parent'), aiStatus: 'failed', pendingAiRunId: null, error: message })
              return
            }
          }
          const outcome = await triggerMaterialParse(material.id, textOverride ?? material.text, now)
          ok({
            material: outcome.material,
            aiStatus: outcome.aiStatus,
            pendingAiRunId: outcome.pendingAiRunId,
          })
          return
        }
      }
      {
        const materialMatch = /^\/review\/materials\/([^/]+)$/.exec(suffix)
        if (materialMatch) {
          const id = decodeId(materialMatch[1])
          if (!id) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Invalid material id.')
          const existing = deps.store.getReviewMaterial(id)
          if (!existing) throw kidpilotError(KIDPILOT_REVIEW_MATERIAL_NOT_FOUND, `Material "${id}" was not found.`)
          const role = requestRole(url)
          if (method === 'GET') {
            ok({ material: materialPayload(existing, role) })
            return
          }
          if (method === 'DELETE') {
            const deleted = deps.store.deleteReviewMaterial(id)
            ok({ deleted, id })
            return
          }
          if (method === 'PATCH') {
            const now = new Date()
            const nowIso = now.toISOString()
            let material = normalizeMaterialInput(input, existing, now)
            const hasManualParsed = ['text', 'questions', 'knowledgePoints', 'summary'].some((key) => key in input)
            if (hasManualParsed) {
              const prev = material.parsed
              const text = typeof input.text === 'string' ? input.text : (prev?.text ?? material.text)
              if (text.length > MAX_MATERIAL_TEXT_CHARS) invalid(`text is too long (max ${MAX_MATERIAL_TEXT_CHARS} characters).`)
              const questionsResult = normalizeMaterialQuestions(input.questions !== undefined ? input.questions : (prev?.questions ?? []))
              if (!questionsResult.ok) invalid(questionsResult.message)
              const pointsResult = normalizeKnowledgePoints(input.knowledgePoints !== undefined ? input.knowledgePoints : (prev?.knowledgePoints ?? []))
              if (!pointsResult.ok) invalid(pointsResult.message)
              let summary = prev?.summary ?? null
              if (input.summary !== undefined) {
                if (input.summary !== null && typeof input.summary !== 'string') invalid('summary must be a string or null.')
                summary = typeof input.summary === 'string' ? (input.summary.trim().slice(0, 500) || null) : null
              }
              const parsedTitle = prev?.title ?? material.title
              const parsedKind = prev?.kind ?? material.kind
              material = {
                ...material,
                text,
                parsed: {
                  version: (prev?.version ?? 0) + 1,
                  text,
                  title: parsedTitle,
                  kind: parsedKind,
                  summary,
                  knowledgePoints: pointsResult.points,
                  questions: questionsResult.questions,
                  parseRunId: null,
                  status: 'parsed',
                  parsedAt: nowIso,
                  error: null,
                },
              }
            }
            const saved = deps.store.saveReviewMaterial({ ...material, updatedAt: nowIso })
            ok({ material: materialPayload(saved, role) })
            return
          }
        }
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
