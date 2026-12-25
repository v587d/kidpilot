/** Knowledge-point helpers shared by variant validation, storage, and exam context. @module */
import { isCanonicalId } from './canonical.js'
import type { VariantKnowledgePoint } from './types.js'

/** Run-relative manifest accumulating curriculum topics returned by `kidpilot_search_curriculum`. */
export const VARIANT_CURRICULUM_CANDIDATES_FILE = 'work/curriculum-topics.json'

/**
 * Normalize cached or agent-produced knowledge points into structured entries.
 * Legacy plain strings are treated as custom points (no `canonicalId`); entries
 * with a malformed `canonicalId` degrade to custom points.
 * @param value - raw `knowledgePoints` value from storage or a result manifest.
 * @returns normalized knowledge points in their original order.
 */
export function normalizeVariantKnowledgePoints(value: unknown): VariantKnowledgePoint[] {
  if (!Array.isArray(value)) return []
  const points: VariantKnowledgePoint[] = []
  for (const entry of value) {
    if (typeof entry === 'string') {
      const name = entry.trim()
      if (name) points.push({ name })
      continue
    }
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const record = entry as Record<string, unknown>
    const name = typeof record.name === 'string' ? record.name.trim() : ''
    if (!name) continue
    const canonicalId = typeof record.canonicalId === 'string' && isCanonicalId(record.canonicalId.trim())
      ? record.canonicalId.trim()
      : undefined
    points.push(canonicalId ? { name, canonicalId } : { name })
  }
  return points
}

/**
 * Extract display names for contexts that only need text (exam typesetting, prompts).
 * @param value - raw `knowledgePoints` value from storage or a result manifest.
 * @returns knowledge point names in their original order.
 */
export function variantKnowledgePointNames(value: unknown): string[] {
  return normalizeVariantKnowledgePoints(value).map((point) => point.name)
}
