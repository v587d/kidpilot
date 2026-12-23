import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { validateJsonSchemaValue, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import * as plugin from '../apps/dsh-plugin/src/index.js'
import { isCanonicalId, validateCanonicalIds } from '../apps/dsh-plugin/src/canonical.js'
import { KidPilotError, KIDPILOT_INVALID_CANONICAL_ID } from '../apps/dsh-plugin/src/errors.js'
import { advanceQuestionPhase, initialTutorPhase, shouldCompleteSession } from '../apps/dsh-plugin/src/state-machine.js'
import { JsonHomeworkStore, SqliteHomeworkStore } from '../apps/dsh-plugin/src/store.js'
import type { StoredHomeworkSession } from '../apps/dsh-plugin/src/types.js'

interface Harness {
  ctx: Context
  tools: Map<string, ToolDefinition>
}

const cleanups: Array<() => Promise<void> | void> = []

function createHarness(): Harness {
  const ctx = new Context()
  const tools = new Map<string, ToolDefinition>()
  ctx.provide('tools', {
    register(tool: ToolDefinition) {
      tools.set(tool.name, tool)
      return () => {
        tools.delete(tool.name)
      }
    },
  } as never)
  const harness = { ctx, tools }
  cleanups.push(() => harness.ctx.fiber.dispose())
  return harness
}

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kidpilot-test-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function callTool(tool: ToolDefinition | undefined, args: Record<string, unknown>): Promise<any> {
  expect(tool).toBeDefined()
  const value = await tool!.execute(args, { signal: new AbortController().signal } as never)
  expect(validateJsonSchemaValue(tool!.output.schema, value)).toEqual([])
  return value
}

function sessionFixture(sessionId: string): StoredHomeworkSession {
  const now = new Date().toISOString()
  return {
    session: {
      sessionId,
      title: 'Fixture',
      grade: 7,
      sourceMeta: { fileName: 'page.png', pageCount: 1 },
      status: 'graded',
      questionKeys: ['q1'],
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    },
    questions: [{
      sessionId,
      questionKey: 'q1',
      order: 0,
      stem: '1 + 1 = ?',
      studentAnswer: '3',
      ocrConfidence: 0.95,
      resultRecorded: true,
      isCorrect: false,
      needsReview: false,
      gradingSource: 'deterministic',
      mistakeType: 'calculation',
      topicIds: ['@xiaoyang111222/cn-math-taxonomy:cnm_001'],
      prerequisiteIds: [],
      standardAnswer: '2',
      fullSolution: '1 + 1 = 2',
      tutorPhase: 'hint_1',
      attemptCount: 0,
      maxAttempts: 3,
      gradedAt: now,
      updatedAt: now,
    }],
    turns: [],
  }
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup()
  }
})

describe('canonical IDs', () => {
  it('accepts canonical IDs and rejects raw or malformed IDs', () => {
    expect(isCanonicalId('@xiaoyang111222/cn-math-taxonomy:cnm_701')).toBe(true)
    expect(isCanonicalId('@momoheal/studyhard:q-1.2')).toBe(true)
    expect(isCanonicalId('cnm_701')).toBe(false)
    expect(isCanonicalId('@author/project')).toBe(false)
    expect(isCanonicalId('@author/project:')).toBe(false)
    expect(isCanonicalId('author/project:raw')).toBe(false)
    expect(isCanonicalId('@author/project:raw\n')).toBe(false)
    expect(() => validateCanonicalIds(['@ok/proj:raw', 'bad'], 'topicIds'))
      .toThrowError(KidPilotError)
    try {
      validateCanonicalIds(['bad'], 'topicIds')
    } catch (error) {
      expect((error as KidPilotError).code).toBe(KIDPILOT_INVALID_CANONICAL_ID)
    }
  })
})

describe('state machine transitions', () => {
  it('sets initial phases and progresses through hints to reveal', () => {
    expect(initialTutorPhase(true, false)).toBe('done')
    expect(initialTutorPhase(false, false)).toBe('hint_1')
    expect(initialTutorPhase(null, true)).toBe('pending')

    expect(advanceQuestionPhase('hint_1', 0, 3, 'incorrect')).toEqual({
      phase: 'hint_2', attemptCount: 1, unlockedSolution: false,
    })
    expect(advanceQuestionPhase('hint_2', 1, 3, 'partial')).toEqual({
      phase: 'hint_3', attemptCount: 2, unlockedSolution: false,
    })
    expect(advanceQuestionPhase('hint_3', 2, 3, 'incorrect')).toEqual({
      phase: 'reveal', attemptCount: 3, unlockedSolution: true,
    })
    expect(advanceQuestionPhase('hint_1', 0, 3, 'correct')).toEqual({
      phase: 'done', attemptCount: 1, unlockedSolution: true,
    })
    expect(advanceQuestionPhase('hint_2', 1, 3, 'request_reveal')).toEqual({
      phase: 'reveal', attemptCount: 1, unlockedSolution: true,
    })
    expect(advanceQuestionPhase('hint_1', 0, 2, 'incorrect')).toEqual({
      phase: 'hint_2', attemptCount: 1, unlockedSolution: false,
    })
    expect(advanceQuestionPhase('hint_2', 1, 2, 'incorrect')).toEqual({
      phase: 'reveal', attemptCount: 2, unlockedSolution: true,
    })
  })

  it('rejects advancing a done question and completes only when all questions are terminal', () => {
    expect(() => advanceQuestionPhase('done', 1, 3, 'correct'))
      .toThrowError(KidPilotError)
    try {
      advanceQuestionPhase('done', 1, 3, 'correct')
    } catch (error) {
      expect((error as KidPilotError).code).toBe('KIDPILOT_INVALID_STATE_TRANSITION')
    }

    const data = sessionFixture('s1')
    expect(shouldCompleteSession(data)).toBe(false)
    data.questions[0]!.tutorPhase = 'reveal'
    expect(shouldCompleteSession(data)).toBe(true)
  })
})

describe('homework stores', () => {
  it('persists JSON sessions idempotently and rejects corrupt state', () => {
    const dir = makeTempDir()
    const store = new JsonHomeworkStore(dir)
    expect(store.readSession('s1')).toBeUndefined()
    const data = sessionFixture('s1')
    store.writeSession(data)
    store.writeSession(data)
    const loaded = store.readSession('s1')
    expect(loaded?.session.sessionId).toBe('s1')
    expect(loaded?.questions).toHaveLength(1)
    expect(store.listSessions()).toHaveLength(1)

    const second = sessionFixture('s2')
    store.writeSession(second)
    expect(store.listSessions()).toHaveLength(2)

    writeFileSync(store.filePath, '{broken', 'utf8')
    try {
      store.readSession('s1')
      throw new Error('expected corrupt state to fail')
    } catch (error) {
      expect((error as KidPilotError).code).toBe('KIDPILOT_STORAGE_ERROR')
    }
  })

  it('persists SQLite sessions idempotently when node:sqlite is available', () => {
    let sqliteAvailable = true
    try {
      createRequire(import.meta.url)('node:sqlite')
    } catch {
      sqliteAvailable = false
    }
    if (!sqliteAvailable) return
    const dir = makeTempDir()
    const store = new SqliteHomeworkStore(dir)
    try {
      const data = sessionFixture('sqlite-1')
      data.turns.push({
        sessionId: 'sqlite-1',
        questionKey: 'q1',
        outcome: 'incorrect',
        studentReplySummary: null,
        phaseBefore: 'hint_1',
        phaseAfter: 'hint_2',
        attemptCount: 1,
        ts: new Date().toISOString(),
      })
      store.writeSession(data)
      store.writeSession(data)
      const loaded = store.readSession('sqlite-1')
      expect(loaded?.session.sessionId).toBe('sqlite-1')
      expect(loaded?.questions).toHaveLength(1)
      expect(loaded?.turns).toHaveLength(1)
      expect(store.listSessions()).toHaveLength(1)
    } finally {
      store.close()
    }
    const reopened = new SqliteHomeworkStore(dir)
    try {
      expect(reopened.readSession('sqlite-1')?.questions).toHaveLength(1)
    } finally {
      reopened.close()
    }
  })
})

describe('KidPilot domain tools', () => {
  it('runs the full grading and anti-spoiler tutoring flow', async () => {
    const { ctx, tools } = createHarness()
    const storageDir = makeTempDir()
    const fiber = await ctx.plugin(plugin, { storageDir })

    expect([...tools.keys()].sort()).toEqual([
      'kid_pilot_ping',
      'kidpilot_advance_tutor_step',
      'kidpilot_create_exam',
      'kidpilot_create_homework_session',
      'kidpilot_get_review_queue',
      'kidpilot_get_session_summary',
      'kidpilot_get_tutor_context',
      'kidpilot_record_practice',
      'kidpilot_record_question_result',
      'kidpilot_set_mistake_topics',
      'kidpilot_submit_exam_results',
      'kidpilot_upsert_mistake',
    ])

    const created = await callTool(tools.get('kidpilot_create_homework_session'), {
      title: '七年级数学作业',
      grade: 7,
      sourceMeta: { fileName: 'page.jpg', pageCount: 1 },
      questions: [
        { questionKey: 'q1', stem: '解方程 2x+4=10', studentAnswer: 'x=2', ocrConfidence: 0.98 },
        { questionKey: 'q2', stem: '1+1', studentAnswer: '2', ocrConfidence: 0.99 },
      ],
    })
    expect(created.status).toBe('created')
    expect(created.questionCount).toBe(2)
    const sessionId = created.sessionId as string

    const wrong = await callTool(tools.get('kidpilot_record_question_result'), {
      sessionId,
      questionKey: 'q1',
      isCorrect: false,
      gradingSource: 'deterministic',
      mistakeType: 'calculation',
      topicIds: ['@xiaoyang111222/cn-math-taxonomy:cnm_701'],
      prerequisiteIds: ['@xiaoyang111222/cn-math-taxonomy:cnm_700'],
      standardAnswer: 'x = 3',
      fullSolution: '2x = 6, x = 3',
    })
    expect(wrong.tutorPhase).toBe('hint_1')
    expect(wrong.sessionStatus).toBe('graded')
    expect(wrong.standardAnswer).toBeUndefined()

    const correct = await callTool(tools.get('kidpilot_record_question_result'), {
      sessionId,
      questionKey: 'q2',
      isCorrect: true,
      gradingSource: 'deterministic',
    })
    expect(correct.tutorPhase).toBe('done')

    const hint1 = await callTool(tools.get('kidpilot_get_tutor_context'), { sessionId, questionKey: 'q1' })
    expect(hint1.tutorPhase).toBe('hint_1')
    expect(hint1.sessionStatus).toBe('tutoring')
    expect(hint1.maxAttempts).toBe(3)
    expect(hint1.promptHints.length).toBeGreaterThan(0)
    expect('standardAnswer' in hint1).toBe(false)
    expect('fullSolution' in hint1).toBe(false)
    expect(JSON.stringify(hint1)).not.toContain('x = 3')
    expect(JSON.stringify(hint1)).not.toContain('2x = 6')

    const step1 = await callTool(tools.get('kidpilot_advance_tutor_step'), {
      sessionId, questionKey: 'q1', outcome: 'incorrect', studentReplySummary: '还是算错',
    })
    expect(step1).toMatchObject({ previousPhase: 'hint_1', tutorPhase: 'hint_2', attemptCount: 1, unlockedSolution: false })
    const step2 = await callTool(tools.get('kidpilot_advance_tutor_step'), {
      sessionId, questionKey: 'q1', outcome: 'partial',
    })
    expect(step2).toMatchObject({ tutorPhase: 'hint_3', attemptCount: 2, unlockedSolution: false })
    const lockedAgain = await callTool(tools.get('kidpilot_get_tutor_context'), { sessionId, questionKey: 'q1' })
    expect('standardAnswer' in lockedAgain).toBe(false)

    const step3 = await callTool(tools.get('kidpilot_advance_tutor_step'), {
      sessionId, questionKey: 'q1', outcome: 'incorrect',
    })
    expect(step3).toMatchObject({ tutorPhase: 'reveal', attemptCount: 3, unlockedSolution: true })
    expect(step3.sessionStatus).toBe('completed')

    const revealed = await callTool(tools.get('kidpilot_get_tutor_context'), { sessionId, questionKey: 'q1' })
    expect(revealed.standardAnswer).toBe('x = 3')
    expect(revealed.fullSolution).toBe('2x = 6, x = 3')
    expect(revealed.unlockedSolution).toBe(true)

    const summary = await callTool(tools.get('kidpilot_get_session_summary'), { sessionId })
    expect(summary.status).toBe('completed')
    expect(summary.stats).toEqual({ total: 2, correct: 1, incorrect: 1, needsReview: 0 })
    expect(summary.mistakeBreakdown).toEqual({ calculation: 1 })
    expect(summary.weakTopics).toEqual(['@xiaoyang111222/cn-math-taxonomy:cnm_701'])
    expect(summary.nextFocus).toEqual(['@xiaoyang111222/cn-math-taxonomy:cnm_700'])

    await fiber.dispose()
    expect(tools.size).toBe(0)

    // Remount with the same storageDir and continue from persisted state.
    const remount = await ctx.plugin(plugin, { storageDir })
    const persisted = await callTool(tools.get('kidpilot_get_session_summary'), { sessionId })
    expect(persisted.status).toBe('completed')
    await remount.dispose()
  })

  it('supports review items, direct correct, request_reveal, and configurable max attempts', async () => {
    const { ctx, tools } = createHarness()
    const fiber = await ctx.plugin(plugin, {
      storageDir: makeTempDir(),
      maxHintAttempts: 2,
    })
    const created = await callTool(tools.get('kidpilot_create_homework_session'), {
      questions: [
        { questionKey: 'q1', stem: '主观题', studentAnswer: '略' },
        { questionKey: 'q2', stem: '选择题', studentAnswer: 'A' },
        { questionKey: 'q3', stem: '解答题', studentAnswer: 'B' },
      ],
    })
    const sessionId = created.sessionId as string
    const review = await callTool(tools.get('kidpilot_record_question_result'), {
      sessionId, questionKey: 'q1', needsReview: true, gradingSource: 'llm_inferred',
    })
    expect(review.tutorPhase).toBe('pending')
    await callTool(tools.get('kidpilot_record_question_result'), {
      sessionId, questionKey: 'q2', isCorrect: false, gradingSource: 'llm_inferred',
    })
    await callTool(tools.get('kidpilot_record_question_result'), {
      sessionId, questionKey: 'q3', isCorrect: false, gradingSource: 'deterministic',
    })

    const pendingContext = await callTool(tools.get('kidpilot_get_tutor_context'), { sessionId, questionKey: 'q1' })
    expect(pendingContext.tutorPhase).toBe('hint_1')
    expect('standardAnswer' in pendingContext).toBe(false)

    const ctx2 = await callTool(tools.get('kidpilot_get_tutor_context'), { sessionId, questionKey: 'q2' })
    expect(ctx2.maxAttempts).toBe(2)
    const first = await callTool(tools.get('kidpilot_advance_tutor_step'), {
      sessionId, questionKey: 'q2', outcome: 'incorrect',
    })
    expect(first.tutorPhase).toBe('hint_2')
    const second = await callTool(tools.get('kidpilot_advance_tutor_step'), {
      sessionId, questionKey: 'q2', outcome: 'incorrect',
    })
    expect(second.tutorPhase).toBe('reveal')
    expect(second.unlockedSolution).toBe(true)

    const reveal = await callTool(tools.get('kidpilot_advance_tutor_step'), {
      sessionId, questionKey: 'q3', outcome: 'request_reveal',
    })
    expect(reveal.tutorPhase).toBe('reveal')
    expect(reveal.unlockedSolution).toBe(true)

    const correctDirect = await callTool(tools.get('kidpilot_advance_tutor_step'), {
      sessionId, questionKey: 'q1', outcome: 'correct',
    })
    expect(correctDirect.tutorPhase).toBe('done')
    expect(correctDirect.unlockedSolution).toBe(true)
    expect(correctDirect.sessionStatus).toBe('completed')
    await fiber.dispose()
  })

  it('returns documented HarnessError codes for invalid IDs, lookups, transitions, and privacy input', async () => {
    const { ctx, tools } = createHarness()
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir() })

    const created = await callTool(tools.get('kidpilot_create_homework_session'), {
      questions: [{ questionKey: 'q1', stem: '题', studentAnswer: '答' }],
    })
    const sessionId = created.sessionId as string

    await expect(callTool(tools.get('kidpilot_get_tutor_context'), { sessionId, questionKey: 'q1' }))
      .rejects.toMatchObject({ code: 'KIDPILOT_INVALID_STATE_TRANSITION' })
    await expect(callTool(tools.get('kidpilot_advance_tutor_step'), {
      sessionId, questionKey: 'q1', outcome: 'correct',
    })).rejects.toMatchObject({ code: 'KIDPILOT_INVALID_STATE_TRANSITION' })
    await expect(callTool(tools.get('kidpilot_get_session_summary'), { sessionId: 'missing' }))
      .rejects.toMatchObject({ code: 'KIDPILOT_SESSION_NOT_FOUND' })
    await expect(callTool(tools.get('kidpilot_get_tutor_context'), { sessionId, questionKey: 'nope' }))
      .rejects.toMatchObject({ code: 'KIDPILOT_QUESTION_NOT_FOUND' })
    await callTool(tools.get('kidpilot_record_question_result'), {
      sessionId, questionKey: 'q1', isCorrect: false, gradingSource: 'deterministic',
    })
    await expect(callTool(tools.get('kidpilot_get_tutor_context'), { sessionId, questionKey: 'nope' }))
      .rejects.toMatchObject({ code: 'KIDPILOT_QUESTION_NOT_FOUND' })
    await expect(callTool(tools.get('kidpilot_record_question_result'), {
      sessionId, questionKey: 'q1', isCorrect: false, gradingSource: 'llm_inferred',
      topicIds: ['cnm_701'],
    })).rejects.toMatchObject({ code: 'KIDPILOT_INVALID_CANONICAL_ID' })
    await expect(callTool(tools.get('kidpilot_record_question_result'), {
      sessionId, questionKey: 'q1', isCorrect: false, gradingSource: 'llm_inferred',
      prerequisiteIds: ['bad'],
    })).rejects.toMatchObject({ code: 'KIDPILOT_INVALID_CANONICAL_ID' })

    await expect(callTool(tools.get('kidpilot_create_homework_session'), {
      sourceMeta: { fileName: 'a.jpg', imageBase64: 'AAAA' },
      questions: [{ questionKey: 'q1', stem: '题', studentAnswer: '答' }],
    })).rejects.toMatchObject({ code: 'KIDPILOT_INVALID_INPUT' })
    await expect(callTool(tools.get('kidpilot_create_homework_session'), {
      sourceMeta: { dataUrl: 'data:image/png;base64,AAAA' },
      questions: [{ questionKey: 'q1', stem: '题', studentAnswer: '答' }],
    })).rejects.toMatchObject({ code: 'KIDPILOT_INVALID_INPUT' })
    await fiber.dispose()
  })

  it('wraps persistence failures with KIDPILOT_STORAGE_ERROR', async () => {
    const { ctx, tools } = createHarness()
    const parent = makeTempDir()
    const blocked = join(parent, 'blocked')
    mkdirSync(parent, { recursive: true })
    writeFileSync(blocked, 'not a directory', 'utf8')
    const fiber = await ctx.plugin(plugin, { storageDir: blocked })
    await expect(callTool(tools.get('kidpilot_create_homework_session'), {
      questions: [{ questionKey: 'q1', stem: '题', studentAnswer: '答' }],
    })).rejects.toMatchObject({ code: 'KIDPILOT_STORAGE_ERROR' })
    await fiber.dispose()
  })
})
