import { mkdtempSync, rmSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  DecisionModelError,
  createDecisionModelClient,
  type DecisionClassifyInput,
  type DecisionModelClient,
} from '../apps/dsh-plugin/src/decision-model.js'
import { resolveKidPilotConfig } from '../apps/dsh-plugin/src/config.js'
import { upsertMistake } from '../apps/dsh-plugin/src/domain.js'
import {
  createMistakeTopicLinker,
  parseGradeTermForCurriculum,
} from '../apps/dsh-plugin/src/mistake-topic-link.js'
import { createKidPilotRouteHandler } from '../apps/dsh-plugin/src/route.js'
import { JsonHomeworkStore } from '../apps/dsh-plugin/src/store.js'

const cleanups: Array<() => void> = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kidpilot-decision-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function call(
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>,
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; json: any }> {
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body), 'utf8')
  const req = {
    method,
    url,
    headers: payload ? { 'content-length': String(payload.byteLength) } : {},
    async *[Symbol.asyncIterator]() { if (payload) yield payload },
  }
  return new Promise((resolvePromise, reject) => {
    let status = 200
    let contentType = ''
    let data = Buffer.alloc(0)
    const res = {
      set statusCode(value: number) { status = value },
      get statusCode() { return status },
      setHeader(name: string, value: unknown) { if (name.toLowerCase() === 'content-type') contentType = String(value) },
      end(value?: unknown) {
        if (Buffer.isBuffer(value)) data = value
        else if (value instanceof Uint8Array) data = Buffer.from(value)
        else data = Buffer.from(String(value ?? ''), 'utf8')
        const text = data.toString('utf8')
        let json: unknown = null
        if (contentType.includes('application/json')) { try { json = JSON.parse(text) } catch { json = null } }
        resolvePromise({ status, json })
      },
    }
    Promise.resolve(handler(req as unknown as IncomingMessage, res as unknown as ServerResponse)).catch(reject)
  })
}

async function waitFor<T>(fn: () => T | Promise<T>, predicate: (value: T) => boolean, attempts = 80): Promise<T> {
  let value = await fn()
  for (let i = 0; i < attempts && !predicate(value); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 15))
    value = await fn()
  }
  return value
}

describe('decision model client', () => {
  it('sends a System One request with explicit model/auth and parses choice/bool answers', async () => {
    const requests: Array<{ url: string; headers: Record<string, string>; body: any }> = []
    const client = createDecisionModelClient({
      baseUrl: 'https://opencode.ai/inference/go/systemone/v1/',
      model: 'gemini-decision-2',
      credentialRef: 'OPENCODE_GO_API_KEY',
      timeoutMs: 5000,
      resolveCredential: async (ref) => ref === 'OPENCODE_GO_API_KEY' ? 'test-key' : undefined,
      fetchImpl: (async (url: string, init: RequestInit) => {
        requests.push({
          url,
          headers: (init.headers ?? {}) as Record<string, string>,
          body: JSON.parse(String(init.body)),
        })
        return new Response(JSON.stringify({
          id: 'resp_1',
          answers: {
            primary_topic: {
              type: 'choice',
              choice: '@author/project:a',
              probabilities: { '@author/project:a': 0.82, '@author/project:b': 0.18 },
              confidence: 0.82,
            },
            is_word_problem: { type: 'noul', noul: 0.7 },
          },
          usage: { input_tokens: 120, output_tokens: 0 },
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }) as typeof fetch,
    })
    const answers = await client.classify({
      state: { stem: '32 - 7 = ?' },
      questions: {
        primary_topic: { type: 'choice', instructions: 'pick one', criteria: { '@author/project:a': '减法', '@author/project:b': '加法' } },
        is_word_problem: { type: 'bool', instructions: 'is word problem' },
      },
    })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url).toBe('https://opencode.ai/inference/go/systemone/v1/systemone')
    expect(requests[0]!.headers.authorization).toBe('Bearer test-key')
    expect(requests[0]!.headers['content-type']).toBe('application/json')
    expect(requests[0]!.body).toMatchObject({
      model: 'gemini-decision-2',
      state: { stem: '32 - 7 = ?' },
      questions: {
        primary_topic: { type: 'choice', instructions: 'pick one' },
        is_word_problem: { type: 'noul', instructions: 'is word problem' },
      },
    })
    expect(answers.primary_topic).toEqual({
      type: 'choice',
      choice: '@author/project:a',
      probabilities: { '@author/project:a': 0.82, '@author/project:b': 0.18 },
      confidence: 0.82,
    })
    expect(answers.is_word_problem).toEqual({ type: 'bool', probability: 0.7 })
  })

  it('fails with stable codes for missing credentials, HTTP errors, and invalid responses', async () => {
    const noCred = createDecisionModelClient({
      baseUrl: 'https://opencode.ai/inference/go/systemone/v1',
      model: 'gemini-decision-2',
      credentialRef: 'OPENCODE_GO_API_KEY',
      timeoutMs: 1000,
      resolveCredential: async () => undefined,
      fetchImpl: (async () => { throw new Error('should not fetch') }) as typeof fetch,
    })
    await expect(noCred.classify({ state: 'x', questions: { q: { type: 'bool', instructions: 'x' } } }))
      .rejects.toMatchObject({ code: 'DECISION_CREDENTIAL_UNAVAILABLE' })

    const httpFail = createDecisionModelClient({
      baseUrl: 'https://opencode.ai/inference/go/systemone/v1',
      model: 'gemini-decision-2',
      credentialRef: 'OPENCODE_GO_API_KEY',
      timeoutMs: 1000,
      resolveCredential: async () => 'key',
      fetchImpl: (async () => new Response('country blocked', { status: 403 })) as typeof fetch,
    })
    await expect(httpFail.classify({ state: 'x', questions: { q: { type: 'bool', instructions: 'x' } } }))
      .rejects.toMatchObject({ code: 'DECISION_REQUEST_FAILED' })

    const badShape = createDecisionModelClient({
      baseUrl: 'https://opencode.ai/inference/go/systemone/v1',
      model: 'gemini-decision-2',
      credentialRef: 'OPENCODE_GO_API_KEY',
      timeoutMs: 1000,
      resolveCredential: async () => 'key',
      fetchImpl: (async () => new Response(JSON.stringify({ answers: { q: { type: 'nope' } } }), { status: 200 })) as typeof fetch,
    })
    await expect(badShape.classify({ state: 'x', questions: { q: { type: 'bool', instructions: 'x' } } }))
      .rejects.toMatchObject({ code: 'DECISION_RESPONSE_INVALID' })

    const disabled = createDecisionModelClient({
      enabled: false,
      baseUrl: 'https://opencode.ai/inference/go/systemone/v1',
      model: 'gemini-decision-2',
      credentialRef: 'OPENCODE_GO_API_KEY',
      timeoutMs: 1000,
      resolveCredential: async () => 'key',
    })
    await expect(disabled.classify({ state: 'x', questions: { q: { type: 'bool', instructions: 'x' } } }))
      .rejects.toBeInstanceOf(DecisionModelError)
  })
})

describe('mistake topic linker', () => {
  const TOPIC_A = '@author/project:topic_a'
  const TOPIC_B = '@author/project:topic_b'
  const TOPIC_OUTSIDE = '@author/project:topic_outside'

  function setup() {
    const storageDir = tempDir()
    const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
    cleanups.push(() => { store.close?.() })
    const config = resolveKidPilotConfig({ storageDir })
    return { store, config }
  }

  function createMistake(store: JsonHomeworkStore, config: ReturnType<typeof resolveKidPilotConfig>, stem: string) {
    return upsertMistake(store, config, {
      stem,
      answer: '25',
      wrongAnswer: '19',
      subject: '数学',
      gradeTerm: '二年级上',
    }).mistakeId
  }

  it('parses common grade-term labels into curriculum search filters', () => {
    expect(parseGradeTermForCurriculum('二年级上')).toEqual({ grade: 2, term: 1, semester: '上' })
    expect(parseGradeTermForCurriculum('三年级下册')).toEqual({ grade: 3, term: 2, semester: '下' })
    expect(parseGradeTermForCurriculum('七年级第一学期')).toEqual({ grade: 7, term: 1, semester: '上' })
    expect(parseGradeTermForCurriculum('初二上')).toEqual({ grade: 8, term: 1, semester: '上' })
    expect(parseGradeTermForCurriculum('未指定')).toBeNull()
  })

  it('fetches ready-made candidate descriptions, intersects the outline, caches, and links only empty mistakes', async () => {
    const { store, config } = setup()
    const firstId = createMistake(store, config, '32 - 7 = ?')
    const secondId = createMistake(store, config, '41 - 9 = ?')
    const existingId = createMistake(store, config, '50 - 8 = ?')
    store.updateMistake(existingId, { canonicalTopicIds: ['@author/project:existing'], updatedAt: new Date().toISOString() })
    let outlineCalls = 0
    let searchCalls = 0
    const decisionInputs: DecisionClassifyInput[] = []
    const decision: DecisionModelClient = {
      async classify(input) {
        decisionInputs.push(input)
        return {
          primary_topic: {
            type: 'choice',
            choice: TOPIC_A,
            probabilities: { [TOPIC_A]: 0.91, [TOPIC_B]: 0.09 },
            confidence: 0.91,
          },
        }
      },
    }
    const linker = createMistakeTopicLinker({
      store,
      decision,
      minConfidence: 0.5,
      searchTopics: async () => {
        searchCalls += 1
        return {
          total: 3,
          items: [
            { id: TOPIC_A, name: '口算减法', description: '会口算两位数减一位数或整十数。' },
            { id: TOPIC_B, name: '笔算减法' },
            { id: TOPIC_OUTSIDE, name: '不在教材目录里的知识点', description: '不应进入候选' },
          ],
        }
      },
      getStudyOutline: async () => {
        outlineCalls += 1
        return {
          books: [{
            nodes: [{
              topics: [
                { id: TOPIC_A, name: '口算减法' },
                { id: TOPIC_B, name: '笔算减法' },
                { unresolved: true, reference: 'bad' },
              ],
            }],
          }],
        }
      },
    })
    const candidates = await linker.candidatesFor('数学', '二年级上')
    expect(candidates).toEqual([
      { id: TOPIC_A, name: '口算减法', description: '会口算两位数减一位数或整十数。' },
      { id: TOPIC_B, name: '笔算减法' },
    ])
    expect(outlineCalls).toBe(1)
    expect(searchCalls).toBe(1)

    expect(linker.statusOf(firstId)).toEqual({ status: 'unknown' })
    const linked = await linker.link(firstId)
    expect(linked).toEqual({ status: 'linked', topicId: TOPIC_A, topicName: '口算减法', confidence: 0.91 })
    expect(linker.statusOf(firstId)).toEqual(linked)
    expect(store.getMistake(firstId)!.canonicalTopicIds).toEqual([TOPIC_A])
    expect(decisionInputs[0]!.state).toMatchObject({ subject: '数学', gradeTerm: '二年级上', stem: '32 - 7 = ?', answer: '25', wrongAnswer: '19' })
    const question = decisionInputs[0]!.questions.primary_topic as { criteria: Record<string, string> }
    expect(question.criteria[TOPIC_A]).toBe('口算减法：会口算两位数减一位数或整十数。')
    expect(question.criteria[TOPIC_B]).toBe('笔算减法')
    expect(question.criteria[TOPIC_OUTSIDE]).toBeUndefined()
    expect(question.criteria.__none__).toBeTruthy()

    const linkedSecond = await linker.link(secondId)
    expect(linkedSecond.status).toBe('linked')
    expect(outlineCalls).toBe(1)
    expect(searchCalls).toBe(1)

    const skipped = await linker.link(existingId)
    expect(skipped).toEqual({ status: 'skipped', reason: 'has_topics' })
    expect(store.getMistake(existingId)!.canonicalTopicIds).toEqual(['@author/project:existing'])
  })

  it('skips low-confidence/none answers and uses the fallback search catalog when no outline exists', async () => {
    const { store, config } = setup()
    const lowId = createMistake(store, config, '18 - 6 = ?')
    const noneId = createMistake(store, config, '23 - 5 = ?')
    let decisionCalls = 0
    const linker = createMistakeTopicLinker({
      store,
      decision: {
        async classify() {
          decisionCalls += 1
          return decisionCalls === 1
            ? { primary_topic: { type: 'choice', choice: TOPIC_A, probabilities: { [TOPIC_A]: 0.4 }, confidence: 0.4 } }
            : { primary_topic: { type: 'choice', choice: '__none__', probabilities: { __none__: 0.9 }, confidence: 0.9 } }
        },
      },
      minConfidence: 0.5,
      searchTopics: async () => ({ total: 2, items: [
        { id: TOPIC_A, name: '口算减法', description: '减法描述' },
        { id: TOPIC_B, name: '笔算减法', description: '笔算描述' },
      ] }),
      getStudyOutline: async () => ({ books: [] }),
    })
    expect(await linker.link(lowId)).toEqual({ status: 'unmatched', reason: 'low_confidence', confidence: 0.4 })
    expect(await linker.link(noneId)).toEqual({ status: 'unmatched', reason: 'none', confidence: 0.9 })
    expect(store.getMistake(lowId)!.canonicalTopicIds).toEqual([])
    expect(store.getMistake(noneId)!.canonicalTopicIds).toEqual([])
  })

  it('runs scheduled links in the background and resolves whenIdle', async () => {
    const { store, config } = setup()
    const id = createMistake(store, config, '29 - 8 = ?')
    const linker = createMistakeTopicLinker({
      store,
      decision: {
        async classify() {
          return { primary_topic: { type: 'choice', choice: TOPIC_A, probabilities: { [TOPIC_A]: 0.8 }, confidence: 0.8 } }
        },
      },
      minConfidence: 0.5,
      searchTopics: async () => ({ total: 1, items: [{ id: TOPIC_A, name: '口算减法', description: '描述' }] }),
      getStudyOutline: async () => ({ books: [] }),
    })
    linker.schedule(id)
    linker.schedule(id)
    expect(linker.statusOf(id)).toEqual({ status: 'pending' })
    await linker.whenIdle()
    expect(store.getMistake(id)!.canonicalTopicIds).toEqual([TOPIC_A])
    expect(linker.statusOf(id)).toMatchObject({ status: 'linked', topicId: TOPIC_A })
  })
})

describe('mistake intake route auto-links topics', () => {
  it('triggers background linking after POST /mistakes without blocking the response', async () => {
    const storageDir = tempDir()
    const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
    cleanups.push(() => { store.close?.() })
    const config = resolveKidPilotConfig({ storageDir })
    const TOPIC_A = '@author/project:topic_a'
    const searchTool = {
      async execute() {
        return { content: [{ type: 'text', text: JSON.stringify({ total: 1, items: [{ id: TOPIC_A, name: '口算减法', description: '现成描述' }] }) }] }
      },
    }
    const outlineTool = {
      async execute() {
        return { content: [{ type: 'text', text: JSON.stringify({ books: [{ nodes: [{ topics: [{ id: TOPIC_A, name: '口算减法' }] }] }] }) }] }
      },
    }
    const decisionInputs: DecisionClassifyInput[] = []
    const decision: DecisionModelClient = {
      async classify(input) {
        decisionInputs.push(input)
        return { primary_topic: { type: 'choice', choice: TOPIC_A, probabilities: { [TOPIC_A]: 0.88 }, confidence: 0.88 } }
      },
    }
    const handler = createKidPilotRouteHandler({
      store,
      config,
      tools: {},
      getTool: (name) => {
        if (name === 'mcp__kidpilot__search_topics') return searchTool as never
        if (name === 'mcp__kidpilot__get_study_outline') return outlineTool as never
        return undefined
      },
      decision,
    })
    const saved = await call(handler, 'PUT', '/kidpilot/api/preferences', {
      decisionModelName: 'gemini-decision-1',
      decisionTopicMinConfidence: 0.9,
    })
    expect(saved.status).toBe(200)
    const rejected = await call(handler, 'POST', '/kidpilot/api/mistakes', {
      stem: '35 + 8 = ?', answer: '43', subject: '数学', gradeTerm: '二年级上',
    })
    expect(rejected.status).toBe(201)
    const rejectedId = rejected.json.data.mistakeId as string
    await waitFor(() => decisionInputs.length, (count) => count >= 1)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(store.getMistake(rejectedId)!.canonicalTopicIds).toEqual([])
    expect(decisionInputs[decisionInputs.length - 1]!.model).toBe('gemini-decision-1')
    const rejectedStatus = await call(handler, 'GET', `/kidpilot/api/mistakes/${rejectedId}/topic-link`)
    expect(rejectedStatus.status).toBe(200)
    expect(rejectedStatus.json.data).toMatchObject({ status: 'unmatched', reason: 'low_confidence' })

    const lowered = await call(handler, 'PUT', '/kidpilot/api/preferences', { decisionTopicMinConfidence: 0.8 })
    expect(lowered.status).toBe(200)
    const created = await call(handler, 'POST', '/kidpilot/api/mistakes', {
      stem: '100 - 45 = ?', answer: '55', subject: '数学', gradeTerm: '二年级上',
    })
    expect(created.status).toBe(201)
    const mistakeId = created.json.data.mistakeId as string
    const linked = await waitFor(
      () => store.getMistake(mistakeId),
      (item) => (item?.canonicalTopicIds ?? []).length > 0,
    )
    expect(linked!.canonicalTopicIds).toEqual([TOPIC_A])
    expect(linked!.customKnowledgePoints).toEqual([])
    expect(decisionInputs[decisionInputs.length - 1]!.model).toBe('gemini-decision-1')
    const linkedStatus = await call(handler, 'GET', `/kidpilot/api/mistakes/${mistakeId}/topic-link`)
    expect(linkedStatus.status).toBe(200)
    expect(linkedStatus.json.data).toMatchObject({ status: 'linked', topicId: TOPIC_A, topicName: '口算减法', confidence: 0.88 })
  })
})
