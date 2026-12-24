import { randomUUID } from 'node:crypto'
import type {
  MistakeItemRecord,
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
  const now = options.now ?? new Date()
  const dateLabel = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const items = mistakes.map((mistake, index) => ({
    mistakeId: mistake.id,
    shortId: mistake.shortId,
    order: index,
    stem: mistake.stem,
    answer: mistake.answer,
    solution: mistake.solution,
    questionType: options.questionTypes?.[mistake.id] ?? inferQuestionType(mistake.stem),
    attempts: [],
  }))
  return {
    id: options.id ?? `exam_${randomUUID()}`,
    title: options.title?.trim() || `错题练习 · ${dateLabel}`,
    status: 'generated',
    items,
    createdAt: now.toISOString(),
    completedAt: null,
  }
}

/** Alias for callers that prefer a verb matching the domain. */
export const createPaperExam = buildPaperExam
/** Alias for callers that name the builder simply `buildExam`. */
export const buildExam = buildPaperExam
