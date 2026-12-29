/**
 * Validation and normalization helpers for review materials and material-parse results.
 * Material sources are intentionally not distinguished (ADR 0007 §2.3).
 * @module
 */
import { isCanonicalId } from './canonical.js'
import { REVIEW_MATERIAL_KINDS } from './review-plan.js'
import type { MaterialQuestion, ReviewMaterialKind } from './types.js'

/** Maximum material text characters. */
export const MAX_MATERIAL_TEXT_CHARS = 200_000
/** Maximum extracted questions per material. */
export const MAX_MATERIAL_QUESTIONS = 200
/** Maximum knowledge points per material/question. */
export const MAX_MATERIAL_KNOWLEDGE_POINTS = 30

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Normalize a material kind, defaulting to `supplement` when omitted/invalid. */
export function normalizeMaterialKind(value: unknown): ReviewMaterialKind {
  return typeof value === 'string' && (REVIEW_MATERIAL_KINDS as readonly string[]).includes(value)
    ? value as ReviewMaterialKind
    : 'supplement'
}

/** Normalize an untrusted knowledge point list. */
export function normalizeKnowledgePoints(value: unknown, label = 'knowledgePoints'): { ok: true; points: Array<{ name: string; canonicalId?: string }> } | { ok: false; message: string } {
  if (value === undefined || value === null) return { ok: true, points: [] }
  if (!Array.isArray(value)) return { ok: false, message: `${label} 必须是数组。` }
  if (value.length > MAX_MATERIAL_KNOWLEDGE_POINTS) return { ok: false, message: `${label} 最多 ${MAX_MATERIAL_KNOWLEDGE_POINTS} 个。` }
  const points: Array<{ name: string; canonicalId?: string }> = []
  const seen = new Set<string>()
  for (const [index, raw] of value.entries()) {
    if (!isRecord(raw)) return { ok: false, message: `${label}[${index}] 必须是对象。` }
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    if (!name || name.length > 80) return { ok: false, message: `${label}[${index}].name 必须是 1–80 字。` }
    let canonicalId: string | undefined
    if (raw.canonicalId !== undefined && raw.canonicalId !== null && raw.canonicalId !== '') {
      if (typeof raw.canonicalId !== 'string' || !isCanonicalId(raw.canonicalId.trim())) {
        return { ok: false, message: `${label}[${index}].canonicalId 必须是合法 canonical ID。` }
      }
      canonicalId = raw.canonicalId.trim()
    }
    const key = `${canonicalId ?? ''}|${name}`
    if (seen.has(key)) continue
    seen.add(key)
    points.push(canonicalId ? { name, canonicalId } : { name })
  }
  return { ok: true, points }
}

function normalizeChoices(value: unknown): { ok: true; choices?: Array<{ key: string; text: string }> } | { ok: false; message: string } {
  if (value === undefined || value === null) return { ok: true }
  if (!Array.isArray(value)) return { ok: false, message: 'choices 必须是数组。' }
  if (value.length > 10) return { ok: false, message: 'choices 最多 10 项。' }
  const choices: Array<{ key: string; text: string }> = []
  for (const [index, raw] of value.entries()) {
    if (!isRecord(raw)) return { ok: false, message: `choices[${index}] 必须是对象。` }
    const key = typeof raw.key === 'string' ? raw.key.trim() : ''
    const text = typeof raw.text === 'string' ? raw.text.trim() : ''
    if (!key || !text || key.length > 8 || text.length > 500) {
      return { ok: false, message: `choices[${index}] 需要 key 与 text。` }
    }
    choices.push({ key, text })
  }
  return { ok: true, choices }
}

/** Normalize untrusted extracted material questions. */
export function normalizeMaterialQuestions(value: unknown): { ok: true; questions: MaterialQuestion[] } | { ok: false; message: string } {
  if (value === undefined || value === null) return { ok: true, questions: [] }
  if (!Array.isArray(value)) return { ok: false, message: 'questions 必须是数组。' }
  if (value.length > MAX_MATERIAL_QUESTIONS) return { ok: false, message: `questions 最多 ${MAX_MATERIAL_QUESTIONS} 道。` }
  const questions: MaterialQuestion[] = []
  const seenIds = new Set<string>()
  for (const [index, raw] of value.entries()) {
    if (!isRecord(raw)) return { ok: false, message: `questions[${index}] 必须是对象。` }
    const stem = typeof raw.stem === 'string' ? raw.stem.trim() : ''
    if (!stem || stem.length > 4000) return { ok: false, message: `questions[${index}].stem 必须是 1–4000 字。` }
    let id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 80) : `q_${index + 1}`
    if (seenIds.has(id)) id = `${id}_${index + 1}`
    seenIds.add(id)
    const choices = normalizeChoices(raw.choices)
    if (!choices.ok) return { ok: false, message: `questions[${index}].${choices.message}` }
    const points = normalizeKnowledgePoints(raw.knowledgePoints, `questions[${index}].knowledgePoints`)
    if (!points.ok) return points
    const answer = raw.answer === undefined || raw.answer === null ? null : String(raw.answer).slice(0, 4000)
    const solution = raw.solution === undefined || raw.solution === null ? null : String(raw.solution).slice(0, 8000)
    const accept = Array.isArray(raw.accept)
      ? raw.accept.filter((entry): entry is string => typeof entry === 'string').map((entry) => entry.slice(0, 500)).slice(0, 20)
      : undefined
    const question: MaterialQuestion = {
      id,
      stem,
      ...(choices.choices && choices.choices.length > 0 ? { choices: choices.choices } : {}),
      answer,
      solution,
      ...(accept && accept.length > 0 ? { accept } : {}),
      ...(typeof raw.type === 'string' && raw.type.trim() ? { type: raw.type.trim().slice(0, 20) } : {}),
      knowledgePoints: points.points,
      required: raw.required === true,
    }
    questions.push(question)
  }
  return { ok: true, questions }
}

/** Validate a structured `material-parse` AI result. */
export function validateMaterialParseData(value: unknown): { ok: true; data: { title: string; kind: ReviewMaterialKind; summary: string | null; knowledgePoints: Array<{ name: string; canonicalId?: string }>; questions: MaterialQuestion[] } } | { ok: false; message: string } {
  if (!isRecord(value)) return { ok: false, message: '材料解析结果必须是对象。' }
  const requiredKeys = ['title', 'kind', 'summary', 'knowledgePoints', 'questions'] as const
  const allowed = new Set<string>(requiredKeys)
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) return { ok: false, message: `结果包含未知字段 "${key}"。` }
  }
  for (const key of requiredKeys) {
    if (!(key in value)) return { ok: false, message: `结果缺少字段 "${key}"。` }
  }
  const title = typeof value.title === 'string' ? value.title.trim() : ''
  if (!title || title.length > 120) return { ok: false, message: 'title 必须是 1–120 字。' }
  if (typeof value.kind !== 'string' || !(REVIEW_MATERIAL_KINDS as readonly string[]).includes(value.kind)) {
    return { ok: false, message: 'kind 无效。' }
  }
  let summary: string | null = null
  if (value.summary !== undefined && value.summary !== null) {
    if (typeof value.summary !== 'string' || value.summary.length > 500) return { ok: false, message: 'summary 必须是不超过 500 字的字符串或 null。' }
    summary = value.summary.trim() || null
  }
  if (!Array.isArray(value.knowledgePoints)) return { ok: false, message: 'knowledgePoints 必须是数组。' }
  if (!Array.isArray(value.questions)) return { ok: false, message: 'questions 必须是数组。' }
  const points = normalizeKnowledgePoints(value.knowledgePoints)
  if (!points.ok) return { ok: false, message: points.message }
  const questions = normalizeMaterialQuestions(value.questions)
  if (!questions.ok) return { ok: false, message: questions.message }
  return {
    ok: true,
    data: {
      title,
      kind: value.kind as ReviewMaterialKind,
      summary,
      knowledgePoints: points.points,
      questions: questions.questions,
    },
  }
}
