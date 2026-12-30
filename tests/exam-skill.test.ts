import { afterEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import {
  bundledExamSkillDir,
  bundledTutorSkillDir,
  bundledVariantSkillDir,
  EXAM_SKILL_NAME,
  EXAM_SKILL_PROVIDER,
  EXAM_SKILL_RANK,
  parseExamSkillMarkdown,
  registerExamTypesetSkill,
  registerTutorSkill,
  registerVariantSkill,
  TUTOR_SKILL_NAME,
  TUTOR_SKILL_PROVIDER,
  VARIANT_SKILL_NAME,
  VARIANT_SKILL_PROVIDER,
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
    expect(parsed.description.length).toBeLessThanOrEqual(1024)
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

  it('Node launcher reports candidates as JSON without requiring Python to start', () => {
    const dir = makeTempDir()
    const missing = join(dir, 'missing-python.exe')
    const launcher = join(bundledExamSkillDir(), 'scripts', 'exam.mjs')
    const res = spawnSync(process.execPath, [launcher, 'doctor', '--json'], {
      encoding: 'utf8',
      env: { ...process.env, KIDPILOT_EXAM_PYTHON: missing },
      timeout: 30000,
    })
    expect(res.stdout, res.stderr).toBeTruthy()
    const report = JSON.parse(res.stdout) as {
      ok: boolean
      env: { KIDPILOT_EXAM_PYTHON: string | null }
      pythonCandidates: Array<{ source: string; exists: boolean; ok: boolean }>
      node: { candidates: unknown[] }
      skillRoot: string
    }
    expect(report.env.KIDPILOT_EXAM_PYTHON).toBe(missing)
    expect(report.pythonCandidates[0]).toMatchObject({
      source: 'env KIDPILOT_EXAM_PYTHON',
      exists: false,
      ok: false,
    })
    expect(report.node.candidates.length).toBeGreaterThan(0)
    expect(report.skillRoot).toBe(bundledExamSkillDir())
    expect(res.status === 0 || res.status === 2).toBe(true)
  })

  it('portable runtime setup requires explicit consent and never downloads in plan mode', () => {
    const dir = makeTempDir()
    const cacheRoot = join(dir, 'runtime-cache')
    const script = join(bundledExamSkillDir(), 'scripts', 'setup_runtime.mjs')
    const res = spawnSync(process.execPath, [script, '--json', '--dest', cacheRoot], {
      encoding: 'utf8',
      timeout: 30000,
    })
    expect(res.status, res.stderr).toBe(3)
    const plan = JSON.parse(res.stdout) as {
      consentRequired: boolean
      release: string
      pythonVersion: string
      packages: Record<string, string>
      cacheRoot: string
      runtimeDir: string
      url: string
      systemChanges: string
    }
    expect(plan.consentRequired).toBe(true)
    expect(plan.pythonVersion).toBe('3.12.16')
    expect(plan.packages).toEqual({ 'python-docx': '1.2.0', Pillow: '12.3.0', lxml: '6.1.3' })
    expect(plan.cacheRoot).toBe(cacheRoot)
    expect(plan.runtimeDir.startsWith(cacheRoot)).toBe(true)
    expect(plan.url).toContain('python-build-standalone/releases/download/')
    expect(plan.systemChanges).toContain('never edits PATH')
    expect(existsSync(cacheRoot)).toBe(false)
  })

  it('pure-Node tar.gz extractor handles files and rejects path traversal', () => {
    const script = join(bundledExamSkillDir(), 'scripts', 'setup_runtime.mjs')
    const runExtract = (archiveBytes: Buffer, dest: string): { count?: number; error?: string } => {
      const archive = join(makeTempDir(), 'input.tar.gz')
      writeFileSync(archive, archiveBytes)
      // Import through a child Node process: Vitest's vite-node runner executes
      // the module with vm.Script, which rejects the script's leading shebang.
      const res = spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          [
            "import { readFileSync } from 'node:fs'",
            "import { pathToFileURL } from 'node:url'",
            'const [scriptPath, gzPath, destDir] = process.argv.slice(2)',
            'const mod = await import(pathToFileURL(scriptPath).href)',
            'try {',
            '  const count = mod.extractTarGzBuffer(readFileSync(gzPath), destDir)',
            '  process.stdout.write(JSON.stringify({ count }))',
            '} catch (error) {',
            "  process.stdout.write(JSON.stringify({ error: String(error && error.message ? error.message : error) }))",
            '}',
          ].join('\n'),
          'extract-test',
          script,
          archive,
          dest,
        ],
        { encoding: 'utf8', timeout: 30000 },
      )
      expect(res.status, res.stderr).toBe(0)
      return JSON.parse(res.stdout) as { count?: number; error?: string }
    }
    const header = (name: string, size: number, type = '0'): Buffer => {
      const h = Buffer.alloc(512)
      h.write(name, 0, 100, 'utf8')
      h.write('0000644\0', 100, 8, 'ascii')
      h.write('0000000\0', 108, 8, 'ascii')
      h.write('0000000\0', 116, 8, 'ascii')
      h.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 12, 'ascii')
      h.write('00000000000\0', 136, 12, 'ascii')
      h.write('        ', 148, 8, 'ascii')
      h.write(type, 156, 1, 'ascii')
      h.write('ustar\0', 257, 6, 'ascii')
      h.write('00', 263, 2, 'ascii')
      return h
    }
    const pad = (n: number): Buffer => Buffer.alloc((512 - (n % 512)) % 512)
    const body = Buffer.from('hi')
    const tar = Buffer.concat([
      header('pkg/', 0, '5'),
      header('pkg/hello.txt', body.length),
      body,
      pad(body.length),
      Buffer.alloc(1024),
    ])
    const dest = join(makeTempDir(), 'extract')
    expect(runExtract(gzipSync(tar), dest)).toEqual({ count: 2 })
    expect(readFileSync(join(dest, 'pkg', 'hello.txt'), 'utf8')).toBe('hi')

    const evil = Buffer.from('nope')
    const evilTar = Buffer.concat([
      header('../evil.txt', evil.length),
      evil,
      pad(evil.length),
      Buffer.alloc(1024),
    ])
    expect(runExtract(gzipSync(evilTar), join(makeTempDir(), 'evil')).error).toMatch(/Unsafe tar entry/)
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
    expect(mock.providers.size).toBe(3)
    expect(mock.providers.has(EXAM_SKILL_PROVIDER)).toBe(true)
    expect(mock.providers.has(VARIANT_SKILL_PROVIDER)).toBe(true)
    expect(mock.providers.has(TUTOR_SKILL_PROVIDER)).toBe(true)
    await fiber.dispose()
    expect(mock.providers.size).toBe(0)

    const second = await ctx.plugin(plugin, { storageDir, examSkillEnabled: false })
    expect(mock.providers.size).toBe(2)
    expect(mock.providers.has(VARIANT_SKILL_PROVIDER)).toBe(true)
    expect(mock.providers.has(TUTOR_SKILL_PROVIDER)).toBe(true)
    await second.dispose()

    const third = await ctx.plugin(plugin, {
      storageDir, examSkillEnabled: false, variantSkillEnabled: false, tutorSkillEnabled: false,
    })
    expect(mock.providers.size).toBe(0)
    await third.dispose()

    const fourth = await ctx.plugin(plugin, {
      storageDir, examSkillEnabled: false, variantSkillEnabled: true, tutorSkillEnabled: false,
    })
    expect(mock.providers.size).toBe(1)
    expect(mock.providers.has(VARIANT_SKILL_PROVIDER)).toBe(true)
    await fourth.dispose()
    expect(mock.providers.size).toBe(0)

    const fifth = await ctx.plugin(plugin, { storageDir, tutorSkillEnabled: true })
    expect(mock.providers.has(TUTOR_SKILL_PROVIDER)).toBe(true)
    await fifth.dispose()
    expect(mock.providers.size).toBe(0)
  })

  it('registers the bundled socratic-tutor skill in memory with anti-spoiler and tool rules', async () => {
    const skillDir = bundledTutorSkillDir()
    const raw = readFileSync(join(skillDir, 'SKILL.md'), 'utf8')
    const parsed = parseExamSkillMarkdown(raw, { name: TUTOR_SKILL_NAME, description: 'tutor' })
    expect(parsed.name).toBe(TUTOR_SKILL_NAME)
    expect(parsed.description).toContain('启发辅导')
    expect(parsed.description.length).toBeLessThanOrEqual(1024)
    expect(parsed.body).toContain('result.json')
    expect(parsed.body).toContain('kidpilot_get_tutor_state')
    expect(parsed.body).toContain('unlockedSolution')
    expect(parsed.body).toContain('turnToken')
    expect(parsed.body).toContain('题目指定了算理')
    expect(parsed.body).toContain('不嘴硬')
    expect(parsed.body).toContain('每轮工作流程')
    expect(parsed.body).toContain('1–60 字')
    expect(parsed.body).toContain('1–800 字')
    expect(parsed.body).toContain('个人隐私')

    const ctx = new Context()
    const mock = createMockRegistry()
    ctx.provide('skills', mock as never)
    registerTutorSkill(ctx, { enabled: true })
    expect(mock.providers.size).toBe(1)
    const provider = mock.providers.get(TUTOR_SKILL_PROVIDER)!
    expect(provider).toBeDefined()
    const candidates = await provider.list()
    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toMatchObject({
      name: TUTOR_SKILL_NAME,
      provider: TUTOR_SKILL_PROVIDER,
      invocation: { modelInvocable: true, userInvocable: true },
    })
    const def = await provider.get(candidates[0]!)
    expect(String(def!.content)).toContain('启发')
    expect(def!.resourceBase).toEqual({ kind: 'directory', path: skillDir })
    await ctx.fiber.dispose()
    expect(mock.providers.size).toBe(0)
  })

  it('registers the bundled variant-designer skill in memory and reads it from disk', async () => {
    const skillDir = bundledVariantSkillDir()
    const raw = readFileSync(join(skillDir, 'SKILL.md'), 'utf8')
    const parsed = parseExamSkillMarkdown(raw, { name: VARIANT_SKILL_NAME, description: 'variant' })
    expect(parsed.name).toBe(VARIANT_SKILL_NAME)
    expect(parsed.description).not.toContain('<')
    expect(parsed.description).not.toContain('>')
    expect(parsed.description).toContain('变式练习')
    expect(parsed.description.length).toBeLessThanOrEqual(1024)
    expect(parsed.body).toContain('result.json')
    expect(parsed.body).toContain('同知识点')
    expect(parsed.body).toContain('隐私')
    expect(parsed.body).toContain('context.json')
    expect(parsed.body).not.toContain('references/')

    const ctx = new Context()
    const mock = createMockRegistry()
    ctx.provide('skills', mock as never)
    registerVariantSkill(ctx, { enabled: true })
    expect(mock.providers.size).toBe(1)
    const provider = mock.providers.get(VARIANT_SKILL_PROVIDER)!
    expect(provider).toBeDefined()
    const candidates = await provider.list()
    expect(candidates).toHaveLength(1)
    expect(candidates[0]).toMatchObject({
      name: VARIANT_SKILL_NAME,
      provider: VARIANT_SKILL_PROVIDER,
      invocation: { modelInvocable: true, userInvocable: true },
    })
    const def = await provider.get(candidates[0]!)
    expect(String(def!.content)).toContain('举一反三')
    expect(def!.resourceBase).toEqual({ kind: 'directory', path: skillDir })
    await ctx.fiber.dispose()
    expect(mock.providers.size).toBe(0)
  })
})
