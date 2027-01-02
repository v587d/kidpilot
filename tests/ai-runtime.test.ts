import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AI_FEATURES,
  AiModelService,
  AiRuntime,
  AiStateStore,
  EXAM_TYPESET_PROGRESS_TOOL,
  createDshAgentRunner,
  listAvailableModels,
  normalizeModelSelection,
  resolveEffectiveModel,
  validateExamTypesetResult,
  type AiAgentSession,
  type AiRunnerRequest,
  type AiYieldRecord,
} from '../apps/dsh-plugin/src/ai/index.js'
import { resolveKidPilotConfig } from '../apps/dsh-plugin/src/config.js'
import { KIDPILOT_AI_UNAVAILABLE } from '../apps/dsh-plugin/src/errors.js'
import { JsonHomeworkStore } from '../apps/dsh-plugin/src/store.js'
import type { MistakeItemRecord } from '../apps/dsh-plugin/src/types.js'

const cleanups: Array<() => void> = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function tempDir(prefix = 'kidpilot-ai-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function seedMistakes(storageDir: string): { store: JsonHomeworkStore; ids: string[] } {
  const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
  const now = new Date().toISOString()
  const base: Omit<MistakeItemRecord, 'id' | 'shortId' | 'stem'> = {
    notebookId: 'nb_default_math',
    answer: '63；37',
    solution: null,
    wrongAnswer: '63；47',
    mistakeType: 'calculation',
    mistakeTypes: ['calculation'],
    subject: '数学',
    difficulty: 2,
    paperTier: '基础',
    gradeTerm: '二年级上',
    topicTags: ['两位数加减法'],
    canonicalTopicIds: [],
    customKnowledgePoints: [],
    prerequisiteIds: [],
    gradingSource: null,
    originalImageRef: null,
    sourceSessionId: null,
    masteryProb: null,
    masterySource: null,
    masteryNote: null,
    reviewRound: 0,
    nextReviewAt: null,
    cachedVariant: null,
    createdAt: now,
    updatedAt: now,
  }
  store.createMistake({ ...base, id: 'mis_ai_1', shortId: 'A1b2C3', stem: '直接写出得数。\n36 + 27 = （  ）\n65 − 28 = （  ）' })
  store.createMistake({ ...base, id: 'mis_ai_2', shortId: 'D4e5F6', stem: '停车场里停着 36 辆大巴和 54 辆轿车，一共有多少辆？' })
  return { store, ids: ['mis_ai_1', 'mis_ai_2'] }
}

const DOCX_BYTES = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('word/document.xml')])
const PNG_BYTES = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16, 0x01)])

function writeValidDeliverables(runDir: string, artifactsDir: string, options: { omitPng?: boolean } = {}): void {
  mkdirSync(join(artifactsDir, '预览'), { recursive: true })
  writeFileSync(join(artifactsDir, '学生卷.docx'), DOCX_BYTES)
  if (!options.omitPng) writeFileSync(join(artifactsDir, '预览', 'page-1.png'), PNG_BYTES)
  writeFileSync(join(artifactsDir, '核对说明.md'), '# 核对说明\n')
  const artifacts = [
    { path: 'artifacts/学生卷.docx', kind: 'docx', title: '学生卷（纯题目）', description: '不含答案' },
    ...(options.omitPng ? [] : [{ path: 'artifacts/预览/page-1.png', kind: 'png', title: '学生卷第 1 页预览' }]),
    { path: 'artifacts/核对说明.md', kind: 'markdown', title: '核对说明（家长）' },
  ]
  writeFileSync(join(runDir, 'result.json'), JSON.stringify({ summary: '已完成排版', artifacts, checks: { reviewedPreviewPages: 1 } }))
}

function makeFakeRunner(behavior: (request: AiRunnerRequest) => Promise<AiAgentSession> | AiAgentSession): {
  requests: AiRunnerRequest[]
  runner: { progressToolName: string; start: (request: AiRunnerRequest) => Promise<AiAgentSession> }
} {
  const requests: AiRunnerRequest[] = []
  return {
    requests,
    runner: {
      progressToolName: EXAM_TYPESET_PROGRESS_TOOL,
      async start(request) {
        requests.push(request)
        return await behavior(request)
      },
    },
  }
}

function autoSuccessSession(request: AiRunnerRequest): AiAgentSession {
  writeValidDeliverables(request.runDir, request.artifactsDir)
  request.onYield({ stage: 'study', title: '已研读题目', status: 'done' })
  request.onToolActivity('kidpilot_build_exam', 'done')
  return {
    sessionId: `kp-${request.runId}`,
    done: Promise.resolve({ finalText: '排版完成' }),
    async dispose() {},
  }
}

function buildRuntime(options: {
  storageDir: string
  store: JsonHomeworkStore
  aiMaxConcurrentRuns?: number
  runner?: ReturnType<typeof makeFakeRunner>['runner'] | null
  llm?: { listProviders?: () => Array<{ id?: string; name?: string }>; listModels?: (provider: string) => Promise<Array<{ id?: string; inputModalities?: readonly string[] }>> | Array<{ id?: string; inputModalities?: readonly string[] }> }
  defaultModel?: { currentSelection?: () => { provider?: unknown; model?: unknown; reasoningEffort?: unknown } | undefined }
  state?: AiStateStore
}): { runtime: AiRuntime; state: AiStateStore; models: AiModelService } {
  const config = resolveKidPilotConfig({ storageDir: options.storageDir, ...(options.aiMaxConcurrentRuns ? { aiMaxConcurrentRuns: options.aiMaxConcurrentRuns } : {}) })
  const state = options.state ?? new AiStateStore(options.storageDir)
  const llm = options.llm ?? { listProviders: () => [{ id: 'fake', name: 'Fake' }], listModels: async () => [{ id: 'fake-model', inputModalities: ['text', 'image'] }] }
  const defaultModel = options.defaultModel ?? { currentSelection: () => ({ provider: 'fake', model: 'fake-model' }) }
  const models = new AiModelService({ state, getLlm: () => llm, getDefaultModel: () => defaultModel })
  const runner = options.runner === undefined ? makeFakeRunner(autoSuccessSession).runner : options.runner
  const runtime = new AiRuntime({
    storageDir: options.storageDir,
    store: options.store,
    config,
    state,
    features: AI_FEATURES,
    getRunner: () => runner,
    resolveModel: () => models.resolve(),
  })
  cleanups.push(() => runtime.dispose())
  return { runtime, state, models }
}

async function waitFor<T>(probe: () => T | undefined | false, timeoutMs = 3000): Promise<T> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const value = probe()
    if (value) return value
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

async function waitTerminal(runtime: AiRuntime, runId: string, timeoutMs = 3000): Promise<ReturnType<AiRuntime['getRunView']>> {
  let view = runtime.getRunView(runId)
  const deadline = Date.now() + timeoutMs
  while (!['succeeded', 'failed', 'cancelled'].includes(view.status)) {
    if (Date.now() > deadline) throw new Error(`Run ${runId} stayed ${view.status}`)
    await new Promise((resolve) => setTimeout(resolve, 15))
    view = runtime.getRunView(runId)
  }
  return view
}

describe('AI model resolution and KP preference', () => {
  it('prefers the KP preference, then the DSH agent default, then the first advertised text model', async () => {
    const llm = {
      listProviders: () => [{ id: 'p1', name: 'Provider One' }, { id: 'p2', name: 'Provider Two' }],
      listModels: (provider: string) => provider === 'p1'
        ? [{ id: 'vision-only', inputModalities: ['image'] }, { id: 'text-1', inputModalities: ['text'] }]
        : [{ id: 'text-2' }],
    }
    const catalog = await listAvailableModels(llm)
    expect(catalog.map((item) => `${item.provider}/${item.model}`)).toEqual(['p1/text-1', 'p2/text-2'])
    const preference = { provider: 'p2', model: 'text-2', reasoningEffort: 'high' }
    await expect(resolveEffectiveModel({ llm, defaultModel: { currentSelection: () => ({ provider: 'p1', model: 'text-1' }) }, preference })).resolves.toEqual({ selection: preference, source: 'preference' })
    await expect(resolveEffectiveModel({ llm, defaultModel: { currentSelection: () => ({ provider: 'p1', model: 'text-1' }) }, preference: null })).resolves.toEqual({ selection: { provider: 'p1', model: 'text-1' }, source: 'agentDefault' })
    await expect(resolveEffectiveModel({ llm, defaultModel: undefined, preference: null })).resolves.toEqual({ selection: { provider: 'p1', model: 'text-1' }, source: 'fallback' })
    await expect(resolveEffectiveModel({ llm: undefined, defaultModel: undefined, preference: null })).resolves.toBeNull()
    expect(normalizeModelSelection({ provider: 'p1', model: 'm', extra: true })).toBeNull()
    expect(normalizeModelSelection({ provider: ' ', model: 'm' })).toBeNull()
    expect(normalizeModelSelection({ provider: 'p1', model: 'm', reasoningEffort: '' })).toEqual({ provider: 'p1', model: 'm' })
  })

  it('stores the KP-only model preference without touching DSH defaults', async () => {
    const storageDir = tempDir()
    const { store } = seedMistakes(storageDir)
    const state = new AiStateStore(storageDir)
    const { models } = buildRuntime({ storageDir, store, state })
    const initial = await models.state()
    expect(initial.preference).toBeNull()
    expect(initial.effective).toEqual({ selection: { provider: 'fake', model: 'fake-model' }, source: 'agentDefault' })
    expect(initial.sources).toEqual(['preference', 'agentDefault', 'fallback'])
    const saved = await models.setPreference({ provider: 'fake', model: 'fake-model', reasoningEffort: 'high' })
    expect(saved.preference).toEqual({ provider: 'fake', model: 'fake-model', reasoningEffort: 'high' })
    expect(saved.effective?.source).toBe('preference')
    await expect(models.setPreference({ provider: 'fake', model: 'missing-model' })).rejects.toMatchObject({ code: 'KIDPILOT_INVALID_INPUT' })
    const cleared = await models.setPreference(null)
    expect(cleared.preference).toBeNull()
    expect(cleared.effective?.source).toBe('agentDefault')
  })
})

describe('exam-typeset result validation', () => {
  it('accepts a valid manifest and indexes real docx, png, and markdown files', () => {
    const runDir = tempDir('kidpilot-run-')
    const artifactsDir = join(runDir, 'artifacts')
    writeValidDeliverables(runDir, artifactsDir)
    const validation = validateExamTypesetResult(runDir, artifactsDir)
    expect(validation.ok).toBe(true)
    if (!validation.ok) return
    expect(validation.summary).toBe('已完成排版')
    expect(validation.artifacts.map((item) => item.kind)).toEqual(['docx', 'png', 'markdown'])
    expect(validation.artifacts[0]).toMatchObject({ path: 'artifacts/学生卷.docx', size: DOCX_BYTES.length, title: '学生卷（纯题目）', description: '不含答案' })
    expect(validation.artifacts[1]?.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(validation.checks).toEqual({ reviewedPreviewPages: 1 })
  })

  it('rejects missing manifests, missing files, fake file signatures, bad paths, and extra fields', () => {
    const runDir = tempDir('kidpilot-run-')
    const artifactsDir = join(runDir, 'artifacts')
    mkdirSync(artifactsDir, { recursive: true })
    expect(validateExamTypesetResult(runDir, artifactsDir)).toMatchObject({ ok: false, message: expect.stringContaining('result.json') })

    const valid = {
      summary: 'ok',
      artifacts: [
        { path: 'artifacts/学生卷.docx', kind: 'docx', title: '学生卷' },
        { path: 'artifacts/page.png', kind: 'png', title: '预览' },
      ],
    }
    const write = (value: unknown): void => { writeFileSync(join(runDir, 'result.json'), JSON.stringify(value)) }
    write({ ...valid, artifacts: [{ ...valid.artifacts[0], kind: 'markdown' }] })
    writeFileSync(join(artifactsDir, '学生卷.docx'), DOCX_BYTES)
    writeFileSync(join(artifactsDir, 'page.png'), PNG_BYTES)
    expect(validateExamTypesetResult(runDir, artifactsDir)).toMatchObject({ ok: false, message: expect.stringContaining('扩展名') })

    write({ ...valid, artifacts: [valid.artifacts[0], { ...valid.artifacts[1], path: '../escape.png' }] })
    expect(validateExamTypesetResult(runDir, artifactsDir)).toMatchObject({ ok: false, message: expect.stringContaining('artifacts/') })

    write({ ...valid, artifacts: [valid.artifacts[0]] })
    expect(validateExamTypesetResult(runDir, artifactsDir)).toMatchObject({ ok: false, message: expect.stringContaining('png') })

    write({ ...valid, extra: true })
    expect(validateExamTypesetResult(runDir, artifactsDir)).toMatchObject({ ok: false, message: expect.stringContaining('不支持的字段') })

    write(valid)
    writeFileSync(join(artifactsDir, '学生卷.docx'), 'not a zip at all')
    expect(validateExamTypesetResult(runDir, artifactsDir)).toMatchObject({ ok: false, message: expect.stringContaining('Word') })

    writeFileSync(join(artifactsDir, '学生卷.docx'), DOCX_BYTES)
    writeFileSync(join(artifactsDir, 'page.png'), Buffer.from('not a png'))
    expect(validateExamTypesetResult(runDir, artifactsDir)).toMatchObject({ ok: false, message: expect.stringContaining('PNG') })
  })
})

describe('AiRuntime run lifecycle', () => {
  it('creates a workspace run with prompt/context, streams yields, validates the result, and indexes artifacts', async () => {
    const storageDir = tempDir()
    const { store, ids } = seedMistakes(storageDir)
    const fake = makeFakeRunner(async (request) => {
      request.onYield({ stage: 'study', title: '已研读题目', detail: '共 2 道', status: 'done' })
      await new Promise((resolve) => setTimeout(resolve, 15))
      writeValidDeliverables(request.runDir, request.artifactsDir)
      request.onToolActivity('kidpilot_build_exam', 'done')
      request.onYield({ stage: 'deliver', title: '产物已就绪', status: 'done' })
      return { sessionId: `kp-${request.runId}`, done: Promise.resolve({ finalText: '完成' }), async dispose() {} }
    })
    const { runtime } = buildRuntime({ storageDir, store, runner: fake.runner })
    const created = await runtime.createRun('exam-typeset', { mistakeIds: ids })
    expect(created.status).toBe('queued')
    expect(created.model).toEqual({ provider: 'fake', model: 'fake-model' })
    expect(created.modelSource).toBe('agentDefault')
    expect(created.featureTitle).toBe('AI 试卷排版')
    expect(created.stages.map((stage) => stage.key)).toEqual(['prepare', 'study', 'compose', 'build', 'verify', 'deliver'])

    const done = await waitTerminal(runtime, created.id)
    expect(done.status).toBe('succeeded')
    expect(done.error).toBeNull()
    expect(done.sessionId).toBe(`kp-${created.id}`)
    expect(done.result).toMatchObject({ summary: '已完成排版', artifactCount: 3, checks: { reviewedPreviewPages: 1 } })
    expect(done.artifacts.map((item) => `${item.kind}:${item.path}`)).toEqual([
      'docx:artifacts/学生卷.docx',
      'png:artifacts/预览/page-1.png',
      'markdown:artifacts/核对说明.md',
    ])
    expect(done.artifacts[0]!.url).toBe(`/kidpilot/api/ai/artifacts/${done.artifacts[0]!.id}/content`)
    expect(done.artifacts[0]!.downloadUrl).toContain('?download=1')
    expect(done.artifacts[0]!.mime).toContain('wordprocessingml')
    const stages = done.yields.map((entry) => `${entry.seq}:${entry.stage}:${entry.status}:${entry.title}`)
    expect(stages[0]).toBe('1:prepare:done:已整理 2 道错题与完整上下文')
    expect(stages.some((line) => line.includes('study:done:已研读题目'))).toBe(true)
    expect(stages.some((line) => line.includes('deliver:done:产物已就绪'))).toBe(true)
    expect(stages[stages.length - 1]).toContain('deliver:done:排版完成，产物已就绪')
    expect(done.yields.map((entry) => entry.seq)).toEqual(done.yields.map((_, index) => index + 1))

    // Workspace layout: context, task prompt, deliverables, and the audit session id are durably recorded.
    const workspaceDir = join(storageDir, 'ai', 'workspaces', 'exam-typeset')
    const runDir = join(workspaceDir, 'runs', created.id)
    expect(JSON.parse(readFileSync(join(runDir, 'context.json'), 'utf8')).mistakes).toHaveLength(2)
    const task = readFileSync(join(runDir, 'task.md'), 'utf8')
    expect(task).toContain('kidpilot_build_exam')
    expect(task).toContain('result.json')
    expect(readFileSync(join(runDir, 'artifacts', '预览', 'page-1.png')).equals(PNG_BYTES)).toBe(true)
    const request = fake.requests[0]!
    expect(request.model).toEqual({ provider: 'fake', model: 'fake-model' })
    expect(request.skillName).toBe('exam-paper-typesetter')
    expect(request.artifactsDir).toBe(join(runDir, 'artifacts'))
    expect(request.workspaceDir).toBe(workspaceDir)

    const listed = runtime.listRunViews('exam-typeset')
    expect(listed.total).toBe(1)
    expect(listed.items[0]!.id).toBe(created.id)
    const artifact = done.artifacts[1]!
    const read = runtime.readArtifact(artifact.id)
    expect(read.data.equals(PNG_BYTES)).toBe(true)
    expect(read.artifact.id).toBe(artifact.id)
    expect(runtime.resolveArtifact(artifact.id).absolutePath).toBe(join(runDir, 'artifacts', '预览', 'page-1.png'))
  })

  it('asks the agent once to repair an invalid delivery, then succeeds', async () => {
    const storageDir = tempDir()
    const { store, ids } = seedMistakes(storageDir)
    let repairs = 0
    const fake = makeFakeRunner((request) => {
      writeValidDeliverables(request.runDir, request.artifactsDir, { omitPng: true })
      return {
        sessionId: `kp-${request.runId}`,
        done: Promise.resolve({ finalText: '先交了第一版' }),
        async repair(message: string) {
          repairs += 1
          expect(message).toContain('校验')
          writeValidDeliverables(request.runDir, request.artifactsDir)
        },
        async dispose() {},
      }
    })
    const { runtime } = buildRuntime({ storageDir, store, runner: fake.runner })
    const created = await runtime.createRun('exam-typeset', { mistakeIds: ids })
    const done = await waitTerminal(runtime, created.id)
    expect(repairs).toBe(1)
    expect(done.status).toBe('succeeded')
    expect(done.artifacts).toHaveLength(3)
    expect(done.yields.some((entry: AiYieldRecord) => entry.status === 'warning' && entry.title.includes('校验未通过'))).toBe(true)
  })

  it('fails the run with a stable code when the delivery stays invalid', async () => {
    const storageDir = tempDir()
    const { store, ids } = seedMistakes(storageDir)
    const fake = makeFakeRunner((request) => ({
      sessionId: `kp-${request.runId}`,
      done: Promise.resolve({ finalText: '没有写出任何产物' }),
      async repair() { /* still writes nothing */ },
      async dispose() {},
    }))
    const { runtime } = buildRuntime({ storageDir, store, runner: fake.runner })
    const created = await runtime.createRun('exam-typeset', { mistakeIds: ids })
    const done = await waitTerminal(runtime, created.id)
    expect(done.status).toBe('failed')
    expect(done.error?.code).toBe('KIDPILOT_AI_RESULT_INVALID')
    expect(done.error?.message).toContain('交付校验未通过')
    expect(done.artifacts).toEqual([])
    expect(done.yields[done.yields.length - 1]).toMatchObject({ stage: 'deliver', status: 'error', title: '运行未完成' })
  })

  it('cancels an active run, records it exactly once, and enforces the concurrency cap', async () => {
    const storageDir = tempDir()
    const { store, ids } = seedMistakes(storageDir)
    let releaseFirst!: () => void
    let cancelCalls = 0
    const fake = makeFakeRunner((request) => {
      if (fake.requests.length === 1) {
        const done = new Promise<{ finalText: string }>((resolve) => { releaseFirst = () => resolve({ finalText: 'late' }) })
        return {
          sessionId: `kp-${request.runId}`,
          done,
          async cancel() { cancelCalls += 1; releaseFirst() },
          async dispose() {},
        }
      }
      return autoSuccessSession(request)
    })
    const { runtime } = buildRuntime({ storageDir, store, runner: fake.runner, aiMaxConcurrentRuns: 1 })
    const created = await runtime.createRun('exam-typeset', { mistakeIds: ids })
    await waitFor(() => fake.requests.length === 1)
    await expect(runtime.createRun('exam-typeset', { mistakeIds: ids })).rejects.toMatchObject({ code: 'KIDPILOT_AI_BUSY' })
    const cancelled = await runtime.cancelRun(created.id)
    expect(cancelled.status).toBe('cancelled')
    expect(cancelled.error?.code).toBe('KIDPILOT_AI_CANCELLED')
    await waitFor(() => runtime.getRunView(created.id).yields.some((entry) => entry.title === '已取消本次运行'))
    await new Promise((resolve) => setTimeout(resolve, 40))
    const settled = runtime.getRunView(created.id)
    expect(settled.status).toBe('cancelled')
    expect(cancelCalls).toBe(1)
    expect(settled.yields.filter((entry) => entry.title === '已取消本次运行')).toHaveLength(1)
    expect(settled.artifacts).toEqual([])
    // The slot is released after cancellation, so a new run can start.
    const next = await runtime.createRun('exam-typeset', { mistakeIds: ids })
    await waitFor(() => fake.requests.length === 2)
    expect((await waitTerminal(runtime, next.id)).status).toBe('succeeded')
  })

  it('reserves a concurrency slot before awaiting model resolution', async () => {
    const storageDir = tempDir()
    const { store, ids } = seedMistakes(storageDir)
    const config = resolveKidPilotConfig({ storageDir, aiMaxConcurrentRuns: 1 })
    const state = new AiStateStore(storageDir)
    const fake = makeFakeRunner(autoSuccessSession)
    let releaseModel!: () => void
    const modelGate = new Promise<void>((resolve) => { releaseModel = resolve })
    const runtime = new AiRuntime({
      storageDir, store, config, state, features: AI_FEATURES,
      getRunner: () => fake.runner,
      resolveModel: async () => {
        await modelGate
        return { selection: { provider: 'fake', model: 'fake-model' }, source: 'agentDefault' as const }
      },
    })
    cleanups.push(() => runtime.dispose())
    const first = runtime.createRun('exam-typeset', { mistakeIds: ids })
    // createRun has reserved its slot synchronously and is now waiting for the model.
    await expect(runtime.createRun('exam-typeset', { mistakeIds: ids })).rejects.toMatchObject({ code: 'KIDPILOT_AI_BUSY' })
    releaseModel()
    const created = await first
    expect((await waitTerminal(runtime, created.id)).status).toBe('succeeded')
    // The reservation is released once the first call settles.
    const next = await runtime.createRun('exam-typeset', { mistakeIds: ids })
    expect((await waitTerminal(runtime, next.id)).status).toBe('succeeded')
  })

  it('reports unavailable when no agent runtime or model is available, and rejects bad input', async () => {
    const storageDir = tempDir()
    const { store, ids } = seedMistakes(storageDir)
    const noRunner = buildRuntime({ storageDir, store, runner: null })
    await expect(noRunner.runtime.createRun('exam-typeset', { mistakeIds: ids })).rejects.toMatchObject({ code: KIDPILOT_AI_UNAVAILABLE })
    const noModel = buildRuntime({ storageDir, store, runner: makeFakeRunner(autoSuccessSession).runner, llm: {}, defaultModel: {} })
    await expect(noModel.runtime.createRun('exam-typeset', { mistakeIds: ids })).rejects.toMatchObject({ code: KIDPILOT_AI_UNAVAILABLE })
    const fake = makeFakeRunner(autoSuccessSession)
    const { runtime } = buildRuntime({ storageDir, store, runner: fake.runner })
    await expect(runtime.createRun('exam-typeset', { mistakeIds: [] })).rejects.toMatchObject({ code: 'KIDPILOT_INVALID_INPUT' })
    await expect(runtime.createRun('exam-typeset', { mistakeIds: ['missing-id'] })).rejects.toMatchObject({ code: 'KIDPILOT_MISTAKE_NOT_FOUND' })
    await expect(runtime.createRun('unknown-feature', { mistakeIds: ids })).rejects.toMatchObject({ code: 'KIDPILOT_INVALID_INPUT' })
    await expect(runtime.createRun('exam-typeset', { mistakeIds: ids, bogus: 1 })).rejects.toMatchObject({ code: 'KIDPILOT_INVALID_INPUT' })
    expect(fake.requests).toHaveLength(0)
    const manyIds = Array.from({ length: 101 }, (_, index) => `mis_limit_${index}`)
    const base = store.listMistakes()[0]!
    for (const [index, id] of manyIds.entries()) {
      store.createMistake({ ...base, id, shortId: `L${String(index).padStart(5, '0')}`, stem: `第 ${index} 题` })
    }
    await expect(runtime.createRun('exam-typeset', { mistakeIds: manyIds })).rejects.toMatchObject({
      code: 'KIDPILOT_INVALID_INPUT',
      message: expect.stringContaining('一次最多排版 100 道题'),
    })
    const withinLimit = await runtime.createRun('exam-typeset', { mistakeIds: manyIds.slice(0, 100) })
    expect((await waitTerminal(runtime, withinLimit.id)).status).toBe('succeeded')
    await expect(runtime.cancelRun('airun_does-not-exist')).rejects.toMatchObject({ code: 'KIDPILOT_AI_RUN_NOT_FOUND' })
    expect(() => runtime.getRunView('airun_does-not-exist')).toThrow(expect.objectContaining({ code: 'KIDPILOT_AI_RUN_NOT_FOUND' }))
  })

  it('uses the saved AI run timeout preference instead of the deployment default', async () => {
    const storageDir = tempDir()
    const { store, ids } = seedMistakes(storageDir)
    store.savePreferences({ aiRunTimeoutMs: 40 })
    let cancelled = false
    const fake = makeFakeRunner(() => {
      let resolveDone!: () => void
      const done = new Promise<void>((resolve) => { resolveDone = resolve })
      return {
        sessionId: 'kp-timeout-pref',
        done,
        async cancel() { cancelled = true; resolveDone() },
        async dispose() {},
      }
    })
    const { runtime } = buildRuntime({ storageDir, store, runner: fake.runner })
    const created = await runtime.createRun('exam-typeset', { mistakeIds: ids })
    const done = await waitTerminal(runtime, created.id)
    expect(cancelled).toBe(true)
    expect(done.status).toBe('failed')
    expect(done.error).toMatchObject({ code: 'KIDPILOT_AI_TIMEOUT' })
    expect(done.error?.message).toContain('1 分钟')
  })

  it('marks runs left running by a previous process as interrupted on startup', async () => {
    const storageDir = tempDir()
    const { store, ids } = seedMistakes(storageDir)
    const first = buildRuntime({ storageDir, store })
    const run = await first.runtime.createRun('exam-typeset', { mistakeIds: ids })
    const done = await waitTerminal(first.runtime, run.id)
    expect(done.status).toBe('succeeded')
    // Simulate a process that died mid-run: flip a persisted finished run back to running, clear live state.
    const state = new AiStateStore(storageDir)
    state.saveRun({ ...state.getRun(run.id)!, status: 'running', completedAt: null, error: null })
    const second = buildRuntime({ storageDir, store, state })
    const recovered = second.runtime.getRunView(run.id)
    expect(recovered.status).toBe('failed')
    expect(recovered.error?.code).toBe('KIDPILOT_AI_INTERRUPTED')
    expect(recovered.yields[recovered.yields.length - 1]).toMatchObject({ stage: 'agent', status: 'warning', title: expect.stringContaining('上次运行被中断') })
  })

  it('creates the real DSH runner only through optional services and fails cleanly without them', async () => {
    const runner = createDshAgentRunner({ getService: () => undefined })
    expect(runner.progressToolName).toBe(EXAM_TYPESET_PROGRESS_TOOL)
    await expect(runner.start({ runId: 'airun_x' } as AiRunnerRequest)).rejects.toMatchObject({ code: 'NO_AGENTS_SERVICE' })
  })

  it('fails closed when inherited tool restriction throws', async () => {
    const workspaceDir = tempDir('kidpilot-runner-restrict-')
    const runner = createDshAgentRunner({
      getService: (name) => name === 'agents' ? {
        async create(options: { setup?: (ctx: unknown, agent: unknown) => void }) {
          const agentCtx = {
            tools: {
              restrict() { throw new Error('restrict unavailable') },
              register() {},
            },
            systemPrompt: { section() {} },
            on() { return () => {} },
          }
          options.setup?.(agentCtx, { session: {}, followup() {}, whenIdle: async () => {}, cancel() {} })
          return { agent: { session: {}, followup() {}, whenIdle: async () => {}, cancel() {} }, async dispose() {} }
        },
      } : undefined,
    })
    await expect(runner.start({
      runId: 'airun_restrict_fail', featureId: 'variant', title: 'test', prompt: 'test', skillName: null,
      workspaceDir, runDir: join(workspaceDir, 'run'), artifactsDir: join(workspaceDir, 'run', 'artifacts'),
      model: { provider: 'p', model: 'm' }, signal: new AbortController().signal, onYield() {}, onToolActivity() {},
    })).rejects.toThrow(/无法隔离 KidPilot 的继承工具/)
  })

  it('names the audit session, attaches it to the workspace, and runs one scoped turn in the real DSH runner', async () => {
    const root = tempDir('kidpilot-runner-')
    const workspaceDir = join(root, 'workspace')
    mkdirSync(workspaceDir, { recursive: true })
    const events: Array<{ type: string; seq: number; data?: Record<string, unknown> }> = []
    const liveSession = { id: 'kp-airun_runner_test', readEvents: async () => events, header: { id: 'kp-airun_runner_test', cwd: workspaceDir } }
    const followups: unknown[] = []
    const agent = {
      session: liveSession,
      followup(message: unknown) {
        followups.push(message)
        const prompt = (message as { content?: Array<{ text?: string }> }).content?.[0]?.text ?? ''
        events.push({ type: 'user/message', seq: events.length, data: { message: { role: 'user', content: [{ type: 'text', text: prompt }] } } })
        events.push({ type: 'assistant/message', seq: events.length, data: { message: { role: 'assistant', content: [{ type: 'text', text: '排版完成' }] } } })
        events.push({ type: 'turn/end', seq: events.length, data: { reason: { kind: 'completed' } } })
      },
      async whenIdle() {},
      cancel() {},
    }
    const restricted: unknown[] = []
    const registered: string[] = []
    const sections: Array<{ name: string; order: number; text: string }> = []
    let createdOptions: Record<string, unknown> | null = null
    let renamed: Array<{ session: unknown; title: string }> = []
    const attached: string[] = []
    let resolvedPath: string | null = null
    let disposed = 0
    let flushed = 0
    const agentCtx = {
      tools: {
        restrict(filter: unknown) { restricted.push(filter) },
        register(tool: { name?: string }) { if (tool && typeof tool.name === 'string') registered.push(tool.name) },
      },
      systemPrompt: { section(input: { name: string; order: number; text: string }) { sections.push(input) } },
      on() { return () => {} },
    }
    const services: Record<string, unknown> = {
      agents: {
        async create(options: Record<string, unknown>) {
          createdOptions = options
          ;(options.setup as (ctx: unknown, agent: unknown) => void)(agentCtx, agent)
          return { agent, async dispose() { disposed += 1 } }
        },
      },
      workspaceRegistry: {
        async resolveByPath(path: string) {
          resolvedPath = path
          return { async attachSession(id: string) { attached.push(id) } }
        },
      },
      sessionTitle: { rename(session: unknown, title: string) { renamed.push({ session, title }); return { title } } },
      sessions: { flush() { flushed += 1 } },
    }
    const runner = createDshAgentRunner({ getService: (name) => services[name] })
    const controller = new AbortController()
    const session = await runner.start({
      runId: 'airun_runner_test', featureId: 'exam-typeset', title: '错题排版 · 3 道题',
      prompt: '请把 3 道错题排成试卷', skillName: 'exam-paper-typesetter',
      workspaceDir, runDir: join(workspaceDir, 'runs', 'airun_runner_test'), artifactsDir: join(workspaceDir, 'runs', 'airun_runner_test', 'artifacts'),
      model: { provider: 'prov', model: 'model-a', reasoningEffort: 'high' },
      signal: controller.signal, onYield() {}, onToolActivity() {},
    })
    expect(session.sessionId).toBe('kp-airun_runner_test')
    await expect(session.done).resolves.toEqual({ finalText: '排版完成' })
    expect(createdOptions).toMatchObject({
      sessionId: 'kp-airun_runner_test',
      meta: { cwd: expect.any(String), agentPreset: 'kidpilot' },
      agentOptions: { provider: 'prov', model: 'model-a', reasoningEffort: 'high' },
    })
    expect(renamed).toEqual([{ session: liveSession, title: '错题排版 · 3 道题' }])
    expect(resolvedPath).toBeDefined()
    expect(attached).toEqual(['kp-airun_runner_test'])
    expect(restricted).toEqual([{ allow: [] }])
    expect(registered).toEqual(expect.arrayContaining(['kidpilot_read_file', 'kidpilot_write_file', 'kidpilot_build_exam', 'kidpilot_report_progress']))
    const taskSection = sections.find((section) => section.name === 'kidpilot:task')
    expect(taskSection?.order).toBe(5000)
    expect(taskSection?.text).toContain('行动规则')
    expect(taskSection?.text).toContain('exam-paper-typesetter')
    expect(taskSection?.text).toContain('相对路径按运行目录解析')
    expect(followups).toHaveLength(1)
    expect((followups[0] as { role: string; content: Array<{ text: string }> })).toMatchObject({ role: 'user', content: [{ type: 'text', text: '请把 3 道错题排成试卷' }] })
    expect(flushed).toBeGreaterThanOrEqual(1)
    await session.dispose()
    await session.dispose()
    expect(disposed).toBe(1)
  })

  it('uses the variant skill, variant prompt, and non-exam scoped tools for variant turns', async () => {
    const root = tempDir('kidpilot-variant-runner-')
    const workspaceDir = join(root, 'workspace')
    mkdirSync(workspaceDir, { recursive: true })
    const events: Array<{ type: string; seq: number; data?: Record<string, unknown> }> = []
    const liveSession = { id: 'kp-airun_variant_runner', readEvents: async () => events, header: { id: 'kp-airun_variant_runner', cwd: workspaceDir } }
    const agent = {
      session: liveSession,
      followup() {
        events.push({ type: 'user/message', seq: events.length, data: { message: { role: 'user', content: [{ type: 'text', text: '给「解方程」出 1 道 4 星变式题' }] } } })
        events.push({ type: 'assistant/message', seq: events.length, data: { message: { role: 'assistant', content: [{ type: 'text', text: '完成' }] } } })
        events.push({ type: 'turn/end', seq: events.length, data: { reason: { kind: 'completed' } } })
      },
      async whenIdle() {},
      cancel() {},
    }
    const registered: string[] = []
    const sections: Array<{ name: string; order: number; text: string }> = []
    const agentCtx = {
      tools: {
        restrict() {},
        register(tool: { name?: string }) { if (tool && typeof tool.name === 'string') registered.push(tool.name) },
      },
      systemPrompt: { section(input: { name: string; order: number; text: string }) { sections.push(input) } },
      on() { return () => {} },
    }
    const services: Record<string, unknown> = {
      agents: {
        async create(options: Record<string, unknown>) {
          ;(options.setup as (ctx: unknown, agent: unknown) => void)(agentCtx, agent)
          return { agent, async dispose() {} }
        },
      },
      workspaceRegistry: { async resolveByPath() { return { async attachSession() {} } } },
      sessionTitle: { rename() { return { title: '举一反三' } } },
      sessions: { flush() {} },
    }
    const runner = createDshAgentRunner({ getService: (name) => services[name] })
    const session = await runner.start({
      runId: 'airun_variant_runner', featureId: 'variant', title: '举一反三 · 解方程',
      prompt: '给「解方程」出 1 道 4 星变式题', skillName: 'variant-designer',
      workspaceDir, runDir: join(workspaceDir, 'runs', 'airun_variant_runner'), artifactsDir: join(workspaceDir, 'runs', 'airun_variant_runner', 'artifacts'),
      model: { provider: 'prov', model: 'model-a' },
      signal: new AbortController().signal, onYield() {}, onToolActivity() {},
    })
    await expect(session.done).resolves.toEqual({ finalText: '完成' })
    expect(registered).toEqual(expect.arrayContaining(['kidpilot_list_files', 'kidpilot_read_file', 'kidpilot_write_file', 'kidpilot_report_progress']))
    expect(registered).not.toContain('kidpilot_build_exam')
    expect(registered).not.toContain('kidpilot_view_image')
    const taskSection = sections.find((section) => section.name === 'kidpilot:task')
    expect(taskSection?.text).toContain('variant-designer')
    expect(taskSection?.text).toContain('举一反三')
    expect(taskSection?.text).toContain('kidpilot_report_progress')
    expect(taskSection?.text).not.toContain('kidpilot_build_exam')
    expect(taskSection?.text).toContain('把结果写到运行目录下的 `result.json`')
    await session.dispose()
  })
})
