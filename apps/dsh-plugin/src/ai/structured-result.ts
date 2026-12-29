/** Shared helpers for one-shot structured `result.json` features. @module */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Result manifest file written by the agent inside the run directory. */
export const STRUCTURED_RESULT_FILE = 'result.json'
/** Maximum accepted size of one structured `result.json` (128 KiB). */
export const STRUCTURED_MAX_RESULT_BYTES = 128 * 1024

/**
 * Test whether a value is a plain JSON object.
 * @param value - candidate value.
 * @returns whether the value is a non-array object.
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Read and parse `<runDir>/result.json` with size and object checks.
 * @param runDir - absolute run directory.
 * @returns the parsed object or a precise validation failure message.
 */
export function readStructuredResult(
  runDir: string,
): { ok: true; parsed: Record<string, unknown>; resultPath: string } | { ok: false; message: string } {
  const resultPath = join(runDir, STRUCTURED_RESULT_FILE)
  if (!existsSync(resultPath)) {
    return { ok: false, message: `未找到结果文件 ${STRUCTURED_RESULT_FILE}。请把最终结果写到 ${resultPath}，只写 JSON，不要代码块围栏。` }
  }
  let rawText: string
  try {
    const stat = statSync(resultPath)
    if (!stat.isFile()) return { ok: false, message: `${STRUCTURED_RESULT_FILE} 不是普通文件。` }
    if (stat.size > STRUCTURED_MAX_RESULT_BYTES) return { ok: false, message: `${STRUCTURED_RESULT_FILE} 超过大小上限。` }
    rawText = readFileSync(resultPath, 'utf8').replace(/^\uFEFF/, '').trim()
  } catch {
    return { ok: false, message: `无法读取 ${STRUCTURED_RESULT_FILE}。` }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch (error) {
    return { ok: false, message: `${STRUCTURED_RESULT_FILE} 不是合法 JSON：${error instanceof Error ? error.message : '解析失败'}。` }
  }
  if (!isRecord(parsed)) return { ok: false, message: `${STRUCTURED_RESULT_FILE} 顶层必须是 JSON 对象。` }
  return { ok: true, parsed, resultPath }
}

/**
 * Reject unknown top-level keys in a structured result manifest.
 * @param parsed - parsed result object.
 * @param allowed - allowed top-level field names.
 * @returns an error message or null when every key is allowed.
 */
export function rejectUnknownResultKeys(parsed: Record<string, unknown>, allowed: readonly string[]): string | null {
  for (const key of Object.keys(parsed)) {
    if (!allowed.includes(key)) {
      return `${STRUCTURED_RESULT_FILE} 包含不支持的字段 "${key}"；只允许 ${allowed.join('、')}（本功能不产生文件产物）。`
    }
  }
  return null
}

/**
 * Validate a plain text field length after trimming.
 * @param value - raw field value.
 * @param label - field label for messages.
 * @param min - minimum trimmed length.
 * @param max - maximum trimmed length.
 * @returns trimmed string or an error message.
 */
export function readTrimmedText(
  value: unknown,
  label: string,
  min: number,
  max: number,
): { ok: true; text: string } | { ok: false; message: string } {
  if (typeof value !== 'string') return { ok: false, message: `${label} 必须是字符串。` }
  const text = value.trim()
  if (text.length < min || text.length > max) {
    return { ok: false, message: `${label} 长度必须在 ${min}–${max} 字符之间。` }
  }
  return { ok: true, text }
}
