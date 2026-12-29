import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  TUTOR_QUESTION_KEY,
  planTutorTurnTransition,
  tutorFeature,
  tutorReplyLeaksAnswer,
} from '../apps/dsh-plugin/src/ai/tutor.js'
import { resolveKidPilotConfig } from '../apps/dsh-plugin/src/config.js'
import { registerKidPilotAgentTools, resolveAgentWritePath } from '../apps/dsh-plugin/src/ai/agent-tools.js'
import type { AiApplyTurnContext, AiTurnSafetyContext } from '../apps/dsh-plugin/src/ai/feature.js'
import type { AiConversationAction, AiRunView } from '../apps/dsh-plugin/src/ai/types.js'
import { JsonHomeworkStore } from '../apps/dsh-plugin/src/store.js'
import type { MistakeItemRecord, TutorOutcome, TutorPhase } from '../apps/dsh-plugin/src/types.js'

const cleanups: Array<() => void> = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function tempDir(prefix = 'kidpilot-tutor-test-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function makeMistake(overrides: Partial<MistakeItemRecord> = {}): MistakeItemRecord {
  const now = '2026-12-26T08:00:00.000Z'
  return {
    id: 'mis_tutor_1',
    shortId: 'T1a2B3',
    notebookId: 'nb_default_math',
    stem: '解方程：$2x+4=10$',
    answer: 'x=5',
    solution: '先两边减去 4，再两边同除以 2。',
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
    ...overrides,
  }
}

function makeTutorEnv(maxHintAttempts = 3) {
  const storageDir = tempDir()
  const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
  const item = makeMistake()
  store.createMistake(item)
  const config = resolveKidPilotConfig({ storageDir, maxHintAttempts })
  const deps = { store, config }
  const runId = 'airun_tutor_unit1'
  const runDir = join(storageDir, 'runs', runId)
  const env = { runId, runDir, workspaceDir: storageDir, artifactsDir: join(runDir, 'artifacts') }
  const prepared = tutorFeature.prepare({ mistakeId: item.id }, deps, env)
  return { storageDir, store, item, config, deps, runId, runDir, env, prepared }
}

function applyTurn(
  fixture: ReturnType<typeof makeTutorEnv>,
  options: { turnToken: string; action: AiConversationAction; text?: string; reply: string; assessment?: string; askedForReveal?: boolean; forceSafeFallback?: boolean },
) {
  const ctx: AiApplyTurnContext = {
    runId: fixture.runId,
    featureId: 'tutor',
    turnToken: options.turnToken,
    turnIndex: Number(options.turnToken.replace(/\D/g, '')) || 1,
    action: options.action,
    text: options.text ?? '',
    input: fixture.prepared.input,
    result: {
      summary: '本轮引导摘要',
      reply: options.reply,
      assessment: options.assessment ?? 'partial',
      askedForReveal: options.askedForReveal ?? false,
    },
    ...(options.forceSafeFallback ? { forceSafeFallback: true } : {}),
    deps: fixture.deps,
  }
  return tutorFeature.applyTurnResult!(ctx)
}

describe('tutor feature preparation, validation, and answer gating', () => {
  it('creates a business session and never writes the answer or solution into context, prompt, or turn files', () => {
    const fixture = makeTutorEnv()
    expect(tutorFeature.mode).toBe('conversation')
    expect(fixture.prepared.title).toBe('启发辅导 · 解方程：2x+4=10')
    expect(fixture.prepared.input).toMatchObject({ mistakeId: 'mis_tutor_1', shortId: 'T1a2B3', questionKey: TUTOR_QUESTION_KEY })
    const sessionId = fixture.prepared.input.sessionId as string
    const session = fixture.store.readSession(sessionId)!
    expect(session.session.sourceMeta).toMatchObject({ kind: 'mistake_tutor', mistakeId: 'mis_tutor_1', aiRunId: fixture.runId })
    expect(session.questions[0]).toMatchObject({ questionKey: 'mistake', tutorPhase: 'hint_1', attemptCount: 0, standardAnswer: 'x=5' })

    expect(JSON.stringify(fixture.prepared.context)).not.toContain('x=5')
    expect(fixture.prepared.context).not.toHaveProperty('answer')
    expect(fixture.prepared.prompt).not.toContain('x=5')
    expect(fixture.prepared.prompt).not.toContain('2x=6')
    expect(fixture.prepared.prompt).toContain('kidpilot_get_tutor_state')
    expect(fixture.prepared.prompt).toContain('严禁剧透')
    expect(fixture.prepared.prompt).toContain('先看清题目结构')

    const preparedTurn = tutorFeature.prepareTurn!({ action: 'message', text: '我算出来等于 4' }, {
      runId: fixture.runId, turnToken: 'ttok_check', turnIndex: 2, action: 'message', text: '我算出来等于 4',
      businessSessionId: sessionId, phaseBefore: 'hint_1', runDir: fixture.runDir,
    }, fixture.deps)
    expect(preparedTurn.prompt).toContain('ttok_check')
    expect(preparedTurn.prompt).not.toContain('x=5')
    // Later turns rely on the session history + state tool instead of re-sending the full stem.
    expect(preparedTurn.prompt).not.toContain('解方程：$2x+4=10$')
    expect(preparedTurn.prompt).toContain('质疑你上一轮的方法')
    expect(preparedTurn.prompt).toContain('孩子说得对就明确承认并改正')
    expect(() => tutorFeature.prepareTurn!({ action: 'message', text: '   ' }, {
      runId: fixture.runId, turnToken: 'ttok_bad', turnIndex: 2, action: 'message', text: '',
      businessSessionId: sessionId, phaseBefore: 'hint_1', runDir: fixture.runDir,
    }, fixture.deps)).toThrow()

    // Before unlock, agent context, conversation payload, and transcript seed never include answers.
    const agentCtx = tutorFeature.agentContextView!({ runId: fixture.runId, input: fixture.prepared.input, deps: fixture.deps })
    expect(agentCtx.unlockedSolution).toBe(false)
    expect(JSON.stringify(agentCtx)).not.toContain('x=5')
    const convo = tutorFeature.conversationView!({
      runId: fixture.runId,
      run: { status: 'waiting_user' } as AiRunView,
      input: fixture.prepared.input,
      deps: fixture.deps,
    })
    expect(convo).toMatchObject({ unlockedSolution: false, phase: 'hint_1', tutorSessionId: sessionId })
    expect(JSON.stringify(convo)).not.toContain('x=5')
    const seed = tutorFeature.buildTranscriptSeed!({ runId: fixture.runId, input: fixture.prepared.input, deps: fixture.deps })
    expect(seed).not.toContain('x=5')
  })

  it('validates result.json strictly against turnToken, schema whitelist, and child-safe wording', () => {
    const fixture = makeTutorEnv()
    mkdirSync(fixture.runDir, { recursive: true })
    const writeResult = (value: unknown) => writeFileSync(join(fixture.runDir, 'result.json'), typeof value === 'string' ? value : JSON.stringify(value), { encoding: 'utf8' })
    const expected = { turnToken: 'ttok_good1', turnIndex: 1 }
    const valid = { turnToken: 'ttok_good1', summary: '开场引导', reply: '我们先看看题目给的条件，你觉得第一步要做什么？', assessment: 'question', askedForReveal: false }

    writeResult(valid)
    const ok = tutorFeature.validateTurnResult!(fixture.runDir, expected)
    expect(ok.ok).toBe(true)
    if (ok.ok) {
      expect(ok.data).not.toHaveProperty('reason')
      expect(ok.data.reply).toContain('第一步')
    }

    writeResult({ ...valid, turnToken: 'ttok_stale' })
    expect(tutorFeature.validateTurnResult!(fixture.runDir, expected)).toMatchObject({ ok: false, message: expect.stringContaining('turnToken') })
    writeResult({ ...valid, extra: 1 })
    expect(tutorFeature.validateTurnResult!(fixture.runDir, expected)).toMatchObject({ ok: false })
    writeResult({ ...valid, reply: '```json\n{}\n```' })
    expect(tutorFeature.validateTurnResult!(fixture.runDir, expected)).toMatchObject({ ok: false })
    writeResult({ ...valid, reply: '请把结果写进 result.json' })
    expect(tutorFeature.validateTurnResult!(fixture.runDir, expected)).toMatchObject({ ok: false })
    writeResult({ ...valid, assessment: 'excellent' })
    expect(tutorFeature.validateTurnResult!(fixture.runDir, expected)).toMatchObject({ ok: false })
    writeResult({ ...valid, askedForReveal: 'yes' })
    expect(tutorFeature.validateTurnResult!(fixture.runDir, expected)).toMatchObject({ ok: false })
    writeResult('{not json')
    expect(tutorFeature.validateTurnResult!(fixture.runDir, expected)).toMatchObject({ ok: false })
  })

  it('computes deterministic phase transitions and never throws after done', () => {
    const q = (tutorPhase: TutorPhase, attemptCount = 0, maxAttempts = 3) => ({ tutorPhase, attemptCount, maxAttempts })
    expect(planTutorTurnTransition(q('hint_1'), 'start', 'partial', false)).toMatchObject({ phase: 'hint_1', attemptCount: 0, unlockedSolution: false, advance: false })
    expect(planTutorTurnTransition(q('hint_1'), 'message', 'question', false)).toMatchObject({ phase: 'hint_1', attemptCount: 0, advance: false })
    expect(planTutorTurnTransition(q('hint_1'), 'message', 'off_topic', false)).toMatchObject({ phase: 'hint_1', attemptCount: 0, advance: false })
    expect(planTutorTurnTransition(q('hint_1'), 'message', 'incorrect', false)).toMatchObject({ phase: 'hint_2', attemptCount: 1 })
    expect(planTutorTurnTransition(q('hint_1'), 'hint', 'correct', false)).toMatchObject({ phase: 'hint_2', attemptCount: 1 })
    expect(planTutorTurnTransition(q('hint_2', 2), 'hint', 'partial', false)).toMatchObject({ phase: 'reveal', attemptCount: 3, unlockedSolution: true })
    expect(planTutorTurnTransition(q('hint_1'), 'message', 'partial', true)).toMatchObject({ phase: 'reveal', attemptCount: 0, unlockedSolution: true, outcome: 'request_reveal' })
    expect(planTutorTurnTransition(q('hint_1'), 'reveal', 'question', false)).toMatchObject({ phase: 'reveal', unlockedSolution: true })
    expect(planTutorTurnTransition(q('done', 1), 'message', 'incorrect', false)).toMatchObject({ phase: 'done', attemptCount: 1, unlockedSolution: true, advance: false })
  })

  it('detects leaked answers conservatively', () => {
    expect(tutorReplyLeaksAnswer('答案是 63，你记住了吗', '63')).toBe(true)
    expect(tutorReplyLeaksAnswer('所以 x = 5', '5')).toBe(true) // direct formula pattern even for short answers
    expect(tutorReplyLeaksAnswer('你再看看 x = 4 + 1 怎么合并', 'x=5')).toBe(false)
    expect(tutorReplyLeaksAnswer('结果应该是 $\\dfrac{3}{4}$ 米', '3/4')).toBe(false)
    expect(tutorReplyLeaksAnswer('所以最后得到 \\frac{3}{4} 米', '\\dfrac{3}{4}')).toBe(true)
    expect(tutorReplyLeaksAnswer('先算 3+4 这一部分', '7')).toBe(false) // 1-char answer substring not used as fingerprint
  })

  it('applies turns with gating, practice rules, idempotency, and safe fallback when the model keeps leaking', async () => {
    const fixture = makeTutorEnv(3)
    const input = fixture.prepared.input

    // 1. Opening turn: no phase advance, no practice.
    await applyTurn(fixture, { turnToken: 'ttok_t1', action: 'start', reply: '我们先一起看看题目条件。', assessment: 'question' })
    expect(fixture.store.readSession(input.sessionId as string)!.questions[0]).toMatchObject({ tutorPhase: 'hint_1', attemptCount: 0 })
    expect(fixture.store.listPractices(fixture.item.id)).toHaveLength(0)

    // 2. Concept question: does not consume attempts.
    await applyTurn(fixture, { turnToken: 'ttok_t2', action: 'message', text: '为什么要移项？', reply: '移项是为了把含 x 的项放在一起。', assessment: 'question' })
    expect(fixture.store.readSession(input.sessionId as string)!.questions[0]).toMatchObject({ tutorPhase: 'hint_1', attemptCount: 0 })

    // 3. Leak detected by checkTurnSafety before unlock.
    const safetyLeak = tutorFeature.checkTurnSafety!({
      runId: fixture.runId, turnToken: 'ttok_t3', action: 'message', input,
      result: { reply: '答案是 x=5，下次注意。', summary: '泄露', assessment: 'partial', askedForReveal: false },
      deps: fixture.deps,
    } as AiTurnSafetyContext)
    expect(safetyLeak.ok).toBe(false)
    expect(tutorFeature.checkTurnSafety!({
      runId: fixture.runId, turnToken: 'ttok_t3', action: 'message', input,
      result: { reply: '两边同时减去 4 试试看？', summary: '安全', assessment: 'partial', askedForReveal: false },
      deps: fixture.deps,
    } as AiTurnSafetyContext).ok).toBe(true)

    // 4. Even after safety repair fails, fallback substitutes a safe reply and advances only once.
    const fallback = await applyTurn(fixture, {
      turnToken: 'ttok_t3', action: 'message', text: '我不知道', reply: '答案就是 x=5。', assessment: 'incorrect', forceSafeFallback: true,
    })
    expect(fallback).toMatchObject({ phaseAfter: 'hint_2', attemptCount: 1, unlockedSolution: false, guardApplied: true })
    expect(fallback.reply).not.toContain('x=5')
    const sessionAfterFallback = fixture.store.readSession(input.sessionId as string)!
    expect(sessionAfterFallback.turns.at(-1)).toMatchObject({ turnToken: 'ttok_t3', source: 'fallback', guardApplied: true, action: 'message' })
    const practicesBeforeIdempotent = fixture.store.listPractices(fixture.item.id).length
    const replay = await applyTurn(fixture, { turnToken: 'ttok_t3', action: 'message', text: '我不知道', reply: '答案就是 x=5。', assessment: 'incorrect', forceSafeFallback: true })
    expect(replay.alreadyCommitted).toBe(true)
    expect(fixture.store.readSession(input.sessionId as string)!.turns).toHaveLength(sessionAfterFallback.turns.length)
    expect(fixture.store.listPractices(fixture.item.id)).toHaveLength(practicesBeforeIdempotent)

    // 5. Exhaust attempts via hint -> unlocks reveal and records wrong once.
    await applyTurn(fixture, { turnToken: 'ttok_t4', action: 'hint', reply: '换个角度：等号两边要平衡。', assessment: 'partial' })
    const revealTurn = await applyTurn(fixture, { turnToken: 'ttok_t5', action: 'hint', reply: '我们看看关键一步。', assessment: 'partial' })
    expect(revealTurn).toMatchObject({ phaseAfter: 'reveal', unlockedSolution: true })
    const practicesAtReveal = fixture.store.listPractices(fixture.item.id)
    expect(practicesAtReveal.filter((entry) => entry.source === 'tutor')).toHaveLength(1)
    expect(practicesAtReveal[0]).toMatchObject({ result: 'wrong', source: 'tutor' })
    const agentCtxUnlocked = tutorFeature.agentContextView!({ runId: fixture.runId, input, deps: fixture.deps })
    expect(agentCtxUnlocked).toMatchObject({ unlockedSolution: true, standardAnswer: 'x=5' })

    // 6. Self-correction after reveal -> done records one `correct` practice.
    const doneTurn = await applyTurn(fixture, { turnToken: 'ttok_t6', action: 'message', text: '两边减 4 得 2x=6，所以 x=3？不对，x 应该是 5 吗，x=5？', reply: '太棒了，你自己推出来了！', assessment: 'correct' })
    expect(doneTurn).toMatchObject({ phaseAfter: 'done', unlockedSolution: true })
    const practicesAfterDone = fixture.store.listPractices(fixture.item.id).filter((entry) => entry.source === 'tutor')
    expect(practicesAfterDone.map((entry) => entry.result).sort()).toEqual(['correct', 'wrong'])

    // 7. Q&A after done never advances or adds more practices, and still records turns for history.
    await applyTurn(fixture, { turnToken: 'ttok_t7', action: 'message', text: '还能用别的方法吗？', reply: '可以，也可以用验算的思路倒推。', assessment: 'partial' })
    expect(fixture.store.readSession(input.sessionId as string)!.questions[0]).toMatchObject({ tutorPhase: 'done', attemptCount: doneTurn.attemptCount })
    expect(fixture.store.listPractices(fixture.item.id).filter((entry) => entry.source === 'tutor')).toHaveLength(2)
    expect(fixture.store.readSession(input.sessionId as string)!.turns).toHaveLength(7)
  })

  it('independently unlocks via reveal action and records first unlock as wrong, and throws if mistake deleted', async () => {
    const fixture = makeTutorEnv()
    const reveal = await applyTurn(fixture, { turnToken: 'ttok_r1', action: 'reveal', reply: '我们直接看解析思路。', assessment: 'question' })
    expect(reveal).toMatchObject({ phaseAfter: 'reveal', attemptCount: 0, unlockedSolution: true })
    expect(fixture.store.listPractices(fixture.item.id).filter((entry) => entry.source === 'tutor').map((entry) => entry.result)).toEqual(['wrong'])

    // Deleted mistake surfaces a clear failure instead of silently corrupting state.
    fixture.store.deleteMistake(fixture.item.id)
    await expect(applyTurn(fixture, { turnToken: 'ttok_r2', action: 'message', text: 'hi', reply: '我们继续。', assessment: 'partial' })).rejects.toThrow()
    expect(() => tutorFeature.prepareTurn!({ action: 'message', text: 'hi' }, {
      runId: fixture.runId, turnToken: 'ttok_r3', turnIndex: 3, action: 'message', text: 'hi',
      businessSessionId: fixture.prepared.input.sessionId as string, phaseBefore: 'reveal', runDir: fixture.runDir,
    }, fixture.deps)).toThrow()
  })

  it('scopes tutor agent tools to exactly four safe tools and result.json-only writes', async () => {
    const runDir = tempDir('kidpilot-tutor-tools-')
    const tools = new Map<string, { execute: (args: Record<string, unknown>) => Promise<unknown> }>()
    const emitted: Array<Record<string, unknown>> = []
    const scope = {
      runId: 'airun_tutor_tools', featureId: 'tutor',
      workspaceDir: runDir, runDir, artifactsDir: join(runDir, 'artifacts'), uploadsDir: join(runDir, 'uploads'),
      skillDir: null, getService: () => undefined,
      emit: (event: Record<string, unknown>) => { emitted.push(event) },
      getAgentContext: () => ({ unlockedSolution: false, phase: 'hint_1' }),
    }
    const names = registerKidPilotAgentTools(
      { tools: { register(tool: unknown) { const typed = tool as { name: string; execute: (args: Record<string, unknown>) => Promise<unknown> }; tools.set(typed.name, typed); return () => {} } } },
      scope as never,
    )
    expect([...names].sort()).toEqual([
      'kidpilot_get_tutor_state',
      'kidpilot_report_progress',
      'kidpilot_search_curriculum',
      'kidpilot_write_file',
    ].sort())
    expect(tools.has('kidpilot_read_file')).toBe(false)
    expect(tools.has('kidpilot_list_files')).toBe(false)
    expect(tools.has('kidpilot_build_exam')).toBe(false)
    expect(tools.has('kidpilot_view_image')).toBe(false)

    expect(resolveAgentWritePath(scope as never, 'result.json')).toBe(join(runDir, 'result.json'))
    expect(() => resolveAgentWritePath(scope as never, 'work/notes.json')).toThrow(/result\.json/)
    expect(() => resolveAgentWritePath(scope as never, 'turn.json')).toThrow(/result\.json/)
    await expect(tools.get('kidpilot_write_file')!.execute({ path: 'work/extra.json', content: '{}' })).rejects.toThrow()
    await tools.get('kidpilot_write_file')!.execute({ path: 'result.json', content: '{"summary":"ok"}' })
    expect(readFileSync(join(runDir, 'result.json'), 'utf8')).toBe('{"summary":"ok"}')
    expect(emitted.at(-1)).toMatchObject({ stage: 'guide', title: '已提交本轮辅导结果', status: 'done' })

    await expect(tools.get('kidpilot_report_progress')!.execute({ stage: 'compose', title: '旧阶段映射' })).rejects.toThrow()
    await tools.get('kidpilot_report_progress')!.execute({ stage: 'review', title: '阶段合法' })
    expect(emitted.at(-1)).toMatchObject({ stage: 'review', title: '阶段合法' })
    const stateRaw = await tools.get('kidpilot_get_tutor_state')!.execute({})
    expect(JSON.parse(String(stateRaw))).toEqual({ unlockedSolution: false, phase: 'hint_1' })
  })
})

