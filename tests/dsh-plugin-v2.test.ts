import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { validateJsonSchemaValue, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { resolveKidPilotConfig } from '../apps/dsh-plugin/src/config.js'
import * as plugin from '../apps/dsh-plugin/src/index.js'
import { createKidPilotRouteHandler } from '../apps/dsh-plugin/src/route.js'
import { JsonHomeworkStore } from '../apps/dsh-plugin/src/store.js'

interface CapturedRoute {
  kind: string
  path: string
  auth: string
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  disposed: boolean
}

interface Harness {
  ctx: Context
  tools: Map<string, ToolDefinition>
  routes: CapturedRoute[]
}

const cleanups: Array<() => Promise<void> | void> = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kidpilot-v2-integration-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function createHarness(): Harness {
  const ctx = new Context()
  const tools = new Map<string, ToolDefinition>()
  const routes: CapturedRoute[] = []
  ctx.provide('tools', {
    register(tool: ToolDefinition) {
      tools.set(tool.name, tool)
      return () => { tools.delete(tool.name) }
    },
    get(name: string) {
      return tools.get(name)
    },
  } as never)
  ctx.provide('webServer', {
    register(route: Omit<CapturedRoute, 'disposed'>) {
      const captured: CapturedRoute = { ...route, disposed: false }
      routes.push(captured)
      return () => { captured.disposed = true }
    },
  } as never)
  cleanups.push(() => ctx.fiber.dispose())
  return { ctx, tools, routes }
}

async function callTool(tools: Map<string, ToolDefinition>, name: string, args: Record<string, unknown>): Promise<any> {
  const tool = tools.get(name)
  expect(tool, `tool ${name} should be registered`).toBeDefined()
  const value = await tool!.execute(args, { signal: new AbortController().signal } as never)
  expect(validateJsonSchemaValue(tool!.output.schema, value)).toEqual([])
  return value
}

async function invoke(
  handler: CapturedRoute['handler'],
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; contentType: string; json: any; text: string; buffer: Buffer }> {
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
      setHeader(name: string, value: unknown) {
        if (name.toLowerCase() === 'content-type') contentType = String(value)
      },
      end(value?: unknown) {
        if (Buffer.isBuffer(value)) data = value
        else if (value instanceof Uint8Array) data = Buffer.from(value)
        else data = Buffer.from(String(value ?? ''), 'utf8')
        const text = data.toString('utf8')
        let json: unknown = null
        if (contentType.includes('application/json')) {
          try { json = JSON.parse(text) } catch { json = null }
        }
        resolvePromise({ status, contentType, json, text, buffer: data })
      },
    }
    Promise.resolve(handler(req as unknown as IncomingMessage, res as unknown as ServerResponse)).catch(reject)
  })
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

describe('KidPilot v2 tools', () => {
  it('supports mistake upsert, duplicate merge, practice scheduling, review queue, exams and result backfill', async () => {
    const { ctx, tools } = createHarness()
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir() })

    const created = await callTool(tools, 'kidpilot_upsert_mistake', {
      stem: '解方程：(x + 2)/3 - (x - 1)/2 = 1',
      answer: 'x = 1',
      solution: '去分母得 2(x+2)-3(x-1)=6',
      wrongAnswer: 'x = 5',
      mistakeType: 'calculation',
      difficulty: 2,
      gradeTerm: '七年级上',
      topicTags: ['一元一次方程', '去分母'],
      canonicalTopicIds: ['@xiaoyang111222/cn-math-taxonomy:cnm_701'],
      prerequisiteIds: ['@xiaoyang111222/cn-math-taxonomy:cnm_700'],
      gradingSource: 'deterministic',
    })
    expect(created).toMatchObject({ action: 'created', reviewState: 'new' })
    expect(created.shortId).toMatch(/^[2-9A-HJ-NP-Za-km-z]{6}$/)
    expect(created.mistakeId).toBeTruthy()

    await expect(callTool(tools, 'kidpilot_upsert_mistake', {
      stem: '解方程: (x+2)/3 − (x−1)/2 ＝ 1',
      wrongAnswer: 'x = 7',
    })).rejects.toMatchObject({ code: 'KIDPILOT_DUPLICATE_DETECTED' })

    const merged = await callTool(tools, 'kidpilot_upsert_mistake', {
      stem: '解方程: (x+2)/3 − (x−1)/2 ＝ 1',
      wrongAnswer: 'x = 7',
      mergeIfDuplicate: true,
    })
    expect(merged).toMatchObject({ action: 'merged', mistakeId: created.mistakeId, reviewState: 'reviewing' })
    expect(merged.similarity).toBe(1)

    const second = await callTool(tools, 'kidpilot_upsert_mistake', {
      stem: '一个等腰梯形的上底是 6 cm，下底是 10 cm，腰长 5 cm，求周长。',
      difficulty: 4,
      gradeTerm: '七年级上',
      topicTags: ['平面图形'],
    })
    expect(second.action).toBe('created')

    const firstCorrect = await callTool(tools, 'kidpilot_record_practice', {
      mistakeId: created.mistakeId,
      source: 'manual',
      result: 'correct',
      gradingSource: 'deterministic',
    })
    expect(firstCorrect.reviewState).toBe('mastered')
    expect(firstCorrect.masteryProb).toBeGreaterThanOrEqual(50)
    expect(firstCorrect.reviewRound).toBe(0)
    expect(firstCorrect.nextReviewAt).toBeNull()

    const reset = await callTool(tools, 'kidpilot_record_practice', {
      mistakeId: created.mistakeId,
      source: 'variant',
      result: 'wrong',
      variantStem: '解方程：(x+1)/2 - (x-2)/3 = 2',
      variantAnswer: 'x = 5',
      gradingSource: 'llm_inferred',
    })
    expect(reset.reviewRound).toBe(0)
    expect(reset.reviewState).toBe('reviewing')

    const queue = await callTool(tools, 'kidpilot_get_review_queue', {})
    expect(queue.dueCount).toBe(0)
    expect(JSON.stringify(queue)).not.toContain('去分母得')
    expect(JSON.stringify(queue)).not.toContain('"answer"')

    const exam = await callTool(tools, 'kidpilot_create_exam', {
      title: '周末练习',
      mistakeIds: [created.mistakeId, second.mistakeId],
    })
    expect(exam).toMatchObject({ status: 'generated', itemCount: 2, title: '周末练习' })
    const submitted = await callTool(tools, 'kidpilot_submit_exam_results', {
      examId: exam.examId,
      results: [
        { mistakeId: created.mistakeId, result: 'correct' },
        { mistakeId: second.mistakeId, result: 'wrong' },
      ],
    })
    expect(submitted).toMatchObject({ examId: exam.examId, status: 'completed' })
    expect(submitted.updatedMistakeIds).toHaveLength(2)

    await expect(callTool(tools, 'kidpilot_record_practice', {
      mistakeId: 'missing', source: 'manual', result: 'correct',
    })).rejects.toMatchObject({ code: 'KIDPILOT_MISTAKE_NOT_FOUND' })
    await expect(callTool(tools, 'kidpilot_submit_exam_results', {
      examId: 'missing', results: [{ mistakeId: created.mistakeId, result: 'correct' }],
    })).rejects.toMatchObject({ code: 'KIDPILOT_EXAM_NOT_FOUND' })

    await fiber.dispose()
  })
})

describe('KidPilot v2 workbench routes', () => {
  it('serves the full workflow with visible answers, multi-type mistakes, subject, result backfill, and round-trips backups', async () => {
    const { ctx, routes } = createHarness()
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir() })
    expect(routes).toHaveLength(1)
    const handler = routes[0]!.handler

    const overview0 = await invoke(handler, 'GET', '/kidpilot/api/overview')
    expect(overview0.status).toBe(200)
    expect(overview0.json).toMatchObject({
      ok: true,
      data: {
        mistakeCount: 0,
        reviewBadgeCount: 0,
        notebookCount: 1,
        maxUploadImageBytes: 50 * 1024 * 1024,
        maxIntakeImages: 200,
      },
    })
    const overviewDirect = await invoke(handler, 'GET', '/api/kidpilot/overview')
    expect(overviewDirect.json).toMatchObject({ ok: true, data: { mistakeCount: 0 } })

    const created = await invoke(handler, 'POST', '/kidpilot/api/mistakes', {
      stem: '解方程 2x + 4 = 10',
      answer: 'x = 3',
      solution: '移项得 2x = 6，所以 x = 3。',
      wrongAnswer: 'x = 2',
      mistakeType: 'calculation',
      mistakeTypes: ['calculation', 'careless'],
      subject: '数学',
      difficulty: 2,
      gradeTerm: '七年级上',
      topicTags: ['一元一次方程'],
      canonicalTopicIds: ['@xiaoyang111222/cn-math-taxonomy:cnm_701'],
      prerequisiteIds: ['@xiaoyang111222/cn-math-taxonomy:cnm_700'],
      gradingSource: 'deterministic',
    })
    expect(created.status).toBe(201)
    expect(created.json.ok).toBe(true)
    expect(created.json.data.action).toBe('created')
    const mistakeId = created.json.data.mistakeId as string
    const shortId = created.json.data.shortId as string

    const check = await invoke(handler, 'POST', '/kidpilot/api/mistakes/check-dup', { stem: '解方程：2x＋4＝10' })
    expect(check.json.data.duplicate).toBe(true)
    expect(check.json.data.candidate.shortId).toBe(shortId)

    const strict = await invoke(handler, 'POST', '/kidpilot/api/mistakes', { stem: '解方程：2x＋4＝10' })
    expect(strict.status).toBe(409)
    expect(strict.json.error.code).toBe('KIDPILOT_DUPLICATE_DETECTED')
    expect(strict.json.error.details.candidate.shortId).toBe(shortId)

    const merged = await invoke(handler, 'POST', '/kidpilot/api/mistakes', {
      stem: '解方程：2x＋4＝10', mergeIfDuplicate: true,
    })
    expect(merged.status).toBe(201)
    expect(merged.json.data.action).toBe('merged')

    const studentDetail = await invoke(handler, 'GET', `/kidpilot/api/mistakes/${mistakeId}?role=student`)
    expect(studentDetail.status).toBe(200)
    expect(studentDetail.json.data.answersHidden).toBe(false)
    expect(studentDetail.json.data.canRevealAnswers).toBe(false)
    expect(studentDetail.json.data.answer).toBe('x = 3')
    expect(studentDetail.json.data.solution).toContain('x = 3')
    expect(studentDetail.json.data.mistakeTypes).toEqual(['calculation', 'careless'])
    expect(studentDetail.json.data.mistakeType).toBe('calculation')
    expect(studentDetail.json.data.subject).toBe('数学')
    expect(studentDetail.json.data.prerequisiteChain[0].label).toBeTruthy()

    const parentDetail = await invoke(handler, 'GET', `/kidpilot/api/mistakes/${mistakeId}?role=parent`)
    expect(parentDetail.json.data.answer).toBe('x = 3')

    const list = await invoke(handler, 'GET', '/kidpilot/api/mistakes?status=reviewing')
    expect(list.json.data.items.length).toBeGreaterThanOrEqual(1)
    expect(list.json.data.items[0].shortId).toBe(shortId)

    const patched = await invoke(handler, 'PATCH', `/kidpilot/api/mistakes/${mistakeId}`, {
      difficulty: 4, topicTags: ['一元一次方程', '移项'], answer: 'x = 3',
      mistakeTypes: ['concept', 'reading'], subject: '物理',
    })
    expect(patched.json.data.difficulty).toBe(4)
    expect(patched.json.data.paperTier).toBe('提高')
    expect(patched.json.data.topicTags).toContain('移项')
    expect(patched.json.data.mistakeTypes).toEqual(['concept', 'reading'])
    expect(patched.json.data.mistakeType).toBe('concept')
    expect(patched.json.data.subject).toBe('物理')
    const badTypes = await invoke(handler, 'PATCH', `/kidpilot/api/mistakes/${mistakeId}`, {
      mistakeTypes: ['这是一个超过十个字的自定义错因'],
    })
    expect(badTypes.status).toBe(400)
    const customTypes = await invoke(handler, 'PATCH', `/kidpilot/api/mistakes/${mistakeId}`, {
      mistakeTypes: ['审题漏条件', 'concept'],
    })
    expect(customTypes.status).toBe(200)
    expect(customTypes.json.data.mistakeTypes).toEqual(['审题漏条件', 'concept'])
    expect(customTypes.json.data.mistakeType).toBe('审题漏条件')
    const restoreTypes = await invoke(handler, 'PATCH', `/kidpilot/api/mistakes/${mistakeId}`, {
      mistakeTypes: ['concept', 'reading'],
    })
    expect(restoreTypes.status).toBe(200)
    expect(restoreTypes.json.data.mistakeTypes).toEqual(['concept', 'reading'])

    const practice = await invoke(handler, 'POST', `/kidpilot/api/mistakes/${mistakeId}/practices`, {
      source: 'variant', result: 'correct', variantStem: '解方程 3x+3=12', variantAnswer: 'x = 3',
      gradingSource: 'deterministic',
    })
    expect(practice.status).toBe(201)
    expect(practice.json.data.reviewState).toBe('mastered')

    const review = await invoke(handler, 'GET', '/kidpilot/api/review/today')
    expect(review.status).toBe(200)
    expect(JSON.stringify(review.json.data)).not.toContain('移项得')
    expect(Array.isArray(review.json.data.items)).toBe(true)
    expect(review.json.data.badgeCount).toBe(0)

    // Legacy fake tutor routes are retired; AI tutoring runs through /ai/tutor/runs (unavailable without AI runner deps here).
    const legacyTutorStart = await invoke(handler, 'POST', `/kidpilot/api/mistakes/${mistakeId}/tutor/start`, {})
    expect(legacyTutorStart.status).toBe(404)
    const legacyTutorAdvance = await invoke(handler, 'POST', `/kidpilot/api/mistakes/${mistakeId}/tutor/advance`, {})
    expect(legacyTutorAdvance.status).toBe(404)
    const aiTutorNoRunner = await invoke(handler, 'POST', '/kidpilot/api/ai/tutor/runs', { mistakeId })
    expect(aiTutorNoRunner.status).toBe(503)
    expect(aiTutorNoRunner.json.error.code).toBe('KIDPILOT_AI_UNAVAILABLE')

    const errorStats = await invoke(handler, 'GET', '/kidpilot/api/stats/errors?range=all')
    expect(errorStats.status).toBe(200)
    expect(errorStats.json.data.totalMistakes).toBe(1)
    expect(errorStats.json.data.mistakeTypeDistribution).toEqual(expect.arrayContaining([
      { type: 'concept', count: 1 },
      { type: 'reading', count: 1 },
    ]))
    expect(errorStats.json.data.subjectDistribution).toEqual(expect.arrayContaining([
      expect.objectContaining({ subject: '物理', label: '物理', count: 1 }),
    ]))
    const practiceStats = await invoke(handler, 'GET', '/kidpilot/api/stats/practices?range=all')
    expect(practiceStats.status).toBe(200)
    expect(practiceStats.json.data.totalPractices).toBeGreaterThanOrEqual(2)
    expect(practiceStats.json.data.heatmap).toHaveLength(182)

    const exam = await invoke(handler, 'POST', '/kidpilot/api/exams', {
      title: '周末练习', mistakeIds: [mistakeId],
    })
    expect(exam.status).toBe(201)
    const examId = exam.json.data.examId as string
    expect(exam.json.data.itemCount).toBe(1)

    const legacyPrint = await invoke(handler, 'GET', `/kidpilot/api/exams/${examId}/print`)
    expect(legacyPrint.status).toBe(404)

    const examPatch = await invoke(handler, 'PATCH', `/kidpilot/api/exams/${examId}`, {
      items: [{ mistakeId, questionType: 'essay' }],
    })
    expect(examPatch.status).toBe(200)
    expect(examPatch.json.data.items[0].questionType).toBe('essay')

    const submit = await invoke(handler, 'POST', `/kidpilot/api/exams/${examId}/results`, {
      results: [{ mistakeId, result: 'correct' }],
    })
    expect(submit.status).toBe(200)
    expect(submit.json.data.status).toBe('completed')
    const examDetail = await invoke(handler, 'GET', `/kidpilot/api/exams/${examId}`)
    expect(examDetail.json.data.status).toBe('completed')
    expect(examDetail.json.data.items[0].attempts).toHaveLength(1)

    const prefs = await invoke(handler, 'PUT', '/kidpilot/api/preferences', {
      masteryThreshold: 60, dedupThreshold: 0.8, confirmBeforeImport: false, aiRunTimeoutMs: 7200000,
    })
    expect(prefs.json.data.masteryThreshold).toBe(60)
    expect(prefs.json.data.confirmBeforeImport).toBe(false)
    expect(prefs.json.data.aiRunTimeoutMs).toBe(7200000)
    const badTimeout = await invoke(handler, 'PUT', '/kidpilot/api/preferences', { aiRunTimeoutMs: -1 })
    expect(badTimeout.status).toBe(400)
    const prefsGet = await invoke(handler, 'GET', '/kidpilot/api/preferences')
    expect(prefsGet.json.data.dedupThreshold).toBe(0.8)

    const backup = await invoke(handler, 'GET', '/kidpilot/api/backup/export')
    expect(backup.status).toBe(200)
    expect(backup.json.data.schemaVersion).toBe(2)
    const backupData = backup.json.data
    const backupNow = new Date().toISOString()
    backupData.sessions.push({
      session: {
        sessionId: 'hw_backup_tutor_turns', title: '启发辅导备份', grade: null, sourceMeta: null,
        status: 'tutoring', questionKeys: [], createdAt: backupNow, updatedAt: backupNow, completedAt: null,
      },
      questions: [],
      turns: [{
        sessionId: 'hw_backup_tutor_turns', questionKey: 'mistake', outcome: 'incorrect',
        studentReplySummary: '我试了 5', phaseBefore: 'hint_1', phaseAfter: 'hint_2', attemptCount: 1,
        ts: new Date().toISOString(),
        turnToken: 'ttok_backup_1', action: 'hint', tutorReply: '再想想另一个条件。', source: 'fallback', guardApplied: true,
      }],
    })

    const badTurnBackup = JSON.parse(JSON.stringify(backupData))
    badTurnBackup.sessions[badTurnBackup.sessions.length - 1].turns[0].action = 'bogus_action'
    const rejectedBackup = await invoke(handler, 'POST', '/kidpilot/api/backup/import', badTurnBackup)
    expect(rejectedBackup.status).toBe(400)

    const deleted = await invoke(handler, 'DELETE', `/kidpilot/api/mistakes/${mistakeId}`)
    expect(deleted.status).toBe(200)
    const afterDelete = await invoke(handler, 'GET', '/kidpilot/api/overview')
    expect(afterDelete.json.data.mistakeCount).toBe(0)

    const imported = await invoke(handler, 'POST', '/kidpilot/api/backup/import', backupData)
    expect(imported.status).toBe(200)
    expect(imported.json.data.counts.mistakes).toBe(1)
    const reExported = await invoke(handler, 'GET', '/kidpilot/api/backup/export')
    const restoredSession = reExported.json.data.sessions.find((entry: { session: { sessionId: string } }) => entry.session.sessionId === 'hw_backup_tutor_turns')
    expect(restoredSession?.turns[0]).toMatchObject({
      turnToken: 'ttok_backup_1', action: 'hint', tutorReply: '再想想另一个条件。', source: 'fallback', guardApplied: true,
    })
    const restored = await invoke(handler, 'GET', `/kidpilot/api/mistakes/${mistakeId}?role=parent`)
    expect(restored.json.data.answer).toBe('x = 3')
    expect(restored.json.data.mistakeTypes).toEqual(['concept', 'reading'])
    expect(restored.json.data.subject).toBe('物理')

    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nFkAAAAASUVORK5CYII='
    const uploaded = await invoke(handler, 'POST', '/kidpilot/api/uploads', { dataBase64: tinyPng, fileName: 'q.png' })
    expect(uploaded.status).toBe(201)
    expect(uploaded.json.data.ref).toMatch(/^img_.*\.png$/)
    const image = await invoke(handler, 'GET', `/kidpilot/api/uploads/${uploaded.json.data.ref}`)
    expect(image.status).toBe(200)
    expect(image.contentType).toBe('image/png')
    expect(image.buffer[0]).toBe(0x89)
    const imageRef = uploaded.json.data.ref as string
    const withImage = await invoke(handler, 'PATCH', `/kidpilot/api/mistakes/${mistakeId}`, { originalImageRef: imageRef })
    expect(withImage.status).toBe(200)
    expect(withImage.json.data.originalImageRef).toBe(imageRef)
    expect(withImage.json.data.originalImagePath).toBeTruthy()
    expect(withImage.json.data.originalImagePath).toMatch(/uploads[\\/]+img_.*\.png$/)
    const withImageDetail = await invoke(handler, 'GET', `/kidpilot/api/mistakes/${mistakeId}?role=parent`)
    expect(withImageDetail.json.data.originalImagePath).toBe(withImage.json.data.originalImagePath)

    const traversal = await invoke(handler, 'GET', '/kidpilot/api/mistakes/..%2F..%2Fetc')
    expect(traversal.status).toBe(400)

    await fiber.dispose()
    expect(routes[0]!.disposed).toBe(true)
  })

  it('honors a configured upload-size limit and rejects oversized images', async () => {
    const { ctx, routes } = createHarness()
    const fiber = await ctx.plugin(plugin, {
      storageDir: makeTempDir(),
      maxUploadImageBytes: 1024 * 1024,
    })
    const handler = routes[0]!.handler

    const overview = await invoke(handler, 'GET', '/kidpilot/api/overview')
    expect(overview.json.data.maxUploadImageBytes).toBe(1024 * 1024)

    const tooBig = Buffer.alloc(1024 * 1024 + 1)
    Buffer.from('89504e470d0a1a0a', 'hex').copy(tooBig)
    const rejected = await invoke(handler, 'POST', '/kidpilot/api/uploads', {
      dataBase64: tooBig.toString('base64'),
      fileName: 'too-big.png',
    })
    expect(rejected.status).toBe(400)
    expect(rejected.json.error.code).toBe('KIDPILOT_INVALID_INPUT')
    expect(rejected.json.error.message).toContain('1 MB')

    await fiber.dispose()
  })

  it('automatically recognizes uploaded intake images through the OCR MCP tool', async () => {
    const { ctx, routes, tools } = createHarness()
    const stagingDir = makeTempDir()
    const calls: Array<Record<string, unknown>> = []
    tools.set('mcp__kidpilot_ocr__ocr_parse_page', {
      name: 'mcp__kidpilot_ocr__ocr_parse_page',
      description: 'mock OCR parse tool',
      parameters: {},
      output: { schema: {}, render: () => [] },
      async execute(args: Record<string, unknown>) {
        calls.push(args)
        expect(existsSync(String(args.filePath))).toBe(true)
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              engine: 'vl',
              backend: 'mock',
              warnings: [],
              pages: [{
                markdown: '# 数学作业\n1. 计算 $3+5$\n2. 解方程 $2x=6$\n<div style="text-align: center;"><img src="imgs/img_in_image_box_796_910_1165_1355.jpg" alt="Image" width="12%" /></div>',
                blocks: [{ type: 'text', text: '计算 $3+5$', confidence: 0.97 }],
              }],
            }),
          }],
        }
      },
    } as never)
    tools.set('mcp__kidpilot_ocr__ocr_health', {
      name: 'mcp__kidpilot_ocr__ocr_health',
      description: 'mock OCR health tool',
      parameters: {},
      output: { schema: {}, render: () => [] },
      async execute() {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              ok: true,
              backend: 'mock',
              engine: 'vl',
              endpointConfigured: true,
              tokenConfigured: true,
              allowedDirsCount: 1,
            }),
          }],
        }
      },
    } as never)
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir(), ocrInputDir: stagingDir })
    const handler = routes[0]!.handler

    const config = await invoke(handler, 'GET', '/kidpilot/api/intake/config')
    expect(config.status).toBe(200)
    expect(config.json.data).toMatchObject({
      maxImages: 200,
      maxImageBytes: 50 * 1024 * 1024,
      ocrServerName: 'kidpilot_ocr',
      ocrAvailable: true,
      health: { ok: true, backend: 'mock', engine: 'vl', tokenConfigured: true },
    })

    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nFkAAAAASUVORK5CYII='
    const uploaded = await invoke(handler, 'POST', '/kidpilot/api/uploads', { dataBase64: tinyPng, fileName: 'q.png' })
    expect(uploaded.status).toBe(201)
    const recognized = await invoke(handler, 'POST', '/kidpilot/api/intake/recognize', {
      ref: uploaded.json.data.ref,
      fileName: '数学作业.png',
    })
    expect(recognized.status).toBe(200)
    expect(recognized.json.data.engine).toBe('vl')
    expect(recognized.json.data.drafts).toHaveLength(2)
    expect(recognized.json.data.drafts[0]).toMatchObject({
      originalImageRef: uploaded.json.data.ref,
      sourceName: '数学作业.png',
      wrongAnswer: '',
    })
    expect(recognized.json.data.drafts[0].stem).toContain('计算')
    expect(recognized.json.data.drafts[1].stem).toContain('解方程')
    expect(recognized.json.data.drafts[1].stem).toContain('[图]')
    expect(recognized.json.data.drafts[1].stem).not.toContain('<div')
    expect(recognized.json.data.drafts[1].stem).not.toContain('imgs/')
    expect(recognized.json.data.warnings.some((warning: string) => warning.includes('插图'))).toBe(true)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.filePath).toBeTruthy()
    expect(calls[0]!.lowContrastHandwriting).toBe(true)
    expect(existsSync(String(calls[0]!.filePath))).toBe(false)

    await fiber.dispose()
  })

  it('recognizes a cropped handwriting region through the OCR MCP region tool', async () => {
    const { ctx, routes, tools } = createHarness()
    const stagingDir = makeTempDir()
    const calls: Array<Record<string, unknown>> = []
    tools.set('mcp__kidpilot_ocr__ocr_recognize_region', {
      name: 'mcp__kidpilot_ocr__ocr_recognize_region',
      description: 'mock OCR region tool',
      parameters: {},
      output: { schema: {}, render: () => [] },
      async execute(args: Record<string, unknown>) {
        calls.push(args)
        expect(existsSync(String(args.filePath))).toBe(true)
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              engine: 'vl',
              backend: 'mock',
              mode: 'ocr',
              text: 'x = 5',
              confidence: 0.91,
              blocks: [],
              warnings: [],
            }),
          }],
        }
      },
    } as never)
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir(), ocrInputDir: stagingDir })
    const handler = routes[0]!.handler
    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nFkAAAAASUVORK5CYII='

    const recognized = await invoke(handler, 'POST', '/kidpilot/api/intake/recognize-region', {
      dataUrl: `data:image/png;base64,${tinyPng}`,
      mode: 'ocr',
    })
    expect(recognized.status).toBe(200)
    expect(recognized.json.data).toEqual({ text: 'x = 5', confidence: 0.91, mode: 'ocr' })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.mode).toBe('ocr')
    expect(String(calls[0]!.filePath)).toContain('region-')
    expect(existsSync(String(calls[0]!.filePath))).toBe(false)

    const invalid = await invoke(handler, 'POST', '/kidpilot/api/intake/recognize-region', { dataUrl: 'not-a-data-url' })
    expect(invalid.status).toBe(400)
    expect(invalid.json.error.code).toBe('KIDPILOT_INVALID_INPUT')

    await fiber.dispose()
  })

  it('returns OCR_UNAVAILABLE when the region OCR tool is not mounted', async () => {
    const { ctx, routes } = createHarness()
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir(), ocrInputDir: makeTempDir() })
    const handler = routes[0]!.handler
    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nFkAAAAASUVORK5CYII='
    const missing = await invoke(handler, 'POST', '/kidpilot/api/intake/recognize-region', {
      dataUrl: `data:image/png;base64,${tinyPng}`,
    })
    expect(missing.status).toBe(503)
    expect(missing.json.error.code).toBe('KIDPILOT_OCR_UNAVAILABLE')
    await fiber.dispose()
  })

  it('persists OCR figure crops as managed uploads and embeds them as Markdown images', async () => {
    const { ctx, routes, tools } = createHarness()
    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nFkAAAAASUVORK5CYII='
    tools.set('mcp__kidpilot_ocr__ocr_parse_page', {
      name: 'mcp__kidpilot_ocr__ocr_parse_page',
      description: 'mock OCR parse tool',
      parameters: {},
      output: { schema: {}, render: () => [] },
      async execute() {
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              engine: 'vl',
              backend: 'mock',
              warnings: [],
              pages: [{
                markdown: '1. 看图列式\n<div style="text-align: center;"><img src="imgs/img_in_image_box_1_2_3_4.png" alt="Image" /></div>\n2. 计算 $3+5$',
                images: { 'imgs/img_in_image_box_1_2_3_4.png': `data:image/png;base64,${tinyPng}` },
              }],
            }),
          }],
        }
      },
    } as never)
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir(), ocrInputDir: makeTempDir() })
    const handler = routes[0]!.handler

    const uploaded = await invoke(handler, 'POST', '/kidpilot/api/uploads', { dataBase64: tinyPng, fileName: 'q.png' })
    expect(uploaded.status).toBe(201)
    const recognized = await invoke(handler, 'POST', '/kidpilot/api/intake/recognize', {
      ref: uploaded.json.data.ref,
      fileName: '看图题.png',
    })
    expect(recognized.status).toBe(200)
    expect(recognized.json.data.drafts).toHaveLength(2)
    const draft = recognized.json.data.drafts[0]
    const match = /^!\[图\]\((\/kidpilot\/api\/uploads\/img_fig-[0-9a-f]{20}\.png)\)$/.exec(draft.stem.split('\n')[1] || '')
    expect(match).toBeTruthy()
    expect(draft.stem).not.toMatch(/^\[图\]$/m)
    expect(draft.figures).toBeUndefined()
    expect(JSON.stringify(recognized.json)).not.toContain('data:image')
    expect(JSON.stringify(recognized.json)).not.toContain(tinyPng)
    expect(recognized.json.data.warnings.some((warning: string) => warning.includes('插图'))).toBe(false)
    expect(recognized.json.data.drafts[1].stem).toBe('计算 $3+5$')

    const figure = await invoke(handler, 'GET', match![1]!)
    expect(figure.status).toBe(200)
    expect(figure.contentType).toBe('image/png')
    expect(figure.buffer.equals(Buffer.from(tinyPng, 'base64'))).toBe(true)

    await fiber.dispose()
  })

  it('downloads remote OCR figure URLs and stores them as managed uploads', async () => {
    const { ctx, routes, tools } = createHarness()
    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nFkAAAAASUVORK5CYII='
    const cropBytes = Buffer.from(tinyPng, 'base64')
    const originalFetch = globalThis.fetch
    const requested: string[] = []
    globalThis.fetch = (async (input: unknown) => {
      requested.push(String(input))
      return new Response(cropBytes, { status: 200, headers: { 'content-type': 'image/png' } })
    }) as typeof fetch
    try {
      tools.set('mcp__kidpilot_ocr__ocr_parse_page', {
        name: 'mcp__kidpilot_ocr__ocr_parse_page',
        description: 'mock OCR parse tool',
        parameters: {},
        output: { schema: {}, render: () => [] },
        async execute() {
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                engine: 'vl',
                backend: 'mock',
                warnings: [],
                pages: [{
                  markdown: '1. 看图回答\n<div style="text-align: center;"><img src="imgs/img_in_image_box_9_9_9_9.png" /></div>',
                  images: { 'imgs/img_in_image_box_9_9_9_9.png': 'https://93.184.216.34/signed/crop.png?sign=secret' },
                }],
              }),
            }],
          }
        },
      } as never)
      const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir(), ocrInputDir: makeTempDir() })
      const handler = routes[0]!.handler
      const uploaded = await invoke(handler, 'POST', '/kidpilot/api/uploads', { dataBase64: tinyPng, fileName: 'q.png' })
      const recognized = await invoke(handler, 'POST', '/kidpilot/api/intake/recognize', {
        ref: uploaded.json.data.ref,
        fileName: '看图题.png',
      })
      expect(recognized.status).toBe(200)
      const match = /!\[图\]\((\/kidpilot\/api\/uploads\/img_fig-[0-9a-f]{20}\.png)\)/.exec(recognized.json.data.drafts[0].stem)
      expect(match).toBeTruthy()
      expect(JSON.stringify(recognized.json)).not.toContain('sign=secret')
      expect(requested).toEqual(['https://93.184.216.34/signed/crop.png?sign=secret'])
      const figure = await invoke(handler, 'GET', match![1]!)
      expect(figure.status).toBe(200)
      expect(figure.buffer.equals(cropBytes)).toBe(true)
      await fiber.dispose()
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('generates a solution through the host LLM and reports unavailable models clearly', async () => {
    const { ctx, routes } = createHarness()
    ctx.provide('llm', {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async () => [{ id: 'deepseek-v4-flash', inputModalities: ['text'] }],
      stream: (options: Record<string, unknown>) => (async function* () {
        expect(options.provider).toBe('deepseek')
        expect(options.model).toBe('deepseek-v4-flash')
        yield { type: 'text-delta', index: 0, text: '{"answer":"x = 1","solution":"两边减去 2 得 $2x=2$，所以 $x=1$。"}' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })(),
    } as never)
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir(), ocrInputDir: makeTempDir() })
    const handler = routes[0]!.handler

    const config = await invoke(handler, 'GET', '/kidpilot/api/intake/config')
    expect(config.json.data.llmAvailable).toBe(true)
    const solved = await invoke(handler, 'POST', '/kidpilot/api/intake/solve', { stem: '解方程 $2x+2=4$' })
    expect(solved.status).toBe(200)
    expect(solved.json.data).toMatchObject({
      answer: 'x = 1',
      solution: '两边减去 2 得 $2x=2$，所以 $x=1$。',
      provider: 'deepseek',
      model: 'deepseek-v4-flash',
    })
    const empty = await invoke(handler, 'POST', '/kidpilot/api/intake/solve', { stem: '   ' })
    expect(empty.status).toBe(400)
    expect(empty.json.error.code).toBe('KIDPILOT_INVALID_INPUT')
    await fiber.dispose()

    const bare = createHarness()
    const bareFiber = await bare.ctx.plugin(plugin, { storageDir: makeTempDir(), ocrInputDir: makeTempDir() })
    const bareHandler = bare.routes[0]!.handler
    const bareConfig = await invoke(bareHandler, 'GET', '/kidpilot/api/intake/config')
    expect(bareConfig.json.data.llmAvailable).toBe(false)
    const unavailable = await invoke(bareHandler, 'POST', '/kidpilot/api/intake/solve', { stem: '解方程 $2x=6$' })
    expect(unavailable.status).toBe(503)
    expect(unavailable.json.error.code).toBe('KIDPILOT_LLM_UNAVAILABLE')
    await bareFiber.dispose()
  })

  it('grades a practice answer through the host LLM and treats the reference answer as auxiliary', async () => {
    const { ctx, routes } = createHarness()
    let captured = ''
    ctx.provide('llm', {
      listProviders: () => [{ id: 'deepseek', name: 'DeepSeek' }],
      listModels: async () => [{ id: 'deepseek-v4-flash', inputModalities: ['text'] }],
      stream: (options: Record<string, unknown>) => (async function* () {
        captured = JSON.stringify(options.messages)
        yield { type: 'text-delta', index: 0, text: '{"verdict":"correct","reason":"写法不同但等价"}' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })(),
    } as never)
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir(), ocrInputDir: makeTempDir() })
    const handler = routes[0]!.handler

    const graded = await invoke(handler, 'POST', '/kidpilot/api/grade-answer', {
      stem: '解方程 $2x=4$',
      studentAnswer: 'x=2',
      referenceAnswer: '$2$',
    })
    expect(graded.status).toBe(200)
    expect(graded.json.data).toMatchObject({
      verdict: 'correct',
      reason: '写法不同但等价',
      provider: 'deepseek',
      model: 'deepseek-v4-flash',
    })
    expect(captured).toContain('参考答案（仅供辅助参考')
    const empty = await invoke(handler, 'POST', '/kidpilot/api/grade-answer', { stem: '题', studentAnswer: '   ' })
    expect(empty.status).toBe(400)
    expect(empty.json.error.code).toBe('KIDPILOT_INVALID_INPUT')
    await fiber.dispose()

    const bare = createHarness()
    const bareFiber = await bare.ctx.plugin(plugin, { storageDir: makeTempDir(), ocrInputDir: makeTempDir() })
    const unavailable = await invoke(bare.routes[0]!.handler, 'POST', '/kidpilot/api/grade-answer', { stem: '题', studentAnswer: '答' })
    expect(unavailable.status).toBe(503)
    expect(unavailable.json.error.code).toBe('KIDPILOT_LLM_UNAVAILABLE')
    await bareFiber.dispose()
  })

  it('reports an actionable error when the OCR MCP tool is not mounted', async () => {
    const { ctx, routes } = createHarness()
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir(), ocrInputDir: makeTempDir() })
    const handler = routes[0]!.handler
    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nFkAAAAASUVORK5CYII='
    const uploaded = await invoke(handler, 'POST', '/kidpilot/api/uploads', { dataBase64: tinyPng, fileName: 'q.png' })
    const recognized = await invoke(handler, 'POST', '/kidpilot/api/intake/recognize', {
      ref: uploaded.json.data.ref,
      fileName: 'q.png',
    })
    expect(recognized.status).toBe(503)
    expect(recognized.json.error.code).toBe('KIDPILOT_OCR_UNAVAILABLE')

    const config = await invoke(handler, 'GET', '/kidpilot/api/intake/config')
    expect(config.json.data).toMatchObject({ ocrAvailable: false, health: null })
    await fiber.dispose()
  })

  it('logs sanitized OCR failures and exposes the upstream reason to the workbench', async () => {
    const { ctx, routes, tools } = createHarness()
    const storageDir = makeTempDir()
    tools.set('mcp__kidpilot_ocr__ocr_parse_page', {
      name: 'mcp__kidpilot_ocr__ocr_parse_page',
      description: 'mock failing OCR tool',
      parameters: {},
      output: { schema: {}, render: () => [] },
      async execute() {
        const error = new Error('[OCR_API_ERROR] AI Studio API returned HTTP 500: Internal Server Error · traceId abc-123. token super-secret')
        ;(error as Error & { code?: string }).code = 'MCP_TOOL_ERROR'
        throw error
      },
    } as never)
    const fiber = await ctx.plugin(plugin, { storageDir, ocrInputDir: makeTempDir() })
    const handler = routes[0]!.handler
    const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nFkAAAAASUVORK5CYII='
    const uploaded = await invoke(handler, 'POST', '/kidpilot/api/uploads', { dataBase64: tinyPng, fileName: 'q.png' })
    const recognized = await invoke(handler, 'POST', '/kidpilot/api/intake/recognize', {
      ref: uploaded.json.data.ref,
      fileName: 'q.png',
    })
    expect(recognized.status).toBe(503)
    expect(recognized.json.error.code).toBe('KIDPILOT_OCR_FAILED')
    expect(recognized.json.error.details.ocrMessage).toContain('HTTP 500')
    expect(recognized.json.error.details.ocrMessage).toContain('traceId abc-123')
    expect(recognized.json.error.details.ocrMessage).not.toContain('super-secret')

    const log = readFileSync(join(storageDir, 'ocr-errors.log'), 'utf8')
    expect(log).toContain('HTTP 500')
    expect(log).toContain('traceId abc-123')
    expect(log).not.toContain('super-secret')
    await fiber.dispose()
  })

  it('keeps distinct wrong answers when merging a duplicate stem', async () => {
    const { ctx, routes } = createHarness()
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir(), ocrInputDir: makeTempDir() })
    const handler = routes[0]!.handler
    const stem = '每盒彩笔有 $8$ 支，$5$ 盒一共有多少支彩笔？'

    const created = await invoke(handler, 'POST', '/kidpilot/api/mistakes', {
      stem,
      wrongAnswer: '$8 + 5 = 13$（支）',
      answer: '$8 \\times 5 = 40$（支）',
    })
    expect(created.status).toBe(201)
    const id = created.json.data.mistakeId as string

    const check = await invoke(handler, 'POST', '/kidpilot/api/mistakes/check-dup', {
      stem,
      wrongAnswer: '$8 \\times 5 = 40$（支）',
    })
    expect(check.json.data.duplicate).toBe(true)
    expect(check.json.data.candidate.wrongAnswer).toBe('$8 + 5 = 13$（支）')
    expect(check.json.data.candidate.wrongAnswerSame).toBe(false)

    const merged = await invoke(handler, 'POST', '/kidpilot/api/mistakes', {
      stem,
      wrongAnswer: '$8 \\times 5 = 40$（支）',
      mergeIfDuplicate: true,
    })
    expect(merged.status).toBe(201)
    expect(merged.json.data.action).toBe('merged')

    const detail = await invoke(handler, 'GET', `/kidpilot/api/mistakes/${id}?role=parent`)
    expect(detail.json.data.wrongAnswer).toBe('$8 + 5 = 13$（支）')
    expect(detail.json.data.practices).toHaveLength(1)
    expect(detail.json.data.practices[0]).toMatchObject({
      source: 'dedup_reerror',
      result: 'wrong',
      wrongAnswer: '$8 \\times 5 = 40$（支）',
      note: '重复导入：同题不同错答，已分别记录',
    })

    const same = await invoke(handler, 'POST', '/kidpilot/api/mistakes', {
      stem,
      wrongAnswer: '$8+5=13$（支）',
      mergeIfDuplicate: true,
    })
    expect(same.json.data.action).toBe('merged')
    const afterSame = await invoke(handler, 'GET', `/kidpilot/api/mistakes/${id}?role=parent`)
    expect(afterSame.json.data.wrongAnswer).toBe('$8 + 5 = 13$（支）')
    expect(afterSame.json.data.practices).toHaveLength(2)
    const notes = afterSame.json.data.practices.map((practice: { note: string }) => practice.note)
    expect(notes).toContain('重复导入：作为原题再错一次记录')
    expect(notes).toContain('重复导入：同题不同错答，已分别记录')

    const blank = await invoke(handler, 'POST', '/kidpilot/api/mistakes', { stem: '计算：$7 \\times 8$' })
    const filled = await invoke(handler, 'POST', '/kidpilot/api/mistakes', {
      stem: '计算：$7 \\times 8$',
      wrongAnswer: '$56$',
      mergeIfDuplicate: true,
    })
    expect(filled.json.data.action).toBe('merged')
    const blankDetail = await invoke(handler, 'GET', `/kidpilot/api/mistakes/${blank.json.data.mistakeId}`)
    expect(blankDetail.json.data.wrongAnswer).toBe('$56$')
    await fiber.dispose()
  })

  it('searches and resolves curriculum topics and stores custom knowledge points', async () => {
    const { ctx, routes, tools } = createHarness()
    const searchCalls: Array<Record<string, unknown>> = []
    tools.set('mcp__kidpilot__search_topics', {
      name: 'mcp__kidpilot__search_topics',
      description: 'mock curriculum search',
      parameters: {},
      output: { schema: {}, render: () => [] },
      async execute(args: Record<string, unknown>) {
        searchCalls.push(args)
        const matched = args.query === undefined || args.query === '乘法'
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              total: matched ? 1 : 0,
              offset: 0,
              returned: matched ? 1 : 0,
              items: matched ? [{
                id: '@momoheal/studyhard:math_g2_mul_apply',
                name: '乘法应用题',
                subject: 'math',
                grade: 2,
                semester: '上',
                domain: '数与代数',
              }] : [],
            }),
          }],
        }
      },
    } as never)
    tools.set('mcp__kidpilot__get_topic', {
      name: 'mcp__kidpilot__get_topic',
      description: 'mock curriculum topic detail',
      parameters: {},
      output: { schema: {}, render: () => [] },
      async execute(args: Record<string, unknown>) {
        if (args.topic_id === '@momoheal/studyhard:math_g2_mul_apply') {
          return { structuredContent: { id: args.topic_id, name: '乘法应用题', subject: 'math', grade: 2, semester: '上', domain: '数与代数' } }
        }
        throw new Error('unknown topic')
      },
    } as never)
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir() })
    const handler = routes[0]!.handler

    const topics = await invoke(handler, 'GET', '/kidpilot/api/curriculum/topics?subject=math&grade=2&query=%E4%B9%98%E6%B3%95&limit=10')
    expect(topics.status).toBe(200)
    expect(searchCalls[0]).toMatchObject({ subject: 'math', grade: 2, query: '乘法', limit: 10, offset: 0, response_format: 'json' })
    expect(topics.json.data).toMatchObject({ available: true, total: 1, returned: 1 })
    expect(topics.json.data.items[0]).toMatchObject({ id: '@momoheal/studyhard:math_g2_mul_apply', name: '乘法应用题', grade: '2', domain: '数与代数' })

    const loosened = await invoke(handler, 'GET', `/kidpilot/api/curriculum/topics?subject=math&grade=2&query=${encodeURIComponent('乘法应用题')}&limit=5`)
    expect(loosened.status).toBe(200)
    expect(loosened.json.data.loosenedQuery).toBe('乘法')
    expect(loosened.json.data.items).toHaveLength(1)
    expect(searchCalls.slice(1).map((call) => call.query)).toEqual(['乘法应用题', '乘法'])

    const resolved = await invoke(handler, 'GET', `/kidpilot/api/curriculum/resolve?ids=${encodeURIComponent('@momoheal/studyhard:math_g2_mul_apply,@momoheal/studyhard:missing')}`)
    expect(resolved.status).toBe(200)
    expect(resolved.json.data.items).toEqual([
      { id: '@momoheal/studyhard:math_g2_mul_apply', name: '乘法应用题', subject: 'math', grade: '2', semester: '上', domain: '数与代数' },
      { id: '@momoheal/studyhard:missing', name: '', subject: '', grade: '', semester: '', domain: '' },
    ])

    const created = await invoke(handler, 'POST', '/kidpilot/api/mistakes', { stem: '每盒彩笔有 8 支，5 盒一共多少支？', subject: '数学', gradeTerm: '二年级上' })
    expect(created.status).toBe(201)
    const mistakeId = created.json.data.mistakeId as string
    const saved = await callTool(tools, 'kidpilot_set_mistake_topics', {
      mistakeId,
      canonicalTopicIds: ['@momoheal/studyhard:math_g2_mul_apply'],
      customKnowledgePoints: [' 连乘应用题 ', '连乘应用题', ''],
      prerequisiteIds: ['@xiaoyang111222/cn-math-taxonomy:cnm_p038'],
    })
    expect(saved.canonicalTopicIds).toEqual(['@momoheal/studyhard:math_g2_mul_apply'])
    expect(saved.customKnowledgePoints).toEqual(['连乘应用题'])
    expect(saved.prerequisiteIds).toEqual(['@xiaoyang111222/cn-math-taxonomy:cnm_p038'])

    const patched = await invoke(handler, 'PATCH', `/kidpilot/api/mistakes/${mistakeId}`, {
      customKnowledgePoints: ['连乘应用题', '两步计算'],
      prerequisiteIds: ['@xiaoyang111222/cn-math-taxonomy:cnm_p038'],
    })
    expect(patched.status).toBe(200)
    expect(patched.json.data.customKnowledgePoints).toEqual(['连乘应用题', '两步计算'])
    expect(patched.json.data.prerequisiteIds).toEqual(['@xiaoyang111222/cn-math-taxonomy:cnm_p038'])

    const detail = await invoke(handler, 'GET', `/kidpilot/api/mistakes/${mistakeId}?role=parent`)
    expect(detail.json.data.canonicalTopicIds).toEqual(['@momoheal/studyhard:math_g2_mul_apply'])
    expect(detail.json.data.customKnowledgePoints).toEqual(['连乘应用题', '两步计算'])
    expect(detail.json.data.prerequisiteIds).toEqual(['@xiaoyang111222/cn-math-taxonomy:cnm_p038'])
    expect(detail.json.data.prerequisiteChain[0].id).toBe('@xiaoyang111222/cn-math-taxonomy:cnm_p038')
    await fiber.dispose()
  })

  it('pages through every curriculum topic match when no limit is requested', async () => {
    const { ctx, routes, tools } = createHarness()
    const calls: Array<Record<string, unknown>> = []
    const all = Array.from({ length: 83 }, (_, index) => ({
      id: `@author/project:raw_${index}`,
      name: `知识点${index}`,
      subject: 'math',
      grade: 2,
    }))
    tools.set('mcp__kidpilot__search_topics', {
      name: 'mcp__kidpilot__search_topics',
      description: 'mock curriculum search',
      parameters: {},
      output: { schema: {}, render: () => [] },
      async execute(args: Record<string, unknown>) {
        calls.push(args)
        const limit = Number(args.limit)
        const offset = Number(args.offset || 0)
        const items = all.slice(offset, offset + limit)
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              total: all.length,
              offset,
              returned: items.length,
              items,
              ...(offset + limit < all.length ? { next_offset: offset + limit } : {}),
            }),
          }],
        }
      },
    } as never)
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir() })
    const handler = routes[0]!.handler

    const topics = await invoke(handler, 'GET', '/kidpilot/api/curriculum/topics?subject=math&grade=2')
    expect(topics.status).toBe(200)
    expect(topics.json.data.total).toBe(83)
    expect(topics.json.data.returned).toBe(83)
    expect(topics.json.data.items).toHaveLength(83)
    expect(calls.map((call) => call.offset)).toEqual([0, 50])
    expect(calls.map((call) => call.limit)).toEqual([50, 50])

    calls.length = 0
    const limited = await invoke(handler, 'GET', '/kidpilot/api/curriculum/topics?subject=math&grade=2&limit=10')
    expect(limited.status).toBe(200)
    expect(limited.json.data.items).toHaveLength(10)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ limit: 10, offset: 0 })
    await fiber.dispose()
  })

  it('exposes local textbook source status through the curriculum route', async () => {
    const { ctx, routes, tools } = createHarness()
    const calls: Array<Record<string, unknown>> = []
    tools.set('mcp__kidpilot__get_textbook_source', {
      name: 'mcp__kidpilot__get_textbook_source',
      description: 'mock textbook source',
      parameters: {},
      output: { schema: {}, render: () => [] },
      async execute(args: Record<string, unknown>) {
        calls.push(args)
        if (args.textbook_id === 'official-shj54-math-g2-vol1') {
          return {
            content: [{
              type: 'text',
              text: JSON.stringify({
                textbook_id: args.textbook_id,
                local_status: 'pdf_only',
                pdf_path: 'D:/textbooks/books/official-shj54-math-g2-vol1/source.pdf',
                page_range: args.chapter_id ? [33, 66] : [1, 104],
              }),
            }],
          }
        }
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({
              textbook_id: args.textbook_id,
              local_status: 'missing',
              source: {
                official_url: 'https://basic.smartedu.cn/tchMaterial/detail?contentId=demo',
                target_pdf_path: 'D:/textbooks/books/airclassroom-shj54-english-g2-vol1/source.pdf',
              },
              next_actions: ['download'],
            }),
          }],
        }
      },
    } as never)
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir() })
    const handler = routes[0]!.handler

    const local = await invoke(handler, 'GET', '/kidpilot/api/curriculum/textbook-source?textbookId=official-shj54-math-g2-vol1&chapterId=n03')
    expect(local.status).toBe(200)
    expect(calls[0]).toEqual({ textbook_id: 'official-shj54-math-g2-vol1', chapter_id: 'n03', response_format: 'json' })
    expect(local.json.data).toMatchObject({
      local_status: 'pdf_only',
      page_range: [33, 66],
      pdf_path: 'D:/textbooks/books/official-shj54-math-g2-vol1/source.pdf',
    })

    const missing = await invoke(handler, 'GET', '/kidpilot/api/curriculum/textbook-source?textbookId=airclassroom-shj54-english-g2-vol1')
    expect(missing.status).toBe(200)
    expect(calls[1]).toEqual({ textbook_id: 'airclassroom-shj54-english-g2-vol1', response_format: 'json' })
    expect(missing.json.data.local_status).toBe('missing')
    expect(missing.json.data.source.official_url).toContain('basic.smartedu.cn')
    expect(missing.json.data.source.target_pdf_path).toContain('source.pdf')

    const missingId = await invoke(handler, 'GET', '/kidpilot/api/curriculum/textbook-source')
    expect(missingId.status).toBe(400)
    expect(missingId.json.error.code).toBe('KIDPILOT_INVALID_INPUT')
    await fiber.dispose()
  })

  it('reports curriculum unavailability when the curriculum MCP server is not mounted', async () => {
    const { ctx, routes } = createHarness()
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir() })
    const handler = routes[0]!.handler
    const topics = await invoke(handler, 'GET', '/kidpilot/api/curriculum/topics')
    expect(topics.status).toBe(503)
    expect(topics.json.error.code).toBe('KIDPILOT_CURRICULUM_UNAVAILABLE')
    const resolve = await invoke(handler, 'GET', '/kidpilot/api/curriculum/resolve?ids=%40a%2Fb%3Ac')
    expect(resolve.status).toBe(503)
    expect(resolve.json.error.code).toBe('KIDPILOT_CURRICULUM_UNAVAILABLE')
    const textbook = await invoke(handler, 'GET', '/kidpilot/api/curriculum/textbook-source?textbookId=official-shj54-math-g2-vol1')
    expect(textbook.status).toBe(503)
    expect(textbook.json.error.code).toBe('KIDPILOT_CURRICULUM_UNAVAILABLE')
    await fiber.dispose()
  })

  it('sorts mistakes by createdAt descending by default and filters by created/updated date windows', async () => {
    const dir = makeTempDir()
    const store = new JsonHomeworkStore(dir)
    const base = {
      notebookId: 'nb_default_math', answer: null, solution: null, wrongAnswer: null,
      mistakeType: null, difficulty: 3, paperTier: '基础', gradeTerm: '七年级上', topicTags: [],
      canonicalTopicIds: [], prerequisiteIds: [], gradingSource: null, originalImageRef: null,
      sourceSessionId: null, masteryProb: null, masterySource: null, masteryNote: null,
      reviewRound: 0, nextReviewAt: null, cachedVariant: null,
    }
    store.createMistake({
      ...base, id: 'mis_old_created', shortId: 'Old001', stem: '旧创建、新修改',
      mistakeType: 'careless', mistakeTypes: ['careless'],
      customKnowledgePoints: ['连乘应用题'],
      createdAt: '2026-12-01T08:00:00.000Z', updatedAt: '2026-12-25T08:00:00.000Z',
    })
    store.createMistake({
      ...base, id: 'mis_new_created', shortId: 'New001', stem: '新创建、旧修改',
      mistakeType: 'calculation', mistakeTypes: ['calculation'],
      createdAt: '2026-12-20T08:00:00.000Z', updatedAt: '2026-12-02T08:00:00.000Z',
    })
    const handler = createKidPilotRouteHandler({
      store, config: resolveKidPilotConfig({ storageDir: dir }), tools: {},
    })

    const list = await invoke(handler, 'GET', '/kidpilot/api/mistakes')
    expect(list.json.data.items.map((item: any) => item.id)).toEqual(['mis_new_created', 'mis_old_created'])

    const byUpdated = await invoke(handler, 'GET', '/kidpilot/api/mistakes?sortBy=updatedAt')
    expect(byUpdated.json.data.items.map((item: any) => item.id)).toEqual(['mis_old_created', 'mis_new_created'])

    const createdWindow = await invoke(handler, 'GET', '/kidpilot/api/mistakes?createdFrom=2026-12-10&createdTo=2026-12-31')
    expect(createdWindow.json.data.items.map((item: any) => item.id)).toEqual(['mis_new_created'])

    const updatedWindow = await invoke(handler, 'GET', '/kidpilot/api/mistakes?updatedFrom=2026-12-24')
    expect(updatedWindow.json.data.items.map((item: any) => item.id)).toEqual(['mis_old_created'])

    const byMistakeType = await invoke(handler, 'GET', '/kidpilot/api/mistakes?mistakeType=careless')
    expect(byMistakeType.json.data.items.map((item: any) => item.id)).toEqual(['mis_old_created'])

    const byKnowledgePoint = await invoke(handler, 'GET', `/kidpilot/api/mistakes?knowledgePoint=${encodeURIComponent('连乘应用题')}`)
    expect(byKnowledgePoint.json.data.items.map((item: any) => item.id)).toEqual(['mis_old_created'])
    store.close()
  })
})
