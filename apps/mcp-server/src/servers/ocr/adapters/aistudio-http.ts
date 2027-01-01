import { lookup } from 'node:dns/promises'
import { existsSync } from 'node:fs'
import { isIP } from 'node:net'
import { CodedError } from '../../../shared/errors.js'
import {
  buildPagePayload,
  buildRegionPayload,
  type OcrEngine,
  type OcrRegionMode,
} from '../presets.js'
import type {
  OcrBlock,
  OcrBlockType,
  OcrHealthResult,
  OcrPageResult,
  OcrParseResult,
  OcrRegionResult,
} from '../types.js'
import type { OcrAdapter, OcrParseInput, OcrRegionInput } from './interface.js'

type JsonRecord = Record<string, unknown>

/** Configuration accepted by the AI Studio HTTP adapter. */
export interface AiStudioHttpAdapterOptions {
  apiUrl: string
  token: string
  /** Optional model override; defaults to the model mapped from the engine. */
  model?: string
  timeoutMs?: number
  pollIntervalMs?: number
  pollTimeoutMs?: number
  allowedDirs?: string[]
  /** Test seam; defaults to global `fetch` at request time. */
  fetchImpl?: typeof fetch
  /** Test seam for DNS resolution used by result-download URL checks. */
  resolveHost?: (hostname: string) => Promise<string[]>
}

function blockedRemoteAddress(address: string): boolean {
  const host = address.trim().replace(/^\[|\]$/g, '').split('%')[0]!
  const family = isIP(host)
  if (family === 4) {
    const [a, b, c] = host.split('.').map(Number) as [number, number, number, number]
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 0 && c === 0) return true
    if (a === 192 && b === 0 && c === 2) return true
    if (a === 192 && b === 168) return true
    if (a === 198 && (b === 18 || b === 19)) return true
    if (a === 198 && b === 51 && c === 100) return true
    if (a === 203 && b === 0 && c === 113) return true
    return a >= 224
  }
  if (family !== 6) return false
  const lower = host.toLowerCase()
  if (lower === '::' || lower === '::1') return true
  if (/^f[cd][0-9a-f]{0,2}:/.test(lower)) return true
  if (/^fe[89ab][0-9a-f]?:/.test(lower)) return true
  if (/^ff[0-9a-f]{0,2}:/.test(lower)) return true
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower)
  if (mapped) return blockedRemoteAddress(mapped[1]!)
  return /^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(lower)
}

async function assertSafeResultUrl(
  raw: string,
  base: string,
  resolveHost: (hostname: string) => Promise<string[]>,
): Promise<string> {
  let url: URL
  try {
    url = new URL(raw, base)
  } catch {
    throw new CodedError('OCR_INVALID_RESPONSE', 'OCR result URL is invalid.')
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password) {
    throw new CodedError('OCR_INVALID_RESPONSE', 'OCR result URL must be http(s) without embedded credentials.')
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase()
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new CodedError('OCR_INVALID_RESPONSE', 'OCR result URL points to a local or internal host.')
  }
  if (isIP(host)) {
    if (blockedRemoteAddress(host)) throw new CodedError('OCR_INVALID_RESPONSE', 'OCR result URL points to a private or reserved address.')
    return url.toString()
  }
  let addresses: string[]
  try {
    addresses = await resolveHost(host)
  } catch {
    throw new CodedError('OCR_INVALID_RESPONSE', 'OCR result URL host could not be resolved.')
  }
  if (addresses.length === 0 || addresses.some((address) => blockedRemoteAddress(address))) {
    throw new CodedError('OCR_INVALID_RESPONSE', 'OCR result URL resolves to a private or reserved address.')
  }
  return url.toString()
}

/** Per-HTTP-request default; overall async job wait is governed by pollTimeoutMs. */
const DEFAULT_TIMEOUT_MS = 120_000

type RequestStage = 'submit' | 'poll' | 'result-download'

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function stripUndefined(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripUndefined)
  if (isRecord(value)) {
    const output: JsonRecord = {}
    for (const [key, item] of Object.entries(value)) {
      if (item !== undefined) output[key] = stripUndefined(item)
    }
    return output
  }
  return value
}

function sanitizeApiMessage(
  value: unknown,
  token: string,
  fileBase64?: string,
): string | undefined {
  if (typeof value !== 'string') return undefined
  let compact = value.replace(/\s+/g, ' ').trim()
  if (!compact) return undefined
  if (token) compact = compact.split(token).join('[redacted]')
  if (fileBase64) compact = compact.split(fileBase64).join('[redacted]')
  compact = compact.replace(/[A-Za-z0-9+/]{24,}={0,2}/g, '[redacted]')
  return compact.length > 200 ? `${compact.slice(0, 200)}…` : compact
}

function extractLogId(data: JsonRecord): string | undefined {
  const candidates = [data.logId, data.log_id, isRecord(data.result) ? data.result.logId : undefined]
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate
    if (typeof candidate === 'number' && Number.isFinite(candidate)) return String(candidate)
  }
  return undefined
}

function normalizeBbox(value: unknown): number[] | number[][] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined
  if (value.every((item) => typeof item === 'number' && Number.isFinite(item))) {
    return value as number[]
  }
  if (
    value.every(
      (row) =>
        Array.isArray(row) &&
        row.length > 0 &&
        row.every((item) => typeof item === 'number' && Number.isFinite(item)),
    )
  ) {
    return value as number[][]
  }
  return undefined
}

function mapBlockType(label: string | undefined): OcrBlockType {
  if (!label) return 'unknown'
  const normalized = label.toLowerCase()
  if (normalized.includes('formula') || normalized.includes('equation')) return 'formula'
  if (normalized.includes('table')) return 'table'
  if (normalized.includes('caption')) return 'text'
  if (
    normalized.includes('text') ||
    normalized.includes('title') ||
    normalized.includes('paragraph') ||
    normalized.includes('header') ||
    normalized.includes('footer') ||
    normalized.includes('list') ||
    normalized.includes('reference') ||
    normalized.includes('content') ||
    normalized.includes('abstract') ||
    normalized.includes('footnote') ||
    normalized.includes('aside')
  ) {
    return 'text'
  }
  if (
    normalized.includes('image') ||
    normalized.includes('figure') ||
    normalized.includes('picture') ||
    normalized.includes('chart')
  ) {
    return 'image'
  }
  return 'unknown'
}

function stringValue(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return undefined
}

function extractBlockText(record: JsonRecord): string | undefined {
  const keys = [
    'block_content',
    'content',
    'text',
    'markdown',
    'html',
    'table_html',
    'table_markdown',
    'latex',
    'formula_latex',
    'rec_text',
  ]
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string') return value
    if (isRecord(value)) {
      const nested = stringValue(value.text ?? value.content ?? value.markdown ?? value.html)
      if (nested !== undefined) return nested
    }
  }
  const markdown = record.markdown
  if (isRecord(markdown)) return stringValue(markdown.text)
  return undefined
}

function extractMarkdownText(value: unknown): string {
  if (typeof value === 'string') return value
  if (isRecord(value)) {
    const text = stringValue(value.text ?? value.content ?? value.markdown)
    if (text !== undefined) return text
  }
  return ''
}

const DATA_IMAGE_URL_PATTERN = /^data:image\/[a-z0-9.+-]+;base64,/i
const BASE64_BODY_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/

/**
 * Normalize one `markdown.images` entry into a data URL (plain Base64 input)
 * or keep an already-resolved `data:` / `http(s):` URL.
 */
function normalizeMarkdownImage(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed) return undefined
  if (DATA_IMAGE_URL_PATTERN.test(trimmed)) return trimmed
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  const compact = trimmed.replace(/\s+/g, '')
  if (compact.length < 64 || !BASE64_BODY_PATTERN.test(compact)) return undefined
  const head = Buffer.from(compact.slice(0, 24), 'base64')
  let mime = 'image/jpeg'
  if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) mime = 'image/png'
  else if (head[0] === 0x47 && head[1] === 0x49 && head[2] === 0x46) mime = 'image/gif'
  else if (head.length >= 12 && head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WEBP') mime = 'image/webp'
  return `data:${mime};base64,${compact}`
}

function extractMarkdownImages(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value) || !isRecord(value.images)) return undefined
  const images: Record<string, string> = {}
  for (const [rawKey, rawValue] of Object.entries(value.images)) {
    const key = rawKey.trim().replace(/^\.?\//, '')
    if (!key) continue
    const normalized = normalizeMarkdownImage(rawValue)
    if (normalized) images[key] = normalized
  }
  return Object.keys(images).length > 0 ? images : undefined
}

function parsePrunedRecord(pruned: unknown, pageIndex: number, warnings: string[]): JsonRecord | undefined {
  if (typeof pruned === 'string') {
    try {
      const parsed: unknown = JSON.parse(pruned)
      if (isRecord(parsed)) return parsed
      if (Array.isArray(parsed)) return { parsing_res_list: parsed }
    } catch {
      warnings.push(`Page ${pageIndex}: prunedResult is not valid JSON; used markdown fallback.`)
      return undefined
    }
    warnings.push(`Page ${pageIndex}: prunedResult has an unexpected shape; used markdown fallback.`)
    return undefined
  }
  if (Array.isArray(pruned)) return { parsing_res_list: pruned }
  if (isRecord(pruned)) return pruned
  warnings.push(`Page ${pageIndex}: prunedResult is missing; used markdown fallback.`)
  return undefined
}

function extractLayoutBlocks(
  pruned: unknown,
  pageIndex: number,
  warnings: string[],
): OcrBlock[] {
  const record = parsePrunedRecord(pruned, pageIndex, warnings)
  if (!record) return []

  let list: unknown[] | undefined
  for (const key of ['parsing_res_list', 'blocks', 'block_list', 'layout_blocks', 'text_blocks']) {
    if (Array.isArray(record[key])) {
      list = record[key] as unknown[]
      break
    }
  }
  if (!list) {
    warnings.push(`Page ${pageIndex}: prunedResult has no block list; used markdown fallback.`)
    return []
  }

  const blocks: OcrBlock[] = []
  for (const entry of list) {
    if (!isRecord(entry)) continue
    const label = stringValue(
      entry.block_label ??
        entry.label ??
        entry.type ??
        entry.block_type ??
        entry.category ??
        entry.layout_label,
    )
    const text = extractBlockText(entry)
    if (text === undefined || text.trim() === '') continue
    const block: OcrBlock = {
      index: blocks.length,
      type: mapBlockType(label),
      text,
    }
    const confidence = asFiniteNumber(
      entry.block_score ?? entry.score ?? entry.confidence ?? entry.rec_score,
    )
    if (confidence !== undefined) block.confidence = confidence
    const bbox = normalizeBbox(
      entry.block_bbox ?? entry.bbox ?? entry.poly ?? entry.points ?? entry.coordinate ?? entry.box,
    )
    if (bbox !== undefined) block.bbox = bbox
    blocks.push(block)
  }

  if (blocks.length === 0) {
    warnings.push(`Page ${pageIndex}: prunedResult has no usable blocks; used markdown fallback.`)
  }
  return blocks
}

function layoutPages(
  result: JsonRecord,
  logId: string | undefined,
  warnings: string[],
): OcrPageResult[] {
  if (!Array.isArray(result.layoutParsingResults)) {
    throw new CodedError(
      'OCR_INVALID_RESPONSE',
      'AI Studio response is missing result.layoutParsingResults.',
    )
  }
  const rawPages = result.layoutParsingResults as unknown[]
  const pages: OcrPageResult[] = []
  for (let index = 0; index < rawPages.length; index++) {
    const item = isRecord(rawPages[index]) ? (rawPages[index] as JsonRecord) : {}
    const markdownSource = item.markdown ?? item.markdownText ?? item.text
    const markdown = extractMarkdownText(markdownSource)
    const markdownImages = extractMarkdownImages(markdownSource)
    const blocks = extractLayoutBlocks(item.prunedResult ?? item.pruned_result, index, warnings)
    const pageBlocks =
      blocks.length > 0
        ? blocks
        : markdown.length > 0
          ? [{ index: 0, type: 'text' as const, text: markdown }]
          : []
    const page: OcrPageResult = {
      pageIndex: index,
      markdown,
      blocks: pageBlocks,
    }
    if (markdownImages) page.images = markdownImages
    if (logId !== undefined) page.logId = logId
    pages.push(page)
  }
  if (pages.length === 0) warnings.push('AI Studio API returned no pages.')
  return pages
}

function ocrPages(
  result: JsonRecord,
  logId: string | undefined,
  warnings: string[],
): OcrPageResult[] {
  if (!Array.isArray(result.ocrResults)) {
    throw new CodedError('OCR_INVALID_RESPONSE', 'AI Studio response is missing result.ocrResults.')
  }
  const rawPages = result.ocrResults as unknown[]
  const pages: OcrPageResult[] = []
  for (let index = 0; index < rawPages.length; index++) {
    const item = isRecord(rawPages[index]) ? (rawPages[index] as JsonRecord) : {}
    const prunedRaw = item.prunedResult ?? item.pruned_result
    const pruned = parsePrunedRecord(prunedRaw, index, warnings)
    if (!pruned) {
      throw new CodedError(
        'OCR_INVALID_RESPONSE',
        `AI Studio response is missing a valid prunedResult for ocrResults[${index}].`,
      )
    }
    if (!Array.isArray(pruned.rec_texts)) {
      throw new CodedError(
        'OCR_INVALID_RESPONSE',
        `AI Studio response is missing rec_texts for ocrResults[${index}].`,
      )
    }
    const texts = pruned.rec_texts as unknown[]
    const scores = Array.isArray(pruned.rec_scores) ? (pruned.rec_scores as unknown[]) : []
    const recPolys = Array.isArray(pruned.rec_polys) ? (pruned.rec_polys as unknown[]) : []
    const dtPolys = Array.isArray(pruned.dt_polys) ? (pruned.dt_polys as unknown[]) : []
    const polys = recPolys.length > 0 ? recPolys : dtPolys.length > 0 ? dtPolys : recPolys

    const blocks: OcrBlock[] = []
    const lines: string[] = []
    for (let row = 0; row < texts.length; row++) {
      const text = stringValue(texts[row])
      if (text === undefined || text.trim() === '') continue
      const block: OcrBlock = {
        index: blocks.length,
        type: 'text',
        text,
      }
      const confidence = asFiniteNumber(scores[row])
      if (confidence !== undefined) block.confidence = confidence
      const bbox = normalizeBbox(polys[row])
      if (bbox !== undefined) block.bbox = bbox
      blocks.push(block)
      lines.push(text)
    }
    const page: OcrPageResult = {
      pageIndex: index,
      markdown: lines.join('\n'),
      blocks,
    }
    if (logId !== undefined) page.logId = logId
    pages.push(page)
  }
  if (pages.length === 0) warnings.push('AI Studio API returned no pages.')
  return pages
}

function averageConfidence(blocks: OcrBlock[]): number | undefined {
  const values = blocks
    .map((block) => block.confidence)
    .filter((value): value is number => typeof value === 'number')
  if (values.length === 0) return undefined
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

function reindexBlocks(blocks: OcrBlock[]): OcrBlock[] {
  return blocks.map((block, index) => ({ ...block, index }))
}

function capabilities(): string[] {
  return [
    'ocr_health',
    'ocr_parse_page',
    'ocr_recognize_region',
    'region_modes:ocr,formula,table',
    'formats:pdf,png,jpeg,webp',
  ]
}

const DEFAULT_POLL_INTERVAL_MS = 5_000
const DEFAULT_POLL_TIMEOUT_MS = 300_000
const MODEL_BY_ENGINE: Record<OcrEngine, string> = {
  vl: 'PaddleOCR-VL-1.8',
  structure: 'PP-StructureV3',
  ppocr: 'PP-OCRv6',
}

function uploadFileInfo(fileBase64: string, fileType: 0 | 1): { fileName: string; mimeType: string } {
  const head = Buffer.from(fileBase64.slice(0, 32), 'base64')
  if (fileType === 0 || head.subarray(0, 4).toString('ascii') === '%PDF') {
    return { fileName: 'upload.pdf', mimeType: 'application/pdf' }
  }
  if (head.length >= 8 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) {
    return { fileName: 'upload.png', mimeType: 'image/png' }
  }
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) {
    return { fileName: 'upload.jpg', mimeType: 'image/jpeg' }
  }
  if (head.length >= 12 && head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { fileName: 'upload.webp', mimeType: 'image/webp' }
  }
  return { fileName: 'upload.png', mimeType: 'image/png' }
}

function errorDetailFromText(text: string, token: string, fileBase64?: string): string {
  const raw = text.slice(0, 4000)
  try {
    const parsed: unknown = JSON.parse(raw)
    if (isRecord(parsed)) {
      const message = sanitizeApiMessage(
        parsed.msg ?? parsed.message ?? parsed.errorMsg ?? parsed.error_message ?? parsed.error,
        token,
        fileBase64,
      )
      const traceId = stringValue(parsed.traceId ?? parsed.trace_id)
      return [message, traceId ? `traceId ${traceId}` : undefined].filter(Boolean).join(' · ')
    }
  } catch {
    // Fall back to the sanitized plain-text body.
  }
  return sanitizeApiMessage(raw, token, fileBase64) ?? ''
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new CodedError('OCR_API_ERROR', 'OCR request was cancelled.'))
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      reject(new CodedError('OCR_API_ERROR', 'OCR request was cancelled.'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function validateOptions(options: AiStudioHttpAdapterOptions): void {
  if (!options.apiUrl || !options.apiUrl.trim()) {
    throw new CodedError('OCR_CONFIG_INVALID', 'PADDLE_JOB_URL is required.')
  }
  let url: URL
  try {
    url = new URL(options.apiUrl)
  } catch {
    throw new CodedError('OCR_CONFIG_INVALID', 'PADDLE_JOB_URL must be a valid URL.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new CodedError('OCR_CONFIG_INVALID', 'PADDLE_JOB_URL must use http:// or https://.')
  }
  if (!options.token || !options.token.trim()) {
    throw new CodedError('OCR_CONFIG_INVALID', 'PADDLE_OCR_TOKEN is required.')
  }
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    throw new CodedError('OCR_CONFIG_INVALID', 'OCR timeout must be a positive integer.')
  }
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
  if (!Number.isInteger(pollIntervalMs) || pollIntervalMs <= 0) {
    throw new CodedError('OCR_CONFIG_INVALID', 'OCR poll interval must be a positive integer.')
  }
  const pollTimeoutMs = options.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS
  if (!Number.isInteger(pollTimeoutMs) || pollTimeoutMs <= 0) {
    throw new CodedError('OCR_CONFIG_INVALID', 'OCR poll timeout must be a positive integer.')
  }
  if (options.model !== undefined && options.model.trim().length === 0) {
    throw new CodedError('OCR_CONFIG_INVALID', 'PADDLE_OCR_MODEL must not be empty.')
  }
}

/** Direct HTTP adapter for the hosted PaddleOCR AI Studio asynchronous job API. */
export class AiStudioHttpAdapter implements OcrAdapter {
  readonly backend = 'aistudio' as const
  private readonly apiUrl: string
  private readonly token: string
  private readonly model: string | undefined
  private readonly timeoutMs: number
  private readonly pollIntervalMs: number
  private readonly pollTimeoutMs: number
  private readonly allowedDirs: string[]
  private readonly fetchImpl: typeof fetch | undefined
  private readonly resolveHost: (hostname: string) => Promise<string[]>

  constructor(options: AiStudioHttpAdapterOptions) {
    validateOptions(options)
    this.apiUrl = options.apiUrl.replace(/\/+$/, '')
    this.token = options.token
    this.model = options.model?.trim() || undefined
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS
    this.pollTimeoutMs = options.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS
    this.allowedDirs = options.allowedDirs ?? []
    this.fetchImpl = options.fetchImpl
    this.resolveHost = options.resolveHost ?? (async (hostname) => (await lookup(hostname, { all: true, verbatim: true })).map((entry) => entry.address))
  }

  health(engine: OcrEngine): OcrHealthResult {
    const existingDirs = this.allowedDirs.filter((dir) => existsSync(dir))
    const missingAllowedDirsCount = this.allowedDirs.length - existingDirs.length
    const health: OcrHealthResult = {
      ok: Boolean(this.apiUrl && this.token && existingDirs.length > 0),
      backend: this.backend,
      engine,
      endpointConfigured: Boolean(this.apiUrl),
      tokenConfigured: Boolean(this.token),
      allowedDirsCount: existingDirs.length,
      capabilities: capabilities(),
    }
    if (missingAllowedDirsCount > 0) health.missingAllowedDirsCount = missingAllowedDirsCount
    return health
  }

  async parsePage(input: OcrParseInput): Promise<OcrParseResult> {
    const optionalPayload = buildPagePayload(input.engine, {
      enableChart: input.enableChart,
      useDocUnwarping: input.useDocUnwarping,
      lowContrastHandwriting: input.lowContrastHandwriting,
    })
    const job = await this.runJob({
      engine: input.engine,
      fileBase64: input.fileBase64,
      fileType: input.fileType,
      optionalPayload,
      pageRanges: input.pageRanges,
      signal: input.signal,
    })
    return {
      engine: input.engine,
      backend: this.backend,
      fileType: input.fileType,
      pageCount: job.pages.length,
      pages: job.pages,
      warnings: job.warnings,
      privacy: {
        rawImageReturned: false,
        visualizeForcedOff: true,
      },
    }
  }

  async recognizeRegion(input: OcrRegionInput): Promise<OcrRegionResult> {
    const optionalPayload = buildRegionPayload(input.engine, input.mode)
    const job = await this.runJob({
      engine: input.engine,
      fileBase64: input.fileBase64,
      fileType: input.fileType,
      optionalPayload,
      signal: input.signal,
    })
    const blocks = reindexBlocks(job.pages.flatMap((page) => page.blocks))
    const text = job.pages
      .map((page) => page.markdown)
      .filter((markdown) => markdown.trim().length > 0)
      .join('\n\n')
    const output: OcrRegionResult = {
      engine: input.engine,
      backend: this.backend,
      mode: input.mode,
      text,
      blocks,
      warnings: job.warnings,
    }
    const confidence = averageConfidence(blocks)
    if (confidence !== undefined) output.confidence = confidence
    if (job.logId !== undefined) output.logId = job.logId
    return output
  }

  private async runJob(input: {
    engine: OcrEngine
    fileBase64: string
    fileType: 0 | 1
    optionalPayload: Record<string, unknown>
    pageRanges?: string
    signal?: AbortSignal
  }): Promise<{ pages: OcrPageResult[]; warnings: string[]; logId?: string }> {
    const model = this.model ?? MODEL_BY_ENGINE[input.engine]
    const jobId = await this.submitJob(
      input.fileBase64,
      input.fileType,
      model,
      input.optionalPayload,
      input.signal,
      input.pageRanges,
    )
    const deadline = Date.now() + this.pollTimeoutMs
    let data: JsonRecord
    while (true) {
      const poll = await this.requestJson(
        `${this.apiUrl}/${encodeURIComponent(jobId)}`,
        { method: 'GET', headers: { Authorization: `Bearer ${this.token}` } },
        input.signal,
        input.fileBase64,
        'poll',
      )
      const payload = this.unwrapEnvelope(poll)
      const state = stringValue(payload.state)
      if (state === 'done') {
        data = payload
        break
      }
      if (state === 'failed') {
        const errorMessage = sanitizeApiMessage(
          payload.errorMsg ?? payload.error_message ?? payload.message,
          this.token,
          input.fileBase64,
        )
        throw new CodedError(
          'OCR_API_ERROR',
          `AI Studio OCR job failed${errorMessage ? `: ${errorMessage}` : ''}.`,
        )
      }
      if (state !== 'pending' && state !== 'running') {
        throw new CodedError(
          'OCR_INVALID_RESPONSE',
          `AI Studio OCR job returned unexpected state "${state ?? ''}".`,
        )
      }
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        throw new CodedError('OCR_TIMEOUT', `OCR job did not finish within ${this.pollTimeoutMs} ms.`)
      }
      await delay(Math.min(this.pollIntervalMs, remaining), input.signal)
    }
    const logId = extractLogId(data) ?? jobId
    const warnings: string[] = []
    const pages = await this.loadResultPages(data, logId, input.fileBase64, input.signal, warnings)
    if (pages.length === 0) warnings.push('AI Studio API returned no pages.')
    const resultLogId = pages.find((page) => page.logId !== undefined)?.logId ?? logId
    return { pages, warnings, logId: resultLogId }
  }

  private async submitJob(
    fileBase64: string,
    fileType: 0 | 1,
    model: string,
    optionalPayload: Record<string, unknown>,
    externalSignal?: AbortSignal,
    pageRanges?: string,
  ): Promise<string> {
    const form = new FormData()
    form.append('model', model)
    form.append('optionalPayload', JSON.stringify(optionalPayload))
    if (pageRanges) form.append('pageRanges', pageRanges)
    const bytes = Buffer.from(fileBase64, 'base64')
    const file = uploadFileInfo(fileBase64, fileType)
    form.append('file', new Blob([bytes], { type: file.mimeType }), file.fileName)
    const response = await this.requestJson(
      this.apiUrl,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${this.token}` },
        body: form,
      },
      externalSignal,
      fileBase64,
      'submit',
    )
    const payload = this.unwrapEnvelope(response)
    const jobId = stringValue(payload.jobId ?? payload.job_id)
    if (!jobId) {
      throw new CodedError('OCR_INVALID_RESPONSE', 'AI Studio job response is missing data.jobId.')
    }
    return jobId
  }

  private async loadResultPages(
    data: JsonRecord,
    logId: string,
    fileBase64: string,
    signal: AbortSignal | undefined,
    warnings: string[],
  ): Promise<OcrPageResult[]> {
    const resultUrl = isRecord(data.resultUrl)
      ? stringValue(data.resultUrl.jsonUrl ?? data.resultUrl.json_url)
      : undefined
    if (resultUrl) {
      const safeResultUrl = await assertSafeResultUrl(resultUrl, `${this.apiUrl}/`, this.resolveHost)
      const text = await this.requestText(
        safeResultUrl,
        { method: 'GET' },
        signal,
        fileBase64,
        'result-download',
      )
      const pages: OcrPageResult[] = []
      const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0)
      for (const line of lines) {
        let parsed: unknown
        try {
          parsed = JSON.parse(line)
        } catch {
          throw new CodedError('OCR_INVALID_RESPONSE', 'AI Studio result JSONL contains invalid JSON.')
        }
        const lineLogId = isRecord(parsed) ? stringValue(parsed.logId ?? parsed.log_id) : undefined
        const result = isRecord(parsed) && isRecord(parsed.result) ? parsed.result : parsed
        if (!isRecord(result)) {
          throw new CodedError('OCR_INVALID_RESPONSE', 'AI Studio result line is missing result.')
        }
        const pageList = this.pagesFromResult(result, lineLogId ?? logId, warnings)
        for (const page of pageList) pages.push({ ...page, pageIndex: pages.length })
      }
      return pages
    }
    if (isRecord(data.result)) return this.pagesFromResult(data.result, logId, warnings)
    throw new CodedError('OCR_INVALID_RESPONSE', 'AI Studio job result is missing resultUrl.jsonUrl.')
  }

  private pagesFromResult(result: JsonRecord, logId: string, warnings: string[]): OcrPageResult[] {
    if (Array.isArray(result.layoutParsingResults)) return layoutPages(result, logId, warnings)
    if (Array.isArray(result.ocrResults)) return ocrPages(result, logId, warnings)
    throw new CodedError('OCR_INVALID_RESPONSE', 'AI Studio result has no layoutParsingResults or ocrResults.')
  }

  private unwrapEnvelope(data: unknown): JsonRecord {
    if (!isRecord(data)) {
      throw new CodedError('OCR_INVALID_RESPONSE', 'AI Studio API returned an unexpected response.')
    }
    const code = data.code ?? data.errorCode ?? data.error_code
    if (code !== undefined && code !== null && Number(code) !== 0) {
      const message = sanitizeApiMessage(
        data.msg ?? data.message ?? data.errorMsg ?? data.error_message ?? data.error,
        this.token,
      )
      const traceId = stringValue(data.traceId ?? data.trace_id)
      throw new CodedError(
        'OCR_API_ERROR',
        `AI Studio API error ${String(code).slice(0, 64)}${message ? `: ${message}` : ''}${traceId ? ` · traceId ${traceId}` : ''}.`,
      )
    }
    return isRecord(data.data) ? data.data : data
  }

  private async requestJson(
    url: string,
    init: RequestInit,
    externalSignal: AbortSignal | undefined,
    fileBase64?: string,
    stage: RequestStage = 'submit',
  ): Promise<unknown> {
    const text = await this.requestText(url, init, externalSignal, fileBase64, stage)
    try {
      return JSON.parse(text)
    } catch {
      throw new CodedError('OCR_INVALID_RESPONSE', 'AI Studio API returned invalid JSON.')
    }
  }

  private async requestText(
    url: string,
    init: RequestInit,
    externalSignal: AbortSignal | undefined,
    fileBase64?: string,
    stage: RequestStage = 'submit',
  ): Promise<string> {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs)
    const signal = externalSignal ? AbortSignal.any([externalSignal, timeoutSignal]) : timeoutSignal
    const fetchImpl = this.fetchImpl ?? globalThis.fetch
    if (typeof fetchImpl !== 'function') {
      throw new CodedError('OCR_API_ERROR', 'No fetch implementation is available.')
    }
    const classifyFailure = (): CodedError => {
      if (timeoutSignal.aborted) {
        return new CodedError('OCR_TIMEOUT', `OCR request timed out after ${this.timeoutMs} ms (stage: ${stage}; per-request limit KIDPILOT_OCR_TIMEOUT_MS).`)
      }
      if (externalSignal?.aborted) {
        return new CodedError('OCR_API_ERROR', `OCR request was cancelled (stage: ${stage}).`)
      }
      return new CodedError('OCR_API_ERROR', `OCR request failed before receiving a response (stage: ${stage}).`)
    }

    let response: Response
    try {
      response = await fetchImpl(url, { ...init, signal })
    } catch (error) {
      if (error instanceof CodedError) throw error
      throw classifyFailure()
    }

    let text: string
    try {
      text = await response.text()
    } catch (error) {
      if (error instanceof CodedError) throw error
      throw classifyFailure()
    }

    if (!response.ok) {
      const detail = errorDetailFromText(text, this.token, fileBase64)
      throw new CodedError(
        'OCR_API_ERROR',
        `AI Studio API returned HTTP ${response.status}${detail ? `: ${detail}` : ''}.`,
      )
    }
    if (!text.trim()) {
      throw new CodedError('OCR_INVALID_RESPONSE', 'AI Studio API returned an empty response.')
    }
    return text
  }
}

/** Create an AI Studio HTTP adapter. */
export function createAiStudioHttpAdapter(options: AiStudioHttpAdapterOptions): OcrAdapter {
  return new AiStudioHttpAdapter(options)
}

/** Alias matching the lowercase `aistudio` backend/file naming. */
export { AiStudioHttpAdapter as AistudioHttpAdapter }
/** Alias matching the lowercase `aistudio` backend/file naming. */
export const createAistudioHttpAdapter = createAiStudioHttpAdapter
