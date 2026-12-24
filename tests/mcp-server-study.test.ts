import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { createServer } from '../apps/mcp-server/src/servers/curriculum/server.js'
import { loadDataStore, type DataStore } from '../apps/mcp-server/src/servers/curriculum/data/loader.js'
import {
  buildChapterResources,
  buildDataCoverage,
  buildStudyOutline,
  normalizeStudySubject,
} from '../apps/mcp-server/src/servers/curriculum/data/study.js'

const dataDir = fileURLToPath(new URL('../apps/mcp-server/data/', import.meta.url))
let store: DataStore
let server: ReturnType<typeof createServer>
let client: Client

function firstText(result: unknown): string {
  const content = (result as { content?: Array<{ type?: string; text?: string }> }).content ?? []
  return content.find((block) => block.type === 'text')?.text ?? ''
}

async function callJson(name: string, args: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const result = await client.callTool({ name, arguments: { ...args, response_format: 'json' } })
  if (result.isError === true) throw new Error(`Tool ${name} failed: ${firstText(result)}`)
  return JSON.parse(firstText(result)) as Record<string, unknown>
}

beforeAll(async () => {
  store = loadDataStore(dataDir)
  server = createServer(store)
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  await server.connect(serverTransport)
  client = new Client({ name: 'kidpilot-study-test', version: '0.1.0' })
  await client.connect(clientTransport)
})

afterAll(async () => {
  await client.close().catch(() => undefined)
  await server.close().catch(() => undefined)
})

describe('SH 5-4 textbook catalog and cross-source alignments', () => {
  it('loads the catalog and alignment datasets independently from topic datasets', () => {
    expect(store.datasets).toHaveLength(4)
    const catalog = store.resolveDatasetRef('@kidpilot/shj54-textbook-catalog')
    const alignments = store.resolveDatasetRef('@kidpilot/shj54-alignments')
    expect(catalog.catalogBooks).toHaveLength(4)
    expect(catalog.topics).toHaveLength(0)
    expect(catalog.questions).toHaveLength(0)
    expect(catalog.standards).toHaveLength(0)
    expect(alignments.alignmentRecords).toHaveLength(68)
    expect(alignments.chapterRelations).toHaveLength(10)
    expect(alignments.alignmentGaps).toHaveLength(3)
    expect(alignments.alignmentExtras).toHaveLength(1)
    expect(alignments.topics).toHaveLength(0)
  })

  it('keeps the English grade 2 term 1 catalog aligned to the Air Classroom TOC', () => {
    const catalog = store.resolveDatasetRef('@kidpilot/shj54-textbook-catalog')
    const english = catalog.catalogBooks.find((book) => book.textbook_id === 'airclassroom-shj54-english-g2-vol1')!
    expect(english.subject).toBe('english')
    expect(english.grade).toBe(2)
    expect(english.term).toBe(1)
    expect(english.textbook_title).toBe('英语（上海版）')
    expect(english.publisher).toBe('上海教育出版社')
    expect(english.edition).toBe('2025年7月')
    expect(english.toc_verification).toBe('airclassroom')
    expect(english.nodes).toHaveLength(14)
    expect(english.nodes[0]?.title).toBe('Starter')
    expect(english.nodes.filter((node) => node.node_type === 'unit')).toHaveLength(10)
    expect(english.nodes.filter((node) => node.node_type === 'review')).toHaveLength(3)
  })

  it('resolves every alignment to an existing topic and catalog chapter', () => {
    const alignments = store.resolveDatasetRef('@kidpilot/shj54-alignments')
    const books = new Map(
      store.datasets.flatMap((dataset) => dataset.catalogBooks).map((book) => [book.textbook_id, book]),
    )
    for (const record of alignments.alignmentRecords) {
      const book = books.get(record.textbook_id)
      expect(book, `book for ${record.id}`).toBeDefined()
      expect(book!.nodes.some((node) => node.chapter_id === record.chapter_id)).toBe(true)
      const resolved = store.resolveTopic(record.topic_ref)
      expect(resolved.kind).toBe('topic')
    }
  })

  it('composes the grade 2 term 1 outline without merging datasets', () => {
    const outline = buildStudyOutline(store, { grade: 2, term: 1 })
    expect(outline.summary.books).toBe(4)
    const bySubject = new Map(outline.books.map((book) => [book.subject, book]))

    const english = bySubject.get('english')!
    expect(english.nodes).toHaveLength(14)
    expect(english.stats.nodes_with_topics).toBe(10)
    expect(english.stats.question_count).toBe(90)
    expect(english.nodes[0]?.gaps[0]?.gap_type).toBe('no_topic')
    const ipa1 = english.nodes.find((node) => node.chapter_id === 'en-g2-vol1-ipa1')!
    expect(ipa1.review_of.map((item) => item.chapter_id)).toEqual([
      'en-g2-vol1-u1',
      'en-g2-vol1-u2',
      'en-g2-vol1-u3',
      'en-g2-vol1-u4',
    ])
    expect(english.extras).toHaveLength(1)
    const unit9 = english.nodes.find((node) => node.chapter_id === 'en-g2-vol1-u9')!
    const unit9Topic = unit9.topics[0]
    expect('unresolved' in unit9Topic).toBe(false)
    if (!('unresolved' in unit9Topic)) {
      expect(unit9Topic.id).toBe('@momoheal/studyhard:cne_218')
      expect(unit9Topic.alignment.review_status).toBe('pending_spot_check')
      expect(unit9Topic.alignment.content_status).toBe('partial')
      expect(unit9Topic.dataset).toBe('@momoheal/studyhard')
      expect(unit9Topic.license).toBe('CC-BY-NC-4.0')
    }
    const unit6 = english.nodes.find((node) => node.chapter_id === 'en-g2-vol1-u6')!
    const unit10 = english.nodes.find((node) => node.chapter_id === 'en-g2-vol1-u10')!
    for (const node of [unit6, unit10]) {
      const topic = node.topics[0]
      expect(topic && 'unresolved' in topic).toBe(false)
      if (topic && !('unresolved' in topic)) {
        expect(topic.alignment.review_status).toBe('needs_revision')
        expect(topic.alignment.content_status).toBe('mismatch')
      }
    }

    const math = bySubject.get('math')!
    expect(math.nodes).toHaveLength(7)
    expect(math.stats.node_count).toBe(7)
    expect(math.stats.unique_topic_count).toBe(19)
    expect(math.stats.question_count).toBe(76)
    expect(math.book_gaps.map((gap) => gap.gap_type).sort()).toEqual(['not_in_volume'])
    const reviewUnit = math.nodes.find((node) => node.chapter_id === 'math-g2-vol1-n07')!
    expect(reviewUnit.gaps).toHaveLength(0)
    expect(reviewUnit.topics).toHaveLength(1)
    const reviewTopic = reviewUnit.topics[0]
    if (reviewTopic && !('unresolved' in reviewTopic)) {
      expect(reviewTopic.id).toBe('@xiaoyang111222/cn-math-taxonomy:cnm_p298')
      expect(reviewTopic.alignment.role).toBe('review')
    }

    const chinese = bySubject.get('chinese')!
    expect(chinese.nodes).toHaveLength(51)
    expect(chinese.stats.unique_topic_count).toBe(39)
    expect(chinese.stats.question_count).toBe(156)
    const lesson = chinese.nodes.find((node) => node.title.includes('小蝌蚪找妈妈'))!
    expect(lesson.topics[0]).toMatchObject({ id: '@xiaoyang111222/cn-math-taxonomy:cnc_p080' })

    const politics = bySubject.get('politics')!
    expect(politics.nodes).toHaveLength(20)
    expect(politics.stats.nodes_with_topics).toBe(0)
    expect(politics.book_gaps[0]?.gap_type).toBe('no_topic_source')
  })

  it('builds chapter resources with standards, tutoring and provenance', () => {
    const detail = buildChapterResources(store, 'en-g2-vol1-u9')
    expect((detail.chapter as Record<string, unknown>).title).toContain('The five senses')
    const topics = detail.topics as Array<Record<string, unknown>>
    expect(topics).toHaveLength(1)
    expect(topics[0]?.id).toBe('@momoheal/studyhard:cne_218')
    expect(topics[0]?.question_count).toBe(9)
    expect(Array.isArray(topics[0]?.standards)).toBe(true)
    expect(topics[0]?.tutoring).toBeDefined()
    expect((topics[0]?.provenance as Record<string, unknown>).license).toBe('CC-BY-NC-4.0')

    const chinese = buildChapterResources(store, 'chinese-g2-vol1-n02')
    expect((chinese.topics as Array<Record<string, unknown>>)[0]?.id).toBe(
      '@xiaoyang111222/cn-math-taxonomy:cnc_p080',
    )
    const chineseUnit = buildChapterResources(store, 'chinese-g2-vol1-n01')
    expect((chineseUnit.children as unknown[]).length).toBe(5)
    expect((chineseUnit.topics as unknown[]).length).toBe(5)
    expect((chineseUnit.topics as Array<Record<string, unknown>>)[0]?.aligned_chapter_title).toBe('1 小蝌蚪找妈妈')
    expect(() => buildChapterResources(store, 'missing-chapter')).toThrow(/not found in any textbook catalog/)
  })

  it('summarizes coverage for grade 2 term 1', () => {
    const coverage = buildDataCoverage(store, { grade: 2, term: 1 })
    expect((coverage.books as unknown[]).length).toBe(4)
    expect((coverage.sources as Array<Record<string, unknown>>).map((source) => source.dataset)).toEqual([
      '@kidpilot/shj54-textbook-catalog',
      '@kidpilot/shj54-alignments',
    ])
    expect(normalizeStudySubject('数学')).toBe('math')
    expect(normalizeStudySubject('道德与法治')).toBe('politics')
  })
})

describe('study MCP tools', () => {
  it('returns the grade 2 term 1 English outline with catalog metadata and gaps', async () => {
    const outline = await callJson('get_study_outline', { grade: 2, term: 1, subject: 'english' })
    expect((outline.summary as Record<string, number>).books).toBe(1)
    const book = (outline.books as Array<Record<string, unknown>>)[0]!
    expect(book.textbook_title).toBe('英语（上海版）')
    expect(book.edition).toBe('2025年7月')
    expect(book.toc_verification).toBe('airclassroom')
    expect((book.nodes as unknown[]).length).toBe(14)

    const markdown = await client.callTool({
      name: 'get_study_outline',
      arguments: { grade: 2, term: 1, subject: 'english' },
    })
    const text = firstText(markdown)
    expect(text).toContain('第9单元 The five senses')
    expect(text).toContain('IPA (1)')
    expect(text).toContain('@momoheal/studyhard:cne_218')
    expect(text).toContain('pending_spot_check')
  })

  it('returns chapter resources and data coverage over MCP', async () => {
    const chapter = await callJson('get_chapter_resources', { chapter_id: 'math-g2-vol1-n03' })
    expect((chapter.chapter as Record<string, unknown>).title).toContain('表内乘法')
    expect((chapter.topics as unknown[]).length).toBe(5)

    const coverage = await callJson('get_data_coverage', { grade: 2, term: 1 })
    expect((coverage.books as unknown[]).length).toBe(4)
    expect((coverage.summary as Record<string, number>).gap_count).toBe(3)

    const missing = await client.callTool({ name: 'get_chapter_resources', arguments: { chapter_id: 'nope' } })
    expect(missing.isError).toBe(true)
    expect(firstText(missing)).toContain('not found in any textbook catalog')
  })
})
