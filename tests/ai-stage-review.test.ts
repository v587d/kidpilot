import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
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
import { registerKidPilotAgentTools } from '../apps/dsh-plugin/src/ai/agent-tools.js'
import { createKidPilotRouteHandler } from '../apps/dsh-plugin/src/route.js'
import { JsonHomeworkStore } from '../apps/dsh-plugin/src/store.js'
import { addDaysKey, buildRuleSchedule, localDateKey } from '../apps/dsh-plugin/src/review-plan.js'

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const TODAY = localDateKey(new Date())

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kidpilot-ai-stage-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function call(handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>, method: string, url: string, body?: unknown): Promise<{ status: number; json: any }> {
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

const fakeLlm = {
  listProviders: () => [{ id: 'prov', name: 'Prov' }],
  listModels: async () => [{ id: 'model-a', inputModalities: ['text', 'image'] }],
}
const defaultModel = { currentSelection: () => ({ provider: 'prov', model: 'model-a' }) }

function harness(options: { failReviewPlan?: boolean; calls?: string[] } = {}) {
  const storageDir = tempDir()
  const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
  const config = resolveKidPilotConfig({ storageDir })
  const state = new AiStateStore(storageDir)
  const models = new AiModelService({ state, getLlm: () => fakeLlm, getDefaultModel: () => defaultModel })
  const requests: AiRunnerRequest[] = []
  const runner = {
    progressToolName: EXAM_TYPESET_PROGRESS_TOOL,
    async start(request: AiRunnerRequest): Promise<AiAgentSession> {
      requests.push(request)
      options.calls?.push(request.featureId)
      if (request.featureId === 'material-parse') {
        const context = JSON.parse(readFileSync(join(request.runDir, 'context.json'), 'utf8')) as { title: string }
        writeFileSync(join(request.runDir, 'result.json'), JSON.stringify({
          title: context.title || '分数专项练习',
          kind: 'supplement',
          summary: '练习同分母分数加减法。',
          knowledgePoints: [{ name: '分数加减法' }],
          questions: [
            { id: 'q1', stem: '1/4 + 2/4 = ?', answer: '3/4', solution: '分母不变，分子相加。', knowledgePoints: [{ name: '分数加减法' }], required: true },
          ],
        }))
      } else if (request.featureId === 'review-plan') {
        if (options.failReviewPlan) throw new Error('forced plan failure')
        const context = JSON.parse(readFileSync(join(request.runDir, 'context.json'), 'utf8')) as { scheduleInput: any }
        const draft = buildRuleSchedule(context.scheduleInput)
        writeFileSync(join(request.runDir, 'result.json'), JSON.stringify({
          summary: '已把知识点均匀排到每天',
          phases: draft.phases,
          sprints: draft.sprints,
        }))
      } else {
        writeFileSync(join(request.runDir, 'result.json'), JSON.stringify({ summary: 'unexpected feature' }))
      }
      return {
        sessionId: `kp-${request.runId}`,
        done: Promise.resolve({ finalText: '完成' }),
        async dispose() {},
      }
    },
  }
  const runtime = new AiRuntime({ storageDir, store, config, state, features: AI_FEATURES, getRunner: () => runner, resolveModel: () => models.resolve() })
  cleanups.push(() => runtime.dispose())
  const handler = createKidPilotRouteHandler({ store, config, tools: {}, getLlm: () => fakeLlm as never, ai: { runtime, models } })
  return { handler, requests, storageDir }
}

async function waitFor<T>(fn: () => Promise<T>, predicate: (value: T) => boolean, attempts = 60): Promise<T> {
  let value = await fn()
  for (let i = 0; i < attempts && !predicate(value); i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 15))
    value = await fn()
  }
  return value
}

describe('AI stage review features', () => {
  it('parses a material through material-parse and generates a review plan through review-plan with real answers kept server-side', async () => {
    const calls: string[] = []
    const { handler, requests } = harness({ calls })
    const materialRes = await call(handler, 'POST', '/kidpilot/api/review/materials', {
      title: '分数专项练习', kind: 'supplement', subject: '数学', gradeTerm: '三年级上', text: '1/4 + 2/4 = ? 答案 3/4', parse: true,
    })
    expect(materialRes.status).toBe(201)
    expect(materialRes.json.data.aiStatus).toBe('running')
    const materialId = materialRes.json.data.material.id as string
    const material = await waitFor(
      async () => (await call(handler, 'GET', `/kidpilot/api/review/materials/${materialId}`)).json.data.material,
      (item) => item.parsed && item.parsed.status === 'parsed',
    )
    expect(material.parsed).toMatchObject({ status: 'parsed', version: 1 })
    expect(material.parsed.questions).toHaveLength(1)
    expect(material.parsed.questions[0].stem).toContain('1/4')
    expect(calls).toContain('material-parse')

    const planRes = await call(handler, 'POST', '/kidpilot/api/review/plans', {
      kind: 'custom', title: '分数专项', subject: '数学', gradeTerm: '三年级上',
      startDate: TODAY, endDate: addDaysKey(TODAY, 5), dailyMinutes: 10, dailyTasks: 3, materialIds: [materialId],
    })
    expect(planRes.status).toBe(201)
    expect(planRes.json.data.aiStatus).toBe('running')
    const planId = planRes.json.data.plan.id as string
    const plan = await waitFor(
      async () => (await call(handler, 'GET', `/kidpilot/api/review/plans/${planId}?role=parent`)).json.data.plan,
      (item) => item.status === 'active',
    )
    expect(plan.status).toBe('active')
    expect(plan.source).toBe('ai')
    expect(plan.sprints.length).toBeGreaterThan(0)
    const firstQuestion = plan.sprints.flatMap((sprint: any) => sprint.items).flatMap((item: any) => item.questions)[0]
    expect(firstQuestion).toMatchObject({ refKind: 'material', answer: '3/4', solution: '分母不变，分子相加。' })
    expect(calls).toContain('review-plan')
    // Prompt/context sent to the model must not contain answers or explanations.
    const planRequest = requests.find((request) => request.featureId === 'review-plan')!
    const taskMd = readFileSync(join(planRequest.runDir, 'task.md'), 'utf8')
    const contextJson = readFileSync(join(planRequest.runDir, 'context.json'), 'utf8')
    expect(taskMd).not.toContain('分母不变，分子相加')
    expect(contextJson).not.toContain('"answer":"3/4"')
    expect(contextJson).not.toContain('分母不变')
    // Student today payload never leaks answers; deterministic grading still works.
    const todayRes = await call(handler, 'GET', '/kidpilot/api/review/today?role=student')
    expect(JSON.stringify(todayRes.json.data)).not.toContain('"answer"')
    const todayItem = todayRes.json.data.items[0]
    const wrong = await call(handler, 'POST', `/kidpilot/api/review/items/${todayItem.id}/answer?role=student`, { questionIndex: 0, answer: '1/4' })
    expect(wrong.status).toBe(200)
    expect(wrong.json.data.result).toBe('wrong')
    expect(wrong.json.data.answer).toBe('3/4')
    expect(wrong.json.data.wrongCollected).toBe(true)
  })

  it('discards a stale material-parse result when a newer parse owns the material', async () => {
    const storageDir = tempDir()
    const store = new JsonHomeworkStore({ storageDir })
    const config = resolveKidPilotConfig({ storageDir })
    const now = new Date().toISOString()
    const baseParsed = {
      version: 0, text: '新解析文本', title: '材料', kind: 'supplement' as const, summary: null,
      knowledgePoints: [], questions: [], parseRunId: 'airun_newer_run', status: 'parsing' as const,
      parsedAt: null, error: null,
    }
    store.saveReviewMaterial({
      id: 'rm_stale', title: '材料', kind: 'supplement', subject: '数学', gradeTerm: '三年级上',
      text: '新解析文本', imageRefs: [], required: false, note: null,
      parsed: baseParsed, createdAt: now, updatedAt: now,
    })
    const feature = AI_FEATURES['material-parse']!
    const outcome = await feature.applyResult!({
      runId: 'airun_older_run',
      featureId: 'material-parse',
      input: { materialId: 'rm_stale', text: '旧解析文本' },
      result: {
        materialParse: {
          title: '旧结果', kind: 'supplement', summary: null,
          knowledgePoints: [{ name: '旧知识点' }], questions: [],
        },
      },
      artifacts: [],
      deps: { store, config },
    })
    expect(outcome?.warning || '').toContain('旧解析结果已丢弃')
    const material = store.getReviewMaterial('rm_stale')!
    expect(material.parsed?.parseRunId).toBe('airun_newer_run')
    expect(material.parsed?.status).toBe('parsing')
    expect(material.parsed?.title).toBe('材料')
  })

  it('falls back to the rule schedule when the review-plan AI run fails', async () => {
    const { handler } = harness({ failReviewPlan: true })
    const progress = await call(handler, 'POST', '/kidpilot/api/review/progress', {
      subject: '数学', gradeTerm: '三年级上',
      dates: { start: addDaysKey(TODAY, -10), midterm: addDaysKey(TODAY, 20), end: addDaysKey(TODAY, 50) },
      units: [{ chapterId: 'u1', title: '分数的意义', order: 0, stage: 1, topics: [{ id: '@author/project:frac', name: '分数的意义', questionCount: 2 }] }],
    })
    expect(progress.status).toBe(201)
    const result = await call(handler, 'POST', '/kidpilot/api/review/plans', {
      kind: 'custom', title: '分数专项', subject: '数学', gradeTerm: '三年级上',
      startDate: TODAY, endDate: addDaysKey(TODAY, 4), dailyMinutes: 10, dailyTasks: 2,
      range: { unitIds: ['u1'] },
    })
    expect(result.status).toBe(201)
    const planId = result.json.data.plan.id as string
    const plan = await waitFor(
      async () => (await call(handler, 'GET', `/kidpilot/api/review/plans/${planId}`)).json.data.plan,
      (item) => item.status === 'active',
    )
    expect(plan.status).toBe('active')
    expect(plan.source).toBe('rule')
    expect(plan.aiStatus).toBe('failed')
  })

  it('passes mistake candidates to the review-plan AI as IDs only and serves details through the scoped tool', async () => {
    const { handler, requests } = harness()
    const topicId = '@author/project:mistake_topic'
    const mistakeIds: string[] = []
    for (let index = 0; index < 6; index += 1) {
      const res = await call(handler, 'POST', '/kidpilot/api/mistakes', {
        stem: `PRIVATE_STEM_${index} 计算 12 - ${index} = ?`,
        answer: `PRIVATE_ANSWER_${index}`,
        wrongAnswer: `PRIVATE_WRONG_${index}`,
        subject: '数学',
        gradeTerm: '三年级上',
        canonicalTopicIds: [topicId],
      })
      expect(res.status).toBe(201)
      mistakeIds.push(res.json.data.mistakeId as string)
    }
    const progress = await call(handler, 'POST', '/kidpilot/api/review/progress', {
      subject: '数学', gradeTerm: '三年级上',
      dates: { start: TODAY, midterm: null, end: addDaysKey(TODAY, 20) },
      units: [{ chapterId: 'u1', title: '减法', order: 0, topics: [{ id: topicId, name: '减法' }] }],
    })
    expect(progress.status).toBe(201)
    const created = await call(handler, 'POST', '/kidpilot/api/review/plans', {
      progressId: progress.json.data.progress.id,
      kind: 'custom', title: '错题候选计划', startDate: TODAY, endDate: addDaysKey(TODAY, 5),
      dailyMinutes: 10, dailyTasks: 2, range: { unitIds: ['u1'] },
    })
    expect(created.status).toBe(201)
    const planId = created.json.data.plan.id as string
    const plan = await waitFor(
      async () => (await call(handler, 'GET', `/kidpilot/api/review/plans/${planId}?role=parent`)).json.data.plan,
      (item) => item.status === 'active',
    )
    expect(plan.status).toBe('active')
    expect(plan.source).toBe('ai')
    expect(plan.context.mistakes).toHaveLength(6)

    const request = requests.find((entry) => entry.featureId === 'review-plan')!
    const taskMd = readFileSync(join(request.runDir, 'task.md'), 'utf8')
    expect(taskMd).toContain('kidpilot_read_plan_mistakes')
    for (const id of mistakeIds) expect(taskMd).toContain(id)
    for (const secret of ['PRIVATE_STEM_', 'PRIVATE_ANSWER_', 'PRIVATE_WRONG_']) {
      expect(taskMd).not.toContain(secret)
    }
    const contextJson = JSON.parse(readFileSync(join(request.runDir, 'context.json'), 'utf8')) as { mistakeCandidates: Array<Record<string, unknown>> }
    expect(contextJson.mistakeCandidates).toHaveLength(6)
    for (const candidate of contextJson.mistakeCandidates) {
      expect(candidate).toHaveProperty('practiceCount')
      expect(candidate).toHaveProperty('masteryState')
      expect(candidate).not.toHaveProperty('answer')
      expect(candidate).not.toHaveProperty('solution')
      expect(candidate).not.toHaveProperty('wrongAnswer')
      expect(candidate).not.toHaveProperty('originalImageRef')
    }

    const toolMap = new Map<string, { execute: (args: Record<string, unknown>) => Promise<unknown> }>()
    const names = registerKidPilotAgentTools(
      { tools: { register(tool: unknown) {
        const typed = tool as { name: string; execute: (args: Record<string, unknown>) => Promise<unknown> }
        toolMap.set(typed.name, typed)
        return () => {}
      } } },
      {
        runId: request.runId, featureId: 'review-plan',
        workspaceDir: request.workspaceDir, runDir: request.runDir, artifactsDir: request.artifactsDir,
        uploadsDir: join(request.runDir, 'uploads'), skillDir: null,
        getService: () => undefined, emit: () => {},
      },
    )
    expect(names).toContain('kidpilot_read_plan_mistakes')
    expect(names).not.toContain('kidpilot_search_curriculum')
    const tool = toolMap.get('kidpilot_read_plan_mistakes')!
    const raw = String(await tool.execute({ ids: [mistakeIds[0], 'mis_out_of_scope', mistakeIds[0], mistakeIds[5]] }))
    const payload = JSON.parse(raw) as { requested: number; returned: number; items: Array<Record<string, unknown>> }
    expect(payload.requested).toBe(3)
    expect(payload.returned).toBe(2)
    expect(payload.items[0]).toMatchObject({ id: mistakeIds[0], stem: 'PRIVATE_STEM_0 计算 12 - 0 = ?', practiceCount: 0 })
    expect(payload.items[0]).not.toHaveProperty('answer')
    expect(payload.items[0]).not.toHaveProperty('wrongAnswer')
    expect(payload.items[1]).toEqual({ id: 'mis_out_of_scope', status: 'not_in_scope' })
    expect(payload.items[2]).toMatchObject({ id: mistakeIds[5] })

    const hydrated = plan.sprints.flatMap((sprint: { items: Array<{ questions: Array<Record<string, unknown>> }> }) => sprint.items)
      .flatMap((item) => item.questions)
      .find((question) => question.refKind === 'mistake')
    expect(hydrated).toBeTruthy()
    expect(hydrated).toHaveProperty('stem')
    expect(hydrated).toHaveProperty('answer')
    const studentPlan = await call(handler, 'GET', `/kidpilot/api/review/plans/${planId}?role=student`)
    expect(JSON.stringify(studentPlan.json.data.plan)).not.toContain('PRIVATE_ANSWER_')
  })
})
