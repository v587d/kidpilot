import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AI_FEATURES,
  AiModelService,
  AiRuntime,
  AiStateStore,
  EXAM_TYPESET_PROGRESS_TOOL,
  VARIANT_PROMPT_VERSION,
  VARIANT_RESULT_FILE,
  VARIANT_STAGES,
  validateVariantResult,
  variantFeature,
  type AiAgentSession,
  type AiRunnerRequest,
} from '../apps/dsh-plugin/src/ai/index.js'
import { resolveKidPilotConfig } from '../apps/dsh-plugin/src/config.js'
import { registerKidPilotAgentTools } from '../apps/dsh-plugin/src/ai/agent-tools.js'
import { summarizeStem, VARIANT_STEM_SUMMARY_CHARS } from '../apps/dsh-plugin/src/ai/variant.js'
import { JsonHomeworkStore } from '../apps/dsh-plugin/src/store.js'
import type { CachedVariant, MistakeItemRecord } from '../apps/dsh-plugin/src/types.js'

const cleanups: Array<() => void> = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function tempDir(prefix = 'kidpilot-variant-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

const DOCX_BYTES = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from('word/document.xml')])
const PNG_BYTES = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16, 0x03)])

function makeMistake(overrides: Partial<MistakeItemRecord> = {}): MistakeItemRecord {
  const now = '2026-12-25T08:00:00.000Z'
  return {
    id: 'mis_var_1',
    shortId: 'V1a2B3',
    notebookId: 'nb_default_math',
    stem: '解方程：$2x+4=10$',
    answer: 'x=3',
    solution: '移项得 $2x=6$，所以 $x=3$。',
    wrongAnswer: 'x=2',
    mistakeType: 'calculation',
    mistakeTypes: ['calculation'],
    subject: '数学',
    difficulty: 2,
    paperTier: '基础',
    gradeTerm: '七年级上',
    topicTags: ['一元一次方程'],
    canonicalTopicIds: [],
    customKnowledgePoints: [],
    prerequisiteIds: [],
    gradingSource: 'deterministic',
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
    ...overrides,
  }
}

const validVariant = {
  stem: '解方程：$3x-5=10$',
  answer: 'x=5',
  solution: '移项得 $3x=15$，两边除以 3 得 $x=5$。',
  difficulty: 4,
  knowledgePoints: ['一元一次方程', '移项'],
  rationale: '换了数字与常数项，仍考查移项与系数化为 1。',
}

function writeVariantResult(runDir: string, overrides: Record<string, unknown> = {}, variantOverrides: Record<string, unknown> = {}): void {
  writeFileSync(join(runDir, VARIANT_RESULT_FILE), JSON.stringify({
    summary: '已为这道题生成 1 道 4 星变式题',
    variant: { ...validVariant, ...variantOverrides },
    checks: { sameKnowledgePoint: true, answerVerified: true, notCopied: true, withinGradeScope: true },
    ...overrides,
  }))
}

function writeRequestedDifficulty(runDir: string, difficulty: number): void {
  writeFileSync(join(runDir, 'context.json'), JSON.stringify({ requestedDifficulty: difficulty }))
}

function writeExamDeliverables(request: AiRunnerRequest): void {
  mkdirSync(request.artifactsDir, { recursive: true })
  writeFileSync(join(request.artifactsDir, '学生卷.docx'), DOCX_BYTES)
  writeFileSync(join(request.artifactsDir, '预览.png'), PNG_BYTES)
  writeFileSync(join(request.runDir, 'result.json'), JSON.stringify({
    summary: '已完成排版',
    artifacts: [
      { path: 'artifacts/学生卷.docx', kind: 'docx', title: '学生卷' },
      { path: 'artifacts/预览.png', kind: 'png', title: '逐页预览' },
    ],
  }))
}

function buildRuntime(options: {
  storageDir: string
  store: JsonHomeworkStore
  behavior?: (request: AiRunnerRequest) => Promise<AiAgentSession> | AiAgentSession
}): { runtime: AiRuntime; state: AiStateStore; requests: AiRunnerRequest[] } {
  const config = resolveKidPilotConfig({ storageDir: options.storageDir })
  const state = new AiStateStore(options.storageDir)
  const llm = {
    listProviders: () => [{ id: 'fake', name: 'Fake' }],
    listModels: async () => [{ id: 'fake-model', inputModalities: ['text', 'image'] }],
  }
  const defaultModel = { currentSelection: () => ({ provider: 'fake', model: 'fake-model' }) }
  const models = new AiModelService({ state, getLlm: () => llm, getDefaultModel: () => defaultModel })
  const requests: AiRunnerRequest[] = []
  const runner = {
    progressToolName: EXAM_TYPESET_PROGRESS_TOOL,
    async start(request: AiRunnerRequest): Promise<AiAgentSession> {
      requests.push(request)
      if (options.behavior) return await options.behavior(request)
      writeExamDeliverables(request)
      return { sessionId: `kp-${request.runId}`, done: Promise.resolve({ finalText: '完成' }), async dispose() {} }
    },
  }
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
  return { runtime, state, requests }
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

describe('variant result validation', () => {
  it('accepts a valid result.json and returns the cleaned variant as structured data', () => {
    const runDir = tempDir()
    writeRequestedDifficulty(runDir, 4)
    writeVariantResult(runDir, {}, { stem: ' 解方程：$3x-5=10$ ', knowledgePoints: [' 一元一次方程 ', '移项', '一元一次方程'] })
    const validation = validateVariantResult(runDir)
    expect(validation.ok).toBe(true)
    if (!validation.ok) return
    expect(validation.summary).toBe('已为这道题生成 1 道 4 星变式题')
    expect(validation.artifacts).toEqual([])
    expect(validation.checks).toEqual({ sameKnowledgePoint: true, answerVerified: true, notCopied: true, withinGradeScope: true })
    expect(validation.data?.variant).toEqual({
      stem: '解方程：$3x-5=10$',
      answer: 'x=5',
      solution: '移项得 $3x=15$，两边除以 3 得 $x=5$。',
      difficulty: 4,
      knowledgePoints: [{ name: '一元一次方程' }, { name: '移项' }],
      rationale: '换了数字与常数项，仍考查移项与系数化为 1。',
    })
  })

  it('validates curriculum-linked canonical points against search candidates and keeps custom points distinct', () => {
    const runDir = tempDir()
    writeRequestedDifficulty(runDir, 4)
    const canonicalId = '@xiaoyang111222/cn-math-taxonomy:linear-equation'
    mkdirSync(join(runDir, 'work'), { recursive: true })
    writeFileSync(join(runDir, 'work', 'curriculum-topics.json'), JSON.stringify({
      topics: [{ id: canonicalId, name: '一元一次方程的解法' }],
    }))
    writeVariantResult(runDir, {}, {
      knowledgePoints: [
        { canonicalId, name: '一元一次方程的解法' },
        { canonicalId, name: '一元一次方程的解法（重复）' },
        { name: '去分母漏乘常数项' },
      ],
    })
    const validation = validateVariantResult(runDir)
    expect(validation.ok).toBe(true)
    if (!validation.ok) return
    expect((validation.data?.variant as Record<string, unknown>).knowledgePoints).toEqual([
      { name: '一元一次方程的解法', canonicalId },
      { name: '去分母漏乘常数项' },
    ])

    // Canonical IDs already linked on the source mistake (from context.json) are also allowed.
    const fromContextId = '@xiaoyang111222/cn-math-taxonomy:transposition'
    writeFileSync(join(runDir, 'context.json'), JSON.stringify({ requestedDifficulty: 4, mistake: { canonicalTopicIds: [fromContextId] } }))
    writeVariantResult(runDir, {}, { knowledgePoints: [{ canonicalId: fromContextId, name: '移项' }] })
    expect(validateVariantResult(runDir).ok).toBe(true)

    writeVariantResult(runDir, {}, { knowledgePoints: [{ name: '自定义点', canonicalId: '' }] })
    const emptyIdValidation = validateVariantResult(runDir)
    expect(emptyIdValidation.ok && (emptyIdValidation.data?.variant as Record<string, unknown>).knowledgePoints).toEqual([{ name: '自定义点' }])
  })

  it('rejects missing manifests, malformed fields, mismatched difficulty and failed self-check', () => {
    const runDir = tempDir()
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining(VARIANT_RESULT_FILE) })

    const write = (value: unknown): void => { writeFileSync(join(runDir, VARIANT_RESULT_FILE), JSON.stringify(value)) }
    const base = {
      summary: 'ok',
      variant: { ...validVariant },
      checks: { answerVerified: true },
    }

    write({ ...base, artifacts: [] })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('不支持的字段') })
    write({ ...base, summary: '' })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('summary') })
    write({ ...base, variant: 'nope' })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('variant') })
    write({ ...base, variant: { ...validVariant, extra: 1 } })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('不支持的字段') })
    write({ ...base, variant: { ...validVariant, stem: '短' } })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('variant.stem') })
    write({ ...base, variant: { ...validVariant, stem: '请查看 artifacts/学生卷.docx 里的题目' } })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('variant.stem') })
    write({ ...base, variant: { ...validVariant, answer: '' } })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('variant.answer') })
    write({ ...base, variant: { ...validVariant, solution: '' } })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('variant.solution') })
    write({ ...base, variant: { ...validVariant, difficulty: 2.5 } })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('variant.difficulty') })
    write({ ...base, variant: { ...validVariant, knowledgePoints: [] } })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('knowledgePoints') })
    write({ ...base, variant: { ...validVariant, knowledgePoints: ['x'.repeat(41)] } })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('knowledgePoints') })
    write({ ...base, variant: { ...validVariant, knowledgePoints: [{ name: '' }] } })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('knowledgePoints') })
    write({ ...base, variant: { ...validVariant, knowledgePoints: [{ name: '一元一次方程', canonicalId: 'not-an-id' }] } })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('canonicalId') })
    // Syntactically valid IDs that were never returned by kidpilot_search_curriculum are rejected.
    write({ ...base, variant: { ...validVariant, knowledgePoints: [{ name: '一元一次方程', canonicalId: '@author/project:unsearched' }] } })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('kidpilot_search_curriculum') })
    write({ ...base, variant: { ...validVariant, rationale: 'x'.repeat(301) } })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('rationale') })
    write({ ...base, checks: { answerVerified: true, extra: true } })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('checks') })
    write({ ...base, checks: { answerVerified: false } })
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('answerVerified') })

    // With context.json present, the requested difficulty must match exactly.
    writeRequestedDifficulty(runDir, 3)
    write(base)
    expect(validateVariantResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('必须等于本次请求的难度 3') })
    writeRequestedDifficulty(runDir, 4)
    expect(validateVariantResult(runDir).ok).toBe(true)
  })
})

describe('variant feature preparation and result application', () => {
  it('truncates long stem summaries with an ellipsis instead of hard-cutting the title', () => {
    const stem = '（2）停车场里停着一些车，开走 28 辆后，还剩 17 辆，原来一共有多少辆车？请先画图整理条件，再列式计算，并在最后写出答语。'
    const summary = summarizeStem(stem)
    expect(summary.endsWith('…')).toBe(true)
    expect(summary.length).toBeLessThanOrEqual(VARIANT_STEM_SUMMARY_CHARS)
    expect(summary.startsWith('（2）停车场里停着一些车')).toBe(true)
  })

  it('validates input, defaults to the source difficulty, and builds prompt/context without artifacts', () => {
    const storageDir = tempDir()
    const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
    store.createMistake(makeMistake())
    const config = resolveKidPilotConfig({ storageDir })
    const deps = { store, config }
    const env = {
      runId: 'airun_var_prepare', featureId: 'variant' as const,
      workspaceDir: join(storageDir, 'ai', 'workspaces', 'variant'),
      runDir: join(storageDir, 'ai', 'workspaces', 'variant', 'runs', 'airun_var_prepare'),
      artifactsDir: join(storageDir, 'ai', 'workspaces', 'variant', 'runs', 'airun_var_prepare', 'artifacts'),
      storageDir, workspaceTitle: 'KP · 举一反三', progressToolName: EXAM_TYPESET_PROGRESS_TOOL,
    }

    expect(() => variantFeature.prepare(null, deps, env)).toThrowError(/对象/)
    expect(() => variantFeature.prepare({ mistakeId: 'mis_var_1', bogus: 1 }, deps, env)).toThrowError(/不支持的字段/)
    expect(() => variantFeature.prepare({ difficulty: 3 }, deps, env)).toThrowError(/mistakeId/)
    expect(() => variantFeature.prepare({ mistakeId: 'mis_var_1', difficulty: 0 }, deps, env)).toThrowError(/1–5/)
    expect(() => variantFeature.prepare({ mistakeId: 'mis_var_1', difficulty: 2.5 }, deps, env)).toThrowError(/1–5/)
    expect(() => variantFeature.prepare({ mistakeId: 'missing' }, deps, env)).toThrowError()

    const prepared = variantFeature.prepare({ mistakeId: 'mis_var_1' }, deps, env)
    expect(prepared.title).toBe('举一反三 · 解方程：2x+4=10')
    expect(prepared.promptVersion).toBe(VARIANT_PROMPT_VERSION)
    expect(prepared.input).toEqual({
      mistakeId: 'mis_var_1', shortId: 'V1a2B3', difficulty: 2,
      prompt: '给「解方程：2x+4=10」出 1 道 2 星变式题',
    })
    expect(prepared.context).toMatchObject({
      feature: 'variant', runId: 'airun_var_prepare', promptVersion: VARIANT_PROMPT_VERSION,
      requestedDifficulty: 2,
      constraints: { resultFile: VARIANT_RESULT_FILE, artifactsAllowed: false, difficultyMustEqual: 2 },
    })
    expect((prepared.context.mistake as Record<string, unknown>).stem).toContain('2x+4=10')
    expect(prepared.prompt).toContain(VARIANT_RESULT_FILE)
    expect(prepared.prompt).toContain('variant-designer')
    expect(prepared.prompt).toContain('2 星')
    expect(prepared.prompt).toContain('kidpilot_search_curriculum')
    expect(prepared.initialYields).toEqual([
      { stage: 'prepare', title: '已整理原题与错因', detail: '目标难度 2 星 · 同知识点变式', status: 'done' },
    ])

    const explicit = variantFeature.prepare({ mistakeId: 'mis_var_1', difficulty: 5 }, deps, env)
    expect(explicit.input).toMatchObject({ difficulty: 5, prompt: '给「解方程：2x+4=10」出 1 道 5 星变式题' })
    expect((explicit.context as Record<string, unknown>).requestedDifficulty).toBe(5)
    expect(variantFeature.stages.map((stage) => stage.key)).toEqual(VARIANT_STAGES.map((stage) => stage.key))
  })

  it('caches the variant back onto the mistake idempotently and reports missing mistakes', () => {
    const storageDir = tempDir()
    const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
    store.createMistake(makeMistake())
    const config = resolveKidPilotConfig({ storageDir })
    const deps = { store, config }
    const result = { summary: 'ok', checks: null, artifactCount: 0, variant: { ...validVariant } }
    const ctx = {
      runId: 'airun_var_apply', featureId: 'variant' as const,
      input: { mistakeId: 'mis_var_1', shortId: 'V1a2B3', difficulty: 4 },
      result, artifacts: [], deps,
    }
    expect(variantFeature.applyResult?.(ctx)).toEqual({})
    const first = store.getMistake('mis_var_1')!.cachedVariant as CachedVariant
    expect(first).toMatchObject({
      stem: validVariant.stem, answer: validVariant.answer, solution: validVariant.solution,
      difficulty: 4, knowledgePoints: [{ name: '一元一次方程' }, { name: '移项' }], rationale: validVariant.rationale,
      runId: 'airun_var_apply',
    })
    expect(typeof first.createdAt).toBe('string')
    expect(store.getMistake('mis_var_1')!.variants).toEqual([first])
    const second = variantFeature.applyResult?.(ctx)
    expect(second).toEqual({})
    expect(store.getMistake('mis_var_1')!.cachedVariant).toEqual(first)
    expect(store.getMistake('mis_var_1')!.variants).toEqual([first])

    // A new run appends to the linked variants list and becomes the current cached variant.
    const nextResult = { ...result, variant: { ...validVariant, stem: '解方程：$4x-2=10$', answer: 'x=3', difficulty: 4 } }
    expect(variantFeature.applyResult?.({ ...ctx, runId: 'airun_var_apply_2', result: nextResult })).toEqual({})
    const stored = store.getMistake('mis_var_1')!
    expect(stored.variants).toHaveLength(2)
    expect(stored.variants![0]).toMatchObject({ stem: '解方程：$4x-2=10$', runId: 'airun_var_apply_2' })
    expect(stored.variants![1]).toEqual(first)
    expect(stored.cachedVariant).toEqual(stored.variants![0])

    expect(() => variantFeature.applyResult?.({ ...ctx, input: {} })).toThrowError(/mistakeId/)
    expect(() => variantFeature.applyResult?.({ ...ctx, result: { summary: 'ok' } })).toThrowError(/variant/)
    expect(() => variantFeature.applyResult?.({ ...ctx, input: { mistakeId: 'gone' }, runId: 'airun_other' })).toThrowError(/原错题可能已被删除/)
    expect(store.getMistake('mis_var_1')!.cachedVariant).toEqual(stored.cachedVariant)
    expect(store.getMistake('mis_var_1')!.variants).toHaveLength(2)
  })
})

describe('variant runs in the AI runtime', () => {
  it('validates the result, writes the variant back to the mistake, and emits the success yield', async () => {
    const storageDir = tempDir()
    const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
    store.createMistake(makeMistake())
    const { runtime, requests } = buildRuntime({
      storageDir, store,
      behavior: (request) => {
        writeVariantResult(request.runDir)
        request.onYield({ stage: 'compose', title: '设计变式题', status: 'done' })
        return { sessionId: `kp-${request.runId}`, done: Promise.resolve({ finalText: '完成' }), async dispose() {} }
      },
    })
    const created = await runtime.createRun('variant', { mistakeId: 'mis_var_1', difficulty: 4 })
    expect(created.featureTitle).toBe('举一反三')
    expect(created.title).toBe('举一反三 · 解方程：2x+4=10')
    expect(created.stages.map((stage) => stage.key)).toEqual(['prepare', 'analyze', 'compose', 'verify', 'deliver'])
    expect(created.input).toMatchObject({ mistakeId: 'mis_var_1', shortId: 'V1a2B3', difficulty: 4 })

    const done = await waitTerminal(runtime, created.id)
    expect(done.status).toBe('succeeded')
    expect(done.artifacts).toEqual([])
    expect(done.result).toMatchObject({
      summary: '已为这道题生成 1 道 4 星变式题', artifactCount: 0,
      variant: { stem: validVariant.stem, answer: validVariant.answer, difficulty: 4, knowledgePoints: [{ name: '一元一次方程' }, { name: '移项' }] },
    })
    expect(done.yields[done.yields.length - 1]).toMatchObject({ stage: 'deliver', status: 'done', title: '变式题已生成' })
    const cached = store.getMistake('mis_var_1')!.cachedVariant as CachedVariant
    expect(cached).toMatchObject({ stem: validVariant.stem, answer: validVariant.answer, difficulty: 4, runId: created.id })

    const request = requests[0]!
    expect(request.featureId).toBe('variant')
    expect(request.skillName).toBe('variant-designer')
    const runDir = join(storageDir, 'ai', 'workspaces', 'variant', 'runs', created.id)
    expect(JSON.parse(readFileSync(join(runDir, 'context.json'), 'utf8')).requestedDifficulty).toBe(4)
    expect(readFileSync(join(runDir, 'task.md'), 'utf8')).toContain('result.json')

    // A later run appends a new variant and becomes the current cached variant.
    const second = await runtime.createRun('variant', { mistakeId: 'mis_var_1', difficulty: 4 })
    const secondDone = await waitTerminal(runtime, second.id)
    expect(secondDone.status).toBe('succeeded')
    expect(store.getMistake('mis_var_1')!.cachedVariant!.runId).toBe(second.id)
    expect(store.getMistake('mis_var_1')!.variants?.map((variant) => variant.runId)).toEqual([second.id, created.id])
  })

  it('fails the run with KIDPILOT_AI_COMMIT_FAILED and keeps the old variant when write-back fails', async () => {
    const storageDir = tempDir()
    const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
    const oldVariant: CachedVariant = {
      stem: '旧变式题干', answer: '旧答案', solution: '旧解析', difficulty: 3,
      knowledgePoints: ['旧知识点'], runId: 'airun_old', createdAt: '2026-12-24T00:00:00.000Z',
    }
    store.createMistake(makeMistake({ cachedVariant: oldVariant }))
    const { runtime } = buildRuntime({
      storageDir, store,
      behavior: (request) => {
        writeVariantResult(request.runDir)
        // Simulate the mistake being deleted while the agent was working.
        store.deleteMistake('mis_var_1')
        return { sessionId: `kp-${request.runId}`, done: Promise.resolve({ finalText: '完成' }), async dispose() {} }
      },
    })
    const created = await runtime.createRun('variant', { mistakeId: 'mis_var_1', difficulty: 4 })
    const done = await waitTerminal(runtime, created.id)
    expect(done.status).toBe('failed')
    expect(done.error?.code).toBe('KIDPILOT_AI_COMMIT_FAILED')
    expect(done.error?.message).toContain('原错题可能已被删除')
    expect(store.getMistake('mis_var_1')).toBeUndefined()
  })

  it('keeps the previous cached variant when a variant run fails validation', async () => {
    const storageDir = tempDir()
    const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
    const oldVariant: CachedVariant = {
      stem: '旧变式题干', answer: '旧答案', solution: '旧解析', difficulty: 3,
      knowledgePoints: ['旧知识点'], runId: 'airun_old', createdAt: '2026-12-24T00:00:00.000Z',
    }
    store.createMistake(makeMistake({ cachedVariant: oldVariant }))
    const { runtime } = buildRuntime({
      storageDir, store,
      behavior: (request) => {
        writeVariantResult(request.runDir, {}, { difficulty: 1 })
        return {
          sessionId: `kp-${request.runId}`, done: Promise.resolve({ finalText: '完成' }),
          async repair() { /* still mismatched */ },
          async dispose() {},
        }
      },
    })
    const created = await runtime.createRun('variant', { mistakeId: 'mis_var_1', difficulty: 4 })
    const done = await waitTerminal(runtime, created.id)
    expect(done.status).toBe('failed')
    expect(done.error?.code).toBe('KIDPILOT_AI_RESULT_INVALID')
    expect(store.getMistake('mis_var_1')!.cachedVariant).toEqual(oldVariant)
  })
})

describe('scoped agent tools for variant runs', () => {
  it('omits exam build/image tools, accepts variant progress stages, and emits variant-specific result wording', async () => {
    const runDir = tempDir('kidpilot-variant-tools-')
    const makeScope = (featureId: string, emitted: Array<Record<string, unknown>>) => ({
      runId: 'airun_tool_test', featureId,
      workspaceDir: runDir, runDir, artifactsDir: join(runDir, 'artifacts'), uploadsDir: join(runDir, 'uploads'),
      skillDir: null, getService: () => undefined,
      emit: (event: Record<string, unknown>) => { emitted.push(event) },
    })
    const collect = (featureId: string) => {
      const tools = new Map<string, { execute: (args: Record<string, unknown>) => Promise<unknown> }>()
      const emitted: Array<Record<string, unknown>> = []
      const names = registerKidPilotAgentTools(
        { tools: { register(tool: unknown) { const typed = tool as { name: string; execute: (args: Record<string, unknown>) => Promise<unknown> }; tools.set(typed.name, typed); return () => {} } } },
        makeScope(featureId, emitted) as never,
      )
      return { names, tools, emitted }
    }

    const variant = collect('variant')
    expect(variant.names).toEqual(expect.arrayContaining(['kidpilot_list_files', 'kidpilot_read_file', 'kidpilot_write_file', 'kidpilot_report_progress', 'kidpilot_search_curriculum']))
    expect(variant.names).not.toContain('kidpilot_build_exam')
    expect(variant.names).not.toContain('kidpilot_view_image')
    await variant.tools.get('kidpilot_write_file')!.execute({ path: 'result.json', content: '{"summary":"ok"}' })
    expect(variant.emitted[variant.emitted.length - 1]).toMatchObject({
      stage: 'deliver', title: '已提交变式题结果 result.json', detail: '等待 KidPilot 校验并保存到这道错题', status: 'done',
    })
    await variant.tools.get('kidpilot_report_progress')!.execute({ stage: 'analyze', title: '分析知识点与难度', status: 'running' })
    expect(variant.emitted[variant.emitted.length - 1]).toMatchObject({ stage: 'analyze', title: '分析知识点与难度', status: 'running' })
    await variant.tools.get('kidpilot_report_progress')!.execute({ stage: 'compose', title: '设计变式题' })
    expect(variant.emitted[variant.emitted.length - 1]).toMatchObject({ stage: 'compose', title: '设计变式题', status: 'done' })

    const exam = collect('exam-typeset')
    expect(exam.names).toEqual(expect.arrayContaining(['kidpilot_build_exam', 'kidpilot_view_image', 'kidpilot_write_file', 'kidpilot_report_progress']))
    expect(exam.names).not.toContain('kidpilot_search_curriculum')
    await exam.tools.get('kidpilot_write_file')!.execute({ path: 'result.json', content: '{}' })
    expect(exam.emitted[0]).toMatchObject({ stage: 'deliver', title: '已写入交付清单 result.json', detail: '等待 KidPilot 校验产物' })
  })

  it('lists and reads both the run directory and the read-only skill directory', async () => {
    const root = tempDir('kidpilot-skill-browse-')
    const runDir = join(root, 'run')
    const skillDir = join(root, 'skill')
    mkdirSync(join(runDir, 'work'), { recursive: true })
    mkdirSync(join(skillDir, 'references'), { recursive: true })
    writeFileSync(join(runDir, 'context.json'), '{"ok":true}')
    writeFileSync(join(skillDir, 'SKILL.md'), '# skill')
    writeFileSync(join(skillDir, 'references', 'input-schema.md'), '# schema')
    const tools = new Map<string, { execute: (args: Record<string, unknown>) => Promise<unknown> }>()
    registerKidPilotAgentTools(
      { tools: { register(tool: unknown) { const typed = tool as { name: string; execute: (args: Record<string, unknown>) => Promise<unknown> }; tools.set(typed.name, typed); return () => {} } } },
      {
        runId: 'airun_skill_browse', featureId: 'exam-typeset',
        workspaceDir: root, runDir, artifactsDir: join(runDir, 'artifacts'), uploadsDir: join(runDir, 'uploads'),
        skillDir, getService: () => undefined,
        emit() {},
      } as never,
    )
    const listFiles = tools.get('kidpilot_list_files')!
    const rootListing = String(await listFiles.execute({}))
    expect(rootListing).toContain('[dir] work/')
    expect(rootListing).toContain('[file] context.json')
    expect(String(await listFiles.execute({ path: '' }))).toBe(rootListing)
    expect(String(await listFiles.execute({ path: 'work' }))).toBe('目录为空：work')
    const skillListing = String(await listFiles.execute({ path: skillDir }))
    expect(skillListing).toContain('[dir] references/')
    expect(skillListing).toContain('[file] SKILL.md')
    expect(String(await listFiles.execute({ path: join(skillDir, 'references') }))).toContain('[file] input-schema.md')
    await expect(listFiles.execute({ path: root })).rejects.toThrow('只能访问本次运行目录或技能目录内的文件')
    await expect(listFiles.execute({ path: join(runDir, 'context.json') })).rejects.toThrow('不是目录')
    const readFile = tools.get('kidpilot_read_file')!
    expect(String(await readFile.execute({ path: join(skillDir, 'references', 'input-schema.md') }))).toContain('# schema')
    await expect(readFile.execute({ path: 'references/input-schema.md' })).rejects.toThrow('文件不存在')
    await expect(tools.get('kidpilot_write_file')!.execute({ path: join(skillDir, 'x.md'), content: 'x' })).rejects.toThrow('只能写入本次运行目录内的文件')
  })

  it('searches curriculum MCP topics through a scoped read-only tool and records candidate IDs for validation', async () => {
    const runDir = tempDir('kidpilot-variant-curriculum-')
    const canonicalId = '@xiaoyang111222/cn-math-taxonomy:eq-fraction'
    let receivedArgs: Record<string, unknown> | null = null
    const mcpTool = {
      async execute(args: Record<string, unknown>) {
        receivedArgs = args
        return { content: [{ type: 'text', text: JSON.stringify({
          items: [{ id: canonicalId, name: '解一元一次方程', subject: 'math', grade: 7, semester: '上', domain: '数与代数', description: '会解方程' }],
          total: 1, offset: 0, returned: 1,
        }) }] }
      },
    }
    const toolsService = { get: (name: string) => (name === 'mcp__kidpilot__search_topics' ? mcpTool : undefined) }
    const tools = new Map<string, { execute: (args: Record<string, unknown>) => Promise<unknown> }>()
    registerKidPilotAgentTools(
      { tools: { register(tool: unknown) { const typed = tool as { name: string; execute: (args: Record<string, unknown>) => Promise<unknown> }; tools.set(typed.name, typed); return () => {} } } },
      {
        runId: 'airun_curriculum_tool', featureId: 'variant',
        workspaceDir: runDir, runDir, artifactsDir: join(runDir, 'artifacts'), uploadsDir: join(runDir, 'uploads'),
        skillDir: null, getService: (name: string) => (name === 'tools' ? toolsService : undefined),
        emit() {},
      } as never,
    )
    const search = tools.get('kidpilot_search_curriculum')!
    const raw = await search.execute({ query: '解方程 去分母', subject: '数学', grade: '七年级上学期', limit: 5 })
    const parsed = JSON.parse(String(raw)) as { available: boolean; items: Array<{ id: string; name: string }>; total: number }
    expect(parsed.available).toBe(true)
    expect(parsed.total).toBe(1)
    expect(parsed.items[0]).toMatchObject({ id: canonicalId, name: '解一元一次方程' })
    expect(receivedArgs).toMatchObject({ query: '解方程 去分母', subject: 'math', grade: '7', limit: 5, response_format: 'json' })
    expect(existsSync(join(runDir, 'work', 'curriculum-topics.json'))).toBe(true)
    expect(readFileSync(join(runDir, 'work', 'curriculum-topics.json'), 'utf8')).toContain(canonicalId)

    // Missing MCP server: returns available=false with guidance instead of throwing.
    const emptyTools = new Map<string, { execute: (args: Record<string, unknown>) => Promise<unknown> }>()
    registerKidPilotAgentTools(
      { tools: { register(tool: unknown) { const typed = tool as { name: string; execute: (args: Record<string, unknown>) => Promise<unknown> }; emptyTools.set(typed.name, typed); return () => {} } } },
      {
        runId: 'airun_curriculum_missing', featureId: 'variant',
        workspaceDir: runDir, runDir, artifactsDir: join(runDir, 'artifacts'), uploadsDir: join(runDir, 'uploads'),
        skillDir: null, getService: () => undefined,
        emit() {},
      } as never,
    )
    const unavailable = JSON.parse(String(await emptyTools.get('kidpilot_search_curriculum')!.execute({ query: '方程' }))) as { available: boolean; hint: string }
    expect(unavailable.available).toBe(false)
    expect(unavailable.hint).toContain('canonicalId')
  })
})

describe('exam typesetting with variants', () => {
  const cached: CachedVariant = {
    stem: '解方程：$3x-5=10$', answer: 'x=5', solution: '移项得 $3x=15$，所以 $x=5$。', difficulty: 4,
    knowledgePoints: ['一元一次方程'], rationale: '换了数字', runId: 'airun_variant_source', createdAt: '2026-12-25T09:00:00.000Z',
  }

  it('accepts variantMistakeIds, writes them into context/task, and persists the combined input', async () => {
    const storageDir = tempDir()
    const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
    store.createMistake(makeMistake({ id: 'mis_plain', shortId: 'P1a2B3' }))
    store.createMistake(makeMistake({ id: 'mis_var_1', shortId: 'V1a2B3', cachedVariant: cached }))
    const { runtime, requests } = buildRuntime({ storageDir, store })

    const created = await runtime.createRun('exam-typeset', { mistakeIds: ['mis_plain'], variantMistakeIds: ['mis_var_1'] })
    expect(created.title).toBe('错题排版 · 2 道题')
    expect(created.input).toEqual({ mistakeIds: ['mis_plain'], variantMistakeIds: ['mis_var_1'], title: null })
    expect(created.yields[0]).toMatchObject({ stage: 'prepare', title: '已整理 1 道错题与 1 道变式题' })
    const done = await waitTerminal(runtime, created.id)
    expect(done.status).toBe('succeeded')

    const runDir = join(storageDir, 'ai', 'workspaces', 'exam-typeset', 'runs', created.id)
    const context = JSON.parse(readFileSync(join(runDir, 'context.json'), 'utf8'))
    expect(context.summary).toMatchObject({ count: 2, mistakeCount: 1, variantCount: 1 })
    expect(context.mistakes).toHaveLength(1)
    expect(context.variants).toEqual([expect.objectContaining({
      order: 1, kind: 'variant', id: 'mis_var_1', shortId: 'V1a2B3',
      stem: cached.stem, answer: cached.answer, solution: cached.solution, difficulty: 4,
      knowledgePoints: ['一元一次方程'], rationale: '换了数字', sourceRunId: 'airun_variant_source',
    })])
    const task = readFileSync(join(runDir, 'task.md'), 'utf8')
    expect(task).toContain('本批共 2 道题（原错题 1 道，举一反三变式题 1 道）')
    expect(task).toContain('## 本批变式题（共 1 道，题号接在原错题之后）')
    expect(task).toContain('### 第 2 题（变式题 · 来源短 ID：V1a2B3）')
    expect(task).toContain(cached.stem)
    expect(task).toContain('变式题：清单中标注为「变式题」的题目来自 KidPilot「举一反三」')
    expect(requests[0]!.prompt).toContain('举一反三')
  })

  it('allows a variant-only exam and rejects variants that were not generated yet', async () => {
    const storageDir = tempDir()
    const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
    store.createMistake(makeMistake({ id: 'mis_var_1', shortId: 'V1a2B3', cachedVariant: cached }))
    store.createMistake(makeMistake({ id: 'mis_no_variant', shortId: 'N0v1A2' }))
    const { runtime, requests } = buildRuntime({ storageDir, store })

    await expect(runtime.createRun('exam-typeset', { mistakeIds: [], variantMistakeIds: ['mis_no_variant'] }))
      .rejects.toMatchObject({ code: 'KIDPILOT_INVALID_INPUT', message: expect.stringContaining('还没有可用的变式题') })
    await expect(runtime.createRun('exam-typeset', { mistakeIds: [], variantMistakeIds: [] }))
      .rejects.toMatchObject({ code: 'KIDPILOT_INVALID_INPUT' })
    expect(requests).toHaveLength(0)

    const created = await runtime.createRun('exam-typeset', { mistakeIds: [], variantMistakeIds: ['mis_var_1'] })
    expect(created.title).toBe('错题排版 · 1 道题')
    expect(created.input).toEqual({ mistakeIds: [], variantMistakeIds: ['mis_var_1'], title: null })
    expect(created.yields[0]).toMatchObject({ title: '已整理 0 道错题与 1 道变式题' })
    const done = await waitTerminal(runtime, created.id)
    expect(done.status).toBe('succeeded')
    const runDir = join(storageDir, 'ai', 'workspaces', 'exam-typeset', 'runs', created.id)
    const context = JSON.parse(readFileSync(join(runDir, 'context.json'), 'utf8'))
    expect(context.mistakes).toEqual([])
    expect(context.variants).toHaveLength(1)
    expect(context.variants[0].order).toBe(0)
  })
})
