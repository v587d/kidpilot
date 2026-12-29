/** Shared input/mistake-context helpers for one-shot mistake-scoped AI features. @module */
import { isCanonicalId } from '../canonical.js'
import { requireMistake } from '../domain.js'
import { KIDPILOT_INVALID_INPUT, kidpilotError } from '../errors.js'
import type { MistakeItemRecord } from '../types.js'
import type { AiPrepareDeps } from './feature.js'
import { isRecord } from './structured-result.js'

/**
 * Parse a `{ mistakeId }`-only feature input and load the source mistake.
 * @param raw - untrusted request payload.
 * @param deps - store/config dependencies.
 * @returns validated mistake ID and record.
 */
export function parseMistakeIdInput(raw: unknown, deps: AiPrepareDeps): { mistakeId: string; mistake: MistakeItemRecord } {
  if (!isRecord(raw)) throw kidpilotError(KIDPILOT_INVALID_INPUT, '请求内容必须是对象。')
  for (const key of Object.keys(raw)) {
    if (key !== 'mistakeId') throw kidpilotError(KIDPILOT_INVALID_INPUT, `不支持的字段：${key}`)
  }
  if (typeof raw.mistakeId !== 'string' || raw.mistakeId.trim().length === 0 || raw.mistakeId.length > 120) {
    throw kidpilotError(KIDPILOT_INVALID_INPUT, 'mistakeId 必须是非空的错题 ID。')
  }
  const mistakeId = raw.mistakeId.trim()
  const mistake = requireMistake(deps.store, mistakeId)
  return { mistakeId: mistake.id, mistake }
}

/**
 * Project a mistake into a compact, non-sensitive context object for prompts and validation.
 * @param item - stored mistake.
 * @returns plain JSON context object.
 */
export function contextMistake(item: MistakeItemRecord): Record<string, unknown> {
  return {
    id: item.id,
    shortId: item.shortId,
    stem: item.stem,
    answer: item.answer,
    solution: item.solution,
    wrongAnswer: item.wrongAnswer,
    mistakeTypes: item.mistakeTypes ?? (item.mistakeType ? [item.mistakeType] : []),
    subject: item.subject ?? null,
    gradeTerm: item.gradeTerm,
    difficulty: item.difficulty,
    paperTier: item.paperTier,
    topicTags: item.topicTags,
    canonicalTopicIds: (item.canonicalTopicIds ?? []).filter(isCanonicalId),
    customKnowledgePoints: item.customKnowledgePoints ?? [],
    prerequisiteIds: (item.prerequisiteIds ?? []).filter(isCanonicalId),
  }
}

/**
 * Compare two string arrays for exact order-sensitive equality.
 * @param left - first list.
 * @param right - second list.
 * @returns whether both lists contain the same strings in the same order.
 */
export function sameStringList(left: readonly string[] | undefined, right: readonly string[] | undefined): boolean {
  const a = left ?? []
  const b = right ?? []
  return a.length === b.length && a.every((value, index) => value === b[index])
}

/**
 * ISO timestamp helper shared by feature modules.
 * @returns current time as an ISO string.
 */
export function isoNow(): string {
  return new Date().toISOString()
}
