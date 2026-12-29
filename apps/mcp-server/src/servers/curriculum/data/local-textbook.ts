import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { CodedError } from '../../../shared/errors.js'
import type { DataStore } from './loader.js'
import type { CatalogBook, CatalogNode } from './types.js'

/** Legal note shown whenever a textbook file is missing or referenced. */
export const TEXTBOOK_PERSONAL_USE_NOTE =
  '仅限个人学习使用；请自行确认有权获取该教材，不要再分发。'

/** Local availability states for one textbook copy. */
export type LocalTextbookStatus = 'ready' | 'pdf_only' | 'missing' | 'invalid'

/** Shape of `books/<textbook_id>/local-manifest.json`. */
export interface LocalTextbookManifest {
  textbook_id?: string
  edition?: string | number | null
  file?: string
  sha256?: string
  pages?: number
  source_url?: string
  retrieved_at?: string
  [key: string]: unknown
}

interface CachePageEntry {
  page?: number
  printed_page?: number
  file: string
}

interface CacheChapterEntry {
  pages?: number[]
  files?: string[]
}

interface LocalOcrIndex {
  textbook_id?: string
  content_hash?: string
  pages?: CachePageEntry[]
  chapters?: Record<string, number[] | CacheChapterEntry>
}

/** Resolve the default local textbook directory under DSH's storages folder. */
export function defaultTextbookDir(env: NodeJS.ProcessEnv = process.env): string {
  const dshHome = env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  return resolve(dshHome, 'storages', 'kidpilot-state', 'curriculum')
}

/** Resolve the local textbook directory from `KIDPILOT_TEXTBOOK_DIR` or the DSH default. */
export function resolveTextbookDir(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.KIDPILOT_TEXTBOOK_DIR?.trim()
  return configured ? resolve(configured) : defaultTextbookDir(env)
}

function isInside(parent: string, child: string): boolean {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function safeTextbookId(textbookId: string): string {
  const trimmed = textbookId.trim()
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(trimmed)) {
    throw new CodedError(
      'TEXTBOOK_ID_INVALID',
      'textbook_id must contain only letters, digits, dots, underscores, and hyphens.',
    )
  }
  return trimmed
}

function findBook(store: DataStore, textbookId: string): CatalogBook {
  for (const dataset of store.datasets) {
    const book = dataset.catalogBooks.find((item) => item.textbook_id === textbookId)
    if (book) return book
  }
  throw new CodedError(
    'TEXTBOOK_NOT_FOUND',
    `Unknown textbook_id "${textbookId}". Use get_study_outline or get_data_coverage to list catalog textbooks.`,
  )
}

function findNode(book: CatalogBook, chapterId: string): CatalogNode {
  const node = book.nodes.find((item) => item.chapter_id === chapterId)
  if (!node) {
    throw new CodedError(
      'TEXTBOOK_CHAPTER_NOT_FOUND',
      `Unknown chapter_id "${chapterId}" for textbook "${book.textbook_id}".`,
    )
  }
  return node
}

function isDescendant(book: CatalogBook, node: CatalogNode, ancestorId: string): boolean {
  let parentId = node.parent_id ?? null
  const seen = new Set<string>()
  while (parentId) {
    if (parentId === ancestorId) return true
    if (seen.has(parentId)) return false
    seen.add(parentId)
    parentId = book.nodes.find((item) => item.chapter_id === parentId)?.parent_id ?? null
  }
  return false
}

function chapterPageRange(book: CatalogBook, chapterId: string, totalPages?: number): [number, number] | null {
  const node = findNode(book, chapterId)
  let start = typeof node.page_start === 'number' ? node.page_start : undefined
  if (start === undefined) {
    const descendantPages = book.nodes
      .filter((item) => isDescendant(book, item, chapterId))
      .map((item) => item.page_start)
      .filter((page): page is number => typeof page === 'number')
    if (descendantPages.length > 0) start = Math.min(...descendantPages)
  }
  if (start === undefined) return null

  let end: number | undefined
  let seen = false
  for (const item of book.nodes) {
    if (item.chapter_id === chapterId) {
      seen = true
      continue
    }
    if (!seen || isDescendant(book, item, chapterId)) continue
    if (typeof item.page_start === 'number' && item.page_start > start) {
      end = item.page_start - 1
      break
    }
  }
  if (end === undefined) end = totalPages ?? start
  return [start, Math.max(start, end)]
}

function readJsonFile<T>(file: string): T | undefined {
  if (!existsSync(file)) return undefined
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return undefined
  }
}

function sha256File(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function regularFileInfo(file: string): { exists: boolean; isFile: boolean; isSymlink: boolean } {
  if (!existsSync(file)) return { exists: false, isFile: false, isSymlink: false }
  try {
    const info = lstatSync(file)
    return { exists: true, isFile: info.isFile(), isSymlink: info.isSymbolicLink() }
  } catch {
    return { exists: false, isFile: false, isSymlink: false }
  }
}

function resolveCacheFile(cacheRoot: string, relFile: string): string | undefined {
  if (!relFile || isAbsolute(relFile)) return undefined
  const candidate = resolve(cacheRoot, relFile)
  if (!isInside(cacheRoot, candidate)) return undefined
  const info = regularFileInfo(candidate)
  if (!info.exists || !info.isFile || info.isSymlink) return undefined
  try {
    const realRoot = realpathSync(cacheRoot)
    const realFile = realpathSync(candidate)
    if (!isInside(realRoot, realFile)) return undefined
  } catch {
    return undefined
  }
  return candidate
}

function normalizeChapterPages(value: number[] | CacheChapterEntry | undefined): number[] {
  if (Array.isArray(value)) return value.filter((page) => Number.isInteger(page) && page > 0)
  if (value && Array.isArray(value.pages)) {
    return value.pages.filter((page) => Number.isInteger(page) && page > 0)
  }
  return []
}

function pageNumberOf(entry: CachePageEntry): number | undefined {
  if (typeof entry.page === 'number') return entry.page
  if (typeof entry.printed_page === 'number') return entry.printed_page
  return undefined
}

function cacheMarkdownFiles(
  cacheRoot: string,
  index: LocalOcrIndex,
  chapterId: string | undefined,
  range: [number, number] | null,
): Array<{ page?: number; file: string }> {
  const entries = Array.isArray(index.pages) ? index.pages : []
  let selected: CachePageEntry[]
  if (chapterId) {
    const mapped = normalizeChapterPages(index.chapters?.[chapterId])
    if (mapped.length > 0) {
      const pageSet = new Set(mapped)
      selected = entries.filter((entry) => {
        const page = pageNumberOf(entry)
        return page !== undefined && pageSet.has(page)
      })
      if (selected.length === 0) {
        selected = mapped.map((page) => ({ page, file: `pages/${page}.md` }))
      }
    } else if (range) {
      selected = entries.filter((entry) => {
        const page = pageNumberOf(entry)
        return page !== undefined && page >= range[0] && page <= range[1]
      })
    } else {
      selected = []
    }
  } else {
    selected = entries
  }

  const files: Array<{ page?: number; file: string }> = []
  for (const entry of selected) {
    if (typeof entry.file !== 'string') continue
    const file = resolveCacheFile(cacheRoot, entry.file)
    if (!file) continue
    const page = pageNumberOf(entry)
    files.push(page !== undefined ? { page, file } : { file })
  }
  files.sort((a, b) => (a.page ?? 0) - (b.page ?? 0))
  return files
}

/** Result returned by `get_textbook_source`. */
export interface TextbookSourceResult {
  textbook_id: string
  title?: string
  subject: string
  grade: string | number
  term?: number
  edition?: string | number | null
  chapter?: { chapter_id: string; title: string; page_start?: number }
  /** Printed page range from the catalog TOC. */
  page_range: [number, number] | null
  /** PDF physical page range to pass to OCR `pageRanges` (printed page + pdf_page_offset). */
  pdf_page_range: [number, number] | null
  /** Offset between printed pages and PDF physical pages: pdf_page = printed_page + offset. */
  pdf_page_offset: number
  local_status: LocalTextbookStatus
  local_root: string
  pdf_path: string
  manifest_path: string
  pdf_sha256?: string
  pages?: number
  content_hash?: string
  md_index_path: string
  md_path?: string
  md_files: string[]
  markdown?: string
  markdown_truncated?: boolean
  warnings: string[]
  source: {
    official_url: string | null
    target_pdf_path: string
    target_manifest_path: string
    license_note: string
    obtain_hint: string
  }
  next_actions: string[]
}

export interface TextbookSourceParams {
  textbook_id: string
  chapter_id?: string
  include_markdown?: boolean
  max_chars?: number
}

/** Resolve local textbook availability, page ranges, OCR cache paths, and obtain guidance. */
export function resolveTextbookSource(store: DataStore, params: TextbookSourceParams): TextbookSourceResult {
  const textbookId = safeTextbookId(params.textbook_id)
  const book = findBook(store, textbookId)
  const chapterId = params.chapter_id?.trim() || undefined
  const chapterNode = chapterId ? findNode(book, chapterId) : undefined
  const root = resolve(store.textbookDir)
  const bookDir = resolve(root, 'books', textbookId)
  const pdfPath = resolve(bookDir, 'source.pdf')
  const manifestPath = resolve(bookDir, 'local-manifest.json')

  const warnings: string[] = []
  const pdfInfo = regularFileInfo(pdfPath)
  let status: LocalTextbookStatus = 'missing'
  let manifest: LocalTextbookManifest | undefined
  let pdfSha256: string | undefined
  let pages: number | undefined

  if (pdfInfo.exists && (pdfInfo.isSymlink || !pdfInfo.isFile)) {
    status = 'invalid'
    warnings.push('Local source.pdf is not a regular file or is a symlink; replace it with a real PDF.')
  } else if (pdfInfo.exists) {
    manifest = readJsonFile<LocalTextbookManifest>(manifestPath)
    if (!manifest) warnings.push('local-manifest.json is missing or unreadable; run the local registration helper.')
    if (manifest?.textbook_id && manifest.textbook_id !== textbookId) {
      status = 'invalid'
      warnings.push(
        `local-manifest.json textbook_id "${manifest.textbook_id}" does not match "${textbookId}".`,
      )
    } else if (manifest && typeof manifest.sha256 === 'string' && manifest.sha256.trim().length > 0) {
      pdfSha256 = sha256File(pdfPath)
      if (pdfSha256.toLowerCase() !== manifest.sha256.trim().toLowerCase()) {
        status = 'invalid'
        warnings.push('source.pdf sha256 does not match local-manifest.json; re-register the file.')
      }
    } else {
      pdfSha256 = sha256File(pdfPath)
    }
    if (typeof manifest?.pages === 'number' && Number.isInteger(manifest.pages) && manifest.pages > 0) {
      pages = manifest.pages
    }
    if (
      status !== 'invalid' &&
      manifest?.edition !== undefined &&
      manifest.edition !== null &&
      book.edition !== undefined &&
      book.edition !== null &&
      String(manifest.edition) !== String(book.edition)
    ) {
      warnings.push(
        `local-manifest.json edition "${String(manifest.edition)}" differs from catalog edition "${String(book.edition)}".`,
      )
    }
    if (status !== 'invalid') status = 'pdf_only'
  }

  const offset =
    typeof book.pdf_page_offset === 'number' && Number.isInteger(book.pdf_page_offset) && book.pdf_page_offset >= 0
      ? book.pdf_page_offset
      : 0
  const printedPages = pages !== undefined ? Math.max(1, pages - offset) : undefined
  const range = chapterId ? chapterPageRange(book, chapterId, printedPages) : printedPages ? ([1, printedPages] as [number, number]) : null
  const pdfRange: [number, number] | null = range
    ? [
        Math.max(1, range[0] + offset),
        pages !== undefined ? Math.min(pages, range[1] + offset) : range[1] + offset,
      ]
    : null
  const contentHash = pdfSha256 ?? undefined
  const cacheRoot = contentHash ? resolve(root, 'cache', textbookId, contentHash) : undefined
  const mdIndexPath = cacheRoot ? resolve(cacheRoot, 'index.json') : resolve(root, 'cache', textbookId, 'index.json')
  let mdFiles: Array<{ page?: number; file: string }> = []

  if (status !== 'missing' && status !== 'invalid' && cacheRoot) {
    const index = readJsonFile<LocalOcrIndex>(mdIndexPath)
    if (!index) {
      warnings.push('No OCR markdown cache found for this file yet.')
    } else {
      if (index.textbook_id && index.textbook_id !== textbookId) {
        warnings.push(`OCR cache textbook_id "${index.textbook_id}" does not match "${textbookId}".`)
      }
      if (index.content_hash && contentHash && index.content_hash.toLowerCase() !== contentHash.toLowerCase()) {
        warnings.push('OCR cache content_hash does not match source.pdf; cache ignored.')
      } else {
        mdFiles = cacheMarkdownFiles(cacheRoot, index, chapterId, pdfRange)
        if (mdFiles.length > 0) status = 'ready'
      }
    }
  }

  let markdown: string | undefined
  let markdownTruncated: boolean | undefined
  if (params.include_markdown && mdFiles.length > 0) {
    const maxChars = Math.min(Math.max(params.max_chars ?? 6000, 200), 20_000)
    const chunks: string[] = []
    let length = 0
    let truncated = false
    for (const item of mdFiles) {
      let text: string
      try {
        text = readFileSync(item.file, 'utf8').trim()
      } catch {
        continue
      }
      const block = item.page !== undefined ? `## Page ${item.page}\n\n${text}` : text
      const remaining = maxChars - length
      if (remaining <= 0) {
        truncated = true
        break
      }
      if (block.length > remaining) {
        chunks.push(block.slice(0, remaining))
        length = maxChars
        truncated = true
        break
      }
      chunks.push(block)
      length += block.length + 2
    }
    markdown = chunks.join('\n\n')
    markdownTruncated = truncated
  }

  const officialUrl = typeof book.source_url === 'string' && book.source_url.length > 0 ? book.source_url : null
  const nextActions: string[] = []
  if (status === 'missing') {
    nextActions.push(
      '请用户自行前往官方来源页获取该教材 PDF，保存到 target_pdf_path（仅限个人学习使用），然后运行本地登记工具；不要自动下载或再分发。',
    )
  } else if (status === 'invalid') {
    nextActions.push('本地文件校验失败，请确认 PDF 与版本一致后重新登记。')
  } else if (status === 'pdf_only') {
    const pdfRangeText = pdfRange
      ? `PDF 第 ${pdfRange[0]}-${pdfRange[1]} 页${range && offset > 0 ? `（印刷页 ${range[0]}-${range[1]}）` : ''}`
      : '所需页面'
    nextActions.push(
      `本地已有 PDF，但还没有${chapterId ? '该章节' : '整册'}的 OCR 缓存；请按需调用 OCR MCP 解析${pdfRangeText}（pageRanges 使用 PDF 物理页码），把 Markdown 写入 cache/${textbookId}/<content_hash>/pages/<page>.md（page 为 PDF 物理页码）并登记 index.json。`,
    )
  } else {
    nextActions.push('本地 OCR 缓存可用；需要正文时传 include_markdown=true 读取对应章节片段。')
  }

  const result: TextbookSourceResult = {
    textbook_id: textbookId,
    subject: book.subject,
    grade: book.grade,
    local_status: status,
    page_range: range,
    pdf_page_range: pdfRange,
    pdf_page_offset: offset,
    local_root: root,
    pdf_path: pdfPath,
    manifest_path: manifestPath,
    md_index_path: mdIndexPath,
    md_files: mdFiles.map((item) => item.file),
    warnings,
    source: {
      official_url: officialUrl,
      target_pdf_path: pdfPath,
      target_manifest_path: manifestPath,
      license_note: TEXTBOOK_PERSONAL_USE_NOTE,
      obtain_hint:
        '从官方来源页自行获取 PDF，放到 target_pdf_path，然后运行本地登记工具；KidPilot 不自动下载、不内置绕过鉴权的步骤。',
    },
    next_actions: nextActions,
  }
  if (book.title) result.title = book.title
  if (book.term !== undefined) result.term = book.term
  if (book.edition !== undefined) result.edition = book.edition
  if (chapterNode) {
    result.chapter = {
      chapter_id: chapterNode.chapter_id,
      title: chapterNode.title,
      ...(typeof chapterNode.page_start === 'number' ? { page_start: chapterNode.page_start } : {}),
    }
  }
  result.page_range = range
  result.pdf_page_range = pdfRange
  if (pdfSha256) result.pdf_sha256 = pdfSha256
  if (pages !== undefined) result.pages = pages
  if (contentHash) result.content_hash = contentHash
  if (mdFiles.length === 1) result.md_path = mdFiles[0]!.file
  if (markdown !== undefined) result.markdown = markdown
  if (markdownTruncated !== undefined) result.markdown_truncated = markdownTruncated
  return result
}
