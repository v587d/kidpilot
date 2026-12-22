/** Pure OCR-to-draft conversion for the bulk intake workflow. @module */

/** Minimal OCR block shape consumed by the intake splitter. */
export interface IntakeOcrBlock {
  type?: string
  text?: string
  confidence?: number
}

/** Minimal OCR page shape consumed by the intake splitter. */
export interface IntakeOcrPage {
  pageIndex?: number
  markdown?: string
  blocks?: IntakeOcrBlock[]
  /** Figure crops referenced by the page markdown, keyed by the `imgs/...` path. */
  images?: Record<string, string>
}

/** Minimal OCR result shape returned by `ocr_parse_page` in JSON mode. */
export interface IntakeOcrResult {
  engine?: string
  backend?: string
  pages?: IntakeOcrPage[]
  warnings?: string[]
}

/** One figure crop resolved from OCR markdown images, referenced by a `kp-figure:<key>` token. */
export interface IntakeFigure {
  key: string
  dataUrl: string
  source: string
}

/** One editable question draft produced by OCR and held until user confirmation. */
export interface IntakeQuestionDraft {
  id: string
  include: boolean
  originalImageRef: string
  sourceName: string
  sourcePage: number
  stem: string
  wrongAnswer: string
  answer: string
  solution: string
  mistakeType: string
  mistakeTypes: string[]
  subject: string
  difficulty: number
  paperTier: string
  gradeTerm: string
  notebookId: string
  topicTags: string
  canonicalTopicIds: string
  prerequisiteIds: string
  gradingSource: 'deterministic'
  ocrConfidence: number | null
  /** Figure crops referenced by the stem; present until the route persists them as uploads. */
  figures?: IntakeFigure[]
}

/** Input for converting one OCR page result into intake drafts. */
export interface BuildIntakeDraftsInput {
  imageRef: string
  fileName: string
  ocr: IntakeOcrResult
}

/** Drafts plus non-sensitive recognition metadata for one image. */
export interface BuildIntakeDraftsResult {
  drafts: IntakeQuestionDraft[]
  warnings: string[]
  pageCount: number
  engine: string
  backend: string
}

type SplitMode = 'top' | 'paren' | 'blank'

const HTML_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  times: '×',
  divide: '÷',
  minus: '−',
}

function decodeHtmlEntity(entity: string): string {
  const body = entity.slice(1, -1)
  if (body.startsWith('#x') || body.startsWith('#X')) {
    const code = Number.parseInt(body.slice(2), 16)
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
  }
  if (body.startsWith('#')) {
    const code = Number.parseInt(body.slice(1), 10)
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
  }
  return HTML_ENTITIES[body.toLowerCase()] ?? entity
}

/** Options for {@link normalizeOcrMarkdown}. */
export interface NormalizeOcrMarkdownOptions {
  /** Figure crops keyed by markdown relative path (for example `imgs/img_in_image_box_....jpg`). */
  images?: Record<string, string>
  /** Collects figure crops referenced by the normalized markdown. */
  figures?: IntakeFigure[]
}

function normalizeImageSource(value: string): string {
  return String(value ?? '').trim().replace(/^['"]|['"]$/g, '').replace(/^\.?\//, '')
}

function isOcrFigureSource(src: string, imageMap: Map<string, string>): boolean {
  if (!src) return false
  if (imageMap.has(src) || imageMap.has(`imgs/${src}`)) return true
  return /^imgs\//i.test(src) || /img_in_image_box_/i.test(src)
}

/**
 * Normalize PaddleOCR-style page Markdown into clean Markdown / LaTeX text.
 * HTML wrappers and `imgs/...` crop links become `![图](kp-figure:<key>)`
 * tokens when the matching crop is present in `options.images` (collected into
 * `options.figures`), or a readable `[图]` placeholder otherwise. Also converts
 * `\(...\)` / `\[...\]` delimiters to `$...$` / `$$...$$` and removes leftover
 * tags and entities. Already-resolved Markdown images (uploaded URLs or
 * `kp-figure:` tokens) are preserved as-is.
 * @param markdown - raw page markdown returned by `ocr_parse_page`.
 * @param options - optional figure crops keyed by markdown path.
 * @returns normalized markdown that is safe to store and render as a stem.
 */
export function normalizeOcrMarkdown(
  markdown: string,
  options: NormalizeOcrMarkdownOptions = {},
): string {
  let text = String(markdown ?? '').replace(/\r\n?/g, '\n')
  if (!text.trim()) return ''
  const imageMap = new Map<string, string>()
  if (options.images) {
    for (const [key, value] of Object.entries(options.images)) {
      if (typeof value !== 'string' || !value.trim()) continue
      const normalizedKey = normalizeImageSource(key)
      if (normalizedKey) imageMap.set(normalizedKey, value)
    }
  }
  const figures = options.figures ?? []
  const figureKeys = new Map<string, string>()
  const resolveFigure = (src: string): string => {
    const dataUrl = imageMap.get(src) ?? imageMap.get(`imgs/${src}`)
    if (!dataUrl) return '[图]'
    const existing = figureKeys.get(src)
    if (existing) return `![图](kp-figure:${existing})`
    const key = `fig-${figures.length + 1}`
    figures.push({ key, dataUrl, source: src })
    figureKeys.set(src, key)
    return `![图](kp-figure:${key})`
  }
  // Drop non-content blocks and comments first.
  text = text.replace(/<!--[\s\S]*?-->/g, '')
  text = text.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
  // Markdown image links: OCR crop links resolve to real figures when available,
  // otherwise keep a visible placeholder instead of a dead link.
  text = text.replace(
    /!\[[^\]]*\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/gi,
    (match, rawSrc: string) => {
      const src = normalizeImageSource(rawSrc)
      if (!isOcrFigureSource(src, imageMap)) return match
      return resolveFigure(src)
    },
  )
  // HTML images (PaddleOCR-VL wraps figures in centered divs).
  text = text.replace(/<img\b[^>]*>/gi, (tag) => {
    const srcMatch = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag)
    const src = normalizeImageSource(srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '')
    if (!src || !isOcrFigureSource(src, imageMap)) return '[图]'
    return resolveFigure(src)
  })
  // Block and inline structure.
  text = text.replace(/<br\s*\/?>(?![ \t]*\n)/gi, '\n')
  text = text.replace(/<\/(?:p|div|li|h[1-6])\s*>(?![ \t]*\n)/gi, '\n')
  text = text.replace(/<\/?(?:p|div|section|article|header|footer|main|figure|figcaption|center|li|ul|ol|h[1-6])\b[^>]*>/gi, '')
  text = text.replace(/<\s*(?:strong|b)\b[^>]*>([\s\S]*?)<\s*\/\s*(?:strong|b)\s*>/gi, '**$1**')
  text = text.replace(/<\s*(?:em|i)\b[^>]*>([\s\S]*?)<\s*\/\s*(?:em|i)\s*>/gi, '*$1*')
  text = text.replace(/<\s*sup\b[^>]*>([\s\S]*?)<\s*\/\s*sup\s*>/gi, '^{$1}')
  text = text.replace(/<\s*sub\b[^>]*>([\s\S]*?)<\s*\/\s*sub\s*>/gi, '_{$1}')
  text = text.replace(/<\s*(?:td|th)\b[^>]*>/gi, '| ')
  text = text.replace(/<\s*\/\s*(?:td|th)\s*>/gi, ' ')
  text = text.replace(/<\s*\/\s*tr\s*>/gi, '\n')
  text = text.replace(/<\/?(?:table|thead|tbody|tfoot|tr|colgroup|col|caption)\b[^>]*>/gi, '')
  // Any remaining tag-like markup is removed while keeping inner text.
  text = text.replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s[^>\n]*)?\/?>/g, '')
  text = text.replace(/&(#[xX]?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match) => decodeHtmlEntity(match))
  // LaTeX delimiters used by some OCR engines.
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_match, inner: string) => `$${inner.trim()}$`)
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_match, inner: string) => `$$${inner.trim()}$$`)
  // Clean line-level whitespace without touching indentation inside content.
  text = text.split('\n')
    .map((line) => line.replace(/[ \t]+$/g, '').replace(/^[ \t]+$/g, ''))
    .join('\n')
  text = text.replace(/\n{3,}/g, '\n\n')
  return text.trim()
}

function countFigurePlaceholders(markdown: string): number {
  const withoutFigures = markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, '')
  return (withoutFigures.match(/\[图\]/g) ?? []).length
}

function figuresForStem(stem: string, figures: IntakeFigure[]): IntakeFigure[] {
  if (figures.length === 0) return []
  const used: IntakeFigure[] = []
  const pattern = /!\[[^\]]*\]\(kp-figure:([^)\s]+)\)/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(stem)) !== null) {
    const key = match[1]
    if (used.some((figure) => figure.key === key)) continue
    const figure = figures.find((item) => item.key === key)
    if (figure) used.push(figure)
  }
  return used
}

const TOP_MARKERS: RegExp[] = [
  /^\s*第\s*\d{1,3}\s*题\s*[.、．:：]?\s*/,
  /^\s*\d{1,3}\s*[.、．:：)）](?!\d)\s*/,
  /^\s*[一二三四五六七八九十百]+\s*[、.．]\s*/,
]
const PAREN_MARKER = /^\s*[（(]\s*\d{1,3}\s*[)）]\s*/
// Labeled student answers. PaddleOCR-VL recognizes handwriting as ordinary
// text, so only explicit labels (作答：/我的答案：/学生作答：/错误作答： and the
// common homework shorthand 答：/答案：) can be separated from the stem
// automatically; 参考答案/正确答案/标准答案/解答 labels are left in the stem.
const ANSWER_LINE = /(?:(?:我的答案|学生作答|错误作答|作答)|(?<![参考正标准解确])(?:答案|答))\s*[:：]\s*([^\n]+)/
const SECTION_HEADING = /^(?:第[一二三四五六七八九十]+(?:部分|节)|[一二三四五六七八九十]+[、.．]?)?(?:选择题|填空题|判断题|解答题|计算题|应用题|综合题|阅读理解|完形填空|听力|作文|附加题|基础知识|积累运用)(?:[（(][^）)]*[）)])?$/

function stripMarker(line: string, mode: SplitMode): { rest: string; marker: string } | null {
  if (mode === 'top') {
    for (const pattern of TOP_MARKERS) {
      const match = pattern.exec(line)
      if (match) return { rest: line.slice(match[0].length), marker: match[0].trim() }
    }
    return null
  }
  if (mode === 'paren') {
    const match = PAREN_MARKER.exec(line)
    return match ? { rest: line.slice(match[0].length), marker: match[0].trim() } : null
  }
  return null
}

function isDecorativeLine(line: string): boolean {
  const trimmed = line.trim()
  return trimmed.length === 0
    || /^#{1,6}\s+/.test(trimmed)
    || /^[-*_]{3,}$/.test(trimmed)
}

function isSectionHeading(text: string): boolean {
  const compact = text.replace(/[\s:：]+/g, '')
  return compact.length > 0 && compact.length <= 40 && SECTION_HEADING.test(compact)
}

function cleanChunk(lines: string[]): string {
  return lines
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function splitNumbered(lines: string[], mode: 'top' | 'paren'): string[] {
  const chunks: string[][] = []
  let current: string[] | null = null
  for (const line of lines) {
    if (isDecorativeLine(line)) continue
    const marker = stripMarker(line, mode)
    if (marker) {
      if (current) chunks.push(current)
      current = marker.rest.trim().length > 0 ? [marker.rest.trim()] : []
      continue
    }
    if (current) current.push(line)
  }
  if (current) chunks.push(current)
  return chunks.map(cleanChunk).filter((chunk) => chunk.length > 0 && !isSectionHeading(chunk))
}

function splitNormalizedQuestions(text: string): string[] {
  if (!text.trim()) return []
  const lines = text.split('\n')
  if (lines.some((line) => stripMarker(line, 'top') !== null)) return splitNumbered(lines, 'top')
  if (lines.some((line) => stripMarker(line, 'paren') !== null)) return splitNumbered(lines, 'paren')
  return text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !/^#{1,6}\s+/.test(part) && !isSectionHeading(part))
}

/**
 * Split one OCR page into question-sized text chunks.
 * Top-level numeric markers win; parenthesized markers are used only when no
 * top-level numbering exists; otherwise blank lines separate questions.
 * @param markdown - page markdown from `ocr_parse_page`.
 * @returns cleaned question chunks in reading order.
 */
export function splitOcrQuestions(markdown: string): string[] {
  return splitNormalizedQuestions(normalizeOcrMarkdown(markdown))
}

function extractWrongAnswer(text: string): { stem: string; wrongAnswer: string } {
  const match = ANSWER_LINE.exec(text)
  if (!match) return { stem: text, wrongAnswer: '' }
  return {
    stem: text.replace(match[0], '').trim(),
    wrongAnswer: match[1]!.trim(),
  }
}

function average(values: number[]): number | null {
  if (values.length === 0) return null
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 100) / 100
}

function confidenceForChunk(chunk: string, blocks: IntakeOcrBlock[]): number | null {
  const known = blocks.filter(
    (block): block is IntakeOcrBlock & { text: string; confidence: number } =>
      typeof block.text === 'string'
      && block.text.trim().length > 0
      && typeof block.confidence === 'number'
      && Number.isFinite(block.confidence),
  )
  if (known.length === 0) return null
  const matched = known.filter((block) => chunk.includes(block.text.trim()))
  return average((matched.length > 0 ? matched : known).map((block) => block.confidence))
}

/**
 * Convert one OCR result into confirmation drafts for a single uploaded image.
 * Drafts remain client-side until the user explicitly confirms import.
 * @param input - uploaded image reference, original file name, and OCR result.
 * @returns editable drafts and non-sensitive metadata.
 */
export function buildIntakeDrafts(input: BuildIntakeDraftsInput): BuildIntakeDraftsResult {
  const pages = Array.isArray(input.ocr.pages) ? input.ocr.pages : []
  const drafts: IntakeQuestionDraft[] = []
  const warnings = Array.isArray(input.ocr.warnings)
    ? input.ocr.warnings.filter((warning): warning is string => typeof warning === 'string')
    : []
  pages.forEach((page, pageIndex) => {
    const blocks = Array.isArray(page.blocks) ? page.blocks : []
    const rawMarkdown = typeof page.markdown === 'string' && page.markdown.trim().length > 0
      ? page.markdown
      : blocks.map((block) => block.text ?? '').join('\n')
    const pageImages = page.images && typeof page.images === 'object' && !Array.isArray(page.images)
      ? page.images
      : undefined
    const pageFigures: IntakeFigure[] = []
    const markdown = normalizeOcrMarkdown(rawMarkdown, { images: pageImages, figures: pageFigures })
    const placeholderCount = countFigurePlaceholders(markdown)
    if (placeholderCount > 0) {
      warnings.push(`第 ${pageIndex + 1} 页有 ${placeholderCount} 处插图未能取得原图，已用 [图] 占位，请对照左侧原图核对。`)
    }
    const chunks = splitNormalizedQuestions(markdown)
    if (chunks.length === 0) {
      warnings.push(`第 ${pageIndex + 1} 页没有识别到题目文字。`)
      return
    }
    chunks.forEach((chunk, chunkIndex) => {
      const { stem, wrongAnswer } = extractWrongAnswer(chunk)
      if (!stem) return
      drafts.push({
        id: `${input.imageRef}:${pageIndex + 1}:${chunkIndex + 1}`,
        include: true,
        originalImageRef: input.imageRef,
        sourceName: input.fileName,
        sourcePage: pageIndex + 1,
        stem,
        wrongAnswer,
        answer: '',
        solution: '',
        mistakeType: '',
        mistakeTypes: [],
        subject: '',
        difficulty: 3,
        paperTier: '',
        gradeTerm: '',
        notebookId: '',
        topicTags: '',
        canonicalTopicIds: '',
        prerequisiteIds: '',
        gradingSource: 'deterministic',
        ocrConfidence: confidenceForChunk(chunk, blocks),
        figures: figuresForStem(stem, pageFigures),
      })
    })
  })
  return {
    drafts,
    warnings,
    pageCount: pages.length,
    engine: typeof input.ocr.engine === 'string' ? input.ocr.engine : 'unknown',
    backend: typeof input.ocr.backend === 'string' ? input.ocr.backend : 'unknown',
  }
}
