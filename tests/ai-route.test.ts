import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import * as plugin from '../apps/dsh-plugin/src/index.js'
import {
  AI_FEATURES,
  AiModelService,
  AiRuntime,
  AiStateStore,
  EXAM_TYPESET_PROGRESS_TOOL,
  type AiAgentSession,
  type AiRunnerRequest,
} from '../apps/dsh-plugin/src/ai/index.js'
import { resolveKidPilotConfig } from '../apps/dsh-plugin/src/config.js'
import { createKidPilotRouteHandler, type KidPilotRouteDeps } from '../apps/dsh-plugin/src/route.js'
import { JsonHomeworkStore } from '../apps/dsh-plugin/src/store.js'
import type { MistakeItemRecord } from '../apps/dsh-plugin/src/types.js'

const cleanups: Array<() => Promise<void> | void> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function tempDir(prefix = 'kidpilot-ai-route-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

const DOCX_BYTES = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('word/document.xml')])
const PNG_BYTES = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16, 0x02)])

function seedMistake(storageDir: string): string {
  const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
  const now = new Date().toISOString()
  const item: MistakeItemRecord = {
    id: 'mis_route_1', shortId: 'R1a2B3', notebookId: 'nb_default_math',
    stem: '直接写出得数。\n36 + 27 = （  ）', answer: '63', solution: null, wrongAnswer: '53',
    mistakeType: 'calculation', mistakeTypes: ['calculation'], subject: '数学', difficulty: 2, paperTier: '基础', gradeTerm: '二年级上',
    topicTags: ['两位数加减法'], canonicalTopicIds: [], customKnowledgePoints: [], prerequisiteIds: [],
    gradingSource: null, originalImageRef: null, sourceSessionId: null, masteryProb: null, masterySource: null, masteryNote: null,
    reviewRound: 0, nextReviewAt: null, cachedVariant: null, createdAt: now, updatedAt: now,
  }
  store.createMistake(item)
  return item.id
}

function writeValidDeliverables(request: AiRunnerRequest): void {
  mkdirSync(request.artifactsDir, { recursive: true })
  writeFileSync(join(request.artifactsDir, '学生卷.docx'), DOCX_BYTES)
  writeFileSync(join(request.artifactsDir, '预览.png'), PNG_BYTES)
  writeFileSync(join(request.runDir, 'result.json'), JSON.stringify({
    summary: '已完成 1 道题的排版',
    artifacts: [
      { path: 'artifacts/学生卷.docx', kind: 'docx', title: '学生卷' },
      { path: 'artifacts/预览.png', kind: 'png', title: '逐页预览' },
    ],
  }))
}

function writeVariantResult(request: AiRunnerRequest): void {
  let difficulty = 3
  try {
    const raw = JSON.parse(readFileSync(join(request.runDir, 'context.json'), 'utf8')) as { requestedDifficulty?: unknown }
    if (typeof raw.requestedDifficulty === 'number') difficulty = raw.requestedDifficulty
  } catch { /* default */ }
  writeFileSync(join(request.runDir, 'result.json'), JSON.stringify({
    summary: `已为这道题生成 1 道 ${difficulty} 星变式题`,
    variant: {
      stem: '解方程：$3x-5=10$',
      answer: 'x=5',
      solution: '移项得 $3x=15$，所以 $x=5$。',
      difficulty,
      knowledgePoints: ['一元一次方程'],
      rationale: '换了数字与常数项。',
    },
    checks: { sameKnowledgePoint: true, answerVerified: true, notCopied: true, withinGradeScope: true },
  }))
}

const STUDY_TOPIC_ID = '@xiaoyang111222/cn-math-taxonomy:linear-equation'
const STUDY_PREREQ_ID = '@xiaoyang111222/cn-math-taxonomy:transposition'

function writeTopicsResult(request: AiRunnerRequest): void {
  mkdirSync(join(request.runDir, 'work'), { recursive: true })
  writeFileSync(join(request.runDir, 'work', 'curriculum-topics.json'), JSON.stringify({
    topics: [{ id: STUDY_TOPIC_ID, name: '一元一次方程的解法' }, { id: STUDY_PREREQ_ID, name: '移项' }],
  }))
  writeFileSync(join(request.runDir, 'result.json'), JSON.stringify({
    summary: '已判断知识点与先修知识点',
    canonicalTopicIds: [STUDY_TOPIC_ID],
    customKnowledgePoints: ['去括号'],
    prerequisiteIds: [STUDY_PREREQ_ID],
    rationale: '本题考查一元一次方程，移项是直接先修。',
  }))
}

function writeTopicExplainResult(request: AiRunnerRequest): void {
  writeFileSync(join(request.runDir, 'result.json'), JSON.stringify({
    summary: '已生成先修讲解',
    markdown: '## 先补哪一节\n先复习移项，再解一元一次方程。',
    citedTopicIds: [STUDY_TOPIC_ID],
    followUps: ['先复习移项'],
  }))
}

function writeMasteryResult(request: AiRunnerRequest): void {
  writeFileSync(join(request.runDir, 'result.json'), JSON.stringify({
    summary: '已评估掌握度约为 64%',
    masteryProb: 64,
    confidence: 0.7,
    reason: '练习记录有对有错，需要继续巩固。',
  }))
}

function writeSolutionResult(request: AiRunnerRequest): void {
  writeFileSync(join(request.runDir, 'result.json'), JSON.stringify({
    summary: '已重新生成参考答案与解析',
    answer: '63',
    solution: '先算 $6+7=13$，再算 $30+20+13=63$。',
    checks: { answerVerified: true, matchesQuestion: true },
  }))
}

const fakeLlm = {
  listProviders: () => [{ id: 'prov', name: 'Prov' }],
  listModels: async () => [{ id: 'model-a', inputModalities: ['text', 'image'] }, { id: 'model-b' }],
}
const defaultModel = { currentSelection: () => ({ provider: 'prov', model: 'model-a' }) }

interface CapturedResponse {
  status: number
  headers: Record<string, string>
  buffer: Buffer
  json: any
}

async function call(handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>, method: string, url: string, body?: unknown): Promise<CapturedResponse> {
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body), 'utf8')
  const req = {
    method,
    url,
    headers: payload ? { 'content-length': String(payload.byteLength) } : {},
    async *[Symbol.asyncIterator]() {
      if (payload) yield payload
    },
  }
  return new Promise((resolvePromise, reject) => {
    let status = 200
    const headers: Record<string, string> = {}
    let buffer = Buffer.alloc(0)
    const res = {
      set statusCode(value: number) { status = value },
      get statusCode() { return status },
      setHeader(name: string, value: unknown) { headers[name.toLowerCase()] = String(value) },
      end(value?: unknown) {
        if (Buffer.isBuffer(value)) buffer = value
        else if (value instanceof Uint8Array) buffer = Buffer.from(value)
        else buffer = Buffer.from(String(value ?? ''), 'utf8')
        let json: unknown = null
        if ((headers['content-type'] || '').includes('application/json')) {
          try { json = JSON.parse(buffer.toString('utf8')) } catch { json = null }
        }
        resolvePromise({ status, headers, buffer, json })
      },
    }
    Promise.resolve(handler(req as unknown as IncomingMessage, res as unknown as ServerResponse)).catch(reject)
  })
}

function buildRouteHarness(options: { withFakeRunner?: boolean } = {}): {
  handler: ReturnType<typeof createKidPilotRouteHandler>
  runtime: AiRuntime
  requests: AiRunnerRequest[]
  storageDir: string
  mistakeId: string
} {
  const storageDir = tempDir()
  const mistakeId = seedMistake(storageDir)
  const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
  const config = resolveKidPilotConfig({ storageDir })
  const state = new AiStateStore(storageDir)
  const models = new AiModelService({ state, getLlm: () => fakeLlm, getDefaultModel: () => defaultModel })
  const requests: AiRunnerRequest[] = []
  const runner = options.withFakeRunner === false
    ? null
    : {
      progressToolName: EXAM_TYPESET_PROGRESS_TOOL,
      async start(request: AiRunnerRequest): Promise<AiAgentSession> {
        requests.push(request)
        request.onYield({ stage: 'study', title: '已研读题目', status: 'done' })
        if (request.featureId === 'variant') {
          writeVariantResult(request)
          request.onYield({ stage: 'deliver', title: '变式题已生成', status: 'done' })
        } else if (request.featureId === 'topics') {
          writeTopicsResult(request)
          request.onYield({ stage: 'deliver', title: '知识点已更新', status: 'done' })
        } else if (request.featureId === 'topic-explain') {
          writeTopicExplainResult(request)
          request.onYield({ stage: 'deliver', title: '先修讲解已生成', status: 'done' })
        } else if (request.featureId === 'mastery') {
          writeMasteryResult(request)
          request.onYield({ stage: 'deliver', title: '掌握度评估已更新', status: 'done' })
        } else if (request.featureId === 'solution') {
          writeSolutionResult(request)
          request.onYield({ stage: 'deliver', title: '参考答案与解析已更新', status: 'done' })
        } else {
          writeValidDeliverables(request)
          request.onYield({ stage: 'deliver', title: '产物已就绪', status: 'done' })
        }
        return {
          sessionId: `kp-${request.runId}`,
          done: Promise.resolve({ finalText: '完成' }),
          async dispose() {},
        }
      },
      async openConversation(convoRequest: import('../apps/dsh-plugin/src/ai/runner.js').AiConversationRequest) {
        return {
          get sessionId() { return `kp-${convoRequest.runId}` },
          async sendTurn(text: string, { signal }: { signal: AbortSignal }) {
            if (signal.aborted) throw new Error('aborted')
            const turn = JSON.parse(readFileSync(join(convoRequest.runDir, 'work', 'turn.json'), 'utf8')) as { turnToken: string; action: string }
            writeFileSync(join(convoRequest.runDir, 'result.json'), JSON.stringify({
              turnToken: turn.turnToken,
              summary: turn.action === 'reveal' ? '已准备解析引导' : 'AI 老师回复',
              reply: turn.action === 'reveal' ? '我们一起对照解析看关键步骤。' : '你先看看题目里的等量关系在哪里？',
              assessment: turn.action === 'message' && text.includes('做完了') ? 'correct' : 'question',
              askedForReveal: false,
            }), 'utf8')
            return { finalText: 'ok' }
          },
          cancelTurn() {},
          async dispose() {},
        }
      },
    }
  const runtime = new AiRuntime({
    storageDir, store, config, state, features: AI_FEATURES,
    getRunner: () => runner,
    resolveModel: () => models.resolve(),
  })
  cleanups.push(() => runtime.dispose())
  const deps: KidPilotRouteDeps = {
    store, config, tools: {},
    getLlm: () => fakeLlm as never,
    ai: { runtime, models },
  }
  return { handler: createKidPilotRouteHandler(deps), runtime, requests, storageDir, mistakeId }
}

describe('KidPilot AI workbench routes', () => {
  it('serves model settings and runs an AI typeset task with yields, validation, and artifact downloads', async () => {
    const { handler, requests, storageDir, mistakeId } = buildRouteHarness()

    const modelState = await call(handler, 'GET', '/kidpilot/api/ai/model')
    expect(modelState.status).toBe(200)
    expect(modelState.json.ok).toBe(true)
    expect(modelState.json.data.preference).toBeNull()
    expect(modelState.json.data.defaultSelection).toEqual({ provider: 'prov', model: 'model-a' })
    expect(modelState.json.data.effective).toEqual({ selection: { provider: 'prov', model: 'model-a' }, source: 'agentDefault' })
    expect(modelState.json.data.models).toEqual([
      { provider: 'prov', providerName: 'Prov', model: 'model-a' },
      { provider: 'prov', providerName: 'Prov', model: 'model-b' },
    ])

    const badModel = await call(handler, 'PUT', '/kidpilot/api/ai/model', { model: { provider: 'prov', model: 'ghost' } })
    expect(badModel.status).toBe(400)
    expect(badModel.json.error.code).toBe('KIDPILOT_INVALID_INPUT')
    const missingModel = await call(handler, 'PUT', '/kidpilot/api/ai/model', {})
    expect(missingModel.status).toBe(400)

    const saved = await call(handler, 'PUT', '/kidpilot/api/ai/model', { model: { provider: 'prov', model: 'model-b' } })
    expect(saved.status).toBe(200)
    expect(saved.json.data.preference).toEqual({ provider: 'prov', model: 'model-b' })
    expect(saved.json.data.effective).toEqual({ selection: { provider: 'prov', model: 'model-b' }, source: 'preference' })

    const created = await call(handler, 'POST', '/kidpilot/api/ai/exam-typeset/runs', { mistakeIds: [mistakeId] })
    expect(created.status).toBe(201)
    const run = created.json.data.run
    expect(run).toMatchObject({
      feature: 'exam-typeset', status: 'queued', title: '错题排版 · 1 道题',
      model: { provider: 'prov', model: 'model-b' }, modelSource: 'preference',
    })
    expect(requests).toHaveLength(1) // the run is persisted before the runner starts; the HTTP response returns while it runs

    // Long-poll the key-node stream until the run reaches a terminal state.
    let after = 0
    let terminal = false
    let finalRun: any = run
    const collected: any[] = []
    for (let attempt = 0; attempt < 100 && !terminal; attempt += 1) {
      const polled = await call(handler, 'GET', `/kidpilot/api/ai/runs/${run.id}/events?after=${after}&waitMs=1500`)
      expect(polled.status).toBe(200)
      const data = polled.json.data
      for (const event of data.events) {
        expect(event.seq).toBe(after + 1)
        after = event.seq
        collected.push(event)
      }
      finalRun = data.run
      terminal = data.terminal === true
    }
    expect(requests).toHaveLength(1)
    expect(requests[0]!.model).toEqual({ provider: 'prov', model: 'model-b' })
    expect(terminal).toBe(true)
    expect(finalRun.status).toBe('succeeded')
    expect(collected.map((event) => event.stage)).toEqual(expect.arrayContaining(['prepare', 'study', 'deliver']))
    expect(collected.some((event) => event.title === '排版完成，产物已就绪')).toBe(true)
    expect(finalRun.artifacts).toHaveLength(2)
    expect(finalRun.artifacts[0].url).toBe(`/kidpilot/api/ai/artifacts/${finalRun.artifacts[0].id}/content`)

    // Re-reading after the terminal sequence returns the complete history without new events.
    const idlePoll = await call(handler, 'GET', `/kidpilot/api/ai/runs/${run.id}/events?after=${after}&waitMs=50`)
    expect(idlePoll.json.data.events).toEqual([])
    expect(idlePoll.json.data.terminal).toBe(true)

    const detail = await call(handler, 'GET', `/kidpilot/api/ai/runs/${run.id}`)
    expect(detail.status).toBe(200)
    expect(detail.json.data.run.result).toMatchObject({ summary: '已完成 1 道题的排版', artifactCount: 2 })
    expect(detail.json.data.run.sessionId).toBe(`kp-${run.id}`)

    const list = await call(handler, 'GET', '/kidpilot/api/ai/runs?feature=exam-typeset&limit=10')
    expect(list.status).toBe(200)
    expect(list.json.data.total).toBe(1)
    expect(list.json.data.items[0].id).toBe(run.id)

    // Serve the indexed artifact bytes inline and as an attachment.
    const png = finalRun.artifacts[1]
    const inline = await call(handler, 'GET', png.url)
    expect(inline.status).toBe(200)
    expect(inline.headers['content-type']).toBe('image/png')
    expect(inline.headers['content-disposition']).toContain('inline;')
    expect(inline.buffer.equals(PNG_BYTES)).toBe(true)
    const download = await call(handler, 'GET', `${png.url}?download=1`)
    expect(download.headers['content-disposition']).toMatch(/^attachment; filename=".+\.png"; filename\*=UTF-8''/)
    expect(download.buffer.equals(PNG_BYTES)).toBe(true)

    const cancelSucceeded = await call(handler, 'POST', `/kidpilot/api/ai/runs/${run.id}/cancel`, {})
    expect(cancelSucceeded.status).toBe(200)
    expect(cancelSucceeded.json.data.run.status).toBe('succeeded')

    // Clearing the KP preference returns to the DSH default selection.
    const cleared = await call(handler, 'PUT', '/kidpilot/api/ai/model', { model: null })
    expect(cleared.json.data.preference).toBeNull()
    expect(cleared.json.data.effective.source).toBe('agentDefault')
    const second = await call(handler, 'POST', '/kidpilot/api/ai/exam-typeset/runs', { mistakeIds: [mistakeId] })
    expect(second.json.data.run.model).toEqual({ provider: 'prov', model: 'model-a' })
    expect(second.json.data.run.modelSource).toBe('agentDefault')
    await call(handler, 'POST', `/kidpilot/api/ai/runs/${run.id}/cancel`, {})
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const polled = await call(handler, 'GET', `/kidpilot/api/ai/runs/${second.json.data.run.id}/events?after=${after}&waitMs=200`)
      if (polled.json.data.terminal) break
    }

    const intake = await call(handler, 'GET', '/kidpilot/api/intake/config')
    expect(intake.status).toBe(200)
    expect(intake.json.data.llmAvailable).toBe(true)
    expect(JSON.stringify(second.json.data.run)).not.toContain(storageDir) // no absolute paths leak into the run view
  })

  it('returns structured errors for bad input, missing runs, and missing artifacts', async () => {
    const { handler, mistakeId } = buildRouteHarness()
    const empty = await call(handler, 'POST', '/kidpilot/api/ai/exam-typeset/runs', { mistakeIds: [] })
    expect(empty.status).toBe(400)
    expect(empty.json).toMatchObject({ ok: false, error: { code: 'KIDPILOT_INVALID_INPUT' } })
    const emptySpot = await call(handler, 'POST', '/kidpilot/api/ai/exam-typeset/runs', { questions: [] })
    expect(emptySpot.status).toBe(400)
    expect(emptySpot.json.error.code).toBe('KIDPILOT_INVALID_INPUT')
    const badQuestion = await call(handler, 'POST', '/kidpilot/api/ai/exam-typeset/runs', { questions: [{ id: 'q1', stem: '   ' }] })
    expect(badQuestion.status).toBe(400)
    expect(badQuestion.json.error.code).toBe('KIDPILOT_INVALID_INPUT')
    const duplicateQuestions = await call(handler, 'POST', '/kidpilot/api/ai/exam-typeset/runs', {
      questions: [{ id: 'q1', stem: '第一题' }, { id: 'q1', stem: '第二题' }],
    })
    expect(duplicateQuestions.status).toBe(400)
    expect(duplicateQuestions.json.error.code).toBe('KIDPILOT_INVALID_INPUT')
    const missing = await call(handler, 'POST', '/kidpilot/api/ai/exam-typeset/runs', { mistakeIds: ['no-such-mistake'] })
    expect(missing.status).toBe(404)
    expect(missing.json.error.code).toBe('KIDPILOT_MISTAKE_NOT_FOUND')
    const badFeature = await call(handler, 'GET', '/kidpilot/api/ai/runs?feature=bogus')
    expect(badFeature.status).toBe(400)
    const noRun = await call(handler, 'GET', '/kidpilot/api/ai/runs/airun_missing-0000')
    expect(noRun.status).toBe(404)
    expect(noRun.json.error.code).toBe('KIDPILOT_AI_RUN_NOT_FOUND')
    const noEvents = await call(handler, 'GET', '/kidpilot/api/ai/runs/airun_missing-0000/events?after=0&waitMs=0')
    expect(noEvents.status).toBe(404)
    const noArtifact = await call(handler, 'GET', '/kidpilot/api/ai/artifacts/art_missing-0000/content')
    expect(noArtifact.status).toBe(404)
    expect(noArtifact.json.error.code).toBe('KIDPILOT_AI_ARTIFACT_NOT_FOUND')
    const noCancel = await call(handler, 'POST', '/kidpilot/api/ai/runs/airun_missing-0000/cancel', {})
    expect(noCancel.status).toBe(404)
    expect(mistakeId).toBe('mis_route_1')
  })

  it('creates an exam-typeset run from today review question snapshots', async () => {
    const { handler } = buildRouteHarness()
    const created = await call(handler, 'POST', '/kidpilot/api/ai/exam-typeset/runs', {
      title: '今日练习 · 2026-12-30',
      questions: [
        {
          id: 'pi_1::0',
          stem: '笔算：36 - 18 = ?',
          choices: [],
          answer: '18',
          solution: '个位 6 不够减 8，退一当十。',
          subject: '数学',
          gradeTerm: '二年级上',
          topicName: '笔算减法',
        },
        {
          id: 'pi_2::0',
          stem: '3 × 4 等于多少？',
          choices: [{ key: 'A', text: '7' }, { key: 'B', text: '12' }],
          answer: 'B',
          solution: '三四十二。',
          subject: '数学',
          gradeTerm: '二年级上',
          topicName: '乘法的初步认识',
        },
      ],
    })
    expect(created.status).toBe(201)
    const run = created.json.data.run
    expect(run).toMatchObject({ feature: 'exam-typeset', title: '今日练习 · 2026-12-30' })
    expect(run.input.questions).toHaveLength(2)
    expect(run.input.questions[0]).toMatchObject({ id: 'pi_1::0', stem: '笔算：36 - 18 = ?', answer: '18' })
    const activity = await call(handler, 'GET', '/kidpilot/api/review/activity?weeks=2')
    expect(activity.status).toBe(200)
    expect(activity.json.data.kindTotals.print).toBe(1)
    expect(activity.json.data.todayCount).toBe(1)
    let cursor = 0
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const polled = await call(handler, 'GET', `/kidpilot/api/ai/runs/${run.id}/events?after=${cursor}&waitMs=200`)
      cursor = polled.json.data.events.reduce((max: number, event: { seq: number }) => Math.max(max, event.seq), cursor)
      if (polled.json.data.terminal) {
        expect(polled.json.data.run.status).toBe('succeeded')
        return
      }
    }
    throw new Error('exam-typeset questions run did not finish')
  })

  it('runs variant generation, writes the variant back to the mistake, and lets exam typesetting include it', async () => {
    const { handler, mistakeId } = buildRouteHarness()

    const bad = await call(handler, 'POST', '/kidpilot/api/ai/variant/runs', { mistakeId, difficulty: 9 })
    expect(bad.status).toBe(400)
    expect(bad.json.error.code).toBe('KIDPILOT_INVALID_INPUT')
    const missing = await call(handler, 'POST', '/kidpilot/api/ai/variant/runs', { mistakeId: 'no-such-mistake' })
    expect(missing.status).toBe(404)
    expect(missing.json.error.code).toBe('KIDPILOT_MISTAKE_NOT_FOUND')

    const created = await call(handler, 'POST', '/kidpilot/api/ai/variant/runs', { mistakeId, difficulty: 4 })
    expect(created.status).toBe(201)
    const run = created.json.data.run
    expect(run).toMatchObject({
      feature: 'variant', featureTitle: '举一反三', status: 'queued',
      input: { mistakeId, shortId: 'R1a2B3', difficulty: 4 },
    })
    expect(String(run.title).startsWith('举一反三 · ')).toBe(true)
    expect(String(run.input.prompt).startsWith('给「')).toBe(true)

    let after = 0
    let terminal = false
    let finalRun: any = run
    for (let attempt = 0; attempt < 100 && !terminal; attempt += 1) {
      const polled = await call(handler, 'GET', `/kidpilot/api/ai/runs/${run.id}/events?after=${after}&waitMs=1500`)
      for (const event of polled.json.data.events) after = event.seq
      finalRun = polled.json.data.run
      terminal = polled.json.data.terminal === true
    }
    expect(terminal).toBe(true)
    expect(finalRun.status).toBe('succeeded')
    expect(finalRun.artifacts).toEqual([])
    expect(finalRun.result).toMatchObject({
      summary: '已为这道题生成 1 道 4 星变式题', artifactCount: 0,
      variant: { stem: '解方程：$3x-5=10$', answer: 'x=5', difficulty: 4, knowledgePoints: [{ name: '一元一次方程' }] },
    })
    expect(finalRun.yields[finalRun.yields.length - 1]).toMatchObject({ stage: 'deliver', title: '变式题已生成' })

    const detail = await call(handler, 'GET', `/kidpilot/api/mistakes/${mistakeId}?role=parent`)
    expect(detail.status).toBe(200)
    expect(detail.json.data.cachedVariant).toMatchObject({
      stem: '解方程：$3x-5=10$', answer: 'x=5', difficulty: 4,
      knowledgePoints: [{ name: '一元一次方程' }], rationale: '换了数字与常数项。', runId: run.id,
    })
    const listed = await call(handler, 'GET', '/kidpilot/api/ai/runs?feature=variant&limit=10')
    expect(listed.json.data.total).toBe(1)
    expect(listed.json.data.items[0]).toMatchObject({ id: run.id, featureTitle: '举一反三' })

    // The generated variant can now be typeset into an exam (even on its own).
    const examRun = await call(handler, 'POST', '/kidpilot/api/ai/exam-typeset/runs', { mistakeIds: [], variantMistakeIds: [mistakeId] })
    expect(examRun.status).toBe(201)
    expect(examRun.json.data.run).toMatchObject({
      feature: 'exam-typeset', title: '错题排版 · 1 道题',
      input: { mistakeIds: [], variantMistakeIds: [mistakeId], title: null },
    })
    let examTerminal = false
    let examFinal: any = examRun.json.data.run
    for (let attempt = 0; attempt < 100 && !examTerminal; attempt += 1) {
      const polled = await call(handler, 'GET', `/kidpilot/api/ai/runs/${examRun.json.data.run.id}/events?after=0&waitMs=1500`)
      examFinal = polled.json.data.run
      examTerminal = polled.json.data.terminal === true
    }
    expect(examTerminal).toBe(true)
    expect(examFinal.status).toBe('succeeded')
    expect(examFinal.yields.some((event: { title: string }) => event.title === '已整理 0 道错题与 1 道变式题')).toBe(true)

    const unknownVariant = await call(handler, 'POST', '/kidpilot/api/ai/exam-typeset/runs', { mistakeIds: [], variantMistakeIds: ['no-such-mistake'] })
    expect(unknownVariant.status).toBe(404)
    expect(unknownVariant.json.error.code).toBe('KIDPILOT_MISTAKE_NOT_FOUND')
  })

  it('runs knowledge-point judgement, prerequisite explanation, mastery assessment, and solution regeneration with write-back', async () => {
    const { handler, mistakeId } = buildRouteHarness()
    const waitRun = async (runId: string): Promise<any> => {
      let finalRun: any = null
      let terminal = false
      for (let attempt = 0; attempt < 100 && !terminal; attempt += 1) {
        const polled = await call(handler, 'GET', `/kidpilot/api/ai/runs/${runId}/events?after=0&waitMs=1500`)
        finalRun = polled.json.data.run
        terminal = polled.json.data.terminal === true
      }
      expect(terminal).toBe(true)
      return finalRun
    }

    const missing = await call(handler, 'POST', '/kidpilot/api/ai/topics/runs', { mistakeId: 'no-such-mistake' })
    expect(missing.status).toBe(404)
    const bad = await call(handler, 'POST', '/kidpilot/api/ai/mastery/runs', { mistakeId, extra: true })
    expect(bad.status).toBe(400)

    const topicsCreated = await call(handler, 'POST', '/kidpilot/api/ai/topics/runs', { mistakeId })
    expect(topicsCreated.status).toBe(201)
    expect(topicsCreated.json.data.run).toMatchObject({
      feature: 'topics', featureTitle: '知识点判断',
      input: { mistakeId, shortId: 'R1a2B3' },
    })
    expect(String(topicsCreated.json.data.run.input.prompt)).toContain('判断知识点与先修知识点')
    const topicsDone = await waitRun(topicsCreated.json.data.run.id)
    expect(topicsDone.status).toBe('succeeded')
    expect(topicsDone.artifacts).toEqual([])
    expect(topicsDone.result.topicJudgement).toMatchObject({
      canonicalTopicIds: [STUDY_TOPIC_ID], prerequisiteIds: [STUDY_PREREQ_ID], customKnowledgePoints: ['去括号'],
    })
    let detail = await call(handler, 'GET', `/kidpilot/api/mistakes/${mistakeId}?role=parent`)
    expect(detail.json.data.canonicalTopicIds).toEqual([STUDY_TOPIC_ID])
    expect(detail.json.data.prerequisiteIds).toEqual([STUDY_PREREQ_ID])
    expect(detail.json.data.customKnowledgePoints).toEqual(['去括号'])

    const explainCreated = await call(handler, 'POST', '/kidpilot/api/ai/topic-explain/runs', {
      topic: '一元一次方程的解法', canonicalTopicIds: [STUDY_TOPIC_ID], prerequisiteIds: [STUDY_PREREQ_ID],
    })
    expect(explainCreated.status).toBe(201)
    expect(explainCreated.json.data.run).toMatchObject({
      feature: 'topic-explain', featureTitle: '先修讲解',
      input: { topic: '一元一次方程的解法' },
    })
    const explainDone = await waitRun(explainCreated.json.data.run.id)
    expect(explainDone.status).toBe('succeeded')
    expect(explainDone.result.explanation).toMatchObject({
      markdown: expect.stringContaining('先复习移项'), citedTopicIds: [STUDY_TOPIC_ID], followUps: ['先复习移项'],
    })

    const masteryCreated = await call(handler, 'POST', '/kidpilot/api/ai/mastery/runs', { mistakeId })
    expect(masteryCreated.status).toBe(201)
    expect(masteryCreated.json.data.run.featureTitle).toBe('掌握度评估')
    const masteryDone = await waitRun(masteryCreated.json.data.run.id)
    expect(masteryDone.status).toBe('succeeded')
    expect(masteryDone.result.mastery).toMatchObject({ masteryProb: 64, confidence: 0.7 })
    detail = await call(handler, 'GET', `/kidpilot/api/mistakes/${mistakeId}?role=parent`)
    expect(detail.json.data.masteryProb).toBe(64)
    expect(detail.json.data.masterySource).toBe('ai')
    expect(detail.json.data.masteryNote).toContain('需要继续巩固')

    const solutionCreated = await call(handler, 'POST', '/kidpilot/api/ai/solution/runs', { mistakeId })
    expect(solutionCreated.status).toBe(201)
    expect(solutionCreated.json.data.run.featureTitle).toBe('重新生成解答')
    const solutionDone = await waitRun(solutionCreated.json.data.run.id)
    expect(solutionDone.status).toBe('succeeded')
    expect(solutionDone.result.regeneratedSolution).toEqual({
      answer: '63', solution: '先算 $6+7=13$，再算 $30+20+13=63$。',
    })
    detail = await call(handler, 'GET', `/kidpilot/api/mistakes/${mistakeId}?role=parent`)
    expect(detail.json.data.answer).toBe('63')
    expect(detail.json.data.solution).toContain('30+20+13')

    const all = await call(handler, 'GET', '/kidpilot/api/ai/runs?limit=20')
    expect(all.json.data.items.map((entry: { feature: string }) => entry.feature)).toEqual(expect.arrayContaining(['topics', 'topic-explain', 'mastery', 'solution']))
    const filtered = await call(handler, 'GET', '/kidpilot/api/ai/runs?feature=mastery&limit=10')
    expect(filtered.json.data.items).toHaveLength(1)
  })

  it('serves multi-turn AI tutor routes with reuse, restart, turn gating, reveal idempotency, interrupt, and complete', async () => {
    const { handler, mistakeId, runtime } = buildRouteHarness()
    const missing = await call(handler, 'POST', '/kidpilot/api/ai/tutor/runs', { mistakeId: 'no-such' })
    expect(missing.status).toBe(404)
    const badRestart = await call(handler, 'POST', '/kidpilot/api/ai/tutor/runs', { mistakeId, restart: 'yes' })
    expect(badRestart.status).toBe(400)

    const created = await call(handler, 'POST', '/kidpilot/api/ai/tutor/runs', { mistakeId })
    expect(created.status).toBe(201)
    expect(created.json.data.reused).toBe(false)
    const runId = created.json.data.run.id as string
    expect(created.json.data.tutorSessionId).toBeTruthy()

    // Reuse the active conversation run instead of spawning duplicates.
    let idleData: any = null
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const polled = await call(handler, 'GET', `/kidpilot/api/ai/runs/${runId}/events?after=0&waitMs=500`)
      idleData = polled.json.data
      if (idleData.run.status === 'waiting_user' && runtime.activeConversationTurnCount === 0) break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(idleData.run.status).toBe('waiting_user')
    expect(idleData.terminal).toBe(false)
    expect(idleData.conversation).toBeTruthy()
    expect(idleData.conversation.unlockedSolution).toBe(false)
    expect(idleData.conversation).not.toHaveProperty('standardAnswer')
    expect(idleData.conversation).not.toHaveProperty('fullSolution')

    const reused = await call(handler, 'POST', '/kidpilot/api/ai/tutor/runs', { mistakeId })
    expect(reused.status).toBe(200)
    expect(reused.json.data.reused).toBe(true)
    expect(reused.json.data.run.id).toBe(runId)

    // Invalid turn input rejected with 400.
    const badTurn = await call(handler, 'POST', `/kidpilot/api/ai/tutor/runs/${runId}/turns`, { action: 'message', text: '' })
    expect(badTurn.status).toBe(400)
    const badAction = await call(handler, 'POST', `/kidpilot/api/ai/tutor/runs/${runId}/turns`, { action: 'delete_everything' })
    expect(badAction.status).toBe(400)

    const sent = await call(handler, 'POST', `/kidpilot/api/ai/tutor/runs/${runId}/turns`, { action: 'message', text: '我做完了，等于 63' })
    expect(sent.status).toBe(202)
    expect(sent.json.data.turnToken).toMatch(/^ttok_/)
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const polled = await call(handler, 'GET', `/kidpilot/api/ai/runs/${runId}/events?after=0&waitMs=500`)
      idleData = polled.json.data
      if (idleData.run.status === 'waiting_user' && runtime.activeConversationTurnCount === 0) break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    // assessment=correct advances hint_1 -> done (attemptCount=1 < maxAttempts, correct -> done).
    expect(idleData.conversation.phase).toBe('done')
    expect(idleData.conversation.unlockedSolution).toBe(true)
    expect(idleData.conversation.standardAnswer).toBe('63')

    // reveal on a fresh run -> unlocks once, second reveal is a skipped no-op.
    const restarted = await call(handler, 'POST', '/kidpilot/api/ai/tutor/runs', { mistakeId, restart: true })
    expect(restarted.status).toBe(201)
    expect(restarted.json.data.run.id).not.toBe(runId)
    const oldRunAfterRestart = await call(handler, 'GET', `/kidpilot/api/ai/runs/${runId}`)
    expect(oldRunAfterRestart.json.data.run.status).toBe('succeeded')

    const run2Id = restarted.json.data.run.id as string
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const polled = await call(handler, 'GET', `/kidpilot/api/ai/runs/${run2Id}/events?after=0&waitMs=500`)
      if (polled.json.data.run.status === 'waiting_user' && runtime.activeConversationTurnCount === 0) break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    const reveal1 = await call(handler, 'POST', `/kidpilot/api/ai/tutor/runs/${run2Id}/turns`, { action: 'reveal' })
    expect(reveal1.status).toBe(202)
    let convo2: any = null
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const polled = await call(handler, 'GET', `/kidpilot/api/ai/runs/${run2Id}/events?after=0&waitMs=500`)
      convo2 = polled.json.data.conversation
      if (convo2.phase === 'reveal' && polled.json.data.run.status === 'waiting_user' && runtime.activeConversationTurnCount === 0) break
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(convo2.unlockedSolution).toBe(true)
    const reveal2 = await call(handler, 'POST', `/kidpilot/api/ai/tutor/runs/${run2Id}/turns`, { action: 'reveal' })
    expect(reveal2.status).toBe(200)
    expect(reveal2.json.data.skipped).toBe(true)

    // Interrupt on a one-shot run returns 400.
    const examRun = await call(handler, 'POST', '/kidpilot/api/ai/exam-typeset/runs', { mistakeIds: [mistakeId] })
    const interruptExam = await call(handler, 'POST', `/kidpilot/api/ai/runs/${examRun.json.data.run.id}/interrupt`, {})
    expect(interruptExam.status).toBe(400)
    const idleInterrupt = await call(handler, 'POST', `/kidpilot/api/ai/runs/${run2Id}/interrupt`, {})
    expect(idleInterrupt.status).toBe(200)
    expect(idleInterrupt.json.data.run.status).toBe('waiting_user')

    // Complete ends the run without unlocking further or allowing new turns.
    const completed = await call(handler, 'POST', `/kidpilot/api/ai/tutor/runs/${run2Id}/complete`, {})
    expect(completed.status).toBe(200)
    expect(completed.json.data.run.status).toBe('succeeded')
    const afterComplete = await call(handler, 'POST', `/kidpilot/api/ai/tutor/runs/${run2Id}/turns`, { action: 'message', text: '还能聊吗' })
    expect(afterComplete.status).toBe(409)
  })

  it('mounts the plugin without an agents service, keeps model settings readable, and reports AI runs as unavailable', async () => {
    const storageDir = tempDir()
    const mistakeId = seedMistake(storageDir)
    const ctx = new Context()
    const routes: Array<{ handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void> }> = []
    const tools = new Map<string, ToolDefinition>()
    ctx.provide('tools', {
      register(tool: ToolDefinition) { tools.set(tool.name, tool); return () => { tools.delete(tool.name) } },
      get(name: string) { return tools.get(name) },
    } as never)
    ctx.provide('webServer', {
      register(route: { handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void> }) {
        routes.push(route)
        return () => {}
      },
    } as never)
    ctx.provide('llm', fakeLlm as never)
    ctx.provide('agentDefaultModel', defaultModel as never)
    cleanups.push(() => ctx.fiber.dispose())
    await ctx.plugin(plugin, { storageDir })
    expect(routes).toHaveLength(1)
    const handler = routes[0]!.handler

    const modelState = await call(handler, 'GET', '/kidpilot/api/ai/model')
    expect(modelState.status).toBe(200)
    expect(modelState.json.data.effective).toEqual({ selection: { provider: 'prov', model: 'model-a' }, source: 'agentDefault' })

    const runs = await call(handler, 'GET', '/kidpilot/api/ai/runs?feature=exam-typeset')
    expect(runs.status).toBe(200)
    expect(runs.json.data).toEqual({ items: [], total: 0 })

    const created = await call(handler, 'POST', '/kidpilot/api/ai/exam-typeset/runs', { mistakeIds: [mistakeId] })
    expect(created.status).toBe(503)
    expect(created.json.error.code).toBe('KIDPILOT_AI_UNAVAILABLE')

    const variant = await call(handler, 'POST', '/kidpilot/api/ai/variant/runs', { mistakeId })
    expect(variant.status).toBe(503)
    expect(variant.json.error.code).toBe('KIDPILOT_AI_UNAVAILABLE')

    const after = await call(handler, 'GET', '/kidpilot/api/ai/runs?feature=exam-typeset')
    expect(after.json.data.total).toBe(0)
  })
})
