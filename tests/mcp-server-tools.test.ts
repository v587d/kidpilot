import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fileURLToPath } from 'node:url'
import { Client, InMemoryTransport } from '@modelcontextprotocol/client'
import { createServer } from '../apps/mcp-server/src/servers/curriculum/server.js'
import { loadDataStore, type DataStore } from '../apps/mcp-server/src/servers/curriculum/data/loader.js'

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
  client = new Client({ name: 'kidpilot-test', version: '0.1.0' })
  await client.connect(clientTransport)
})

afterAll(async () => {
  await client.close().catch(() => undefined)
  await server.close().catch(() => undefined)
})

describe('MCP tools over an in-memory transport', () => {
  it('exposes all thirteen read-only tools', async () => {
    const { tools } = await client.listTools()
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'check_answer',
      'get_chapter_resources',
      'get_data_coverage',
      'get_prerequisites',
      'get_questions',
      'get_study_outline',
      'get_textbook_contents',
      'get_textbook_source',
      'get_topic',
      'list_datasets',
      'search_standards',
      'search_topics',
    ])
    expect(tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true)
  })

  it('lists complementary datasets and searches across both by default', async () => {
    const datasets = await callJson('list_datasets')
    expect((datasets.datasets as unknown[]).length).toBe(4)

    const markdown = await client.callTool({ name: 'list_datasets', arguments: {} })
    expect(firstText(markdown)).toContain('@xiaoyang111222/cn-math-taxonomy')
    expect(firstText(markdown)).toContain('@momoheal/studyhard')
    expect(firstText(markdown)).toContain('@kidpilot/shj54-textbook-catalog')
    expect(firstText(markdown)).toContain('@kidpilot/shj54-alignments')

    const all = await callJson('search_topics', { query: '分数', limit: 5 })
    expect(all.dataset_scope).toEqual([
      '@xiaoyang111222/cn-math-taxonomy',
      '@momoheal/studyhard',
      '@kidpilot/shj54-textbook-catalog',
      '@kidpilot/shj54-alignments',
    ])
    expect((all.items as unknown[]).length).toBeGreaterThan(0)

    const narrowed = await callJson('search_topics', { query: '分数', dataset: 'momoheal/studyhard' })
    expect(narrowed.dataset_scope).toEqual(['@momoheal/studyhard'])
    expect(
      (narrowed.items as Array<Record<string, unknown>>).every((item) =>
        String(item.id).startsWith('@momoheal/studyhard:'),
      ),
    ).toBe(true)
  })

  it('returns topic detail, aliases, and ambiguity errors', async () => {
    const search = await callJson('search_topics', { query: '上下前后左右', dataset: 'xiaoyang111222/cn-math-taxonomy' })
    const card = (search.items as Array<Record<string, unknown>>)[0]!
    const detail = await callJson('get_topic', { topic_id: String(card.id) })
    expect(detail.id).toBe(card.id)
    expect(Array.isArray(detail.standards)).toBe(true)
    expect((detail.standards as Array<Record<string, unknown>>).every((item) => item.resolved === true)).toBe(true)
    expect(Array.isArray(detail.textbook_mappings)).toBe(true)
    expect(Array.isArray(detail.prerequisites)).toBe(true)

    const ambiguous = await client.callTool({ name: 'get_topic', arguments: { topic_id: 'cnm_001' } })
    expect(ambiguous.isError).toBe(true)
    expect(firstText(ambiguous)).toContain('Ambiguous')

    const conflict = await client.callTool({
      name: 'get_topic',
      arguments: { topic_id: card.id, dataset: 'momoheal/studyhard' },
    })
    expect(conflict.isError).toBe(true)
    expect(firstText(conflict)).toContain('conflicts with dataset')

    const alias = await callJson('get_topic', {
      topic_id: 'cns_p007',
      dataset: '@xiaoyang111222/cn-math-taxonomy',
    })
    expect(alias.alias).toBe(true)
    expect((alias.targets as Array<Record<string, unknown>>)[0]?.resolved).toBe(false)
  })

  it('traverses prerequisites and browses textbooks', async () => {
    const search = await callJson('search_topics', {
      query: '有理数',
      dataset: 'xiaoyang111222/cn-math-taxonomy',
    })
    const actual = (search.items as Array<Record<string, unknown>>).find(
      (item) => Number(item.prerequisite_count) > 0,
    )
    expect(actual).toBeDefined()
    const prerequisites = await callJson('get_prerequisites', {
      topic_id: String(actual!.id),
      depth: 2,
      direction: 'both',
    })
    expect(Array.isArray(prerequisites.nodes)).toBe(true)
    expect(Array.isArray(prerequisites.learning_order)).toBe(true)

    const overview = await callJson('get_textbook_contents')
    expect(overview.mode).toBe('textbooks')
    expect((overview.items as unknown[]).length).toBe(5)

    const units = await callJson('get_textbook_contents', { subject: 'math', grade: 1 })
    expect(units.mode).toBe('units')
    const firstUnit = (units.items as Array<Record<string, unknown>>)[0]!
    const topics = await callJson('get_textbook_contents', {
      subject: 'math',
      grade: 1,
      unit: String(firstUnit.unit),
    })
    expect(topics.mode).toBe('topics')
    expect((topics.items as unknown[]).length).toBeGreaterThan(0)
  })

  it('fetches questions, optionally hides answers, includes SVG figures, and grades answers', async () => {
    const topic = store.resolveDatasetRef('xiaoyang111222/cn-math-taxonomy').topics.find(
      (item) => item.questionCount > 0,
    )!
    const questions = await callJson('get_questions', { topic_ids: [topic.id], include_answers: false })
    const items = questions.items as Array<Record<string, unknown>>
    expect(items.length).toBeGreaterThan(0)
    expect(items[0]?.answer).toBeUndefined()
    expect(items[0]?.explanation).toBeUndefined()

    const withAnswers = await callJson('get_questions', { topic_ids: [topic.id], include_answers: true })
    const first = (withAnswers.items as Array<Record<string, unknown>>)[0]!
    expect(typeof first.answer).toBe('string')
    const checked = await callJson('check_answer', { question_id: String(first.id), answer: String(first.answer) })
    expect(checked.verdict).toBe('correct')
    const wrong = await callJson('check_answer', {
      question_id: String(first.id),
      answer: '__wrong_answer__',
    })
    expect(wrong.verdict).not.toBe('correct')

    const figureQuestion = store
      .resolveDatasetRef('xiaoyang111222/cn-math-taxonomy')
      .questions.find((question) => typeof question.raw.figure === 'string' && question.topic)
    expect(figureQuestion).toBeDefined()
    const figureQuestions = await callJson('get_questions', {
      topic_ids: [figureQuestion!.topic!.id],
      include_answers: false,
      include_figures: true,
      limit: 20,
    })
    const match = (figureQuestions.items as Array<Record<string, unknown>>).find(
      (item) => item.id === figureQuestion!.id,
    )
    expect(match).toBeDefined()
    expect(typeof match!.figure).toBe('string')
    expect(match!.has_figure).toBe(true)
  })

  it('hides choice text for hideChoiceText figure questions unless answers are requested', async () => {
    const topicId = '@xiaoyang111222/cn-math-taxonomy:cnm_p014'
    const hidden = await callJson('get_questions', {
      topic_ids: [topicId],
      include_answers: false,
      limit: 20,
    })
    expect(hidden.filters).toMatchObject({ topic_ids: [topicId] })
    const items = hidden.items as Array<Record<string, unknown>>
    const target = items.find((item) => item.id === `${topicId}_q1`)
    expect(target).toBeDefined()
    expect(target!.hide_choice_text).toBe(true)
    const choices = target!.choices as Array<Record<string, unknown>>
    expect(choices.length).toBeGreaterThan(0)
    expect(choices.every((choice) => choice.text === undefined && choice.has_figure === true)).toBe(true)
    expect(target!.answer).toBeUndefined()

    const markdown = await client.callTool({
      name: 'get_questions',
      arguments: { topic_ids: [topicId], include_answers: false, limit: 20 },
    })
    expect(firstText(markdown)).toContain('choice text hidden')

    const rawIdLookup = await callJson('get_questions', {
      topic_ids: ['cnm_p014'],
      dataset: 'xiaoyang111222/cn-math-taxonomy',
      include_answers: false,
    })
    expect(rawIdLookup.filters).toMatchObject({ topic_ids: [topicId] })

    const withAnswers = await callJson('get_questions', {
      topic_ids: [topicId],
      include_answers: true,
      limit: 20,
    })
    const revealed = (withAnswers.items as Array<Record<string, unknown>>).find(
      (item) => item.id === `${topicId}_q1`,
    )
    expect(revealed?.hide_choice_text).toBeUndefined()
    expect((revealed?.choices as Array<Record<string, unknown>>)[0]?.text).toBe('长方体')
  })

  it('searches standards and resolves exact standard IDs', async () => {
    const standards = await callJson('search_standards', { subject: 'math', limit: 2 })
    const items = standards.items as Array<Record<string, unknown>>
    expect(items.length).toBeGreaterThan(0)
    const exact = await callJson('search_standards', { standard_id: String(items[0]!.id) })
    expect((exact.items as Array<Record<string, unknown>>)[0]?.id).toBe(String(items[0]!.id))
  })
})
