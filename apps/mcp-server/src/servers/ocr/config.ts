import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { CodedError } from '../../shared/errors.js'
import type { OcrEngine } from './presets.js'
import type { OcrBackend } from './types.js'

/** Default per-HTTP-request timeout in milliseconds (submit, poll, or result download). */
export const DEFAULT_OCR_TIMEOUT_MS = 120_000
/** Default maximum image or PDF file size in bytes (50 MB, the PaddleOCR local upload limit). */
export const DEFAULT_OCR_MAX_IMAGE_BYTES = 50 * 1024 * 1024
/** Default backend. */
export const DEFAULT_OCR_BACKEND: OcrBackend = 'aistudio'
/** Default engine. */
export const DEFAULT_OCR_ENGINE: OcrEngine = 'vl'
/** Official PaddleOCR AI Studio job endpoint. */
export const DEFAULT_OCR_JOB_URL = 'https://paddleocr.aistudio-app.com/api/v2/ocr/jobs'
/** Default delay between async job polls (5 seconds). */
export const DEFAULT_OCR_POLL_INTERVAL_MS = 5_000
/** Default maximum wait for one async OCR job (5 minutes). */
export const DEFAULT_OCR_POLL_TIMEOUT_MS = 300_000

const BACKENDS: readonly OcrBackend[] = ['aistudio', 'mock']
const ENGINES: readonly OcrEngine[] = ['vl', 'structure', 'ppocr']

/** Validated runtime configuration for the OCR MCP server. */
export interface OcrConfig {
  backend: OcrBackend
  engine: OcrEngine
  /** AI Studio job URL; defaults to {@link DEFAULT_OCR_JOB_URL} for `aistudio`. */
  apiUrl?: string
  /** Required when backend is `aistudio`; never log or return this value. */
  token?: string
  timeoutMs: number
  pollIntervalMs: number
  pollTimeoutMs: number
  /** Optional PaddleOCR model name override; defaults are mapped from `engine`. */
  model?: string
  maxImageBytes: number
  allowedDirs: string[]
  /** Optional custom fixture JSON path for the mock backend. */
  mockFixture?: string
}

function configError(message: string): CodedError {
  return new CodedError('OCR_CONFIG_INVALID', message)
}

function parsePositiveInt(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
): number {
  const raw = env[name]?.trim()
  if (!raw) return fallback
  if (!/^\d+$/.test(raw)) {
    throw configError(`${name} must be a positive integer.`)
  }
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw configError(`${name} must be a positive integer.`)
  }
  return value
}

/** Resolve the default OCR uploads directory under DSH's storages folder. */
export function defaultAllowedUploadsDir(env: NodeJS.ProcessEnv = process.env): string {
  const dshHome = env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  return resolve(dshHome, 'storages', 'kidpilot-uploads')
}

function parseAllowedDirs(raw: string | undefined, env: NodeJS.ProcessEnv): string[] {
  if (raw === undefined) {
    return [defaultAllowedUploadsDir(env)]
  }
  const dirs = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
    .map((entry) => resolve(entry))
  if (dirs.length === 0) {
    throw configError('KIDPILOT_OCR_ALLOWED_DIRS must list at least one directory.')
  }
  return dirs
}

function validateHttpUrl(raw: string): string {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw configError('PADDLE_JOB_URL must be a valid http:// or https:// URL.')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw configError('PADDLE_JOB_URL must use http:// or https://.')
  }
  return parsed.toString()
}

/** Parse and validate OCR environment variables; fail loud on invalid values. */
export function loadOcrConfig(env: NodeJS.ProcessEnv = process.env): OcrConfig {
  const rawBackend = env.BACKEND?.trim() || DEFAULT_OCR_BACKEND
  if (!BACKENDS.includes(rawBackend as OcrBackend)) {
    throw configError(`BACKEND must be one of: ${BACKENDS.join(', ')}.`)
  }
  const backend = rawBackend as OcrBackend

  const rawEngine = env.PADDLE_OCR_ENGINE?.trim() || DEFAULT_OCR_ENGINE
  if (!ENGINES.includes(rawEngine as OcrEngine)) {
    throw configError(`PADDLE_OCR_ENGINE must be one of: ${ENGINES.join(', ')}.`)
  }
  const engine = rawEngine as OcrEngine

  const rawJobUrl = env.PADDLE_JOB_URL?.trim() || ''
  let apiUrl: string | undefined
  if (rawJobUrl) {
    apiUrl = validateHttpUrl(rawJobUrl)
  } else if (backend === 'aistudio') {
    apiUrl = DEFAULT_OCR_JOB_URL
  }

  const rawToken = env.PADDLE_OCR_TOKEN?.trim() || ''
  let token: string | undefined
  if (rawToken) {
    token = rawToken
  } else if (backend === 'aistudio') {
    throw configError('PADDLE_OCR_TOKEN is required when BACKEND=aistudio.')
  }

  const timeoutMs = parsePositiveInt(
    env,
    'KIDPILOT_OCR_TIMEOUT_MS',
    DEFAULT_OCR_TIMEOUT_MS,
  )
  const pollIntervalMs = parsePositiveInt(
    env,
    'KIDPILOT_OCR_POLL_INTERVAL_MS',
    DEFAULT_OCR_POLL_INTERVAL_MS,
  )
  const pollTimeoutMs = parsePositiveInt(
    env,
    'KIDPILOT_OCR_POLL_TIMEOUT_MS',
    DEFAULT_OCR_POLL_TIMEOUT_MS,
  )
  const rawModel = env.PADDLE_OCR_MODEL?.trim() || ''
  const maxImageBytes = parsePositiveInt(
    env,
    'KIDPILOT_OCR_MAX_IMAGE_BYTES',
    DEFAULT_OCR_MAX_IMAGE_BYTES,
  )
  const allowedDirs = parseAllowedDirs(env.KIDPILOT_OCR_ALLOWED_DIRS, env)

  const rawFixture = env.KIDPILOT_OCR_MOCK_FIXTURE?.trim() || ''
  const mockFixture = rawFixture ? resolve(rawFixture) : undefined

  const config: OcrConfig = {
    backend,
    engine,
    timeoutMs,
    pollIntervalMs,
    pollTimeoutMs,
    maxImageBytes,
    allowedDirs,
  }
  if (apiUrl !== undefined) config.apiUrl = apiUrl
  if (token !== undefined) config.token = token
  if (rawModel) config.model = rawModel
  if (mockFixture !== undefined) config.mockFixture = mockFixture
  return config
}
