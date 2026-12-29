import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { createServer } from '../apps/mcp-server/src/servers/curriculum/server.js'
import { loadDataStore, type DataStore } from '../apps/mcp-server/src/servers/curriculum/data/loader.js'

const dataDir = fileURLToPath(new URL('../apps/mcp-server/data/', import.meta.url))
const MATH_ID = 'official-shj54-math-g2-vol1'
const ENGLISH_ID = 'airclassroom-shj54-english-g2-vol1'
const DUMMY_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n', 'latin1')

function firstText(result: unknown): string {
  const content = (result as { content?: Array<{ type?: string; text?: string }> }).content ?? []
  return content.find((block) => block.type === 'text')?.text ?? ''
}

let root: string
let textbookDir: string
let store: DataStore
let server: ReturnType<typeof createServer>
let client: Client

async function callJson(name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const result = await client.callTool({ name, arguments: { ...args, response_format: 'json' } })
  if (result.isError === true) throw new Error(`Tool ${name} failed: ${firstText(result)}`)
  return JSON.parse(firstText(result)) as Record<string, unknown>
}

async function writeLocalBook(options: { pages?: number; manifestSha?: string; edition?: string } = {}) {
  const bookDir = join(textbookDir, 'books', MATH_ID)
  await mkdir(bookDir, { recursive: true })
  const pdfPath = join(bookDir, 'source.pdf')
  await writeFile(pdfPath, DUMMY_PDF)
  const sha256 = createHash('sha256').update(DUMMY_PDF).digest('hex')
  await writeFile(
    join(bookDir, 'local-manifest.json'),
    JSON.stringify({
      textbook_id: MATH_ID,
      edition: options.edition ?? '2024',
      file: 'source.pdf',
      sha256: options.manifestSha ?? sha256,
      pages: options.pages ?? 104,
    }),
  )
  return { bookDir, pdfPath, sha256 }
}

async function writeCache(sha256: string) {
  const cacheRoot = join(textbookDir, 'cache', MATH_ID, sha256)
  await mkdir(join(cacheRoot, 'pages'), { recursive: true })
  await writeFile(
    join(cacheRoot, 'index.json'),
    JSON.stringify({
      textbook_id: MATH_ID,
      content_hash: sha256,
      pages: [
        { page: 40, printed_page: 33, file: 'pages/40.md' },
        { page: 41, printed_page: 34, file: 'pages/41.md' },
      ],
      chapters: {
        'math-g2-vol1-n03': [40, 41],
      },
    }),
  )
  await writeFile(join(cacheRoot, 'pages', '40.md'), `# 表内乘法\n\n第一页内容。${'乘法口诀练习。'.repeat(20)}`)
  await writeFile(join(cacheRoot, 'pages', '41.md'), `# 表内乘法\n\n第二页内容。${'看图列式计算。'.repeat(20)}`)
  return cacheRoot
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'kidpilot-textbook-local-'))
  textbookDir = join(root, 'curriculum')
  store = loadDataStore(dataDir, { textbookDir })
  server = createServer(store)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  client = new Client({ name: 'kidpilot-textbook-local-test', version: '0.1.0' })
  await client.connect(clientTransport)
})

afterAll(async () => {
  await client.close().catch(() => undefined)
  await server.close().catch(() => undefined)
  await rm(root, { recursive: true, force: true })
})

describe('get_textbook_source local textbook lookup', () => {
  it('reports missing local copies with official source and placement guidance', async () => {
    const result = await callJson('get_textbook_source', { textbook_id: ENGLISH_ID })
    expect(result.local_status).toBe('missing')
    expect(result.textbook_id).toBe(ENGLISH_ID)
    expect(result.pdf_path).toBe(join(textbookDir, 'books', ENGLISH_ID, 'source.pdf'))
    const source = result.source as Record<string, unknown>
    expect(String(source.official_url)).toContain('basic.sh.smartedu.cn/airclassroom')
    expect(source.target_pdf_path).toBe(result.pdf_path)
    expect(String(source.license_note)).toContain('个人学习')
    expect((result.next_actions as string[]).join('\n')).toContain('不要自动下载')
    // Missing guidance must never create a file.
    await expect(readFile(result.pdf_path as string, 'utf8')).rejects.toThrow()
  })

  it('computes chapter page ranges and reports pdf_only before OCR cache exists', async () => {
    await writeLocalBook()
    const result = await callJson('get_textbook_source', {
      textbook_id: MATH_ID,
      chapter_id: 'math-g2-vol1-n03',
    })
    expect(result.local_status).toBe('pdf_only')
    expect(result.page_range).toEqual([33, 66])
    expect(result.pdf_page_range).toEqual([40, 73])
    expect(result.pdf_page_offset).toBe(7)
    expect(result.pages).toBe(104)
    expect(result.md_files).toEqual([])
    expect(String((result.next_actions as string[]).join('\n'))).toContain('OCR')
    expect(String((result.next_actions as string[]).join('\n'))).toContain('PDF 第 40-73 页')
    const chapter = result.chapter as Record<string, unknown>
    expect(chapter.title).toContain('表内乘法')
    expect(chapter.page_start).toBe(33)

    const whole = await callJson('get_textbook_source', { textbook_id: MATH_ID })
    expect(whole.local_status).toBe('pdf_only')
    expect(whole.page_range).toEqual([1, 97])
    expect(whole.pdf_page_range).toEqual([8, 104])
  })

  it('returns ready status, Markdown files, and bounded chapter content from cache', async () => {
    const { sha256 } = await writeLocalBook()
    const cacheRoot = await writeCache(sha256)
    const result = await callJson('get_textbook_source', {
      textbook_id: MATH_ID,
      chapter_id: 'math-g2-vol1-n03',
      include_markdown: true,
      max_chars: 1000,
    })
    expect(result.local_status).toBe('ready')
    expect(result.md_index_path).toBe(join(cacheRoot, 'index.json'))
    expect(result.md_files).toEqual([join(cacheRoot, 'pages', '40.md'), join(cacheRoot, 'pages', '41.md')])
    expect(result.md_path).toBeUndefined()
    expect(result.markdown).toContain('第一页内容')
    expect(result.markdown).toContain('第二页内容')
    expect(result.markdown_truncated).toBe(false)

    const short = await callJson('get_textbook_source', {
      textbook_id: MATH_ID,
      chapter_id: 'math-g2-vol1-n03',
      include_markdown: true,
      max_chars: 200,
    })
    expect(String(short.markdown).length).toBeLessThanOrEqual(200)
    expect(short.markdown_truncated).toBe(true)
  })

  it('flags a sha256 mismatch as invalid', async () => {
    await writeLocalBook({ manifestSha: '0'.repeat(64) })
    const result = await callJson('get_textbook_source', { textbook_id: MATH_ID })
    expect(result.local_status).toBe('invalid')
    expect((result.warnings as string[]).join('\n')).toContain('sha256')
  })

  it('rejects unknown chapters and unsafe textbook ids', async () => {
    const unknown = await client.callTool({
      name: 'get_textbook_source',
      arguments: { textbook_id: MATH_ID, chapter_id: 'no-such-chapter' },
    })
    expect(unknown.isError).toBe(true)
    expect(firstText(unknown)).toContain('[TEXTBOOK_CHAPTER_NOT_FOUND]')

    const unsafe = await client.callTool({
      name: 'get_textbook_source',
      arguments: { textbook_id: '../escape' },
    })
    expect(unsafe.isError).toBe(true)
    expect(firstText(unsafe)).toContain('[TEXTBOOK_ID_INVALID]')
  })

  it('keeps the textbook sources metadata aligned with the catalog', async () => {
    const sources = JSON.parse(
      await readFile(join(dataDir, '@kidpilot/shj54-textbook-sources/sources.json'), 'utf8'),
    ) as { books: Array<Record<string, unknown>> }
    const catalog = JSON.parse(
      await readFile(join(dataDir, '@kidpilot/shj54-textbook-catalog/catalog.json'), 'utf8'),
    ) as { books: Array<Record<string, unknown>> }
    expect(sources.books).toHaveLength(catalog.books.length)
    for (const book of catalog.books) {
      const source = sources.books.find((item) => item.textbook_id === book.textbook_id)
      expect(source, `source for ${String(book.textbook_id)}`).toBeDefined()
      expect(source!.official_url).toBe(book.source_url)
      expect(source!.target_rel_path).toBe(`books/${String(book.textbook_id)}/source.pdf`)
    }
  })
})
