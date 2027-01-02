/** Scoped tools offered to KidPilot AI agents (no shell / no approval surface). @module */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import { isCanonicalId } from '../canonical.js'
import { VARIANT_CURRICULUM_CANDIDATES_FILE } from '../variant-knowledge.js'
import type { AiProgressEvent } from './types.js'

/** Maximum text accepted by a single write_file call (512 KiB). */
export const MAX_AGENT_WRITE_BYTES = 512 * 1024
/** Maximum text returned by one read_file call (512 KiB). */
export const MAX_AGENT_READ_BYTES = 512 * 1024
/** Wall-clock limit for one build_exam invocation (4 minutes). */
export const EXAM_BUILD_TIMEOUT_MS = 240_000
const MAX_TOOL_STREAM_BYTES = 16 * 1024

/** Minimal scoped agent context needed to register tools. */
export interface AgentToolContextLike {
  tools: {
    register(tool: ToolDefinition): () => void
  }
}

/** Runtime facts and callbacks available to KidPilot's scoped agent tools. */
export interface AgentToolScope {
  runId: string
  /** Feature owning this run; controls which scoped tools are offered (`variant` has no build/image tools). */
  featureId?: string
  workspaceDir: string
  runDir: string
  artifactsDir: string
  uploadsDir: string
  skillDir: string | null
  getService: (name: string) => unknown
  /** Optional lookup for another registered tool (e.g. curriculum MCP tools); falls back to the `tools` service. */
  getTool?: (name: string) => unknown
  emit: (event: AiProgressEvent) => void
  log?: (message: string) => void
  /** Live feature-built state snapshot for read-only tools (e.g. `kidpilot_get_tutor_state`). */
  getAgentContext?: () => Record<string, unknown>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

function toLabelPath(root: string, target: string): string {
  return relative(root, target).split(sep).join('/') || '.'
}

function resolveAgentBrowsePath(scope: AgentToolScope, raw: string, allowEmpty: boolean): { absolute: string; inSkill: boolean } {
  const text = raw.trim()
  if (!text) {
    if (allowEmpty) return { absolute: resolve(scope.runDir), inSkill: false }
    throw new Error('path 不能为空，且长度不能超过 600 个字符。')
  }
  if (text.length > 600) throw new Error('path 不能为空，且长度不能超过 600 个字符。')
  const candidate = isAbsolute(text) ? resolve(text) : resolve(scope.runDir, text)
  const runRoot = resolve(scope.runDir)
  if (candidate === runRoot || isInside(runRoot, candidate)) return { absolute: candidate, inSkill: false }
  if (scope.skillDir) {
    const skillRoot = resolve(scope.skillDir)
    if (candidate === skillRoot || isInside(skillRoot, candidate)) return { absolute: candidate, inSkill: true }
  }
  throw new Error('只能访问本次运行目录或技能目录内的文件；相对路径按运行目录解析，技能目录请使用绝对路径。')
}

/**
 * Resolve an agent-supplied path for reading: within the run directory or the read-only skill directory.
 * @param scope - tool scope.
 * @param raw - path argument from the model (relative to the run directory, or absolute inside an allowed root).
 * @returns absolute path and whether it points into the skill directory.
 */
export function resolveAgentReadPath(scope: AgentToolScope, raw: string): { absolute: string; inSkill: boolean } {
  return resolveAgentBrowsePath(scope, raw, false)
}

function resolveAgentListPath(scope: AgentToolScope, raw: string): { absolute: string; inSkill: boolean } {
  return resolveAgentBrowsePath(scope, raw, true)
}

/**
 * Resolve an agent-supplied path for writing: strictly inside the run directory.
 * @param scope - tool scope.
 * @param raw - path argument from the model.
 * @returns absolute path inside the run directory.
 */
const RESULT_ONLY_FEATURES = new Set(['tutor', 'topics', 'topic-explain', 'solution', 'mastery', 'review-plan', 'material-parse'])

export function resolveAgentWritePath(scope: AgentToolScope, raw: string): string {
  const text = raw.trim()
  if (!text || text.length > 600) throw new Error('path 不能为空，且长度不能超过 600 个字符。')
  const root = resolve(scope.runDir)
  const candidate = isAbsolute(text) ? resolve(text) : resolve(root, text)
  if (candidate === root || !isInside(root, candidate)) {
    throw new Error('只能写入本次运行目录内的文件；请使用相对运行目录的路径（如 result.json、work/exam_spec.json、artifacts/...）。')
  }
  if (scope.featureId && RESULT_ONLY_FEATURES.has(scope.featureId) && toLabelPath(root, candidate) !== 'result.json') {
    throw new Error(scope.featureId === 'tutor' ? '启发辅导只允许写入运行目录下的 result.json。' : '本次任务只允许写入运行目录下的 result.json。')
  }
  return candidate
}

function resolveAgentImagePath(scope: AgentToolScope, raw: string): { absolute: string; inArtifacts: boolean } {
  const text = raw.trim()
  if (!text || text.length > 600) throw new Error('path 不能为空，且长度不能超过 600 个字符。')
  const candidate = isAbsolute(text) ? resolve(text) : resolve(scope.runDir, text)
  const runRoot = resolve(scope.runDir)
  const artifactsRoot = resolve(scope.artifactsDir)
  const uploadsRoot = resolve(scope.uploadsDir)
  if (candidate === artifactsRoot || isInside(artifactsRoot, candidate)) return { absolute: candidate, inArtifacts: true }
  if (candidate === runRoot || isInside(runRoot, candidate)) return { absolute: candidate, inArtifacts: false }
  if (candidate === uploadsRoot || isInside(uploadsRoot, candidate)) return { absolute: candidate, inArtifacts: false }
  if (scope.skillDir) {
    const skillRoot = resolve(scope.skillDir)
    if (candidate === skillRoot || isInside(skillRoot, candidate)) return { absolute: candidate, inArtifacts: false }
  }
  throw new Error('只能查看本次运行目录、产物目录、原题图片上传目录或技能目录内的图片。')
}

function sniffImageMediaType(data: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | null {
  if (data.length >= 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4E && data[3] === 0x47) return 'image/png'
  if (data.length >= 3 && data[0] === 0xFF && data[1] === 0xD8 && data[2] === 0xFF) return 'image/jpeg'
  if (data.length >= 6 && data.subarray(0, 3).toString('ascii') === 'GIF') return 'image/gif'
  if (data.length >= 12 && data.subarray(0, 4).toString('ascii') === 'RIFF' && data.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  return null
}

function listPreviewPages(artifactsDir: string, family: 'preview-student' | 'preview-merged'): string[] {
  const root = join(artifactsDir, family)
  if (!existsSync(root)) return []
  let versions: string[] = []
  try {
    versions = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && /^preview_v\d+$/.test(entry.name))
      .map((entry) => entry.name)
      .sort((a, b) => Number(a.slice('preview_v'.length)) - Number(b.slice('preview_v'.length)))
  } catch {
    return []
  }
  const latest = versions[versions.length - 1]
  if (!latest) return []
  const dir = join(root, latest)
  try {
    return readdirSync(dir)
      .filter((name) => /^page-\d+\.png$/.test(name))
      .sort()
      .map((name) => join(dir, name))
  } catch {
    return []
  }
}

function listArtifactTopFiles(artifactsDir: string): Array<{ name: string; bytes: number }> {
  if (!existsSync(artifactsDir)) return []
  try {
    return readdirSync(artifactsDir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => ({ name: entry.name, bytes: statSync(join(artifactsDir, entry.name)).size }))
      .sort((a, b) => a.name.localeCompare(b.name))
  } catch {
    return []
  }
}

function cropTail(text: string, max = 3000): string {
  return text.length > max ? `…${text.slice(text.length - max)}` : text
}

interface BuildRunResult {
  exitCode: number | null
  timedOut: boolean
  aborted: boolean
  stdoutTail: string
  stderrTail: string
  signal?: string
}

function runExamScript(scope: AgentToolScope, specAbsolute: string, signal: AbortSignal): Promise<BuildRunResult> {
  return new Promise((resolvePromise) => {
    const skillDir = scope.skillDir
    if (!skillDir) {
      resolvePromise({ exitCode: null, timedOut: false, aborted: false, stdoutTail: '', stderrTail: '未找到试卷排版技能目录。' })
      return
    }
    const script = join(skillDir, 'scripts', 'exam.mjs')
    if (!existsSync(script)) {
      resolvePromise({ exitCode: null, timedOut: false, aborted: false, stdoutTail: '', stderrTail: `未找到技能脚本：${script}` })
      return
    }
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(process.execPath, [script, 'build', specAbsolute, '-o', scope.artifactsDir, '--render', '--render-student'], {
        cwd: scope.runDir,
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      resolvePromise({ exitCode: null, timedOut: false, aborted: false, stdoutTail: '', stderrTail: `无法启动排版脚本：${error instanceof Error ? error.message : String(error)}` })
      return
    }
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let aborted = false
    let settled = false
    const append = (current: string, chunk: Buffer): string => cropTail(current + chunk.toString('utf8'), MAX_TOOL_STREAM_BYTES)
    child.stdout?.on('data', (chunk: Buffer) => { stdout = append(stdout, chunk) })
    child.stderr?.on('data', (chunk: Buffer) => { stderr = append(stderr, chunk) })
    const killTree = (): void => {
      try { child.kill() } catch { /* best-effort */ }
      try { child.kill('SIGKILL') } catch { /* best-effort */ }
    }
    const timer = setTimeout(() => {
      timedOut = true
      killTree()
    }, EXAM_BUILD_TIMEOUT_MS)
    timer.unref?.()
    const onAbort = (): void => {
      aborted = true
      killTree()
    }
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
    const finish = (result: BuildRunResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      resolvePromise(result)
    }
    child.on('error', (error) => {
      finish({ exitCode: null, timedOut, aborted, stdoutTail: stdout, stderrTail: cropTail(`${stderr}\n${error.message}`) })
    })
    child.on('close', (code, closeSignal) => {
      finish({
        exitCode: code,
        timedOut,
        aborted,
        stdoutTail: stdout,
        stderrTail: stderr,
        ...(closeSignal ? { signal: String(closeSignal) } : {}),
      })
    })
  })
}

function imageOutputSchema(): Record<string, unknown> {
  return {
    type: 'object',
    additionalProperties: false,
    properties: {
      path: { type: 'string', required: true },
      image: {
        type: 'object',
        additionalProperties: false,
        required: true,
        properties: {
          attachmentId: { type: 'string', required: true },
          mediaType: { type: 'string', required: true },
          bytes: { type: 'integer', required: true },
          width: { type: 'integer', required: true },
          height: { type: 'integer', required: true },
          name: { type: 'string' },
        },
      },
    },
  }
}

const CURRICULUM_SEARCH_TOOL = 'mcp__kidpilot__search_topics'
const CURRICULUM_TOPIC_TOOL = 'mcp__kidpilot__get_topic'
const CURRICULUM_PREREQ_TOOL = 'mcp__kidpilot__get_prerequisites'
const CURRICULUM_SUBJECT_ALIASES: Record<string, string> = {
  '数学': 'math',
  '语文': 'chinese',
  '英语': 'english',
  '生物': 'biology',
  '物理': 'physics',
  '化学': 'chemistry',
  '历史': 'history',
  '地理': 'geography',
  '政治': 'politics',
  '道德与法治': 'politics',
  math: 'math',
  mathematics: 'math',
  chinese: 'chinese',
  english: 'english',
  biology: 'biology',
  physics: 'physics',
  chemistry: 'chemistry',
  history: 'history',
  geography: 'geography',
  politics: 'politics',
}

function curriculumSubjectOf(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const text = raw.trim()
  if (!text) return ''
  return CURRICULUM_SUBJECT_ALIASES[text] ?? CURRICULUM_SUBJECT_ALIASES[text.toLowerCase()] ?? text.toLowerCase()
}

function curriculumGradeOf(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(Math.trunc(raw))
  if (typeof raw !== 'string') return ''
  const term = raw.trim()
  if (!term) return ''
  if (/^\d{1,2}$/.test(term)) return String(Number(term))
  if (term.includes('学前')) return '学前'
  const numerals: Record<string, number> = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 }
  const chinese = /([一二三四五六七八九])年级/.exec(term)
  if (chinese) return String(numerals[chinese[1]!]!)
  const digits = /(\d{1,2})\s*年级/.exec(term)
  if (digits) return String(Number(digits[1]))
  const junior = /初([一二三])/.exec(term)
  if (junior) return String(6 + numerals[junior[1]!]!)
  const senior = /高([一二三])/.exec(term)
  if (senior) return String(9 + numerals[senior[1]!]!)
  return term
}

interface ExecutableToolLike {
  execute?: (args: Record<string, unknown>, exec: { signal: AbortSignal }) => unknown
}

function resolveCurriculumTool(scope: AgentToolScope, toolName: string): ExecutableToolLike | undefined {
  try {
    const direct = scope.getTool?.(toolName) as ExecutableToolLike | undefined
    if (direct && typeof direct.execute === 'function') return direct
  } catch {
    // Fall through to the tools service.
  }
  try {
    const service = scope.getService('tools') as { get?: (name: string) => unknown } | undefined
    const tool = service && typeof service.get === 'function' ? service.get(toolName) as ExecutableToolLike | undefined : undefined
    if (tool && typeof tool.execute === 'function') return tool
  } catch {
    // Curriculum tooling is optional.
  }
  return undefined
}

function readToolText(value: unknown): string | undefined {
  if (!isRecord(value) || !Array.isArray(value.content)) return undefined
  const block = value.content.find((entry) => isRecord(entry) && entry.type === 'text' && typeof entry.text === 'string')
  return isRecord(block) && typeof block.text === 'string' ? block.text : undefined
}

function parseCurriculumToolJson(value: unknown): unknown {
  if (isRecord(value) && isRecord(value.structuredContent) && Object.keys(value.structuredContent).length > 0) {
    return value.structuredContent
  }
  const text = readToolText(value)
  if (!text) throw new Error('课程数据服务没有返回可用结果。')
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('课程数据服务返回的结果无法解析。')
  }
}

interface CurriculumTopicCandidate {
  id: string
  name: string
  subject: string
  grade: string
  semester: string
  domain: string
  chapter: string
  type: string
  description: string
}

function projectCurriculumTopic(topic: Record<string, unknown>): CurriculumTopicCandidate {
  const description = typeof topic.description === 'string' ? topic.description.trim() : ''
  return {
    id: typeof topic.id === 'string' ? topic.id : '',
    name: typeof topic.name === 'string' ? topic.name : '',
    subject: typeof topic.subject === 'string' ? topic.subject : '',
    grade: topic.grade === undefined || topic.grade === null ? '' : String(topic.grade),
    semester: typeof topic.semester === 'string' ? topic.semester : '',
    domain: typeof topic.domain === 'string' ? topic.domain : '',
    chapter: typeof topic.chapter === 'string' ? topic.chapter : '',
    type: typeof topic.type === 'string' ? topic.type : '',
    description: description.length > 160 ? `${description.slice(0, 160)}…` : description,
  }
}

function recordCurriculumCandidates(scope: AgentToolScope, items: CurriculumTopicCandidate[]): void {
  if (items.length === 0) return
  const file = join(scope.runDir, ...VARIANT_CURRICULUM_CANDIDATES_FILE.split('/'))
  const byId = new Map<string, Record<string, unknown>>()
  try {
    const existing = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) as { topics?: unknown }
    if (existing && Array.isArray(existing.topics)) {
      for (const topic of existing.topics) {
        if (isRecord(topic) && typeof topic.id === 'string' && isCanonicalId(topic.id)) byId.set(topic.id, topic)
      }
    }
  } catch {
    // First search in this run.
  }
  for (const item of items) {
    if (!byId.has(item.id)) byId.set(item.id, { id: item.id, name: item.name, subject: item.subject, grade: item.grade })
  }
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ updatedAt: new Date().toISOString(), topics: Array.from(byId.values()) }, null, 2), { encoding: 'utf8', mode: 0o600 })
}

function recordCurriculumToolTopics(scope: AgentToolScope, entries: unknown[]): void {
  const items: CurriculumTopicCandidate[] = []
  for (const entry of entries) {
    if (!isRecord(entry)) continue
    const topic = projectCurriculumTopic(entry)
    if (isCanonicalId(topic.id) && topic.name.length > 0) items.push(topic)
  }
  recordCurriculumCandidates(scope, items)
}

function curriculumUnavailableHint(featureId: string | undefined): string {
  if (featureId === 'tutor') return '课程数据服务暂不可用：直接用自己清楚、准确的话给孩子解释概念即可，不要编造 canonicalId。'
  if (featureId === 'topics') return '课程数据服务暂不可用：不要编造 canonicalId；canonicalTopicIds 与 prerequisiteIds 留空，在 rationale 里说明无法核对课标，只给出 customKnowledgePoints。'
  if (featureId === 'topic-explain') return '课程数据服务暂不可用：用自己准确的知识为孩子讲解，不要编造 canonicalId，citedTopicIds 留空。'
  return '无法核对课标知识点：请把 variant.knowledgePoints 写成自定义知识点（只写 name，不写 canonicalId），不要编造 canonicalId。'
}

function curriculumEmptyHint(featureId: string | undefined): string {
  if (featureId === 'tutor') return '没有匹配的课标知识点：可以换关键词再搜；仍找不到时直接用自己的话解释概念即可。'
  if (featureId === 'topics') return '没有匹配的课标知识点：可以换关键词、去掉或放宽 subject/grade 再搜；仍找不到时把概念写成 customKnowledgePoints，不要编造 canonicalId。'
  if (featureId === 'topic-explain') return '没有匹配的课标知识点：可以换关键词再搜；仍找不到时直接用自己的话讲解，citedTopicIds 留空。'
  return '没有匹配的课标知识点：可以换关键词、去掉或放宽 subject/grade 再搜；仍找不到合适知识点时，把 variant.knowledgePoints 写成自定义知识点（只写 name，不写 canonicalId）。'
}

function resultSubmissionCopy(featureId: string | undefined): { title: string; detail: string } {
  if (featureId === 'tutor') return { title: '已提交本轮辅导结果', detail: '等待 KidPilot 校验并更新辅导进度' }
  if (featureId === 'variant') return { title: '已提交变式题结果 result.json', detail: '等待 KidPilot 校验并保存到这道错题' }
  if (featureId === 'topics') return { title: '已提交知识点判断结果 result.json', detail: '等待 KidPilot 校验并写回知识点' }
  if (featureId === 'topic-explain') return { title: '已提交先修讲解结果 result.json', detail: '等待 KidPilot 校验并生成讲解' }
  if (featureId === 'solution') return { title: '已提交解答生成结果 result.json', detail: '等待 KidPilot 校验并更新参考答案' }
  if (featureId === 'mastery') return { title: '已提交掌握度评估结果 result.json', detail: '等待 KidPilot 校验并写回掌握度' }
  return { title: '已写入交付清单 result.json', detail: '等待 KidPilot 校验产物' }
}

/**
 * Register the scoped KidPilot toolset on one agent context.
 * @param agentCtx - the agent-scoped Cordis context (supports `tools.register`).
 * @param scope - run paths, service getter, and progress callback.
 * @returns the registered tool names.
 */
export function registerKidPilotAgentTools(agentCtx: AgentToolContextLike, scope: AgentToolScope): string[] {
  const names: string[] = []
  const featureId = scope.featureId
  const isExam = !featureId || featureId === 'exam-typeset'
  const isVariant = featureId === 'variant'
  const isTutor = featureId === 'tutor'
  const isTopics = featureId === 'topics'
  const isTopicExplain = featureId === 'topic-explain'
  const isSolution = featureId === 'solution'
  const isMastery = featureId === 'mastery'
  const isReviewPlan = featureId === 'review-plan'
  const usesCurriculum = isVariant || isTutor || isTopics || isTopicExplain
  const usesCurriculumDetail = isTopics || isTopicExplain
  const progressStages = isTutor
    ? ['diagnose', 'guide', 'review']
    : isTopics
      ? ['prepare', 'search', 'judge', 'deliver']
      : isTopicExplain
        ? ['prepare', 'research', 'explain', 'deliver']
        : isSolution
          ? ['prepare', 'solve', 'verify', 'deliver']
          : isMastery
            ? ['prepare', 'analyze', 'evaluate', 'deliver']
            : ['prepare', 'study', 'analyze', 'compose', 'build', 'verify', 'deliver']
  const progressFallback = isTutor ? 'guide' : isTopics ? 'judge' : isTopicExplain ? 'explain' : isSolution ? 'solve' : isMastery ? 'evaluate' : 'study'
  const register = (tool: ToolDefinition): void => {
    agentCtx.tools.register(tool)
    names.push(tool.name)
  }

  if (isExam || isVariant) {
  register(defineTool({
    name: 'kidpilot_list_files',
    description: 'List files and folders inside the current KidPilot run directory or the read-only skill directory (for discovering SKILL.md and bundled references). Relative paths resolve against the run directory; use an absolute path for the skill directory.',
    parameters: {
      path: { type: 'string', description: 'Optional subdirectory relative to the run directory, or an absolute path inside the run directory or skill directory. Omit or pass "" for the run root.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { path?: string }) {
      const raw = typeof args.path === 'string' ? args.path.trim() : ''
      const { absolute: dir, inSkill } = resolveAgentListPath(scope, raw)
      if (!existsSync(dir)) return `目录不存在：${raw || '.'}`
      if (!statSync(dir).isDirectory()) throw new Error(`不是目录：${raw || '.'}`)
      const entries = readdirSync(dir, { withFileTypes: true }).slice(0, 200)
      const lines = entries
        .map((entry) => {
          const full = join(dir, entry.name)
          if (entry.isDirectory()) return `[dir] ${entry.name}/`
          try {
            return `[file] ${entry.name} (${statSync(full).size} 字节)`
          } catch {
            return `[file] ${entry.name}`
          }
        })
        .sort((a, b) => a.localeCompare(b))
      const labelRoot = inSkill && scope.skillDir ? resolve(scope.skillDir) : resolve(scope.runDir)
      return lines.length > 0 ? lines.join('\n') : `目录为空：${toLabelPath(labelRoot, dir)}`
    },
  }))

  register(defineTool({
    name: 'kidpilot_read_file',
    description: 'Read a UTF-8 text file from the current run directory or the read-only skill directory (for SKILL.md and bundled references when present). Relative paths resolve against the run directory.',
    parameters: {
      path: { type: 'string', required: true, description: 'Relative path in the run directory (e.g. work/exam_spec.json, artifacts/build_report.json, result.json), or an absolute path inside the skill directory (e.g. <skillDir>/references/input-schema.md); relative paths always resolve against the run directory.' },
      offset: { type: 'number', description: 'Optional 1-based first line to return.' },
      limit: { type: 'number', description: 'Optional maximum number of lines to return (default 400).' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { path: string; offset?: number; limit?: number }) {
      const { absolute, inSkill } = resolveAgentReadPath(scope, String(args.path ?? ''))
      if (!existsSync(absolute)) throw new Error(`文件不存在：${args.path}`)
      const stat = statSync(absolute)
      if (!stat.isFile()) throw new Error(`不是普通文件：${args.path}`)
      if (stat.size > MAX_AGENT_READ_BYTES) throw new Error(`文件过大（${stat.size} 字节），无法一次读取；请读取更小的文件。`)
      const data = readFileSync(absolute)
      if (data.includes(0)) throw new Error('这是二进制文件，不能作为文本读取；图片请用 kidpilot_view_image。')
      const lines = data.toString('utf8').split(/\r?\n/)
      const offset = typeof args.offset === 'number' && Number.isFinite(args.offset) ? Math.max(1, Math.trunc(args.offset)) : 1
      const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.max(1, Math.min(800, Math.trunc(args.limit))) : 400
      const slice = lines.slice(offset - 1, offset - 1 + limit).join('\n')
      const root = inSkill && scope.skillDir ? resolve(scope.skillDir) : resolve(scope.runDir)
      const header = `# ${toLabelPath(root, absolute)}（共 ${lines.length} 行；显示第 ${offset} 行起）\n`
      const suffix = offset - 1 + limit < lines.length ? `\n…（还有 ${lines.length - (offset - 1 + limit)} 行，可用 offset 继续读取）` : ''
      return `${header}${slice}${suffix}`
    },
  }))
  }

  register(defineTool({
    name: 'kidpilot_write_file',
    description: isExam
      ? 'Create or overwrite a UTF-8 text file inside the current run directory (parents are created). Use this for work/exam_spec.json and result.json.'
      : featureId && RESULT_ONLY_FEATURES.has(featureId)
        ? 'Create or overwrite a UTF-8 text file inside the current run directory (parents are created). This task only permits result.json.'
        : 'Create or overwrite a UTF-8 text file inside the current run directory (parents are created). Use this for result.json.',
    parameters: {
      path: { type: 'string', required: true, description: 'Path relative to the run directory, e.g. work/exam_spec.json or result.json. Must stay inside the run directory.' },
      content: { type: 'string', required: true, description: 'Complete new file content (UTF-8).' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { path: string; content: string }) {
      const absolute = resolveAgentWritePath(scope, String(args.path ?? ''))
      const content = String(args.content ?? '')
      const bytes = Buffer.byteLength(content, 'utf8')
      if (bytes > MAX_AGENT_WRITE_BYTES) throw new Error(`写入内容过大（${bytes} 字节，上限 ${MAX_AGENT_WRITE_BYTES}）。`)
      mkdirSync(dirname(absolute), { recursive: true })
      writeFileSync(absolute, content, { encoding: 'utf8', mode: 0o600 })
      const rel = toLabelPath(resolve(scope.runDir), absolute)
      const name = basename(absolute).toLowerCase()
      if (name === 'result.json') {
        const copy = resultSubmissionCopy(featureId)
        scope.emit({
          stage: isTutor ? 'guide' : 'deliver',
          title: copy.title,
          detail: copy.detail,
          status: 'done',
        })
      } else if (absolute.startsWith(resolve(scope.artifactsDir) + sep)) {
        scope.emit({ stage: 'compose', title: `写入交付文件 ${basename(absolute)}`, detail: null, status: 'done' })
      } else if (name.endsWith('.json')) {
        scope.emit({ stage: 'compose', title: `已写入 ${basename(absolute)}`, detail: rel, status: 'done' })
      }
      return `已写入 ${rel}（${bytes} 字节）。`
    },
  }))

  register(defineTool({
    name: 'kidpilot_report_progress',
    description: 'Report one key milestone to the KidPilot run panel. Call sparingly at meaningful stages only (stage starts/completions), never for every small step.',
    parameters: {
      stage: { type: 'string', required: true, enum: progressStages, description: `Checklist stage of this run; allowed stages: ${progressStages.join(' / ')}.` },
      title: { type: 'string', required: true, description: 'Short child/parent-friendly headline (<= 60 chars).' },
      detail: { type: 'string', description: 'Optional short explanation (<= 200 chars).' },
      status: { type: 'string', enum: ['running', 'done', 'warning', 'error'], description: 'Status of this node; defaults to done.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { stage: string; title: string; detail?: string; status?: string }) {
      const stage = progressStages.includes(String(args.stage)) ? String(args.stage) : progressFallback
      const title = String(args.title ?? '').trim().slice(0, 60) || '处理中'
      const detail = typeof args.detail === 'string' && args.detail.trim() ? args.detail.trim().slice(0, 200) : null
      const status = ['running', 'done', 'warning', 'error'].includes(String(args.status)) ? String(args.status) as AiProgressEvent['status'] : 'done'
      scope.emit({ stage, title, detail, status })
      return `已记录节点：${title}`
    },
  }))

  if (isReviewPlan) register(defineTool({
    name: 'kidpilot_read_plan_mistakes',
    description: 'Read candidate mistakes for the current review plan by ID. Returns the full question stem (never answers, explanations, wrong answers or screenshots) plus practice count, mastery, last practice result and related metadata. Only IDs from this run candidate list are allowed; unknown IDs return { id, status: "not_in_scope" }.',
    parameters: {
      ids: {
        type: 'array',
        items: { type: 'string' },
        required: true,
        description: 'Candidate mistake IDs from the prompt candidate list. Batching multiple IDs in one call is supported.',
      },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { ids?: unknown }) {
      if (!Array.isArray(args.ids) || args.ids.some((id) => typeof id !== 'string' || !id.trim())) {
        throw new Error('ids 必须是非空的错题 ID 字符串数组。')
      }
      let candidates: Array<Record<string, unknown>> = []
      try {
        const raw = readFileSync(join(scope.runDir, 'context.json'), 'utf8')
        const parsed = JSON.parse(raw) as { mistakeCandidates?: unknown }
        if (Array.isArray(parsed.mistakeCandidates)) {
          candidates = parsed.mistakeCandidates.filter(isRecord)
        }
      } catch {
        candidates = []
      }
      const byId = new Map<string, Record<string, unknown>>()
      for (const candidate of candidates) {
        if (typeof candidate.id === 'string' && candidate.id) byId.set(candidate.id, candidate)
      }
      const seen = new Set<string>()
      const items: Array<Record<string, unknown>> = []
      for (const rawId of args.ids as string[]) {
        const id = rawId.trim()
        if (!id || seen.has(id)) continue
        seen.add(id)
        const found = byId.get(id)
        items.push(found ? { ...found } : { id, status: 'not_in_scope' })
      }
      return JSON.stringify({
        requested: seen.size,
        returned: items.filter((item) => item.status !== 'not_in_scope').length,
        items,
      }, null, 2)
    },
  }))

  if (isTutor) register(defineTool({
    name: 'kidpilot_get_tutor_state',
    description: 'Read the live tutoring state of the current mistake (phase, attemptCount, unlockedSolution, stem, wrong answer, recent dialogue). Reference answer and full solution are returned ONLY when unlockedSolution is true.',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute() {
      const state = scope.getAgentContext ? scope.getAgentContext() : {}
      return JSON.stringify(state, null, 2)
    },
  }))

  if (usesCurriculum) register(defineTool({
    name: 'kidpilot_search_curriculum',
    description: 'Search KidPilot curriculum (MCP) knowledge topics and return canonical IDs (@author/project:raw_id) with names, subject, grade, domain and chapter. Use it before selecting, judging or explaining knowledge points; never fabricate canonical IDs.',
    parameters: {
      query: { type: 'string', description: 'Keywords to match, e.g. 一元一次方程 去分母. Space-separated terms are combined with AND.' },
      subject: { type: 'string', description: 'Optional subject: math / chinese / english / biology or 数学 / 语文 / 英语 / 生物.' },
      grade: { type: 'string', description: 'Optional grade such as 7 or 七年级上学期 (also accepts 初一/高一).' },
      limit: { type: 'number', description: 'Maximum topics to return (1-20, default 8).' },
      offset: { type: 'number', description: 'Number of matches to skip for pagination (default 0).' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { query?: string; subject?: string; grade?: string; limit?: number; offset?: number }) {
      const query = typeof args.query === 'string' ? args.query.trim().slice(0, 120) : ''
      const subject = curriculumSubjectOf(args.subject)
      const grade = curriculumGradeOf(args.grade)
      const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.max(1, Math.min(20, Math.trunc(args.limit))) : 8
      const offset = typeof args.offset === 'number' && Number.isFinite(args.offset) ? Math.max(0, Math.trunc(args.offset)) : 0
      const tool = resolveCurriculumTool(scope, CURRICULUM_SEARCH_TOOL)
      if (!tool || typeof tool.execute !== 'function') {
        return JSON.stringify({
          available: false,
          items: [],
          reason: '课程数据服务未挂载（mcp__kidpilot__search_topics 不可用）。',
          hint: curriculumUnavailableHint(featureId),
        }, null, 2)
      }
      const searchArgs: Record<string, unknown> = { response_format: 'json', limit, offset }
      if (query) searchArgs.query = query
      if (subject) searchArgs.subject = subject
      if (grade) searchArgs.grade = grade
      try {
        const value = await tool.execute(searchArgs, { signal: new AbortController().signal })
        const parsed = parseCurriculumToolJson(value)
        if (!isRecord(parsed) || !Array.isArray(parsed.items)) throw new Error('课程数据服务返回的知识点列表格式不正确。')
        const items = parsed.items
          .filter(isRecord)
          .map(projectCurriculumTopic)
          .filter((topic) => isCanonicalId(topic.id) && topic.name.length > 0)
        recordCurriculumCandidates(scope, items)
        const payload: Record<string, unknown> = {
          available: true,
          ...(query ? { query } : {}),
          ...(subject || grade ? { filters: { ...(subject ? { subject } : {}), ...(grade ? { grade } : {}) } } : {}),
          total: typeof parsed.total === 'number' ? parsed.total : items.length,
          returned: items.length,
          offset: typeof parsed.offset === 'number' ? parsed.offset : offset,
          ...(typeof parsed.next_offset === 'number' ? { next_offset: parsed.next_offset } : {}),
          items,
        }
        if (items.length === 0) {
          payload.hint = curriculumEmptyHint(featureId)
        }
        return JSON.stringify(payload, null, 2)
      } catch (error) {
        return JSON.stringify({
          available: false,
          items: [],
          reason: error instanceof Error ? error.message : String(error),
          hint: curriculumUnavailableHint(featureId),
        }, null, 2)
      }
    },
  }))

  if (usesCurriculumDetail) register(defineTool({
    name: 'kidpilot_get_curriculum_topic',
    description: 'Read one curriculum topic detail by canonical ID: description, mastery criteria, diagnostic question, tutoring notes, direct prerequisites, dependents and standards summary. Use it to verify a knowledge point and its direct prerequisites before writing a judgement or explanation.',
    parameters: {
      topic_id: { type: 'string', required: true, description: 'Canonical topic ID (@author/project:raw_id) returned by kidpilot_search_curriculum.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { topic_id?: string }) {
      const topicId = typeof args.topic_id === 'string' ? args.topic_id.trim().slice(0, 200) : ''
      if (!topicId) return JSON.stringify({ available: false, reason: 'topic_id 不能为空。' })
      const tool = resolveCurriculumTool(scope, CURRICULUM_TOPIC_TOOL)
      if (!tool || typeof tool.execute !== 'function') {
        return JSON.stringify({ available: false, reason: '课程数据服务未挂载（mcp__kidpilot__get_topic 不可用）。', hint: curriculumUnavailableHint(featureId) }, null, 2)
      }
      try {
        const value = await tool.execute({ topic_id: topicId, response_format: 'json' }, { signal: new AbortController().signal })
        const parsed = parseCurriculumToolJson(value)
        if (!isRecord(parsed)) throw new Error('课程数据服务返回的知识点详情格式不正确。')
        if (parsed.alias === true) {
          return JSON.stringify({ available: true, alias: true, ...parsed }, null, 2)
        }
        const id = typeof parsed.id === 'string' ? parsed.id : topicId
        if (!isCanonicalId(id)) throw new Error('课程数据服务返回的知识点 ID 不是规范 ID。')
        const prerequisites = Array.isArray(parsed.prerequisites) ? parsed.prerequisites.filter(isRecord).map((entry) => ({
          id: typeof entry.id === 'string' ? entry.id : '',
          ...(typeof entry.name === 'string' ? { name: entry.name } : {}),
          ...(typeof entry.strength === 'string' ? { strength: entry.strength } : {}),
          ...(typeof entry.reason === 'string' ? { reason: entry.reason } : {}),
        })).filter((entry) => isCanonicalId(entry.id)) : []
        const dependents = Array.isArray(parsed.dependents) ? parsed.dependents.filter(isRecord).map((entry) => ({
          id: typeof entry.id === 'string' ? entry.id : '',
          ...(typeof entry.name === 'string' ? { name: entry.name } : {}),
          ...(typeof entry.strength === 'string' ? { strength: entry.strength } : {}),
        })).filter((entry) => isCanonicalId(entry.id)).slice(0, 12) : []
        const selfRecord: Record<string, unknown> = {
          id,
          name: typeof parsed.name === 'string' ? parsed.name : '',
          subject: parsed.subject,
          grade: parsed.grade,
          semester: parsed.semester,
          domain: parsed.domain,
          chapter: parsed.chapter,
          type: parsed.type,
          description: parsed.description,
        }
        recordCurriculumToolTopics(scope, [selfRecord, ...prerequisites, ...dependents])
        const description = typeof parsed.description === 'string' && parsed.description.length > 800
          ? `${parsed.description.slice(0, 800)}…`
          : (typeof parsed.description === 'string' ? parsed.description : '')
        const payload: Record<string, unknown> = {
          available: true,
          id,
          name: selfRecord.name,
          subject: selfRecord.subject ?? '',
          grade: selfRecord.grade ?? '',
          semester: selfRecord.semester ?? '',
          domain: selfRecord.domain ?? '',
          chapter: selfRecord.chapter ?? '',
          type: selfRecord.type ?? '',
          ...(description ? { description } : {}),
          masteryCriteria: Array.isArray(parsed.mastery_criteria) ? parsed.mastery_criteria.slice(0, 8) : [],
          ...(parsed.diagnostic_question !== undefined ? { diagnosticQuestion: parsed.diagnostic_question } : {}),
          ...(parsed.tutoring !== undefined ? { tutoring: parsed.tutoring } : {}),
          prerequisites,
          dependents,
          questionCount: typeof parsed.question_count === 'number' ? parsed.question_count : null,
        }
        return JSON.stringify(payload, null, 2)
      } catch (error) {
        return JSON.stringify({
          available: false,
          reason: error instanceof Error ? error.message : String(error),
          hint: curriculumUnavailableHint(featureId),
        }, null, 2)
      }
    },
  }))

  if (usesCurriculumDetail) register(defineTool({
    name: 'kidpilot_get_curriculum_prerequisites',
    description: 'Traverse curriculum prerequisite or dependent edges for one topic (within its own dataset) and return nodes with canonical IDs, edges with strength/reason, roots and a prerequisites-first learning order.',
    parameters: {
      topic_id: { type: 'string', required: true, description: 'Canonical topic ID returned by kidpilot_search_curriculum.' },
      direction: { type: 'string', enum: ['prerequisites', 'dependents', 'both'], description: 'Which edges to traverse; defaults to prerequisites.' },
      depth: { type: 'number', description: 'Maximum hops to traverse (1-4, default 1).' },
      strength: { type: 'string', enum: ['hard', 'soft', 'all'], description: 'Filter edges by dependency strength; defaults to all.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { topic_id?: string; direction?: string; depth?: number; strength?: string }) {
      const topicId = typeof args.topic_id === 'string' ? args.topic_id.trim().slice(0, 200) : ''
      if (!topicId) return JSON.stringify({ available: false, reason: 'topic_id 不能为空。' })
      const direction = args.direction === 'dependents' || args.direction === 'both' ? args.direction : 'prerequisites'
      const depth = typeof args.depth === 'number' && Number.isFinite(args.depth) ? Math.max(1, Math.min(4, Math.trunc(args.depth))) : 1
      const strength = args.strength === 'hard' || args.strength === 'soft' ? args.strength : 'all'
      const tool = resolveCurriculumTool(scope, CURRICULUM_PREREQ_TOOL)
      if (!tool || typeof tool.execute !== 'function') {
        return JSON.stringify({ available: false, reason: '课程数据服务未挂载（mcp__kidpilot__get_prerequisites 不可用）。', hint: curriculumUnavailableHint(featureId) }, null, 2)
      }
      try {
        const value = await tool.execute({ topic_id: topicId, direction, depth, strength, response_format: 'json' }, { signal: new AbortController().signal })
        const parsed = parseCurriculumToolJson(value)
        if (!isRecord(parsed)) throw new Error('课程数据服务返回的先修图谱格式不正确。')
        const nodes = Array.isArray(parsed.nodes) ? parsed.nodes.filter(isRecord).map((entry) => ({
          id: typeof entry.id === 'string' ? entry.id : '',
          ...(typeof entry.name === 'string' ? { name: entry.name } : {}),
          ...(typeof entry.depth === 'number' ? { depth: entry.depth } : {}),
          ...(entry.missing === true ? { missing: true } : {}),
        })).filter((entry) => isCanonicalId(entry.id)) : []
        recordCurriculumToolTopics(scope, nodes)
        const payload: Record<string, unknown> = {
          available: true,
          topic: isRecord(parsed.topic) ? parsed.topic : { id: topicId },
          direction,
          depth,
          strength,
          nodes,
          edges: Array.isArray(parsed.edges) ? parsed.edges.filter(isRecord).slice(0, 80) : [],
          roots: Array.isArray(parsed.roots) ? parsed.roots.filter(isRecord).slice(0, 20) : [],
          ...(Array.isArray(parsed.learning_order) ? { learning_order: parsed.learning_order.slice(0, 60) } : {}),
          ...(parsed.truncated === true ? { truncated: true } : {}),
        }
        return JSON.stringify(payload, null, 2)
      } catch (error) {
        return JSON.stringify({
          available: false,
          reason: error instanceof Error ? error.message : String(error),
          hint: curriculumUnavailableHint(featureId),
        }, null, 2)
      }
    },
  }))

  if (isExam) register(defineTool({
    name: 'kidpilot_build_exam',
    description: 'Build and render the exam from work/exam_spec.json using the bundled exam-paper-typesetter skill scripts. Runs Word generation, static validation, real pagination preview rendering, and returns build_report.json plus preview image paths. Never installs anything.',
    parameters: {
      spec_path: { type: 'string', description: 'Optional path to the exam spec JSON, relative to the run directory; defaults to work/exam_spec.json.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { spec_path?: string }, exec: { signal: AbortSignal }) {
      const specRaw = typeof args.spec_path === 'string' && args.spec_path.trim() ? args.spec_path.trim() : 'work/exam_spec.json'
      const specAbsolute = resolveAgentWritePath(scope, specRaw)
      if (!existsSync(specAbsolute)) throw new Error(`找不到排版 spec：${specRaw}。请先用 kidpilot_write_file 写入 work/exam_spec.json。`)
      scope.emit({ stage: 'build', title: '正在生成并渲染 Word 试卷', detail: `排版 ${basename(specAbsolute)}，约需 15–30 秒`, status: 'running' })
      const result = await runExamScript(scope, specAbsolute, exec.signal)
      if (result.aborted) {
        scope.emit({ stage: 'build', title: '排版构建已取消', detail: null, status: 'warning' })
        throw new Error('构建已取消。')
      }
      let report: unknown = null
      const reportPath = join(scope.artifactsDir, 'build_report.json')
      if (existsSync(reportPath)) {
        try {
          report = JSON.parse(readFileSync(reportPath, 'utf8'))
        } catch {
          report = null
        }
      }
      const reportOk = isRecord(report) && report.ok === false ? false : (result.exitCode === 0 && !result.timedOut)
      const previewStudent = listPreviewPages(scope.artifactsDir, 'preview-student')
      const previewMerged = listPreviewPages(scope.artifactsDir, 'preview-merged')
      const files = listArtifactTopFiles(scope.artifactsDir)
      scope.emit({
        stage: 'build',
        title: reportOk ? 'Word 与分页预览已生成' : '排版构建报告了问题，等待 AI 排查',
        detail: reportOk ? `学生卷预览 ${previewStudent.length} 页，产物 ${files.length} 个文件` : (result.timedOut ? '构建超时' : `退出码 ${result.exitCode ?? '未知'}`),
        status: reportOk ? 'done' : 'warning',
      })
      const payload = {
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        ok: reportOk,
        report,
        previewStudent,
        previewMerged,
        files,
        stderrTail: result.stderrTail,
        stdoutTail: result.stdoutTail,
      }
      const text = JSON.stringify(payload, null, 2)
      return text.length > 24_000 ? `${text.slice(0, 24_000)}\n…（输出过长已截断）` : text
    },
  }))

  if (isExam) register(defineTool({
    name: 'kidpilot_view_image',
    description: 'View an image file (PNG/JPEG/WebP/GIF) with your vision capability: rendered exam preview pages, original uploaded question photos, or generated diagrams. The image is downscaled automatically when needed. Requires an image-capable model.',
    parameters: {
      path: { type: 'string', required: true, description: 'Image path relative to the run directory (e.g. artifacts/preview-student/preview_v1/page-0001.png) or an absolute path inside the run/artifacts/uploads/skill directory.' },
    },
    output: {
      schema: imageOutputSchema() as never,
      render: (_args: unknown, value: any) => {
        const image = value as { path: string; image: { attachmentId: string; mediaType: string; bytes: number; width: number; height: number; name?: string } }
        return [
          { type: 'text', text: `已读取图片 ${image.path}（${image.image.width}x${image.image.height} px，${image.image.bytes} 字节）` },
          {
            type: 'image',
            attachment: {
              attachmentId: image.image.attachmentId,
              mediaType: image.image.mediaType,
              bytes: image.image.bytes,
              width: image.image.width,
              height: image.image.height,
              ...(image.image.name ? { name: image.image.name } : {}),
            } as never,
          },
        ] as never
      },
    },
    async execute(args: { path: string }, exec: { signal: AbortSignal; agent?: unknown }) {
      const { absolute, inArtifacts } = resolveAgentImagePath(scope, String(args.path ?? ''))
      if (!existsSync(absolute)) throw new Error(`图片不存在：${args.path}`)
      const stat = statSync(absolute)
      if (!stat.isFile()) throw new Error(`不是普通文件：${args.path}`)
      if (stat.size > 24 * 1024 * 1024) throw new Error('图片超过 24 MiB，无法查看。')
      const data = readFileSync(absolute)
      const mediaType = sniffImageMediaType(data)
      if (!mediaType) throw new Error('不是受支持的图片格式（仅支持 PNG/JPEG/WebP/GIF）。')

      const warnNoVision = (title: string): void => {
        scope.emit({
          stage: inArtifacts ? 'verify' : 'study',
          title,
          detail: '已跳过实际看图：请家长对照图片/预览页人工复核，图片不要标记为 clean_figure',
          status: 'warning',
        })
      }
      const attachments = scope.getService('attachments') as { saveImage?: (input: { data: Buffer; mediaType: string; name: string }) => Promise<Record<string, unknown>> } | undefined
      if (!attachments || typeof attachments.saveImage !== 'function') {
        warnNoVision(inArtifacts ? '当前环境无法读图，已跳过看图验收' : '当前环境无法查看原题图片')
        throw new Error('当前环境没有图片附件服务，无法实际查看图片。请跳过看图：题目图片不要标记为 clean_figure（保持未分类或阻断），并在核对说明里提醒家长对照预览图人工复核。')
      }
      const execAgent = exec.agent as { session?: { requestHeader?: () => { config?: { provider?: string; model?: string } } | undefined }; options?: { provider?: string; model?: string } } | undefined
      const routed = execAgent?.session?.requestHeader?.()?.config
      const provider = routed?.provider ?? execAgent?.options?.provider
      const model = routed?.model ?? execAgent?.options?.model
      const llm = scope.getService('llm') as { resolveModelInfo?: (provider: string, model: string, signal?: AbortSignal) => Promise<{ inputModalities?: readonly string[] }> } | undefined
      if (llm && typeof llm.resolveModelInfo === 'function' && provider && model) {
        try {
          const info = await llm.resolveModelInfo(provider, model, exec.signal)
          if (!info.inputModalities || !info.inputModalities.includes('image')) {
            throw new Error('unsupported')
          }
        } catch (error) {
          if (error instanceof Error && error.message === 'unsupported') {
            warnNoVision(inArtifacts ? '当前模型不支持读图，已跳过看图验收' : '当前模型不支持查看原题图片')
            throw new Error(`当前模型 ${provider} / ${model} 不支持读图。请跳过实际看图：题目图片不要标记为 clean_figure（保持未分类或阻断），并在核对说明里提醒家长对照预览图人工复核；你仍可按 build_report 的静态校验结果交付。`)
          }
          throw error
        }
      }
      let ref: Record<string, unknown>
      try {
        ref = await attachments.saveImage({ data, mediaType, name: basename(absolute) })
      } catch (error) {
        throw new Error(`保存图片附件失败：${error instanceof Error ? error.message : String(error)}`)
      }
      const value = {
        path: absolute,
        image: {
          attachmentId: String(ref.attachmentId),
          mediaType: String(ref.mediaType ?? mediaType),
          bytes: Number(ref.bytes ?? data.length),
          width: Number(ref.width ?? 0),
          height: Number(ref.height ?? 0),
          ...(typeof ref.name === 'string' ? { name: ref.name } : {}),
        },
      }
      const label = inArtifacts ? toLabelPath(resolve(scope.artifactsDir), absolute) : basename(absolute)
      if (inArtifacts) {
        scope.emit({ stage: 'verify', title: `逐页查看渲染预览：${label}`, detail: null, status: 'done' })
      } else {
        scope.emit({ stage: 'study', title: `查看图片：${label}`, detail: '判断图片内容与是否适合嵌入学生卷', status: 'done' })
      }
      return value as never
    },
  }))

  return names
}
