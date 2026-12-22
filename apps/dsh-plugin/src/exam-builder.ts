import { randomUUID } from 'node:crypto'
import type {
  MistakeItemRecord,
  PaperExamItem,
  PaperExamRecord,
  PaperQuestionType,
} from './types.js'

/** Global blank-space strategy for printable exams. */
export type BlankMode = 'auto' | 'none' | 'sm' | 'md' | 'lg'

/** Supported values for the print query parameter. */
export const BLANK_MODES: readonly BlankMode[] = ['auto', 'none', 'sm', 'md', 'lg']

/** Automatic blank heights (px) by question type. */
export const AUTO_BLANK_HEIGHTS: Record<PaperQuestionType, number> = {
  choice: 36,
  judge: 36,
  fill: 64,
  essay: 128,
}

/** Fixed blank heights (px) for the global non-auto modes. */
export const BLANK_MODE_HEIGHTS: Record<Exclude<BlankMode, 'auto'>, number> = {
  none: 0,
  sm: 48,
  md: 96,
  lg: 160,
}

/**
 * Escape text for safe interpolation into HTML text nodes and attributes.
 * @param value - arbitrary user or model supplied text.
 * @returns HTML-entity escaped text.
 */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

/**
 * Infer the most useful print layout type from a Markdown/LaTeX stem.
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

/**
 * Resolve the printable blank height for one exam item.
 * @param item - item with inferred type and optional manual override.
 * @param mode - global blank mode (defaults to auto).
 * @returns height in CSS pixels; zero means no reserved blank box.
 */
export function computeBlankHeight(
  item: Pick<PaperExamItem, 'questionType' | 'blankHeightPx'>,
  mode: BlankMode = 'auto',
): number {
  if (mode !== 'auto') return BLANK_MODE_HEIGHTS[mode]
  if (typeof item.blankHeightPx === 'number' && Number.isFinite(item.blankHeightPx)) {
    return Math.max(0, Math.min(2000, Math.round(item.blankHeightPx)))
  }
  return AUTO_BLANK_HEIGHTS[item.questionType]
}

/** Alias used by UI helpers and older integrations. */
export const getBlankHeight = computeBlankHeight

/** Options for turning selected mistakes into a paper exam. */
export interface BuildExamOptions {
  id?: string
  title?: string
  now?: Date
  questionTypes?: Record<string, PaperQuestionType>
}

/**
 * Build a generated paper exam snapshot from selected mistake items.
 * Items keep their source short ID and a snapshot of the stem/answer/solution.
 * @param mistakes - selected mistake records in desired print order.
 * @param options - optional ID, title, clock and per-item layout overrides.
 * @returns a persisted-shape generated exam record.
 */
export function buildPaperExam(
  mistakes: readonly MistakeItemRecord[],
  options: BuildExamOptions = {},
): PaperExamRecord {
  const now = options.now ?? new Date()
  const dateLabel = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const items: PaperExamItem[] = mistakes.map((mistake, index) => ({
    mistakeId: mistake.id,
    shortId: mistake.shortId,
    order: index,
    stem: mistake.stem,
    answer: mistake.answer,
    solution: mistake.solution,
    questionType: options.questionTypes?.[mistake.id] ?? inferQuestionType(mistake.stem),
    blankHeightPx: null,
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

/** Options accepted by the printable HTML renderer. */
export interface RenderExamOptions {
  /** Append a separate answer/solution page. Defaults to false. */
  includeAnswerSheet?: boolean
  /** Blank-space mode; defaults to `auto`. */
  blankMode?: BlankMode
}

function renderBlank(height: number): string {
  if (height <= 0) return ''
  return `<div class="answer-blank" style="min-height:${height}px" aria-hidden="true"></div>`
}

/**
 * Render a self-contained A4 printable HTML document for one paper exam.
 * All user/model text is escaped; no external CDN or script dependency is used.
 * @param exam - paper exam record.
 * @param options - answer-sheet visibility and blank-space mode.
 * @returns complete HTML document.
 */
export function renderExamHtml(exam: PaperExamRecord, options: RenderExamOptions = {}): string {
  const includeAnswerSheet = options.includeAnswerSheet === true
  const blankMode = options.blankMode ?? 'auto'
  const items = [...exam.items].sort((a, b) => a.order - b.order)
  const questionHtml = items
    .map((item, index) => {
      const height = computeBlankHeight(item, blankMode)
      const number = index + 1
      return [
        '<article class="question">',
        '  <div class="source-id">来源 ID: ' + escapeHtml(item.shortId) + '</div>',
        '  <div class="question-head"><span class="question-number">' + number + '.</span><div class="question-stem">' + escapeHtml(item.stem) + '</div></div>',
        renderBlank(height),
        '</article>',
      ].join('\n')
    })
    .join('\n')

  const answerHtml = includeAnswerSheet
    ? [
      '<section class="answer-sheet">',
      '  <h2>参考答案与解析</h2>',
      ...items.map((item, index) => [
        '<div class="answer-row">',
        '  <div class="answer-title">' + (index + 1) + '. <span class="source-id">来源 ID: ' + escapeHtml(item.shortId) + '</span></div>',
        '  <div><strong>答案：</strong>' + escapeHtml(item.answer ?? '暂无参考答案') + '</div>',
        item.solution ? '  <div><strong>解析：</strong>' + escapeHtml(item.solution) + '</div>' : '',
        '</div>',
      ].join('\n')),
      '</section>',
    ].join('\n')
    : ''

  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '  <meta charset="utf-8" />',
    '  <meta name="viewport" content="width=device-width, initial-scale=1" />',
    '  <title>' + escapeHtml(exam.title) + ' · KidPilot</title>',
    '  <style>',
    '    :root { color-scheme: light; }',
    '    * { box-sizing: border-box; }',
    '    body { margin: 0; padding: 24px; background: #eef1f6; color: #111827; font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", system-ui, sans-serif; line-height: 1.7; }',
    '    .toolbar { max-width: 820px; margin: 0 auto 14px; display: flex; justify-content: flex-end; gap: 8px; }',
    '    .toolbar button { border: 1px solid #cbd5e1; border-radius: 8px; padding: 7px 14px; background: #fff; cursor: pointer; }',
    '    .paper { width: 210mm; min-height: 297mm; margin: 0 auto; padding: 16mm 15mm; background: #fff; box-shadow: 0 10px 30px rgba(15,23,42,.1); }',
    '    .paper-header { border-bottom: 1.5px solid #111827; padding-bottom: 10px; margin-bottom: 18px; }',
    '    .paper-header h1 { font-size: 20px; margin: 0 0 8px; text-align: center; }',
    '    .paper-meta { display: flex; justify-content: space-between; gap: 18px; font-size: 13px; color: #374151; }',
    '    .question { position: relative; padding: 12px 0 14px; border-bottom: 1px dashed #d1d5db; break-inside: avoid; page-break-inside: avoid; }',
    '    .question:last-child { border-bottom: 0; }',
    '    .source-id { float: right; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 10px; color: #9ca3af; letter-spacing: .02em; }',
    '    .question-head { display: flex; gap: 8px; align-items: flex-start; padding-right: 96px; }',
    '    .question-number { flex: none; min-width: 22px; font-weight: 700; }',
    '    .question-stem { white-space: pre-wrap; font-size: 14px; }',
    '    .answer-blank { margin-top: 8px; border-radius: 6px; background-image: linear-gradient(to bottom, transparent 23px, #e5e7eb 24px); background-size: 100% 24px; }',
    '    .answer-sheet { margin-top: 24px; padding-top: 18px; border-top: 2px solid #111827; page-break-before: always; break-before: page; }',
    '    .answer-sheet h2 { font-size: 17px; margin: 0 0 12px; }',
    '    .answer-row { padding: 9px 0; border-bottom: 1px dashed #d1d5db; font-size: 13px; break-inside: avoid; }',
    '    .answer-title { font-weight: 600; margin-bottom: 3px; }',
    '    @page { size: A4; margin: 0; }',
    '    @media print {',
    '      body { padding: 0; background: #fff; }',
    '      .no-print { display: none !important; }',
    '      .paper { width: auto; min-height: auto; margin: 0; padding: 15mm 14mm; box-shadow: none; }',
    '    }',
    '    @media (max-width: 860px) { body { padding: 10px; } .paper { width: 100%; min-height: 0; padding: 18px; } }',
    '  </style>',
    '</head>',
    '<body>',
    '  <div class="toolbar no-print"><button type="button" onclick="window.print()">打印 / 保存 PDF</button></div>',
    '  <main class="paper">',
    '    <header class="paper-header">',
    '      <h1>' + escapeHtml(exam.title) + '</h1>',
    '      <div class="paper-meta"><span>姓名：____________</span><span>日期：____________</span><span>得分：________</span></div>',
    '    </header>',
    '    <section class="questions">',
    questionHtml || '    <p>这份试卷暂时没有题目。</p>',
    '    </section>',
    answerHtml ? '    ' + answerHtml : '',
    '  </main>',
    '</body>',
    '</html>',
    '',
  ].filter((line) => line !== '').join('\n')
}

/** Alias for integrations that name the renderer by its output format. */
export const renderExamPrintableHtml = renderExamHtml
/** Additional alias used by printable-preview callers. */
export const renderPrintableExamHtml = renderExamHtml
