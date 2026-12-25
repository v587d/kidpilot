/** Scoped tools offered to KidPilot AI agents (no shell / no approval surface). @module */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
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
  workspaceDir: string
  runDir: string
  artifactsDir: string
  uploadsDir: string
  skillDir: string | null
  getService: (name: string) => unknown
  emit: (event: AiProgressEvent) => void
  log?: (message: string) => void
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

/**
 * Resolve an agent-supplied path for reading: within the run directory or the read-only skill directory.
 * @param scope - tool scope.
 * @param raw - path argument from the model (relative to the run directory, or absolute inside an allowed root).
 * @returns absolute path and whether it points into the skill directory.
 */
export function resolveAgentReadPath(scope: AgentToolScope, raw: string): { absolute: string; inSkill: boolean } {
  const text = raw.trim()
  if (!text || text.length > 600) throw new Error('path 不能为空，且长度不能超过 600 个字符。')
  const candidate = isAbsolute(text) ? resolve(text) : resolve(scope.runDir, text)
  const runRoot = resolve(scope.runDir)
  if (candidate === runRoot || isInside(runRoot, candidate)) return { absolute: candidate, inSkill: false }
  if (scope.skillDir) {
    const skillRoot = resolve(scope.skillDir)
    if (candidate === skillRoot || isInside(skillRoot, candidate)) return { absolute: candidate, inSkill: true }
  }
  throw new Error('只能读取本次运行目录或技能目录内的文件；请使用相对运行目录的路径（如 work/exam_spec.json、references/input-schema.md）。')
}

/**
 * Resolve an agent-supplied path for writing: strictly inside the run directory.
 * @param scope - tool scope.
 * @param raw - path argument from the model.
 * @returns absolute path inside the run directory.
 */
export function resolveAgentWritePath(scope: AgentToolScope, raw: string): string {
  const text = raw.trim()
  if (!text || text.length > 600) throw new Error('path 不能为空，且长度不能超过 600 个字符。')
  const root = resolve(scope.runDir)
  const candidate = isAbsolute(text) ? resolve(text) : resolve(root, text)
  if (candidate === root || !isInside(root, candidate)) {
    throw new Error('只能写入本次运行目录内的文件；请使用相对运行目录的路径（如 work/exam_spec.json、result.json、artifacts/...）。')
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

/**
 * Register the scoped KidPilot toolset on one agent context.
 * @param agentCtx - the agent-scoped Cordis context (supports `tools.register`).
 * @param scope - run paths, service getter, and progress callback.
 * @returns the registered tool names.
 */
export function registerKidPilotAgentTools(agentCtx: AgentToolContextLike, scope: AgentToolScope): string[] {
  const names: string[] = []
  const register = (tool: ToolDefinition): void => {
    agentCtx.tools.register(tool)
    names.push(tool.name)
  }

  register(defineTool({
    name: 'kidpilot_list_files',
    description: 'List files and folders inside the current KidPilot run directory. Paths are relative to the run directory; use "" or omit path for the run root.',
    parameters: {
      path: { type: 'string', description: 'Optional subdirectory relative to the run directory.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { path?: string }) {
      const raw = typeof args.path === 'string' ? args.path.trim() : ''
      const root = resolve(scope.runDir)
      const dir = raw ? (isAbsolute(raw) ? resolve(raw) : resolve(root, raw)) : root
      if (dir !== root && !isInside(root, dir)) throw new Error('只能查看本次运行目录内的文件。')
      if (!existsSync(dir)) return `目录不存在：${raw || '.'}`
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
      return lines.length > 0 ? lines.join('\n') : `目录为空：${toLabelPath(root, dir)}`
    },
  }))

  register(defineTool({
    name: 'kidpilot_read_file',
    description: 'Read a UTF-8 text file from the current run directory or the read-only exam skill directory (for SKILL.md references). Relative paths resolve against the run directory.',
    parameters: {
      path: { type: 'string', required: true, description: 'Relative path in the run directory (e.g. work/exam_spec.json, artifacts/build_report.json) or in the skill directory (e.g. references/input-schema.md); absolute paths inside those roots are also accepted.' },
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

  register(defineTool({
    name: 'kidpilot_write_file',
    description: 'Create or overwrite a UTF-8 text file inside the current run directory (parents are created). Use this for work/exam_spec.json and result.json.',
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
        scope.emit({ stage: 'deliver', title: '已写入交付清单 result.json', detail: '等待 KidPilot 校验产物', status: 'done' })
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
      stage: { type: 'string', required: true, enum: ['study', 'compose', 'build', 'verify', 'deliver'], description: 'Checklist stage: study (read questions/images), compose (write exam spec), build (generate Word), verify (render + inspect pages), deliver (finalize artifacts/result).' },
      title: { type: 'string', required: true, description: 'Short child/parent-friendly headline (<= 60 chars).' },
      detail: { type: 'string', description: 'Optional short explanation (<= 200 chars).' },
      status: { type: 'string', enum: ['running', 'done', 'warning', 'error'], description: 'Status of this node; defaults to done.' },
    },
    output: {
      schema: { type: 'string' },
      render: (_args: unknown, value: unknown) => [{ type: 'text', text: String(value ?? '') }],
    },
    async execute(args: { stage: string; title: string; detail?: string; status?: string }) {
      const stage = ['study', 'compose', 'build', 'verify', 'deliver'].includes(String(args.stage)) ? String(args.stage) : 'study'
      const title = String(args.title ?? '').trim().slice(0, 60) || '处理中'
      const detail = typeof args.detail === 'string' && args.detail.trim() ? args.detail.trim().slice(0, 200) : null
      const status = ['running', 'done', 'warning', 'error'].includes(String(args.status)) ? String(args.status) as AiProgressEvent['status'] : 'done'
      scope.emit({ stage, title, detail, status })
      return `已记录节点：${title}`
    },
  }))

  register(defineTool({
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

  register(defineTool({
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
