import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import * as plugin from '../apps/dsh-plugin/src/index.js'
import type { IncomingMessage, ServerResponse } from 'node:http'

interface CapturedRoute {
  kind: string
  path: string
  auth: string
  handler: (req: IncomingMessage, res: ServerResponse) => void | Promise<void>
  disposed: boolean
}

interface RouteHarness {
  ctx: Context
  tools: Map<string, ToolDefinition>
  routes: CapturedRoute[]
}

const cleanups: Array<() => Promise<void> | void> = []

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kidpilot-route-test-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function createHarness(): RouteHarness {
  const ctx = new Context()
  const tools = new Map<string, ToolDefinition>()
  const routes: CapturedRoute[] = []
  ctx.provide('tools', {
    register(tool: ToolDefinition) {
      tools.set(tool.name, tool)
      return () => { tools.delete(tool.name) }
    },
  } as never)
  ctx.provide('webServer', {
    register(route: { kind: string; path: string; auth: string; handler: CapturedRoute['handler'] }) {
      const captured: CapturedRoute = { ...route, disposed: false }
      routes.push(captured)
      return () => { captured.disposed = true }
    },
  } as never)
  cleanups.push(() => ctx.fiber.dispose())
  return { ctx, tools, routes }
}

async function invoke(
  handler: CapturedRoute['handler'],
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; json: any }> {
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
    let text = ''
    const res = {
      set statusCode(value: number) { status = value },
      get statusCode() { return status },
      setHeader() { /* response headers are not asserted */ },
      end(value?: unknown) {
        text = String(value ?? '')
        try {
          resolvePromise({ status, json: JSON.parse(text) })
        } catch (error) {
          reject(error)
        }
      },
    }
    Promise.resolve(handler(req as unknown as IncomingMessage, res as unknown as ServerResponse)).catch(reject)
  })
}

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

describe('KidPilot workbench route', () => {
  it('mounts an auth-required /kidpilot route and serves the full UI workflow', async () => {
    const { ctx, routes } = createHarness()
    const fiber = await ctx.plugin(plugin, { storageDir: makeTempDir() })
    expect(routes).toHaveLength(1)
    expect(routes[0]).toMatchObject({ kind: 'prefix', path: '/kidpilot', auth: 'required' })
    const handler = routes[0]!.handler

    const health = await invoke(handler, 'GET', '/kidpilot/health')
    expect(health.status).toBe(200)
    expect(health.json).toMatchObject({ ok: true, storageBackend: 'json', maxHintAttempts: 3 })

    const created = await invoke(handler, 'POST', '/kidpilot/sessions', {
      title: 'Route test',
      grade: 7,
      sourceMeta: { fileName: 'page.jpg', pageCount: 1 },
      questions: [
        { questionKey: 'q1', stem: '2x+4=10', studentAnswer: 'x=2', ocrConfidence: 0.98 },
        { questionKey: 'q2', stem: '1+1', studentAnswer: '2' },
      ],
    })
    expect(created.status).toBe(200)
    expect(created.json).toMatchObject({ ok: true, status: 'created', questionCount: 2 })
    const sessionId = created.json.sessionId as string

    const recorded = await invoke(handler, 'POST', `/kidpilot/sessions/${sessionId}/results`, {
      questionKey: 'q1',
      isCorrect: false,
      gradingSource: 'deterministic',
      mistakeType: 'calculation',
      topicIds: ['@xiaoyang111222/cn-math-taxonomy:cnm_701'],
      prerequisiteIds: ['@xiaoyang111222/cn-math-taxonomy:cnm_700'],
      standardAnswer: 'x = 3',
      fullSolution: '2x = 6, x = 3',
    })
    expect(recorded.status).toBe(200)
    expect(recorded.json).toMatchObject({ ok: true, tutorPhase: 'hint_1', sessionStatus: 'graded' })
    await invoke(handler, 'POST', `/kidpilot/sessions/${sessionId}/results`, {
      questionKey: 'q2', isCorrect: true, gradingSource: 'deterministic',
    })

    const detail = await invoke(handler, 'GET', `/kidpilot/sessions/${sessionId}`)
    expect(detail.status).toBe(200)
    expect(detail.json.session.status).toBe('graded')
    expect(detail.json.questions[0].standardAnswer).toBeUndefined()
    expect(detail.json.summary.stats).toEqual({ total: 2, correct: 1, incorrect: 1, needsReview: 0 })

    const context = await invoke(handler, 'GET', `/kidpilot/sessions/${sessionId}/context?questionKey=q1`)
    expect(context.status).toBe(200)
    expect(context.json.context.tutorPhase).toBe('hint_1')
    expect('standardAnswer' in context.json.context).toBe(false)

    for (let attempt = 0; attempt < 3; attempt += 1) {
      const advanced = await invoke(handler, 'POST', `/kidpilot/sessions/${sessionId}/advance`, {
        questionKey: 'q1', outcome: 'incorrect', studentReplySummary: 'still stuck',
      })
      expect(advanced.status).toBe(200)
    }
    const revealed = await invoke(handler, 'GET', `/kidpilot/sessions/${sessionId}/context?questionKey=q1`)
    expect(revealed.json.context.tutorPhase).toBe('reveal')
    expect(revealed.json.context.standardAnswer).toBe('x = 3')

    const summary = await invoke(handler, 'GET', `/kidpilot/sessions/${sessionId}/summary`)
    expect(summary.status).toBe(200)
    expect(summary.json).toMatchObject({
      ok: true,
      status: 'completed',
      stats: { total: 2, correct: 1, incorrect: 1, needsReview: 0 },
      mistakeBreakdown: { calculation: 1 },
    })

    const list = await invoke(handler, 'GET', '/kidpilot/sessions')
    expect(list.status).toBe(200)
    expect(list.json.sessions).toHaveLength(1)

    const missing = await invoke(handler, 'GET', '/kidpilot/sessions/not-found')
    expect(missing.status).toBe(404)
    expect(missing.json.code).toBe('KIDPILOT_SESSION_NOT_FOUND')

    const second = await invoke(handler, 'POST', '/kidpilot/sessions', {
      questions: [{ questionKey: 'q1', stem: '题', studentAnswer: '答' }],
    })
    const invalidId = await invoke(handler, 'POST', `/kidpilot/sessions/${second.json.sessionId}/results`, {
      questionKey: 'q1', isCorrect: false, gradingSource: 'llm_inferred', topicIds: ['raw-id'],
    })
    expect(invalidId.status).toBe(400)
    expect(invalidId.json.code).toBe('KIDPILOT_INVALID_CANONICAL_ID')

    await fiber.dispose()
    expect(routes[0]!.disposed).toBe(true)
  })

  it('ships a client bundle envelope with sidebar and main page registrations', () => {
    const source = readFileSync(
      resolve(fileURLToPath(new URL('..', import.meta.url)), 'apps/dsh-plugin/src/client/index.cjs'),
      'utf8',
    )
    const fakeReact = {
      createElement: (...args: unknown[]) => args,
      Fragment: 'Fragment',
      useState: (initial: unknown) => [typeof initial === 'function' ? (initial as () => unknown)() : initial, () => {}],
      useEffect: () => {},
      useCallback: (callback: unknown) => callback,
    }
    const moduleExports: { name?: string; inject?: string[]; apply?: (ctx: unknown) => void } = {}
    const module = { exports: moduleExports }
    new Function('require', 'exports', 'module', source)(
      (id: string) => {
        if (id === 'react') return fakeReact
        throw new Error(`unexpected require ${id}`)
      },
      moduleExports,
      module,
    )
    expect(moduleExports.name).toBe('kidpilot')
    expect(moduleExports.inject).toEqual(['slots'])
    const registered: string[] = []
    const ctx = {
      effect: (callback: () => unknown) => { callback() },
      slots: {
        inject: (_name: string, callback: () => unknown) => { callback() },
        register: (options: { name: string; key?: string; id?: string }) => {
          registered.push(`${options.name}:${options.key || options.id}`)
          return () => {}
        },
      },
      get: () => undefined,
      logger: { info: () => {} },
    }
    moduleExports.apply!(ctx)
    expect(registered).toEqual(['main:kidpilot:workbench', 'sidebar.panellist:kidpilot:workbench'])
    const manifest = JSON.parse(readFileSync(
      resolve(fileURLToPath(new URL('..', import.meta.url)), 'apps/dsh-plugin/package.json'),
      'utf8',
    )) as { exports?: Record<string, unknown>; dsh?: { client?: { platform?: string } } }
    expect(manifest.exports?.['./client']).toBeDefined()
    expect(manifest.dsh?.client?.platform).toBe('web')
  })
})
