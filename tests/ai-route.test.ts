import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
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
        writeValidDeliverables(request)
        request.onYield({ stage: 'deliver', title: '产物已就绪', status: 'done' })
        return {
          sessionId: `kp-${request.runId}`,
          done: Promise.resolve({ finalText: '完成' }),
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

    const after = await call(handler, 'GET', '/kidpilot/api/ai/runs?feature=exam-typeset')
    expect(after.json.data.total).toBe(0)
  })
})
