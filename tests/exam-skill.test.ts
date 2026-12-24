import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import {
  bundledExamSkillDir,
  EXAM_SKILL_NAME,
  EXAM_SKILL_PROVIDER,
  EXAM_SKILL_RANK,
  parseExamSkillMarkdown,
  registerExamTypesetSkill,
} from '../apps/dsh-plugin/src/exam-skill.js'
import * as plugin from '../apps/dsh-plugin/src/index.js'

interface FakeProvider {
  name: string
  list(options?: { signal?: AbortSignal }): Promise<Array<Record<string, unknown>>>
  get(candidate: Record<string, unknown>, options?: { signal?: AbortSignal }): Promise<Record<string, unknown> | undefined>
}

interface MockRegistry {
  providers: Map<string, FakeProvider>
  signals: AbortSignal[]
  registerProvider(create: (control: { signal: AbortSignal; invalidate: () => void }) => FakeProvider): () => void
  invalidateCount: () => number
}

function createMockRegistry(): MockRegistry {
  const providers = new Map<string, FakeProvider>()
  const signals: AbortSignal[] = []
  let invalidations = 0
  return {
    providers,
    signals,
    invalidateCount: () => invalidations,
    registerProvider(create) {
      const lifecycle = new AbortController()
      signals.push(lifecycle.signal)
      const provider = create({
        signal: lifecycle.signal,
        invalidate() {
          invalidations += 1
        },
      })
      providers.set(provider.name, provider)
      let active = true
      return () => {
        if (!active) return
        active = false
        providers.delete(provider.name)
        lifecycle.abort()
      }
    },
  }
}

const tempDirs: string[] = []
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kidpilot-exam-skill-'))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('bundled exam-paper-typesetter skill registration', () => {
  it('ships SKILL.md inside the package with valid frontmatter and script paths', () => {
    const skillDir = bundledExamSkillDir()
    const raw = readFileSync(join(skillDir, 'SKILL.md'), 'utf8')
    const parsed = parseExamSkillMarkdown(raw)
    expect(parsed.name).toBe(EXAM_SKILL_NAME)
    expect(parsed.description).not.toContain('<')
    expect(parsed.description).not.toContain('>')
    expect(parsed.body.startsWith('---')).toBe(false)
    expect(parsed.body).toContain('build_exam.py')
    expect(parsed.body).toContain('绝不安装')
  })

  it('registers an in-memory provider whose list/get read from disk and cleans up on dispose', async () => {
    const ctx = new Context()
    const mock = createMockRegistry()
    ctx.provide('skills', mock as never)

    registerExamTypesetSkill(ctx, { enabled: true })
    expect(mock.providers.size).toBe(1)
    const provider = mock.providers.get(EXAM_SKILL_PROVIDER)!
    expect(provider).toBeDefined()

    const candidates = await provider.list()
    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toMatchObject({
      name: EXAM_SKILL_NAME,
      provider: EXAM_SKILL_PROVIDER,
      rank: EXAM_SKILL_RANK,
      invocation: { modelInvocable: true, userInvocable: true },
    })

    const def = await provider.get(candidates[0]!)
    expect(def).toBeDefined()
    expect(String(def!.content)).toContain('exam_spec.json')
    expect(def!.resourceBase).toEqual({ kind: 'directory', path: bundledExamSkillDir() })

    await ctx.fiber.dispose()
    expect(mock.providers.size).toBe(0)
    expect(mock.signals[0]!.aborted).toBe(true)
  })

  it('serves hot-edited SKILL.md content from an override directory', async () => {
    const dir = makeTempDir()
    const skillFile = join(dir, 'SKILL.md')
    writeFileSync(skillFile, '---\nname: exam-paper-typesetter\ndescription: "v1"\n---\n第一版正文\n', 'utf8')

    const ctx = new Context()
    const mock = createMockRegistry()
    ctx.provide('skills', mock as never)
    registerExamTypesetSkill(ctx, { skillDir: dir })
    const provider = mock.providers.get(EXAM_SKILL_PROVIDER)!
    const [cand] = await provider.list()
    const v1 = await provider.get(cand!)
    expect(v1!.content).toBe('第一版正文')

    writeFileSync(skillFile, '---\nname: exam-paper-typesetter\ndescription: "v2"\n---\n第二版正文已热更新\n', 'utf8')
    const v2 = await provider.get(cand!)
    expect(v2!.content).toBe('第二版正文已热更新')
    await ctx.fiber.dispose()
  })

  it('degrades safely when skills service is absent or disabled', async () => {
    const bare = new Context()
    expect(() => registerExamTypesetSkill(bare)).not.toThrow()
    await bare.fiber.dispose()

    const ctx = new Context()
    const mock = createMockRegistry()
    ctx.provide('skills', mock as never)
    registerExamTypesetSkill(ctx, { enabled: false })
    expect(mock.providers.size).toBe(0)
    await ctx.fiber.dispose()
  })

  it('mounts and disposes through full plugin apply with examSkillEnabled flag and HMR reload', async () => {
    const ctx = new Context()
    const mock = createMockRegistry()
    ctx.provide('skills', mock as never)
    ctx.provide('tools', {
      register(tool: ToolDefinition) {
        void tool
        return () => {}
      },
    } as never)
    const storageDir = makeTempDir()

    const fiber = await ctx.plugin(plugin, { storageDir, examSkillEnabled: true })
    expect(mock.providers.size).toBe(1)
    await fiber.dispose()
    expect(mock.providers.size).toBe(0)

    const second = await ctx.plugin(plugin, { storageDir, examSkillEnabled: false })
    expect(mock.providers.size).toBe(0)
    await second.dispose()
  })
})
