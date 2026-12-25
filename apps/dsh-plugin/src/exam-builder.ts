import { randomUUID } from 'node:crypto'
import type {
  CachedVariant,
  MistakeItemRecord,
  PaperExamItem,
  PaperExamRecord,
  PaperQuestionType,
} from './types.js'

/**
 * Infer the most useful question type from a Markdown/LaTeX stem.
 * @param stem - question stem.
 * @returns one of choice, judge, fill, essay.
 */
export function inferQuestionType(stem: string): PaperQuestionType {
  const text = stem.trim()
  if (
    /(?:^|\n)\s*[A-D][.、．:：)]/i.test(text)
    || /(?:^|\s)[A-D][.、．]\s*\S/.test(text)
    || /选择|选项/.test(text)
  ) {
    return 'choice'
  }
  if (/判断|对错|是否正确|正确的打|错误的打/.test(text)) return 'judge'
  if (/填空|_{2,}|＿{2,}|（\s*）|\(\s*\)/.test(text)) return 'fill'
  return 'essay'
}

/** Options for turning selected mistakes into a paper exam record. */
export interface BuildExamOptions {
  id?: string
  title?: string
  now?: Date
  questionTypes?: Record<string, PaperQuestionType>
}

/** One exam source: the original mistake or its cached variant question. */
export interface PaperExamSource {
  mistake: MistakeItemRecord
  kind: 'mistake' | 'variant'
  /** Cached variant used when `kind` is `variant`. */
  variant?: CachedVariant | null
}

/**
 * Build a generated paper exam snapshot from ordered mistake/variant sources.
 * Original mistakes keep their own stem/answer; variant entries use the cached
 * variant stem/answer while still pointing at the source mistake for result backfill.
 * @param sources - ordered exam sources.
 * @param options - optional ID, title, clock and per-item question-type overrides.
 * @returns a persisted-shape generated exam record.
 */
export function buildPaperExamFromSources(
  sources: readonly PaperExamSource[],
  options: BuildExamOptions = {},
): PaperExamRecord {
  const now = options.now ?? new Date()
  const dateLabel = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const items: PaperExamItem[] = sources.map((source, index) => {
    const mistake = source.mistake
    const variant = source.kind === 'variant' ? source.variant ?? mistake.cachedVariant : null
    const isVariant = source.kind === 'variant' && variant !== null
    const stem = isVariant ? variant!.stem : mistake.stem
    const item: PaperExamItem = {
      mistakeId: mistake.id,
      shortId: mistake.shortId,
      order: index,
      stem,
      answer: isVariant ? variant!.answer : mistake.answer,
      solution: isVariant ? (variant!.solution ?? null) : mistake.solution,
      questionType: options.questionTypes?.[mistake.id] ?? inferQuestionType(stem),
      attempts: [],
    }
    if (isVariant) {
      item.kind = 'variant'
      if (variant!.runId) item.sourceRunId = variant!.runId
    }
    return item
  })
  return {
    id: options.id ?? `exam_${randomUUID()}`,
    title: options.title?.trim() || `错题练习 · ${dateLabel}`,
    status: 'generated',
    items,
    createdAt: now.toISOString(),
    completedAt: null,
  }
}

/**
 * Build a generated paper exam snapshot from selected mistake items.
 * Items keep their source short ID and a snapshot of the stem/answer/solution.
 * @param mistakes - selected mistake records in desired order.
 * @param options - optional ID, title, clock and per-item question-type overrides.
 * @returns a persisted-shape generated exam record.
 */
export function buildPaperExam(
  mistakes: readonly MistakeItemRecord[],
  options: BuildExamOptions = {},
): PaperExamRecord {
  return buildPaperExamFromSources(mistakes.map((mistake) => ({ mistake, kind: 'mistake' as const })), options)
}

/** Alias for callers that prefer a verb matching the domain. */
export const createPaperExam = buildPaperExam
/** Alias for callers that name the builder simply `buildExam`. */
export const buildExam = buildPaperExam
