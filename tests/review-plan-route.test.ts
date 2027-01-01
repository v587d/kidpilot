import { mkdtempSync, rmSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import * as plugin from '../apps/dsh-plugin/src/index.js'
import { addDaysKey, localDateKey } from '../apps/dsh-plugin/src/review-plan.js'

interface CapturedRoute {
  path: string
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
}

const cleanups: Array<() => Promise<void> | void> = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kidpilot-stage-review-route-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function invoke(
  handler: CapturedRoute['handler'],
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; json: any; text: string }> {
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
    let contentType = ''
    let data: Buffer = Buffer.alloc(0)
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
        resolvePromise({ status, json, text })
      },
    }
    Promise.resolve(handler(req as unknown as IncomingMessage, res as unknown as ServerResponse)).catch(reject)
  })
}

async function setup() {
  const ctx = new Context()
  const routes: CapturedRoute[] = []
  const tools = new Map<string, unknown>()
  ctx.provide('tools', {
    register(tool: { name: string }) { tools.set(tool.name, tool); return () => { tools.delete(tool.name) } },
    get(name: string) { return tools.get(name) },
  } as never)
  ctx.provide('webServer', { register(route: CapturedRoute) { routes.push(route); return () => {} } } as never)
  cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin(plugin, { storageDir: makeTempDir() })
  return { handler: routes[0]!.handler, tools }
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const TODAY = localDateKey(new Date())

async function createParsedMaterial(handler: CapturedRoute['handler'], questions: unknown[], title = '分数专项练习') {
  const created = await invoke(handler, 'POST', '/kidpilot/api/review/materials', {
    title, kind: 'supplement', subject: '数学', gradeTerm: '三年级上', text: '分数练习文本', parse: false,
  })
  expect(created.status).toBe(201)
  const id = created.json.data.material.id as string
  const patched = await invoke(handler, 'PATCH', `/kidpilot/api/review/materials/${id}`, {
    text: '分数练习文本（已核对）',
    summary: '练习分数的意义与加减法。',
    knowledgePoints: [{ name: '分数加减法' }, { name: '分数的意义' }],
    questions,
  })
  expect(patched.status).toBe(200)
  expect(patched.json.data.material.parsed.status).toBe('parsed')
  expect(patched.json.data.material.parsed.version).toBe(1)
  return { material: patched.json.data.material, id }
}

describe('stage review routes (学习阶段复习计划)', () => {
  it('creates term progress, rule-scheduled plan, today session, answer feedback, wrong-mistake collection and badge', async () => {
    const { handler } = await setup()
    const before = await invoke(handler, 'GET', '/kidpilot/api/review/today?role=student')
    expect(before.status).toBe(200)
    expect(before.json.data.items).toEqual([])
    expect(before.json.data.activePlanCount).toBe(0)
    expect(before.json.data.progressCount).toBe(0)
    expect(before.json.data).not.toHaveProperty('dueCount')

    // Progress with stages and unit range.
    const progressRes = await invoke(handler, 'POST', '/kidpilot/api/review/progress', {
      subject: '数学', gradeTerm: '三年级上',
      dates: { start: addDaysKey(TODAY, -30), midterm: addDaysKey(TODAY, 10), end: addDaysKey(TODAY, 60) },
      units: [
        { chapterId: 'u1', title: '分数的初步认识', order: 0, pageCount: 8, stage: 1, topics: [{ id: '@author/project:frac_meaning', name: '分数的意义' }] },
        { chapterId: 'u2', title: '分数的加减法', order: 1, pageCount: 10, stage: 2, topics: [{ id: '@author/project:frac_add', name: '分数加减法' }] },
      ],
    })
    expect(progressRes.status).toBe(201)
    expect(progressRes.json.data.progress.status).toBe('active')
    expect(progressRes.json.data.stages).toHaveLength(2)
    expect(progressRes.json.data.stages[0].status).toBe('active')
    const invalidProgress = await invoke(handler, 'POST', '/kidpilot/api/review/progress', {
      subject: '数学', gradeTerm: '三年级下', dates: { start: addDaysKey(TODAY, -1), midterm: addDaysKey(TODAY, 5), end: addDaysKey(TODAY, 2) }, units: [],
    })
    expect(invalidProgress.status).toBe(400)

    // Parsed material with two required questions mapped to two topics.
    const { material } = await createParsedMaterial(handler, [
      { id: 'q1', stem: '1/4 + 2/4 = ?', answer: '3/4', solution: '分母不变，分子相加。', knowledgePoints: [{ name: '分数加减法' }], required: true },
      { id: 'q2', stem: '把一个蛋糕平均分成 4 份，每份是它的几分之几？', answer: '1/4', knowledgePoints: [{ name: '分数的意义' }], required: true },
    ])

    // Custom plan from material without AI runtime => immediate rule fallback, active.
    const created = await invoke(handler, 'POST', '/kidpilot/api/review/plans', {
      kind: 'custom', title: '分数专项', subject: '数学', gradeTerm: '三年级上',
      startDate: TODAY, endDate: addDaysKey(TODAY, 6), dailyMinutes: 10, dailyTasks: 3, materialIds: [material.id],
    })
    expect(created.status).toBe(201)
    const plan = created.json.data.plan
    expect(plan).toMatchObject({ title: '分数专项', kind: 'custom', status: 'active', source: 'rule', dailyMinutes: 10, dailyTasks: 3 })
    expect(created.json.data.aiStatus).not.toBe('running')
    expect(plan.sprints.length).toBeGreaterThan(0)
    const firstDay = plan.sprints.find((sprint: any) => sprint.date === TODAY)
    expect(firstDay).toBeTruthy()
    expect(firstDay.items.length).toBeGreaterThanOrEqual(1)
    expect(firstDay.items.flatMap((item: any) => item.questions).filter((q: any) => q.refKind === 'material')).toHaveLength(2)
    // Plan detail parent hides nothing; student view strips answers.
    const studentPlan = await invoke(handler, 'GET', `/kidpilot/api/review/plans/${plan.id}?role=student`)
    expect(studentPlan.status).toBe(200)
    expect(JSON.stringify(studentPlan.json.data.plan)).not.toContain('"answer":"3/4"')
    expect(studentPlan.json.data.plan.coverage).toBeUndefined()
    const parentPlan = await invoke(handler, 'GET', `/kidpilot/api/review/plans/${plan.id}?role=parent`)
    expect(parentPlan.json.data.plan.coverage).toHaveLength(2)
    expect(parentPlan.json.data.plan.context.materials[0].version).toBe(1)

    // Today: badge = pending focus/core, student payload never contains answers.
    const today = await invoke(handler, 'GET', '/kidpilot/api/review/today?role=student')
    expect(today.status).toBe(200)
    const items = today.json.data.items as any[]
    expect(items).toHaveLength(2)
    expect(today.json.data.badgeCount).toBe(2)
    expect(JSON.stringify(today.json.data)).not.toContain('"answer":"3/4"')
    expect(JSON.stringify(today.json.data)).not.toContain('"solution"')
    const parentToday = await invoke(handler, 'GET', '/kidpilot/api/review/today?role=parent')
    expect(parentToday.status).toBe(200)
    expect(JSON.stringify(parentToday.json.data)).toContain('"answer":"3/4"')
    const overview = await invoke(handler, 'GET', '/kidpilot/api/overview')
    expect(overview.json.data.reviewBadgeCount).toBe(2)
    expect(overview.json.data).not.toHaveProperty('dueCount')

    // Wrong answer: deterministic verdict, auto-collected mistake, idempotent retry.
    const target = items.find((item: any) => item.questions[0].knowledgePointIds.includes('custom:分数加减法')) ?? items[0]
    const wrong = await invoke(handler, 'POST', `/kidpilot/api/review/items/${target.id}/answer?role=student`, { questionIndex: 0, answer: '1/4' })
    expect(wrong.status).toBe(200)
    expect(wrong.json.data.result).toBe('wrong')
    expect(wrong.json.data.gradedBy).toBe('deterministic')
    expect(wrong.json.data.wrongCollected).toBe(true)
    expect(wrong.json.data.mistakeId).toBeTruthy()
    expect(wrong.json.data.planItem.state).toBe('done')
    expect(wrong.json.data.answer).toBe('3/4')
    const retry = await invoke(handler, 'POST', `/kidpilot/api/review/items/${target.id}/answer?role=student`, { questionIndex: 0, answer: '3/4' })
    expect(retry.status).toBe(200)
    expect(retry.json.data.idempotent).toBe(true)
    expect(retry.json.data.result).toBe('wrong')
    const activityAfterAnswer = await invoke(handler, 'GET', '/kidpilot/api/review/activity?weeks=2')
    expect(activityAfterAnswer.status).toBe(200)
    expect(activityAfterAnswer.json.data.days).toHaveLength(14)
    expect(activityAfterAnswer.json.data.kindTotals.answer).toBe(1)
    const mistakes = await invoke(handler, 'GET', '/kidpilot/api/mistakes')
    expect(mistakes.json.data.items.some((item: any) => item.id === wrong.json.data.mistakeId && item.source === '阶段复习')).toBe(true)
    const backup1 = await invoke(handler, 'GET', '/kidpilot/api/backup/export')
    expect(backup1.json.data.reviewAttempts).toHaveLength(1)
    expect(backup1.json.data.reviewAttempts[0].planItemId).toBe(target.id)

    // Second task: skip writes no evidence and removes it from badge.
    const other = items.find((item: any) => item.id !== target.id)
    const skipped = await invoke(handler, 'POST', `/kidpilot/api/review/items/${other.id}/skip?role=student`, {})
    expect(skipped.status).toBe(200)
    expect(skipped.json.data.item.state).toBe('skipped')
    const backup2 = await invoke(handler, 'GET', '/kidpilot/api/backup/export')
    expect(backup2.json.data.reviewAttempts).toHaveLength(1)
    const todayAfter = await invoke(handler, 'GET', '/kidpilot/api/review/today?role=student')
    expect(todayAfter.json.data.badgeCount).toBe(0)
    const overviewAfter = await invoke(handler, 'GET', '/kidpilot/api/overview')
    expect(overviewAfter.json.data.reviewBadgeCount).toBe(0)

    // Repeated skip is rejected.
    const skipAgain = await invoke(handler, 'POST', `/kidpilot/api/review/items/${other.id}/skip?role=student`, {})
    expect(skipAgain.status).toBe(400)
  })

  it('records review execution activity for logins and task starts with daily dedupe', async () => {
    const { handler } = await setup()
    const login = await invoke(handler, 'POST', '/kidpilot/api/review/activity?role=student', { kind: 'login' })
    expect(login.status).toBe(201)
    expect(login.json.data.recorded).toBe(true)
    expect(login.json.data.activity).toMatchObject({ kind: 'login', date: TODAY, role: 'student' })
    const loginAgain = await invoke(handler, 'POST', '/kidpilot/api/review/activity?role=parent', { kind: 'login' })
    expect(loginAgain.status).toBe(200)
    expect(loginAgain.json.data.recorded).toBe(false)

    const badKind = await invoke(handler, 'POST', '/kidpilot/api/review/activity', { kind: 'answer' })
    expect(badKind.status).toBe(400)
    const badStart = await invoke(handler, 'POST', '/kidpilot/api/review/activity', { kind: 'task_start' })
    expect(badStart.status).toBe(400)

    const start = await invoke(handler, 'POST', '/kidpilot/api/review/activity?role=student', { kind: 'task_start', planId: 'rp_1', planItemId: 'pi_1' })
    expect(start.status).toBe(201)
    expect(start.json.data.activity).toMatchObject({ kind: 'task_start', planId: 'rp_1', planItemId: 'pi_1' })
    const startAgain = await invoke(handler, 'POST', '/kidpilot/api/review/activity', { kind: 'task_start', planId: 'rp_1', planItemId: 'pi_1' })
    expect(startAgain.status).toBe(200)
    expect(startAgain.json.data.recorded).toBe(false)
    const startOther = await invoke(handler, 'POST', '/kidpilot/api/review/activity', { kind: 'task_start', planItemId: 'pi_2' })
    expect(startOther.json.data.recorded).toBe(true)

    const heatmap = await invoke(handler, 'GET', '/kidpilot/api/review/activity?weeks=2')
    expect(heatmap.status).toBe(200)
    expect(heatmap.json.data.weeks).toBe(2)
    expect(heatmap.json.data.days).toHaveLength(14)
    expect(heatmap.json.data.todayCount).toBe(3)
    expect(heatmap.json.data.kindTotals).toEqual({ login: 1, task_start: 2, answer: 0, print: 0 })
    expect(heatmap.json.data.currentStreak).toBe(1)
  })

  it('protects today from edits/replan/sync, enforces replan limits, and keeps material context snapshots immutable until sync', async () => {
    const { handler } = await setup()
    const { material, id: materialId } = await createParsedMaterial(handler, [
      { id: 'q1', stem: '1/5 + 1/5 = ?', answer: '2/5', knowledgePoints: [{ name: '分数加减法' }], required: true },
      { id: 'q2', stem: '3/7 - 1/7 = ?', answer: '2/7', knowledgePoints: [{ name: '分数加减法' }], required: false },
      { id: 'q3', stem: '4/9 + 2/9 = ?', answer: '6/9', knowledgePoints: [{ name: '分数加减法' }], required: false },
      { id: 'q4', stem: '5/8 - 2/8 = ?', answer: '3/8', knowledgePoints: [{ name: '分数加减法' }], required: false },
      { id: 'q5', stem: '6/11 - 2/11 = ?', answer: '4/11', knowledgePoints: [{ name: '分数加减法' }], required: false },
      { id: 'q6', stem: '7/12 + 3/12 = ?', answer: '10/12', knowledgePoints: [{ name: '分数加减法' }], required: false },
    ], '分数加减法专项')
    const created = await invoke(handler, 'POST', '/kidpilot/api/review/plans', {
      kind: 'custom', subject: '数学', gradeTerm: '三年级上',
      startDate: TODAY, endDate: addDaysKey(TODAY, 9), dailyMinutes: 10, dailyTasks: 2, materialIds: [materialId],
    })
    expect(created.status).toBe(201)
    const plan = created.json.data.plan
    const firstDayItems = plan.sprints.find((sprint: any) => sprint.date === TODAY).items
    expect(firstDayItems.length).toBeGreaterThan(0)

    // Alternate swaps to a backup material question without writing evidence.
    const alternate = await invoke(handler, 'POST', `/kidpilot/api/review/items/${firstDayItems[0].id}/alternate?role=student`, {})
    expect(alternate.status).toBe(200)
    expect(alternate.json.data.swapped).toBe(true)
    expect(alternate.json.data.item.questions[0].materialQuestionId).not.toBe(firstDayItems[0].questions[0].materialQuestionId)
    const todayBeforeEdit = await invoke(handler, 'GET', '/kidpilot/api/review/today?role=parent')
    const todaySnapshot = JSON.stringify(todayBeforeEdit.json.data.items.map((item: any) => ({ id: item.id, questions: item.questions, state: item.state })))

    // Edit title/budget/end date: today's sprint is unchanged.
    const edited = await invoke(handler, 'PATCH', `/kidpilot/api/review/plans/${plan.id}`, {
      title: '分数加减法专项（改）', dailyMinutes: 12, dailyTasks: 2, endDate: addDaysKey(TODAY, 12),
    })
    expect(edited.status).toBe(200)
    expect(edited.json.data.plan.title).toBe('分数加减法专项（改）')
    expect(edited.json.data.plan.dailyMinutes).toBe(12)
    const todayAfterEdit = await invoke(handler, 'GET', '/kidpilot/api/review/today?role=parent')
    expect(JSON.stringify(todayAfterEdit.json.data.items.map((item: any) => ({ id: item.id, questions: item.questions, state: item.state })))).toBe(todaySnapshot)

    // Modifying library material does not change the plan snapshot until sync-context.
    const patchedMaterial = await invoke(handler, 'PATCH', `/kidpilot/api/review/materials/${materialId}`, {
      text: '更新后的材料文本',
      questions: [
        { id: 'q1', stem: '1/5 + 1/5 = ?', answer: '2/5', knowledgePoints: [{ name: '分数加减法' }], required: true },
        { id: 'q9', stem: '新题：1/6 + 1/6 = ?', answer: '1/3', knowledgePoints: [{ name: '分数加减法' }], required: false },
      ],
    })
    expect(patchedMaterial.json.data.material.parsed.version).toBe(2)
    const planBeforeSync = await invoke(handler, 'GET', `/kidpilot/api/review/plans/${plan.id}`)
    expect(planBeforeSync.json.data.plan.context.materials[0].version).toBe(1)
    expect(planBeforeSync.json.data.plan.context.materials[0].questions.some((q: any) => q.materialQuestionId === 'q9')).toBe(false)
    const synced = await invoke(handler, 'POST', `/kidpilot/api/review/plans/${plan.id}/sync-context`, {})
    expect(synced.status).toBe(200)
    expect(synced.json.data.plan.context.materials[0].version).toBe(2)
    expect(synced.json.data.plan.context.materials[0].questions.some((q: any) => q.materialQuestionId === 'q9')).toBe(true)
    const todayAfterSync = await invoke(handler, 'GET', '/kidpilot/api/review/today?role=parent')
    expect(JSON.stringify(todayAfterSync.json.data.items.map((item: any) => ({ id: item.id, questions: item.questions, state: item.state })))).toBe(todaySnapshot)

    // Manual replan: affects only tomorrow onward, max 3 per day.
    let replan
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      replan = await invoke(handler, 'POST', `/kidpilot/api/review/plans/${plan.id}/replan`, {})
      expect(replan.status).toBe(200)
      expect(replan.json.data.plan.replansToday).toBe(attempt)
      expect(replan.json.data.plan.source).toBe('rule')
      const todayNow = await invoke(handler, 'GET', '/kidpilot/api/review/today?role=parent')
      expect(JSON.stringify(todayNow.json.data.items.map((item: any) => ({ id: item.id, questions: item.questions, state: item.state })))).toBe(todaySnapshot)
    }
    const fourth = await invoke(handler, 'POST', `/kidpilot/api/review/plans/${plan.id}/replan`, {})
    expect(fourth.status).toBe(400)

    // Pause excludes today's tasks; resume restores them.
    const paused = await invoke(handler, 'POST', `/kidpilot/api/review/plans/${plan.id}/pause`, {})
    expect(paused.status).toBe(200)
    expect((await invoke(handler, 'GET', '/kidpilot/api/review/today?role=parent')).json.data.items).toHaveLength(0)
    await invoke(handler, 'POST', `/kidpilot/api/review/plans/${plan.id}/resume`, {})
    expect((await invoke(handler, 'GET', '/kidpilot/api/review/today?role=parent')).json.data.items.length).toBeGreaterThan(0)

    // Archive then delete keeps materials.
    await invoke(handler, 'POST', `/kidpilot/api/review/plans/${plan.id}/archive`, {})
    expect((await invoke(handler, 'GET', `/kidpilot/api/review/plans/${plan.id}`)).json.data.plan.status).toBe('archived')
    const archivedEdit = await invoke(handler, 'PATCH', `/kidpilot/api/review/plans/${plan.id}`, { title: 'nope' })
    expect(archivedEdit.status).toBe(400)
    const deleted = await invoke(handler, 'DELETE', `/kidpilot/api/review/plans/${plan.id}`)
    expect(deleted.status).toBe(200)
    expect((await invoke(handler, 'GET', `/kidpilot/api/review/materials/${materialId}`)).status).toBe(200)
  })

  it('caps plans at 60 days and fills every non-skipped day even with one topic and one question', async () => {
    const { handler } = await setup()
    const { material } = await createParsedMaterial(handler, [
      { id: 'word1', stem: 'apple 的中文意思是什么？', answer: '苹果', knowledgePoints: [{ name: '基础单词 apple' }], required: false },
    ], '单词复习')
    const tooLong = await invoke(handler, 'POST', '/kidpilot/api/review/plans', {
      kind: 'custom', title: '太长', subject: '英语', gradeTerm: '三年级上',
      startDate: TODAY, endDate: addDaysKey(TODAY, 60), dailyMinutes: 5, dailyTasks: 1, materialIds: [material.id],
    })
    expect(tooLong.status).toBe(400)

    const created = await invoke(handler, 'POST', '/kidpilot/api/review/plans', {
      kind: 'custom', title: '两个月记一个单词', subject: '英语', gradeTerm: '三年级上',
      startDate: TODAY, endDate: addDaysKey(TODAY, 59), dailyMinutes: 5, dailyTasks: 1,
      skipWeekdays: [0], materialIds: [material.id],
    })
    expect(created.status).toBe(201)
    const plan = created.json.data.plan
    const sprintDates = plan.sprints.map((sprint: any) => sprint.date)
    const expectedDates: string[] = []
    for (let offset = 0; offset < 60; offset += 1) {
      const date = addDaysKey(TODAY, offset)
      if (new Date(`${date}T00:00:00Z`).getUTCDay() !== 0) expectedDates.push(date)
    }
    expect(sprintDates).toEqual(expectedDates)
    for (const sprint of plan.sprints) {
      expect(sprint.items.length).toBeGreaterThanOrEqual(1)
      expect(sprint.items[0].questions).toHaveLength(1)
      expect(sprint.items[0].questions[0].stem).toContain('apple')
    }
    const tooLongPatch = await invoke(handler, 'PATCH', `/kidpilot/api/review/plans/${plan.id}`, {
      endDate: addDaysKey(TODAY, 61),
    })
    expect(tooLongPatch.status).toBe(400)

    // Extending an existing plan within the 60-day cap reflows and keeps every day filled.
    const extended = await invoke(handler, 'PATCH', `/kidpilot/api/review/plans/${plan.id}`, {
      endDate: addDaysKey(TODAY, 59),
      title: '标题也能改',
    })
    expect(extended.status).toBe(200)
    const reedited = await invoke(handler, 'PATCH', `/kidpilot/api/review/plans/${plan.id}`, {
      dailyTasks: 2,
    })
    expect(reedited.status).toBe(200)
    const dates = reedited.json.data.plan.sprints.map((sprint: any) => sprint.date)
    expect(dates).toEqual(expectedDates)

    // Daily rhythm allows up to 100 tasks and 120 minutes.
    expect((await invoke(handler, 'PATCH', `/kidpilot/api/review/plans/${plan.id}`, { dailyTasks: 101 })).status).toBe(400)
    expect((await invoke(handler, 'PATCH', `/kidpilot/api/review/plans/${plan.id}`, { dailyMinutes: 121 })).status).toBe(400)
    const maxed = await invoke(handler, 'PATCH', `/kidpilot/api/review/plans/${plan.id}`, { dailyTasks: 100, dailyMinutes: 120 })
    expect(maxed.status).toBe(200)
    expect(maxed.json.data.plan.dailyTasks).toBe(100)
    expect(maxed.json.data.plan.dailyMinutes).toBe(120)
    const prefsMax = await invoke(handler, 'PUT', '/kidpilot/api/preferences', { reviewPlanSize: 100, reviewPlanMinutes: 120 })
    expect(prefsMax.status).toBe(200)
    expect(prefsMax.json.data).toMatchObject({ reviewPlanSize: 100, reviewPlanMinutes: 120 })
    expect((await invoke(handler, 'PUT', '/kidpilot/api/preferences', { reviewPlanSize: 101 })).status).toBe(400)
    expect((await invoke(handler, 'PUT', '/kidpilot/api/preferences', { reviewPlanMinutes: 121 })).status).toBe(400)
  })

  it('starts editable rule-replan future days when the end date is shortened', async () => {
    const { handler } = await setup()
    const { material } = await createParsedMaterial(handler, [
      { id: 'q1', stem: '一加一等于几？', answer: '2', knowledgePoints: [{ name: '加法' }], required: false },
    ])
    const created = await invoke(handler, 'POST', '/kidpilot/api/review/plans', {
      kind: 'custom', title: '缩短测试', subject: '数学', gradeTerm: '三年级上',
      startDate: TODAY, endDate: addDaysKey(TODAY, 9), dailyMinutes: 5, dailyTasks: 1, materialIds: [material.id],
    })
    expect(created.status).toBe(201)
    const plan = created.json.data.plan
    const shortened = await invoke(handler, 'PATCH', `/kidpilot/api/review/plans/${plan.id}`, {
      endDate: addDaysKey(TODAY, 2),
    })
    expect(shortened.status).toBe(200)
    const maxDate = shortened.json.data.plan.sprints.map((sprint: any) => sprint.date).sort().pop()
    expect(maxDate).toBe(addDaysKey(TODAY, 2))
    expect(shortened.json.data.plan.sprints.every((sprint: any) => sprint.items.length > 0)).toBe(true)
  })

  it('allows unit-based midterm plans without a midterm date', async () => {
    const { handler } = await setup()
    const progress = await invoke(handler, 'POST', '/kidpilot/api/review/progress', {
      subject: '数学', gradeTerm: '三年级上',
      dates: { start: TODAY, midterm: null, end: addDaysKey(TODAY, 30) },
      units: [
        { chapterId: 'u1', title: '单元一', order: 0, topics: [{ id: '@author/project:t1', name: '知识点一' }] },
        { chapterId: 'u2', title: '单元二', order: 1, topics: [{ id: '@author/project:t2', name: '知识点二' }] },
      ],
    })
    expect(progress.status).toBe(201)
    expect(progress.json.data.progress.dates.midterm).toBeNull()
    const created = await invoke(handler, 'POST', '/kidpilot/api/review/plans', {
      progressId: progress.json.data.progress.id,
      kind: 'midterm', title: '期中复习', startDate: TODAY, endDate: addDaysKey(TODAY, 20),
      dailyMinutes: 10, dailyTasks: 3, skipWeekdays: [0], range: { unitIds: ['u1'] },
    })
    expect(created.status).toBe(201)
    expect(created.json.data.plan.kind).toBe('midterm')
    const topicIds = created.json.data.plan.context.topics.map((topic: { id: string }) => topic.id)
    expect(topicIds).toContain('@author/project:t1')
    expect(topicIds).not.toContain('@author/project:t2')
  })

  it('returns a nextSprint preview when a generated plan has no tasks today', async () => {
    const { handler } = await setup()
    const { material } = await createParsedMaterial(handler, [
      { id: 'q1', stem: '3 + 4 = ?', answer: '7', knowledgePoints: [{ name: '加法' }], required: false },
    ], '明日练习')
    const created = await invoke(handler, 'POST', '/kidpilot/api/review/plans', {
      kind: 'custom', title: '明天开始的计划', subject: '数学', gradeTerm: '三年级上',
      startDate: addDaysKey(TODAY, 1), endDate: addDaysKey(TODAY, 3), dailyMinutes: 10, dailyTasks: 2,
      materialIds: [material.id],
    })
    expect(created.status).toBe(201)
    const today = await invoke(handler, 'GET', '/kidpilot/api/review/today?role=parent')
    expect(today.status).toBe(200)
    expect(today.json.data.items).toEqual([])
    expect(today.json.data.activePlanCount).toBe(1)
    const next = today.json.data.nextSprint
    expect(next).toMatchObject({ date: addDaysKey(TODAY, 1), daysUntil: 1, planCount: 1 })
    expect(next.itemCount).toBeGreaterThan(0)
    expect(next.items.length).toBeGreaterThan(0)
    expect(next.items[0]).toMatchObject({ subject: '数学', planTitle: '明天开始的计划', topicName: '加法' })
    expect(next.totalMinutes).toBeGreaterThan(0)
    expect(JSON.stringify(next)).not.toContain('"answer"')
  })

  it('rejects old review routes/prefs, migrates legacy backups, and supports parent topic overrides', async () => {
    const { handler } = await setup()
    expect((await invoke(handler, 'GET', '/kidpilot/api/review/plan')).status).toBe(404)
    expect((await invoke(handler, 'POST', '/kidpilot/api/review/plan/replan', {})).status).toBe(404)
    const prefs = await invoke(handler, 'PUT', '/kidpilot/api/preferences', { reviewPlanSize: 2, reviewPlanMinutes: 15, reviewAutonomy: 'together', reviewScheduler: 'fixed' })
    expect(prefs.status).toBe(200)
    expect(prefs.json.data).toMatchObject({ reviewPlanSize: 2, reviewPlanMinutes: 15, reviewAutonomy: 'together' })
    expect(prefs.json.data).not.toHaveProperty('reviewScheduler')
    const savedPrefs = await invoke(handler, 'GET', '/kidpilot/api/preferences')
    expect(savedPrefs.json.data.reviewPausedSubjects).toEqual([])

    // Legacy backup with old reviewPlan snapshot + reviewScheduler imports without error and ignores old plan.
    const legacy = {
      schemaVersion: 2, exportedAt: new Date().toISOString(),
      notebooks: [{ id: 'nb_default_math', name: '数学', stage: '上海五四制', subject: 'math', createdAt: '2026-01-01T00:00:00.000Z' }],
      mistakes: [], practices: [], exams: [], sessions: [],
      preferences: {
        confirmBeforeImport: true, dedupThreshold: 0.9, masteryThreshold: 50, enableSvgAnimation: false,
        enableGeoGebra: false, paperTierLabels: ['基础'], reviewPlanSize: 3, reviewPlanMinutes: 10,
        reviewAutonomy: 'auto', reviewScheduler: 'fixed',
      },
      reviewPlan: { date: '2026-12-22', source: 'rule', generatedAt: '2026-12-22T00:00:00.000Z', replanCount: 0, aiRunId: null, items: [], replannedAt: null },
    }
    const imported = await invoke(handler, 'POST', '/kidpilot/api/backup/import', legacy)
    expect(imported.status).toBe(200)
    expect(imported.json.data.imported).toBe(true)
    const exported = await invoke(handler, 'GET', '/kidpilot/api/backup/export')
    expect(exported.json.data).not.toHaveProperty('reviewPlan')
    expect(exported.json.data.reviewPlans).toEqual([])
    expect(exported.json.data.termProgresses).toEqual([])
    expect(exported.json.data.reviewMaterials).toEqual([])
    expect(exported.json.data.reviewAttempts).toEqual([])
    expect(exported.json.data.reviewActivities).toEqual([])
    expect(exported.json.data.topicOverrides).toEqual([])

    // Topic override marks mastered and can roll back on later evidence / be removed.
    const override = await invoke(handler, 'POST', `/kidpilot/api/review/topics/${encodeURIComponent('@author/project:t1')}/override`, { mastered: true, topicName: '分数的意义' })
    expect(override.status).toBe(200)
    expect(override.json.data.state).toBe('mastered')
    const backup = await invoke(handler, 'GET', '/kidpilot/api/backup/export')
    expect(backup.json.data.topicOverrides).toHaveLength(1)
    const removed = await invoke(handler, 'DELETE', `/kidpilot/api/review/topics/${encodeURIComponent('@author/project:t1')}/override`)
    expect(removed.status).toBe(200)
    expect((await invoke(handler, 'GET', '/kidpilot/api/backup/export')).json.data.topicOverrides).toHaveLength(0)
  })

  it('traverses every matching mistake as a plan candidate without a per-topic cap', async () => {
    const { handler } = await setup()
    const topicId = '@author/project:mistake_topic'
    const createdIds: string[] = []
    for (let index = 0; index < 6; index += 1) {
      const res = await invoke(handler, 'POST', '/kidpilot/api/mistakes', {
        stem: `错题 ${index}：计算 12 - ${index} = ?`,
        answer: String(12 - index),
        subject: '数学',
        gradeTerm: '三年级上',
        canonicalTopicIds: [topicId],
      })
      expect(res.status).toBe(201)
      createdIds.push(res.json.data.mistakeId as string)
    }
    const progress = await invoke(handler, 'POST', '/kidpilot/api/review/progress', {
      subject: '数学', gradeTerm: '三年级上',
      dates: { start: TODAY, midterm: null, end: addDaysKey(TODAY, 20) },
      units: [{ chapterId: 'u1', title: '单元一', order: 0, topics: [{ id: topicId, name: '减法' }] }],
    })
    expect(progress.status).toBe(201)
    const plan = await invoke(handler, 'POST', '/kidpilot/api/review/plans', {
      progressId: progress.json.data.progress.id,
      kind: 'custom', title: '错题候选测试', startDate: TODAY, endDate: addDaysKey(TODAY, 5),
      dailyMinutes: 10, dailyTasks: 2, range: { unitIds: ['u1'] },
    })
    expect(plan.status).toBe(201)
    expect(plan.json.data.plan.context.mistakes.map((entry: { mistakeId: string }) => entry.mistakeId).sort()).toEqual(createdIds.sort())
  })
})
