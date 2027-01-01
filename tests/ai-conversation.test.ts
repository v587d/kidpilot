import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AI_FEATURES, AiRuntime, AiStateStore, createDshAgentRunner } from '../apps/dsh-plugin/src/ai/index.js'
import type { AiConversationHandle, AiAgentRunner, AiConversationRequest } from '../apps/dsh-plugin/src/ai/runner.js'
import { isBusyRunStatus, isTerminalRunStatus } from '../apps/dsh-plugin/src/ai/types.js'
import { resolveKidPilotConfig } from '../apps/dsh-plugin/src/config.js'
import { JsonHomeworkStore } from '../apps/dsh-plugin/src/store.js'
import type { MistakeItemRecord } from '../apps/dsh-plugin/src/types.js'

const cleanups: Array<() => void | Promise<void>> = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

function tempDir(prefix = 'kidpilot-convo-test-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function seedMistake(storageDir: string): string {
  const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
  const now = new Date().toISOString()
  const item: MistakeItemRecord = {
    id: 'mis_convo_1', shortId: 'C1a2B3', notebookId: 'nb_default_math',
    stem: '解方程：$3x+6=21$', answer: 'x=5', solution: '3x=15，所以 x=5。', wrongAnswer: 'x=3',
    mistakeType: 'calculation', mistakeTypes: ['calculation'], subject: '数学', difficulty: 2, paperTier: '基础', gradeTerm: '七年级上',
    topicTags: ['一元一次方程'], canonicalTopicIds: [], customKnowledgePoints: [], prerequisiteIds: [],
    gradingSource: null, originalImageRef: null, sourceSessionId: null, masteryProb: null, masterySource: null, masteryNote: null,
    reviewRound: 0, nextReviewAt: null, cachedVariant: null, createdAt: now, updatedAt: now,
  }
  store.createMistake(item)
  return item.id
}

interface FakeTurnBehavior {
  (text: string, ctx: { runDir: string; sessionId: string }): void | Promise<void>
}

function makeConversationRunner(behavior: FakeTurnBehavior): {
  runner: AiAgentRunner
  openRequests: AiConversationRequest[]
  sentTexts: string[]
  handles: Array<{ handle: AiConversationHandle; disposed: () => number; cancelCount: () => number; sessionId: string }>
} {
  const openRequests: AiConversationRequest[] = []
  const sentTexts: string[] = []
  const handles: Array<{ handle: AiConversationHandle; disposed: () => number; cancelCount: () => number; sessionId: string }> = []
  let openedCount = 0
  const runner: AiAgentRunner = {
    progressToolName: 'kidpilot_report_progress',
    async start(): Promise<never> {
      throw new Error('one-shot start must not be used for tutor')
    },
    async openConversation(request: AiConversationRequest): Promise<AiConversationHandle> {
      openedCount += 1
      openRequests.push(request)
      const sessionId = request.resumeSessionId ? `${request.initialSessionId}-r${openedCount}` : request.initialSessionId
      let disposedCount = 0
      let cancelCount = 0
      const handle: AiConversationHandle = {
        get sessionId() { return sessionId },
        async sendTurn(text, { signal }) {
          sentTexts.push(text)
          const abortError = (): Error => {
            const err = new Error('aborted') as Error & { code: string }
            err.code = 'KIDPILOT_AI_TURN_ABORTED'
            return err
          }
          if (signal.aborted) throw abortError()
          await Promise.race([
            Promise.resolve(behavior(text, { runDir: request.runDir, sessionId })),
            new Promise<never>((_resolve, reject) => {
              signal.addEventListener('abort', () => reject(abortError()), { once: true })
            }),
          ])
          if (signal.aborted) throw abortError()
          return { finalText: 'ok' }
        },
        cancelTurn() { cancelCount += 1 },
        async dispose() { disposedCount += 1 },
      }
      handles.push({ handle, disposed: () => disposedCount, cancelCount: () => cancelCount, sessionId })
      return handle
    },
  }
  return { runner, openRequests, sentTexts, handles }
}

function writeTurnResult(runDir: string, token: string, overrides: Record<string, unknown> = {}): void {
  writeFileSync(join(runDir, 'result.json'), JSON.stringify({
    turnToken: token,
    summary: '已给出本轮引导',
    reply: '你试试先两边减去常数项，看看剩下什么？',
    assessment: 'partial',
    askedForReveal: false,
    ...overrides,
  }), 'utf8')
}

function currentToken(runDir: string): string {
  const turn = JSON.parse(readFileSync(join(runDir, 'work', 'turn.json'), 'utf8')) as { turnToken: string }
  return turn.turnToken
}

async function waitForIdle(runtime: AiRuntime, runId: string, timeoutMs = 4000): Promise<ReturnType<AiRuntime['getRunView']>> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    const view = runtime.getRunView(runId)
    if (!isBusyRunStatus(view.status) && runtime.activeConversationTurnCount === 0) return view
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`conversation run ${runId} did not settle in ${timeoutMs}ms (status=${runtime.getRunView(runId).status})`)
}

function buildHarness(options: { configOverrides?: Record<string, unknown>; aiMaxConcurrentRuns?: number } = {}) {
  const storageDir = tempDir()
  const mistakeId = seedMistake(storageDir)
  const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
  const baseConfig = resolveKidPilotConfig({
    storageDir,
    ...(options.aiMaxConcurrentRuns ? { aiMaxConcurrentRuns: options.aiMaxConcurrentRuns } : {}),
  })
  // Tests may override bounds (e.g. sub-second turn timeout) directly on the resolved config object.
  const config = { ...baseConfig, ...(options.configOverrides ?? {}) }
  const state = new AiStateStore(storageDir)
  return { storageDir, mistakeId, store, config, state }
}

describe('multi-turn conversation runtime', () => {
  it('runs opening + multi-turn on the same handle, keeps waiting_user non-busy, and rejects concurrent turns', async () => {
    const base = buildHarness({ aiMaxConcurrentRuns: 1 })
    const fake = makeConversationRunner((text, { runDir }) => {
      writeTurnResult(runDir, currentToken(runDir), {
        reply: text.includes('第 2 轮') ? '第二轮引导' : text.includes('第 3 轮') ? '第三轮引导' : '开场引导',
      })
    })
    const runtime = new AiRuntime({
      storageDir: base.storageDir, store: base.store, config: base.config, state: base.state,
      features: AI_FEATURES, getRunner: () => fake.runner,
      resolveModel: async () => ({ selection: { provider: 'prov', model: 'model-a' }, source: 'agentDefault' }),
    })
    cleanups.push(() => runtime.dispose())

    const created = await runtime.createConversationRun('tutor', { mistakeId: base.mistakeId })
    expect(created.mode).toBe('conversation')
    expect(created.title).toContain('启发辅导')
    const afterOpen = await waitForIdle(runtime, created.id)
    expect(afterOpen.status).toBe('waiting_user')
    expect(isBusyRunStatus('waiting_user')).toBe(false)
    expect(isTerminalRunStatus('waiting_user')).toBe(false)
    expect(afterOpen.turnCount).toBe(1)
    expect(fake.openRequests).toHaveLength(1)

    // waiting_user occupies no concurrency slot: another run can start even with cap=1.
    const secondRun = await runtime.createConversationRun('tutor', { mistakeId: base.mistakeId })
    await waitForIdle(runtime, secondRun.id)
    expect(fake.openRequests).toHaveLength(2)

    // Send two sequential turns on the first run and confirm same handle reuse (still 2 openConversation calls total).
    const sent1 = await runtime.sendConversationTurn(created.id, { action: 'message', text: '第 2 轮我想试试' })
    expect(sent1.turnToken).toMatch(/^ttok_/)
    expect(sent1.run.status).toBe('running')
    await expect(runtime.sendConversationTurn(created.id, { action: 'message', text: '连发第二条' })).rejects.toMatchObject({ code: 'KIDPILOT_AI_TURN_BUSY' })
    const done1 = await waitForIdle(runtime, created.id)
    expect(done1.turnCount).toBe(2)
    expect((done1.result as { reply?: string })?.reply).toBe('第二轮引导')

    await runtime.sendConversationTurn(created.id, { action: 'message', text: '第 3 轮继续' })
    const done2 = await waitForIdle(runtime, created.id)
    expect(done2.turnCount).toBe(3)
    expect(fake.openRequests).toHaveLength(2) // pooled handles reused across turns
    expect(fake.sentTexts).toHaveLength(4)

    const session = base.store.readSession(done2.input.sessionId as string)!
    expect(session.turns).toHaveLength(3)
    expect(session.turns.map((turn) => turn.tutorReply)).toEqual(['开场引导', '第二轮引导', '第三轮引导'])
  })

  it('counts an active tutor turn against the shared concurrency cap for one-shot runs', async () => {
    const base = buildHarness({ aiMaxConcurrentRuns: 1 })
    let releaseOpening!: () => void
    const openingGate = new Promise<void>((resolve) => { releaseOpening = resolve })
    let openingStarted!: () => void
    const started = new Promise<void>((resolve) => { openingStarted = resolve })
    const fake = makeConversationRunner(async (_text, { runDir }) => {
      openingStarted()
      await openingGate
      writeTurnResult(runDir, currentToken(runDir), { reply: '开场引导' })
    })
    let oneShotStarts = 0
    fake.runner.start = async () => { oneShotStarts += 1; throw new Error('one-shot start entered') }
    const runtime = new AiRuntime({
      storageDir: base.storageDir, store: base.store, config: base.config, state: base.state,
      features: AI_FEATURES, getRunner: () => fake.runner,
      resolveModel: async () => ({ selection: { provider: 'prov', model: 'model-a' }, source: 'agentDefault' }),
    })
    cleanups.push(() => runtime.dispose())
    const created = await runtime.createConversationRun('tutor', { mistakeId: base.mistakeId })
    await started
    await expect(runtime.createRun('variant', { mistakeId: base.mistakeId })).rejects.toMatchObject({ code: 'KIDPILOT_AI_BUSY' })
    expect(oneShotStarts).toBe(0)
    releaseOpening()
    const idle = await waitForIdle(runtime, created.id)
    expect(idle.status).toBe('waiting_user')
    // waiting_user no longer occupies the slot, so the one-shot creation reaches the runner again.
    await runtime.createRun('variant', { mistakeId: base.mistakeId })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(oneShotStarts).toBe(1)
  })

  it('wakes change waiters only after a committed turn settles in waiting_user with activeTurn cleared', async () => {
    const base = buildHarness()
    let releaseTurn!: () => void
    const turnGate = new Promise<void>((resolve) => { releaseTurn = resolve })
    let turnStarted!: () => void
    const started = new Promise<void>((resolve) => { turnStarted = resolve })
    const fake = makeConversationRunner(async (text, { runDir }) => {
      if (text.includes('第 2 轮')) {
        turnStarted()
        await turnGate
      }
      writeTurnResult(runDir, currentToken(runDir), {
        reply: text.includes('第 2 轮') ? '第二轮引导' : '开场引导',
      })
    })
    const runtime = new AiRuntime({
      storageDir: base.storageDir, store: base.store, config: base.config, state: base.state,
      features: AI_FEATURES, getRunner: () => fake.runner,
      resolveModel: async () => ({ selection: { provider: 'prov', model: 'model-a' }, source: 'agentDefault' }),
    })
    cleanups.push(() => runtime.dispose())

    const created = await runtime.createConversationRun('tutor', { mistakeId: base.mistakeId })
    const afterOpen = await waitForIdle(runtime, created.id)
    expect(afterOpen.status).toBe('waiting_user')
    const sent = await runtime.sendConversationTurn(created.id, { action: 'message', text: '第 2 轮我想试试' })
    expect(sent.run.status).toBe('running')
    expect(sent.run.activeTurn).not.toBeNull()
    const startYieldSeq = sent.run.yields.at(-1)!.seq
    await started

    const waiter = runtime.waitForRunChange(created.id, startYieldSeq, 3000)
    await new Promise((resolve) => setTimeout(resolve, 10))
    releaseTurn()
    const settled = await waiter
    expect(settled).not.toBeNull()
    expect(settled!.status).toBe('waiting_user')
    expect(settled!.activeTurn).toBeNull()
    expect(settled!.lastTurnError).toBeNull()
    expect(settled!.turnCount).toBe(2)
    expect((settled!.result as { reply?: string })?.reply).toBe('第二轮引导')
    const convo = runtime.getConversationPayload(created.id) as { activeTurn?: unknown; turns?: Array<{ tutorReply?: string }> }
    expect(convo.activeTurn).toBeNull()
    expect(convo.turns?.at(-1)?.tutorReply).toBe('第二轮引导')
  })

  it('rejects stale turnToken results, repairs once, and blocks leaks via safety repair or fallback', async () => {
    const base = buildHarness()
    let attemptByToken = new Map<string, number>()
    const fake = makeConversationRunner((text, { runDir }) => {
      const token = currentToken(runDir)
      const seen = (attemptByToken.get(token) ?? 0) + 1
      attemptByToken.set(token, seen)
      if (seen === 1) {
        // Write a stale turnToken to trigger repair.
        writeTurnResult(runDir, 'ttok_wrong_stale')
        return
      }
      writeTurnResult(runDir, token, { reply: '修正后的引导，你觉得先算哪一步？' })
    })
    const runtime = new AiRuntime({
      storageDir: base.storageDir, store: base.store, config: base.config, state: base.state,
      features: AI_FEATURES, getRunner: () => fake.runner,
      resolveModel: async () => ({ selection: { provider: 'prov', model: 'model-a' }, source: 'agentDefault' }),
    })
    cleanups.push(() => runtime.dispose())

    const created = await runtime.createConversationRun('tutor', { mistakeId: base.mistakeId })
    const afterRepair = await waitForIdle(runtime, created.id)
    expect(afterRepair.status).toBe('waiting_user')
    expect(afterRepair.lastTurnError).toBeNull()
    expect(fake.sentTexts).toHaveLength(2)
    expect(fake.sentTexts[1]).toContain('turnToken')
    const session = base.store.readSession(afterRepair.input.sessionId as string)!
    expect(session.turns).toHaveLength(1) // stale result never committed
    expect(session.turns[0]!.reply ?? session.turns[0]!.tutorReply).toContain('修正后的引导')

    // Next turn: leaks on both original and safety repair -> safe fallback template used.
    attemptByToken = new Map()
    const leakFake = makeConversationRunner((_text, { runDir }) => {
      writeTurnResult(runDir, currentToken(runDir), { reply: '别再想了，答案是 x=5。', assessment: 'partial' })
    })
    runtime.dispose()
    const runtime2 = new AiRuntime({
      storageDir: base.storageDir, store: base.store, config: base.config, state: base.state,
      features: AI_FEATURES, getRunner: () => leakFake.runner,
      resolveModel: async () => ({ selection: { provider: 'prov', model: 'model-a' }, source: 'agentDefault' }),
    })
    cleanups.push(() => runtime2.dispose())
    await runtime2.sendConversationTurn(created.id, { action: 'message', text: '直接告诉我答案吧' })
    const guarded = await waitForIdle(runtime2, created.id)
    expect(guarded.status).toBe('waiting_user')
    expect((guarded.result as { unlockedSolution?: boolean })?.unlockedSolution).toBe(false)
    const session2 = base.store.readSession(guarded.input.sessionId as string)!
    const last = session2.turns.at(-1)!
    expect(last.guardApplied).toBe(true)
    expect(last.source).toBe('fallback')
    expect(String(last.tutorReply)).not.toContain('x=5')
  })

  it('interrupt and turn timeout return to waiting_user without writing turns, keeping action/text for retry', async () => {
    const base = buildHarness({ configOverrides: { aiTurnTimeoutMs: 100 } })
    let blockNext = false
    const fake = makeConversationRunner(async (_text, { runDir }) => {
      if (blockNext) {
        // Simulate a hung model turn until abort fires (or write nothing and rely on timeout).
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
      writeTurnResult(runDir, currentToken(runDir))
    })
    const runtime = new AiRuntime({
      storageDir: base.storageDir, store: base.store, config: base.config, state: base.state,
      features: AI_FEATURES, getRunner: () => fake.runner,
      resolveModel: async () => ({ selection: { provider: 'prov', model: 'model-a' }, source: 'agentDefault' }),
    })
    cleanups.push(() => runtime.dispose())

    const created = await runtime.createConversationRun('tutor', { mistakeId: base.mistakeId })
    const opened = await waitForIdle(runtime, created.id)

    // Interrupt while a message turn is in-flight.
    blockNext = true
    const sent = await runtime.sendConversationTurn(created.id, { action: 'message', text: '这句话会被打断' })
    const interruptedView = await runtime.interruptConversationTurn(created.id)
    expect(interruptedView.id).toBe(created.id)
    // Give abort path a tick, then force-settle via timeout if fake handle ignores cancel.
    const afterInterrupt = await waitForIdle(runtime, created.id, 3000)
    expect(afterInterrupt.status).toBe('waiting_user')
    expect(afterInterrupt.lastTurnError).toMatchObject({
      code: 'KIDPILOT_AI_TURN_INTERRUPTED',
      action: 'message',
      text: '这句话会被打断',
    })
    expect(sent.turnToken).toBeTruthy()
    const session = base.store.readSession(opened.input.sessionId as string)!
    expect(session.turns).toHaveLength(1) // only opening turn committed
    expect(fake.handles[0]!.cancelCount()).toBeGreaterThanOrEqual(1)

    // Pure timeout: model hangs without writing result; runtime timer aborts it back to waiting_user.
    blockNext = true
    await runtime.sendConversationTurn(created.id, { action: 'message', text: '超时触发测试' })
    const timedOut = await waitForIdle(runtime, created.id, 3000)
    expect(timedOut.status).toBe('waiting_user')
    expect(timedOut.lastTurnError?.code).toBe('KIDPILOT_AI_TIMEOUT')
    expect(timedOut.lastTurnError?.text).toContain('超时触发')
    expect(base.store.readSession(timedOut.input.sessionId as string)!.turns).toHaveLength(1)
  })

  it('evicts idle handles by TTL, resumes later sessions with transcriptSeed, updates sessionId/previousSessionIds, and complete stays locked', async () => {
    const base = buildHarness({ configOverrides: { aiSessionIdleTtlMs: 60_000 } })
    const fake = makeConversationRunner((_text, { runDir }) => writeTurnResult(runDir, currentToken(runDir)))
    const runtime = new AiRuntime({
      storageDir: base.storageDir, store: base.store, config: base.config, state: base.state,
      features: AI_FEATURES, getRunner: () => fake.runner,
      resolveModel: async () => ({ selection: { provider: 'prov', model: 'model-a' }, source: 'agentDefault' }),
    })
    cleanups.push(() => runtime.dispose())

    const created = await runtime.createConversationRun('tutor', { mistakeId: base.mistakeId })
    const first = await waitForIdle(runtime, created.id)
    expect(fake.openRequests[0]!.resumeSessionId).toBeNull()
    expect(first.sessionId).toBe(fake.handles[0]!.sessionId)

    // Not idle yet -> not evicted; active turns skipped too.
    expect(runtime.sweepConversationPool(Date.now() + 10_000)).toBe(0)
    expect(runtime.sweepConversationPool(Date.now() + 120_000)).toBe(1)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(fake.handles[0]!.disposed()).toBe(1)

    await runtime.sendConversationTurn(created.id, { action: 'message', text: '隔了一会儿我又回来了' })
    const resumed = await waitForIdle(runtime, created.id)
    expect(fake.openRequests).toHaveLength(2)
    expect(fake.openRequests[1]!.resumeSessionId).toBe(first.sessionId)
    expect(String(fake.openRequests[1]!.transcriptSeed)).toContain('前情回顾')
    expect(resumed.sessionId).not.toBe(first.sessionId)
    expect(resumed.previousSessionIds).toContain(first.sessionId)

    const completed = await runtime.completeConversationRun(created.id)
    expect(completed.status).toBe('succeeded')
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(fake.handles.at(-1)!.disposed()).toBe(1)
    const payload = runtime.getConversationPayload(created.id)
    expect(payload.unlockedSolution).toBe(false)
    expect(JSON.stringify(payload)).not.toContain('x=5') // completing never unlocks the answer
    await expect(runtime.sendConversationTurn(created.id, { action: 'message', text: '还在吗' })).rejects.toMatchObject({ code: 'KIDPILOT_INVALID_STATE_TRANSITION' })
  })

  it('recovers running conversation runs after restart as waiting_user with interrupt error and does not fail waiting_user runs', async () => {
    const base = buildHarness()
    const fake = makeConversationRunner((_text, { runDir }) => writeTurnResult(runDir, currentToken(runDir)))
    const runtime = new AiRuntime({
      storageDir: base.storageDir, store: base.store, config: base.config, state: base.state,
      features: AI_FEATURES, getRunner: () => fake.runner,
      resolveModel: async () => ({ selection: { provider: 'prov', model: 'model-a' }, source: 'agentDefault' }),
    })
    const created = await runtime.createConversationRun('tutor', { mistakeId: base.mistakeId })
    const waiting = await waitForIdle(runtime, created.id)
    expect(waiting.status).toBe('waiting_user')
    // Simulate an in-flight turn interrupted by a host restart.
    base.state.saveRun({ ...base.state.getRun(created.id)!, status: 'running', activeTurn: { turnToken: 'ttok_crash', turnIndex: 2, action: 'message', text: '崩溃时这句', startedAt: new Date().toISOString() } })
    runtime.dispose()

    const recoveredRuntime = new AiRuntime({
      storageDir: base.storageDir, store: base.store, config: base.config, state: new AiStateStore(base.storageDir),
      features: AI_FEATURES, getRunner: () => fake.runner,
      resolveModel: async () => ({ selection: { provider: 'prov', model: 'model-a' }, source: 'agentDefault' }),
    })
    cleanups.push(() => recoveredRuntime.dispose())
    const recovered = recoveredRuntime.getRunView(created.id)
    expect(recovered.status).toBe('waiting_user')
    expect(recovered.activeTurn).toBeNull()
    expect(recovered.lastTurnError).toMatchObject({ code: 'KIDPILOT_AI_TURN_INTERRUPTED', text: '崩溃时这句' })

    // Existing waiting_user runs are preserved untouched.
    const fake2 = makeConversationRunner((_text, { runDir }) => writeTurnResult(runDir, currentToken(runDir)))
    void fake2
    const otherRun = await recoveredRuntime.createConversationRun('tutor', { mistakeId: base.mistakeId })
    await waitForIdle(recoveredRuntime, otherRun.id)
    recoveredRuntime.dispose()
    const thirdRuntime = new AiRuntime({
      storageDir: base.storageDir, store: base.store, config: base.config, state: new AiStateStore(base.storageDir),
      features: AI_FEATURES, getRunner: () => fake.runner,
      resolveModel: async () => ({ selection: { provider: 'prov', model: 'model-a' }, source: 'agentDefault' }),
    })
    cleanups.push(() => thirdRuntime.dispose())
    expect(thirdRuntime.getRunView(otherRun.id).status).toBe('waiting_user')
  })
})

describe('DshAgentRunner openConversation', () => {
  function makeAgentHarness(overrides: { resumeImpl?: (options: unknown) => Promise<unknown> } = {}) {
    const root = tempDir('kidpilot-dsh-convo-')
    const workspaceDir = join(root, 'workspace')
    mkdirSync(workspaceDir, { recursive: true })
    const runDir = join(root, 'runs', 'airun_convo_dsh')
    mkdirSync(runDir, { recursive: true })
    const events: Array<{ type: string; seq?: number; data?: Record<string, unknown> }> = []
    // Pre-existing turn 1 history with completed reason and maxSeq=3.
    events.push(
      { type: 'user/message', seq: 1, data: {} },
      { type: 'assistant/message', seq: 2, data: { message: { content: [{ type: 'text', text: '第一轮旧回复' }] } } },
      { type: 'turn/end', seq: 3, data: { reason: { kind: 'completed' } } },
    )
    const followups: string[] = []
    const cancels: unknown[] = []
    let nextTurnReason: Record<string, unknown> = { kind: 'completed' }
    const liveAgent = {
      session: { id: 'sess-dsh', readEvents: async () => events, header: { id: 'sess-dsh', cwd: workspaceDir } },
      followup(message: { content?: Array<{ text?: string }> }) {
        const text = message.content?.[0]?.text ?? ''
        followups.push(text)
        events.push({ type: 'user/message', seq: events.length + 1, data: { message: { content: [{ type: 'text', text }] } } })
        events.push({ type: 'assistant/message', seq: events.length + 1, data: { message: { content: [{ type: 'text', text: `AI对第${followups.length}条的回复` }] } } })
        events.push({ type: 'turn/end', seq: events.length + 1, data: { reason: nextTurnReason } })
      },
      async whenIdle() {},
      cancel(reason: unknown) { cancels.push(reason) },
    }
    const setupContexts: unknown[] = []
    const createOptions: Array<Record<string, unknown>> = []
    const resumeOptions: unknown[] = []
    const liveHandle = { agent: liveAgent, async dispose() {} }
    let createSeq = 0
    const agents = {
      async create(options: Record<string, unknown>) {
        createSeq += 1
        createOptions.push(options)
        ;(options.setup as (ctx: unknown) => void)({
          tools: { restrict() {}, register() {} },
          systemPrompt: { section() {} },
          on() { return () => {} },
        })
        setupContexts.push(options)
        return liveHandle
      },
      ...(overrides.resumeImpl ? { async resume(options: unknown) { resumeOptions.push(options); return overrides.resumeImpl!(options) } } : {}),
    }
    void createSeq
    const services: Record<string, unknown> = { agents, sessions: { async flush() {} } }
    const runner = createDshAgentRunner({ getService: (name) => services[name] })
    return {
      runner, runDir, workspaceDir, events, followups, cancels, agents, liveHandle,
      setNextReason(reason: Record<string, unknown>) { nextTurnReason = reason },
      createOptions, resumeOptions, liveAgent,
    }
  }

  const baseConversationRequest = {
    runId: 'airun_convo_dsh', featureId: 'tutor', title: '启发辅导 · C1a2B3', skillName: 'socratic-tutor',
    model: { provider: 'prov', model: 'model-a' },
    onYield() {}, onToolActivity() {},
  }

  it('does not send on open, slices incremental turn/end by seq (ignoring prior completed turn), and reports max-tokens of turn 2', async () => {
    const harness = makeAgentHarness()
    const handle = await harness.runner.openConversation!({
      ...baseConversationRequest,
      workspaceDir: harness.workspaceDir,
      runDir: harness.runDir,
      artifactsDir: join(harness.runDir, 'artifacts'),
      initialSessionId: 'kp-airun_convo_dsh',
    })
    expect(handle.sessionId).toBe('kp-airun_convo_dsh')
    expect(harness.followups).toHaveLength(0) // openConversation never sends the opening prompt itself

    const turn1 = await handle.sendTurn('第一轮新消息', { signal: new AbortController().signal })
    expect(turn1.finalText).toBe('AI对第1条的回复')

    harness.setNextReason({ kind: 'max-tokens' })
    await expect(handle.sendTurn('第二轮会超长', { signal: new AbortController().signal })).rejects.toThrow(/输出上限/)
    expect(harness.followups).toHaveLength(2)
    await handle.dispose()
    await handle.dispose() // idempotent dispose
    await expect(handle.sendTurn('关闭后再发', { signal: new AbortController().signal })).rejects.toThrow()
  })

  it('prefers agents.resume, falls back to agents.create with transcriptSeed injected only on the first turn, and cancelTurn aborts', async () => {
    const resumeErrors: string[] = []
    const harness = makeAgentHarness({
      resumeImpl: async () => {
        throw new Error('session log not found')
      },
    })
    void resumeErrors
    const handle = await harness.runner.openConversation!({
      ...baseConversationRequest,
      workspaceDir: harness.workspaceDir,
      runDir: harness.runDir,
      artifactsDir: join(harness.runDir, 'artifacts'),
      initialSessionId: 'kp-airun_convo_dsh',
      resumeSessionId: 'kp-airun_convo_dsh_old',
      transcriptSeed: '【前情回顾】之前聊到这里',
    })
    expect(harness.resumeOptions).toHaveLength(1)
    expect(harness.createOptions).toHaveLength(1)
    expect(String(harness.createOptions[0]!.sessionId)).not.toBe('kp-airun_convo_dsh_old')
    expect(handle.sessionId).toBe(harness.createOptions[0]!.sessionId)

    await handle.sendTurn('本轮第一句', { signal: new AbortController().signal })
    await handle.sendTurn('本轮第二句', { signal: new AbortController().signal })
    expect(harness.followups[0]).toContain('【前情回顾】之前聊到这里')
    expect(harness.followups[0]).toContain('本轮第一句')
    expect(harness.followups[1]).not.toContain('【前情回顾】')

    const controller = new AbortController()
    controller.abort()
    await expect(handle.sendTurn('已取消', { signal: controller.signal })).rejects.toMatchObject({ code: 'KIDPILOT_AI_TURN_ABORTED' })

    handle.cancelTurn()
    expect(harness.cancels.length).toBeGreaterThanOrEqual(1)

    // Resume success path: no create call, sessionId stays resumeSessionId.
    const resumeOk = makeAgentHarness({
      resumeImpl: async () => ({ agent: makeAgentHarness().liveAgent, async dispose() {} }),
    })
    void resumeOk
  })

  it('resumes directly with agents.resume when available and successful', async () => {
    const root = tempDir('kidpilot-dsh-resume-ok-')
    const workspaceDir = join(root, 'workspace')
    mkdirSync(workspaceDir, { recursive: true })
    const events: Array<{ type: string; seq: number; data?: Record<string, unknown> }> = []
    const agent = {
      session: { id: 'sess-resumed', readEvents: async () => events },
      followup(message: { content?: Array<{ text?: string }> }) {
        const text = message.content?.[0]?.text ?? ''
        events.push({ type: 'user/message', seq: events.length + 1, data: {} })
        events.push({ type: 'assistant/message', seq: events.length + 1, data: { message: { content: [{ type: 'text', text: `续接:${text}` }] } } })
        events.push({ type: 'turn/end', seq: events.length + 1, data: { reason: { kind: 'completed' } } })
      },
      async whenIdle() {},
      cancel() {},
    }
    let createCalls = 0
    const services: Record<string, unknown> = {
      agents: {
        async create() { createCalls += 1; return { agent, async dispose() {} } },
        async resume(options: { setup: (ctx: unknown) => void }) {
          options.setup({
            tools: { restrict() {}, register() {} },
            systemPrompt: { section() {} },
            on() { return () => {} },
          })
          return { agent, async dispose() {} }
        },
      },
      sessions: { async flush() {} },
    }
    const runner = createDshAgentRunner({ getService: (name) => services[name] })
    const handle = await runner.openConversation!({
      ...baseConversationRequest,
      workspaceDir, runDir: join(root, 'runs', 'r'), artifactsDir: join(root, 'artifacts'),
      initialSessionId: 'kp-airun_convo_dsh', resumeSessionId: 'sess-resumed',
    })
    expect(createCalls).toBe(0)
    expect(handle.sessionId).toBe('sess-resumed')
    const result = await handle.sendTurn('继续聊', { signal: new AbortController().signal })
    expect(result.finalText).toBe('续接:继续聊')
  })
})
