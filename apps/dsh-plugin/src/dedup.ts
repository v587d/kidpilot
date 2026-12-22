import { randomBytes } from 'node:crypto'
import type { DifficultyLevel, MistakeItemRecord } from './types.js'

/** Unambiguous alphabet excluding visually confusing 0/O/1/I/l characters. */
const SHORT_ID_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz'
const DEFAULT_SHORT_ID_LENGTH = 6

/**
 * Normalize a question stem for similarity comparison.
 * Converts full-width math symbols to ASCII, lowercases, and strips whitespace/punctuation.
 */
export function normalizeStem(stem: string): string {
  return stem
    .toLowerCase()
    .replaceAll('−', '-')
    .replaceAll('—', '-')
    .replaceAll('–', '-')
    .replaceAll('×', '*')
    .replaceAll('÷', '/')
    .replaceAll('／', '/')
    .replaceAll('⋅', '*')
    .replaceAll('·', '*')
    .replaceAll('•', '*')
    .replaceAll('＝', '=')
    .replaceAll('（', '(')
    .replaceAll('）', ')')
    .replaceAll('－', '-')
    .replaceAll('＋', '+')
    .replaceAll('，', ',')
    .replaceAll('：', ':')
    .replace(/[\s\p{P}]+/gu, '')
}

/** Build the set of character 2-grams for a normalized string. */
function buildBigrams(normalized: string): Set<string> {
  const grams = new Set<string>()
  if (normalized.length === 0) return grams
  if (normalized.length === 1) {
    grams.add(normalized)
    return grams
  }
  for (let i = 0; i < normalized.length - 1; i += 1) {
    grams.add(normalized.slice(i, i + 2))
  }
  return grams
}

/**
 * Compute Jaccard similarity in [0, 1] between two question stems using normalized character 2-grams.
 */
export function computeStemSimilarity(a: string, b: string): number {
  const na = normalizeStem(a)
  const nb = normalizeStem(b)
  if (na.length === 0 && nb.length === 0) return 1
  if (na.length === 0 || nb.length === 0) return 0
  if (na === nb) return 1

  const gramsA = buildBigrams(na)
  const gramsB = buildBigrams(nb)

  let intersection = 0
  for (const g of gramsA) {
    if (gramsB.has(g)) intersection += 1
  }
  const union = gramsA.size + gramsB.size - intersection
  return union === 0 ? 0 : intersection / union
}

/** Best duplicate candidate discovered above the configured similarity threshold. */
export interface DuplicateMatch {
  item: MistakeItemRecord
  similarity: number
}

/**
 * Find the highest-similarity existing mistake item meeting `threshold` (default 0.90).
 * Returns `null` when no item meets the threshold.
 */
export function findDuplicateMistake(
  stem: string,
  existing: readonly MistakeItemRecord[],
  threshold = 0.9,
): DuplicateMatch | null {
  let best: DuplicateMatch | null = null
  for (const item of existing) {
    const similarity = computeStemSimilarity(stem, item.stem)
    if (similarity >= threshold && (best === null || similarity > best.similarity)) {
      best = { item, similarity }
    }
  }
  return best
}

/**
 * Map a 1..5 difficulty star rating to the default paper tier when none is manually specified.
 * 1..3 stars default to `A卷`, 4..5 stars default to `B卷`.
 */
export function defaultPaperTier(difficulty: DifficultyLevel): 'A卷' | 'B卷' {
  return difficulty <= 3 ? 'A卷' : 'B卷'
}

/**
 * Generate a unique 6-character readable short ID for mistake tracking and printed exams.
 */
export function generateShortId(
  existingShortIds: ReadonlySet<string> = new Set(),
  length = DEFAULT_SHORT_ID_LENGTH,
): string {
  for (let attempt = 0; attempt < 64; attempt += 1) {
    const bytes = randomBytes(length)
    let id = ''
    for (let i = 0; i < length; i += 1) {
      const byte = bytes[i] ?? 0
      id += SHORT_ID_ALPHABET[byte % SHORT_ID_ALPHABET.length]
    }
    if (!existingShortIds.has(id)) return id
  }
  throw new Error('Failed to generate a unique short ID after 64 attempts')
}
