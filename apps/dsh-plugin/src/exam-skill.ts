import { existsSync, readFileSync, watch, type FSWatcher } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'

/** Canonical skill name loaded by agents through the `skill` tool. */
export const EXAM_SKILL_NAME = 'exam-paper-typesetter'
/** Provider label registered inside DSH's skill registry. */
export const EXAM_SKILL_PROVIDER = 'kidpilot-bundled'
/** Bundled skill rank: project/user/custom skills can override this bundled version. */
export const EXAM_SKILL_RANK = 600
/** Canonical skill name of the bundled variant designer. */
export const VARIANT_SKILL_NAME = 'variant-designer'
/** Provider label for the bundled variant skill (distinct provider from the exam skill). */
export const VARIANT_SKILL_PROVIDER = 'kidpilot-bundled-variant'
/** Bundled skill rank for the variant designer. */
export const VARIANT_SKILL_RANK = 600
/** Canonical skill name of the bundled Socratic tutor. */
export const TUTOR_SKILL_NAME = 'socratic-tutor'
/** Provider label for the bundled Socratic tutor skill. */
export const TUTOR_SKILL_PROVIDER = 'kidpilot-bundled-tutor'
/** Bundled skill rank for the Socratic tutor. */
export const TUTOR_SKILL_RANK = 600

interface BundledSkillSpec {
  skillName: string
  description: string
  envVar: string
  bundledDir: () => string
  providerName: string
  rank: number
}

const EXAM_SKILL_SPEC: BundledSkillSpec = {
  skillName: EXAM_SKILL_NAME,
  description: '将错题排版为可打印的 A4 纵向纯黑 Word（.docx）试卷。',
  envVar: 'KIDPILOT_EXAM_SKILL_DIR',
  bundledDir: () => bundledExamSkillDir(),
  providerName: EXAM_SKILL_PROVIDER,
  rank: EXAM_SKILL_RANK,
}

const VARIANT_SKILL_SPEC: BundledSkillSpec = {
  skillName: VARIANT_SKILL_NAME,
  description: '为一道错题设计同知识点、不同数字或情境的变式题，并写出可回代验算的答案与分步解析。当 KidPilot 需要围绕一道错题生成举一反三的变式练习时使用。',
  envVar: 'KIDPILOT_VARIANT_SKILL_DIR',
  bundledDir: () => bundledVariantSkillDir(),
  providerName: VARIANT_SKILL_PROVIDER,
  rank: VARIANT_SKILL_RANK,
}

const TUTOR_SKILL_SPEC: BundledSkillSpec = {
  skillName: TUTOR_SKILL_NAME,
  description: '在多轮对话中用苏格拉底式提问启发孩子自己解开错题，一次只推进一步，忠于题目要求与课本方法，绝不提前剧透答案。当 KidPilot 为一道错题开启启发辅导、需要逐轮引导孩子思考而不是直接讲解时使用。',
  envVar: 'KIDPILOT_TUTOR_SKILL_DIR',
  bundledDir: () => bundledTutorSkillDir(),
  providerName: TUTOR_SKILL_PROVIDER,
  rank: TUTOR_SKILL_RANK,
}

interface SkillInvocationPolicy {
  modelInvocable: boolean
  userInvocable: boolean
}

interface ExamSkillSummary {
  name: string
  description: string
  invocation: SkillInvocationPolicy
  source: 'bundled'
  provider: string
  path: string
}

interface ExamSkillCandidate extends ExamSkillSummary {
  rank: number
  locator: string
}

interface ExamSkillDefinition extends ExamSkillSummary {
  content: string
  resourceBase: { kind: 'directory'; path: string }
}

interface SkillProviderControl {
  signal: AbortSignal
  invalidate(): void
}

interface ExamSkillProvider {
  name: string
  list(options?: { signal?: AbortSignal }): Promise<ExamSkillCandidate[]>
  get(candidate: ExamSkillCandidate, options?: { signal?: AbortSignal }): Promise<ExamSkillDefinition | undefined>
}

interface SkillsRegistryLike {
  registerProvider(create: (control: SkillProviderControl) => ExamSkillProvider): () => void
}

/** Parsed bundled SKILL.md frontmatter and Markdown instruction body. */
export interface ParsedExamSkillDocument {
  name: string
  description: string
  body: string
}

/** Options controlling bundled exam Skill registration. */
export interface RegisterExamSkillOptions {
  /** Defaults to config `examSkillEnabled`; pass `false` to skip registration. */
  enabled?: boolean
  /** Override directory containing SKILL.md (defaults to the skill shipped inside this package). */
  skillDir?: string
  /** Provider name in DSH's skill registry; defaults to `kidpilot-bundled`. */
  providerName?: string
}

/**
 * Resolve the exam Skill directory bundled with the plugin package.
 * Works from both `src/` and compiled `lib/` (sibling of both directories).
 * @returns absolute path to `<package>/skills/exam-paper-typesetter`.
 */
export function bundledExamSkillDir(): string {
  return fileURLToPath(new URL('../skills/exam-paper-typesetter', import.meta.url))
}

/**
 * Resolve the variant-designer Skill directory bundled with the plugin package.
 * @returns absolute path to `<package>/skills/variant-designer`.
 */
export function bundledVariantSkillDir(): string {
  return fileURLToPath(new URL('../skills/variant-designer', import.meta.url))
}

/**
 * Resolve the socratic-tutor Skill directory bundled with the plugin package.
 * @returns absolute path to `<package>/skills/socratic-tutor`.
 */
export function bundledTutorSkillDir(): string {
  return fileURLToPath(new URL('../skills/socratic-tutor', import.meta.url))
}

function unquote(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed) as string
    } catch {
      return trimmed.slice(1, -1)
    }
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1)
  }
  return trimmed
}

/**
 * Parse the single-line frontmatter fields and body of the bundled SKILL.md.
 * @param raw - raw file contents.
 * @returns parsed name, description, and Markdown body without frontmatter.
 */
export function parseExamSkillMarkdown(
  raw: string,
  defaults: { name?: string; description?: string } = {},
): ParsedExamSkillDocument {
  const normalized = raw.replace(/^\uFEFF/, '')
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(normalized)
  let name = defaults.name ?? EXAM_SKILL_NAME
  let description = defaults.description ?? '将错题排版为可打印的 A4 纵向纯黑 Word（.docx）试卷。'
  let body = normalized.trim()
  if (match) {
    for (const line of match[1]!.split(/\r?\n/)) {
      const kv = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line)
      if (!kv) continue
      if (kv[1] === 'name' && kv[2]!.trim()) name = unquote(kv[2]!)
      if (kv[1] === 'description' && kv[2]!.trim()) description = unquote(kv[2]!)
    }
    body = normalized.slice(match[0].length).trim()
  }
  return { name, description, body }
}

function getSkillsRegistry(ctx: Context): SkillsRegistryLike | undefined {
  try {
    const getter = (ctx as unknown as { get?: (name: string) => unknown }).get
    if (typeof getter !== 'function') return undefined
    const value = getter.call(ctx, 'skills') as SkillsRegistryLike | undefined
    return value && typeof value.registerProvider === 'function' ? value : undefined
  } catch {
    return undefined
  }
}

function logMessage(ctx: Context, level: 'info' | 'warn', message: string): void {
  try {
    const logger = (ctx as unknown as { logger?: Record<string, ((msg: string) => void) | undefined> }).logger
    logger?.[level]?.(message)
  } catch {
    // Logger is optional in minimal test contexts.
  }
}

/**
 * Register the bundled `exam-paper-typesetter` skill in memory with DSH's `ctx.skills` registry.
 * Does not copy anything into `~/.dsh` and never installs Python or packages.
 * Project/user skills with the same name take precedence over this bundled candidate (rank 600).
 * @param ctx - plugin context.
 * @param options - optional enablement, directory, or provider-name overrides.
 */
function registerBundledSkill(ctx: Context, spec: BundledSkillSpec, options: RegisterExamSkillOptions = {}): void {
  if (options.enabled === false) return
  const skillDir = resolve(options.skillDir ?? process.env[spec.envVar] ?? spec.bundledDir())
  const skillFile = join(skillDir, 'SKILL.md')
  if (!existsSync(skillFile)) {
    logMessage(ctx, 'warn', `KidPilot skill SKILL.md not found at ${skillFile}; ${spec.skillName} registration skipped.`)
    return
  }
  const providerName = options.providerName ?? spec.providerName
  const parseDefaults = { name: spec.skillName, description: spec.description }

  const mountInto = (skills: SkillsRegistryLike): void => {
    const disposeProvider = skills.registerProvider((control) => {
      const provider: ExamSkillProvider = {
        name: providerName,
        async list(lookupOptions) {
          if (lookupOptions?.signal?.aborted || control.signal.aborted || !existsSync(skillFile)) return []
          const parsed = parseExamSkillMarkdown(readFileSync(skillFile, 'utf8'), parseDefaults)
          return [{
            name: parsed.name || spec.skillName,
            description: parsed.description,
            invocation: { modelInvocable: true, userInvocable: true },
            source: 'bundled',
            provider: providerName,
            path: skillFile,
            rank: spec.rank,
            locator: skillDir,
          }]
        },
        async get(candidate, lookupOptions) {
          if (lookupOptions?.signal?.aborted || control.signal.aborted || !existsSync(skillFile)) return undefined
          const parsed = parseExamSkillMarkdown(readFileSync(skillFile, 'utf8'), parseDefaults)
          return {
            name: candidate.name || parsed.name || spec.skillName,
            description: parsed.description,
            invocation: { modelInvocable: true, userInvocable: true },
            source: 'bundled',
            provider: providerName,
            path: skillFile,
            content: parsed.body,
            resourceBase: { kind: 'directory', path: skillDir },
          }
        },
      }

      // Hot-reload support without writing files: invalidate catalog cache when SKILL.md changes.
      let watcher: FSWatcher | undefined
      let debounce: ReturnType<typeof setTimeout> | undefined
      try {
        watcher = watch(skillFile, { persistent: false }, () => {
          if (control.signal.aborted) return
          if (debounce) clearTimeout(debounce)
          debounce = setTimeout(() => {
            if (!control.signal.aborted) {
              try {
                control.invalidate()
              } catch {
                // Provider may already be disposed.
              }
            }
          }, 50)
          debounce.unref?.()
        })
        watcher.on('error', () => {
          try { watcher?.close() } catch { /* ignore */ }
        })
        control.signal.addEventListener('abort', () => {
          if (debounce) clearTimeout(debounce)
          try { watcher?.close() } catch { /* ignore */ }
        }, { once: true })
      } catch {
        // Filesystem watching is best-effort; disk is still re-read on every list/get.
      }

      return provider
    })

    // Keep Cordis fiber ownership explicit and HMR-safe.
    ctx.effect(() => () => disposeProvider())
  }

  if (mountIfAvailable(ctx, skillFile, mountInto)) return

  // Optional service not yet started (non-standard mount order): retry briefly on unref'd timers.
  ctx.effect(() => {
    let attempts = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = () => {
      attempts += 1
      if (mountIfAvailable(ctx, skillFile, mountInto) || attempts >= 40) return
      timer = setTimeout(tick, 250)
      timer.unref?.()
    }
    timer = setTimeout(tick, 250)
    timer.unref?.()
    return () => {
      if (timer) clearTimeout(timer)
    }
  })
}

/**
 * Register the bundled `exam-paper-typesetter` skill in memory with DSH's `ctx.skills` registry.
 * Does not copy anything into `~/.dsh` and never installs Python or packages.
 * Project/user skills with the same name take precedence over this bundled candidate (rank 600).
 * @param ctx - plugin context.
 * @param options - optional enablement, directory, or provider-name overrides.
 */
export function registerExamTypesetSkill(ctx: Context, options: RegisterExamSkillOptions = {}): void {
  registerBundledSkill(ctx, EXAM_SKILL_SPEC, options)
}

/**
 * Register the bundled `variant-designer` skill in memory with DSH's `ctx.skills` registry.
 * Uses a separate provider so exam typesetting and variant generation can be toggled independently.
 * @param ctx - plugin context.
 * @param options - optional enablement, directory, or provider-name overrides.
 */
export function registerVariantSkill(ctx: Context, options: RegisterExamSkillOptions = {}): void {
  registerBundledSkill(ctx, VARIANT_SKILL_SPEC, options)
}

/**
 * Register the bundled `socratic-tutor` skill in memory with DSH's `ctx.skills` registry.
 * Uses a separate provider so tutoring guidance can be toggled independently.
 * @param ctx - plugin context.
 * @param options - optional enablement, directory, or provider-name overrides.
 */
export function registerTutorSkill(ctx: Context, options: RegisterExamSkillOptions = {}): void {
  registerBundledSkill(ctx, TUTOR_SKILL_SPEC, options)
}

function mountIfAvailable(
  ctx: Context,
  skillFile: string,
  mountInto: (skills: SkillsRegistryLike) => void,
): boolean {
  const skills = getSkillsRegistry(ctx)
  if (!skills) return false
  try {
    mountInto(skills)
    return true
  } catch (error) {
    logMessage(ctx, 'warn', `KidPilot exam skill registration failed for ${skillFile}: ${String(error)}`)
    return true
  }
}
