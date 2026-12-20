import { existsSync } from 'node:fs'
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
  timeoutMs?: number
  allowedDirs?: string[]
  /** Test seam; defaults to global `fetch` at request time. */
  fetchImpl?: typeof fetch
}

const DEFAULT_TIMEOUT_MS = 30_000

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
    const markdown = extractMarkdownText(item.markdown ?? item.markdownText ?? item.text)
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
}

/** Direct HTTP adapter for the hosted PaddleOCR AI Studio REST API. */
export class AiStudioHttpAdapter implements OcrAdapter {
  readonly backend = 'aistudio' as const
  private readonly apiUrl: string
  private readonly token: string
  private readonly timeoutMs: number
  private readonly allowedDirs: string[]
  private readonly fetchImpl: typeof fetch | undefined

  constructor(options: AiStudioHttpAdapterOptions) {
    validateOptions(options)
    this.apiUrl = options.apiUrl
    this.token = options.token
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.allowedDirs = options.allowedDirs ?? []
    this.fetchImpl = options.fetchImpl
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
    const payload = buildPagePayload(input.engine, {
      enableChart: input.enableChart,
      useDocUnwarping: input.useDocUnwarping,
      lowContrastHandwriting: input.lowContrastHandwriting,
    })
    const data = await this.post(
      {
        file: input.fileBase64,
        fileType: input.fileType,
        ...payload,
      },
      input.signal,
    )
    const result = this.resultRecord(data)
    const logId = extractLogId(data)
    const warnings: string[] = []
    const pages =
      input.engine === 'ppocr'
        ? ocrPages(result, logId, warnings)
        : layoutPages(result, logId, warnings)
    return {
      engine: input.engine,
      backend: this.backend,
      fileType: input.fileType,
      pageCount: pages.length,
      pages,
      warnings,
      privacy: {
        rawImageReturned: false,
        visualizeForcedOff: true,
      },
    }
  }

  async recognizeRegion(input: OcrRegionInput): Promise<OcrRegionResult> {
    const payload = buildRegionPayload(input.engine, input.mode)
    const data = await this.post(
      {
        file: input.fileBase64,
        fileType: input.fileType,
        ...payload,
      },
      input.signal,
    )
    const result = this.resultRecord(data)
    const logId = extractLogId(data)
    const warnings: string[] = []
    const pages =
      input.engine === 'ppocr'
        ? ocrPages(result, logId, warnings)
        : layoutPages(result, logId, warnings)
    const blocks = reindexBlocks(pages.flatMap((page) => page.blocks))
    const text = pages
      .map((page) => page.markdown)
      .filter((markdown) => markdown.trim().length > 0)
      .join('\n\n')
    const output: OcrRegionResult = {
      engine: input.engine,
      backend: this.backend,
      mode: input.mode,
      text,
      blocks,
      warnings,
    }
    const confidence = averageConfidence(blocks)
    if (confidence !== undefined) output.confidence = confidence
    if (logId !== undefined) output.logId = logId
    return output
  }

  private resultRecord(data: JsonRecord): JsonRecord {
    const result = data.result
    if (!isRecord(result)) {
      throw new CodedError('OCR_INVALID_RESPONSE', 'AI Studio response is missing result.')
    }
    return result
  }

  private async post(payload: JsonRecord, externalSignal?: AbortSignal): Promise<JsonRecord> {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs)
    const signal = externalSignal ? AbortSignal.any([externalSignal, timeoutSignal]) : timeoutSignal
    const fetchImpl = this.fetchImpl ?? globalThis.fetch
    if (typeof fetchImpl !== 'function') {
      throw new CodedError('OCR_API_ERROR', 'No fetch implementation is available.')
    }

    const abortError = (): CodedError | undefined => {
      if (timeoutSignal.aborted) {
        return new CodedError('OCR_TIMEOUT', `OCR request timed out after ${this.timeoutMs} ms.`)
      }
      if (externalSignal?.aborted) {
        return new CodedError('OCR_API_ERROR', 'OCR request was cancelled.')
      }
      return undefined
    }

    let timer: ReturnType<typeof setTimeout> | undefined
    const timeoutFailure = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new CodedError('OCR_TIMEOUT', `OCR request timed out after ${this.timeoutMs} ms.`))
      }, this.timeoutMs)
    })

    try {
      // The timeout covers both waiting for response headers and reading the body.
      return await Promise.race([this.send(fetchImpl, payload, signal, abortError), timeoutFailure])
    } catch (error) {
      if (error instanceof CodedError) throw error
      throw abortError() ?? new CodedError('OCR_API_ERROR', 'OCR request failed before receiving a response.')
    } finally {
      if (timer !== undefined) clearTimeout(timer)
    }
  }

  private async send(
    fetchImpl: typeof fetch,
    payload: JsonRecord,
    signal: AbortSignal,
    abortError: () => CodedError | undefined,
  ): Promise<JsonRecord> {
    let response: Response
    try {
      response = await fetchImpl(this.apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `token ${this.token}`,
        },
        body: JSON.stringify(stripUndefined(payload)),
        signal,
      })
    } catch (error) {
      if (error instanceof CodedError) throw error
      throw abortError() ?? new CodedError('OCR_API_ERROR', 'OCR request failed before receiving a response.')
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new CodedError('OCR_API_ERROR', `AI Studio API returned HTTP ${response.status}.`)
    }

    let data: unknown
    try {
      data = await response.json()
    } catch {
      throw abortError() ?? new CodedError('OCR_INVALID_RESPONSE', 'AI Studio API returned invalid JSON.')
    }
    if (!isRecord(data)) {
      throw new CodedError('OCR_INVALID_RESPONSE', 'AI Studio API returned an unexpected response.')
    }

    const code = data.errorCode ?? data.error_code
    if (code !== undefined && code !== null && Number(code) !== 0) {
      const rawMessage =
        data.errorMsg ?? data.error_message ?? data.message ?? data.msg ?? data.error
      const message = sanitizeApiMessage(
        rawMessage,
        this.token,
        typeof payload.file === 'string' ? payload.file : undefined,
      )
      throw new CodedError(
        'OCR_API_ERROR',
        `AI Studio API error ${String(code).slice(0, 64)}${message ? `: ${message}` : ''}.`,
      )
    }
    return data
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
