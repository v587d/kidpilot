import { strict as assert } from 'node:assert'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client } from '@modelcontextprotocol/client'
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { SERVER_VERSION } from './server.js'

const packageDir = fileURLToPath(new URL('../../..', import.meta.url))
const repoRoot = resolve(packageDir, '../..')
const serverEntry = resolve(packageDir, 'lib/index.js')
const dataDir = resolve(packageDir, 'data')

interface JsonObject {
  [key: string]: unknown
}

function firstText(result: unknown): string {
  const content = (result as { content?: Array<{ type?: string; text?: string }> }).content ?? []
  const textBlock = content.find((block) => block.type === 'text' && typeof block.text === 'string')
  return textBlock?.text ?? ''
}

async function callJson(client: Client, name: string, args: JsonObject = {}): Promise<JsonObject> {
  const result = await client.callTool({ name, arguments: { ...args, response_format: 'json' } })
  if (result.isError === true) {
    throw new Error(`Tool ${name} failed: ${firstText(result)}`)
  }
  return JSON.parse(firstText(result)) as JsonObject
}

async function main(): Promise<void> {
  const client = new Client({ name: 'kidpilot-smoke', version: SERVER_VERSION })
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [serverEntry],
        cwd: repoRoot,
        env: { ...getDefaultEnvironment(), KIDPILOT_DATA_DIR: dataDir },
      }),
    )

    const { tools } = await client.listTools()
    const names = tools.map((tool) => tool.name).sort()
    assert.deepEqual(names, [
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

    const datasets = await callJson(client, 'list_datasets')
    const datasetList = datasets.datasets as Array<Record<string, unknown>>
    assert.equal(datasetList.length, 4)
    const namespaces = datasetList.map((dataset) => dataset.namespace)
    assert.ok(namespaces.includes('@xiaoyang111222/cn-math-taxonomy'))
    assert.ok(namespaces.includes('@momoheal/studyhard'))
    assert.ok(namespaces.includes('@kidpilot/shj54-textbook-catalog'))
    assert.ok(namespaces.includes('@kidpilot/shj54-alignments'))

    const outline = await callJson(client, 'get_study_outline', { grade: 2, term: 1, subject: 'english' })
    assert.equal((outline.summary as Record<string, number>).books, 1)
    const outlineBook = (outline.books as Array<Record<string, unknown>>)[0]
    assert.ok(outlineBook, 'expected an English outline book')
    assert.equal((outlineBook.nodes as unknown[]).length, 14)
    assert.equal((outlineBook.stats as Record<string, number>).question_count, 90)
    const coverage = await callJson(client, 'get_data_coverage', { grade: 2, term: 1 })
    assert.equal((coverage.books as unknown[]).length, 4)
    const chapter = await callJson(client, 'get_chapter_resources', { chapter_id: 'en-g2-vol1-u9' })
    assert.equal((chapter.topics as unknown[]).length, 1)

    const search = await callJson(client, 'search_topics', { query: '分数', limit: 5 })
    const topics = search.items as Array<Record<string, unknown>>
    assert.ok(topics.length > 0, 'search_topics should find topics')
    const topic = topics.find((item) => Number(item.question_count) > 0)
    assert.ok(topic, 'expected a topic with questions')
    assert.ok(String(topic.id).startsWith('@'), 'topic IDs should be canonical')
    const topicId = String(topic.id)

    const detail = await callJson(client, 'get_topic', { topic_id: topicId })
    assert.equal(detail.id, topicId)
    assert.ok(Array.isArray(detail.prerequisites))

    const prerequisites = await callJson(client, 'get_prerequisites', { topic_id: topicId, depth: 1 })
    assert.ok(Array.isArray(prerequisites.nodes))
    assert.ok(Array.isArray(prerequisites.edges))

    const textbooks = await callJson(client, 'get_textbook_contents')
    assert.equal(textbooks.mode, 'textbooks')
    assert.ok((textbooks.items as unknown[]).length > 0)

    const units = await callJson(client, 'get_textbook_contents', { subject: 'math', grade: 1 })
    assert.equal(units.mode, 'units')
    assert.ok((units.items as unknown[]).length > 0)

    const questions = await callJson(client, 'get_questions', { topic_ids: [topicId], limit: 3 })
    const questionItems = questions.items as Array<Record<string, unknown>>
    assert.ok(questionItems.length > 0, 'expected questions for the topic')
    const question = questionItems[0]!
    assert.equal(typeof question.answer, 'string')
    const checked = await callJson(client, 'check_answer', {
      question_id: String(question.id),
      answer: String(question.answer),
    })
    assert.equal(checked.verdict, 'correct')
    const wrong = await callJson(client, 'check_answer', {
      question_id: String(question.id),
      answer: '__definitely_wrong__',
    })
    assert.notEqual(wrong.verdict, 'correct')

    const standards = await callJson(client, 'search_standards', { subject: 'math', limit: 2 })
    assert.ok((standards.items as unknown[]).length > 0)

    const ambiguous = await client.callTool({ name: 'get_topic', arguments: { topic_id: 'cnm_001' } })
    assert.equal(ambiguous.isError, true, 'ambiguous raw IDs must fail with candidate IDs')
    assert.match(firstText(ambiguous), /Ambiguous/)

    const alias = await callJson(client, 'get_topic', {
      topic_id: 'cnm_ext_001',
      dataset: '@xiaoyang111222/cn-math-taxonomy',
    })
    assert.equal(alias.alias, true)
    assert.ok(Array.isArray(alias.targets))

    console.error('[kidpilot-mcp] smoke test passed')
  } finally {
    await client.close().catch(() => undefined)
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error)
  console.error(`[kidpilot-mcp] smoke test failed: ${message}`)
  process.exitCode = 1
})
