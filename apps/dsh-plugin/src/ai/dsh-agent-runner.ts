/** DSH agent-backed runner for KidPilot AI runs, using a scoped toolset and no approval surface. @module */
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { registerKidPilotAgentTools, type AgentToolContextLike, type AgentToolScope } from './agent-tools.js'
import { AiRunnerUnavailableError, type AiAgentRunner, type AiAgentSession, type AiRunnerRequest } from './runner.js'
import { EXAM_TYPESET_PROGRESS_TOOL } from './exam-typeset.js'
import type { AiProgressEvent } from './types.js'
import {
  EXAM_SKILL_NAME,
  VARIANT_SKILL_NAME,
  bundledExamSkillDir,
  bundledVariantSkillDir,
  parseExamSkillMarkdown,
} from '../exam-skill.js'

interface AgentSessionLike {
  readEvents(): Promise<Array<{ type: string; seq?: number; data?: Record<string, unknown> }>>
  requestHeader?(): { config?: { provider?: string; model?: string } } | undefined
}

interface AgentLike {
  session: AgentSessionLike
  options?: { provider?: string; model?: string }
  followup(message: unknown): void
  whenIdle(): Promise<void>
  cancel(cause: unknown, options?: unknown): void
}

interface AgentScopeLike extends AgentToolContextLike {
  tools: AgentToolContextLike['tools'] & { restrict(filter: { allow?: string[]; deny?: string[] }): () => void }
  systemPrompt: {
    section(input: { name: string; order: number; text: string; interpolate?: boolean; retirement?: string }): void
  }
  on(event: string, listener: (...args: any[]) => void): () => void
}

interface AgentHandleLike {
  agent: AgentLike
  dispose(): Promise<void>
}

interface AgentRegistryLike {
  create(options: {
    sessionId: string
    meta?: { cwd?: string }
    agentOptions?: { provider: string; model: string; reasoningEffort?: string }
    setup?: (agentCtx: unknown, agent: AgentLike) => void | Promise<void>
  }): Promise<AgentHandleLike>
}

interface WorkspaceLike {
  attachSession?(sessionId: string): void | Promise<void>
}

interface WorkspaceRegistryLike {
  resolveByPath?(path: string): WorkspaceLike | undefined | Promise<WorkspaceLike | undefined>
}

interface SessionStoreLike {
  flush?(session: unknown): void | Promise<void>
}

interface SessionTitleLike {
  rename?(session: unknown, title: string): unknown
}

/** Build the per-agent system prompt section: KidPilot rules, tool guide, and bundled skill text. */
function buildSystemPrompt(skillName: string | null, skillBody: string): string {
  const isVariant = skillName === VARIANT_SKILL_NAME
  const toolLines = isVariant
    ? [
        '- `kidpilot_list_files` / `kidpilot_read_file` / `kidpilot_write_file`：查看、读取、写入本次运行目录里的文本文件；技能目录（含 SKILL.md 与 references）只读可读。',
        '- `kidpilot_search_curriculum`：检索 KidPilot 课程数据（MCP）中的课标知识点，返回规范 ID（@author/project:raw_id）与名称；变式题的知识点优先使用检索到的课标知识点，确实找不到时再标为自定义知识点（不填 canonicalId）。',
        '- `kidpilot_report_progress`：上报关键节点（prepare / analyze / compose / verify / deliver）。',
      ]
    : [
        '- `kidpilot_list_files` / `kidpilot_read_file` / `kidpilot_write_file`：查看、读取、写入本次运行目录里的文本文件；技能目录（含 SKILL.md 与 references）只读可读。',
        '- `kidpilot_build_exam`：按 exam-paper-typesetter 技能的脚本生成 Word 试卷、做静态校验并渲染真实分页 PNG 预览；返回 build_report 摘要与预览图路径。',
        '- `kidpilot_view_image`：查看一张图片（渲染预览页、原题上传图或重绘示意图）。需要当前模型支持图像输入；如果不支持，请跳过实际看图并在核对说明里提醒家长人工核对。',
        '- `kidpilot_report_progress`：上报关键节点（study / compose / build / verify / deliver）。',
      ]
  const lines = [
    '你是 KidPilot 的 AI 老师，正在 KidPilot 的 AI 工作区里独立完成一次有审计记录的任务。',
    '',
    '## 行动规则',
    '- 不要向用户提问、不要等待确认、不要请求审批；独立把任务做完。',
    '- 只能使用本次会话提供给你的 KidPilot 工具；不要去调用或假装调用其他工具。',
    '- 所有文件读写都被限制在本次运行目录内（技能目录只读）；不要尝试访问网络或安装软件。',
    '- 关键里程碑用 `kidpilot_report_progress` 上报，措辞让家长和孩子都能看懂；不要每一步都上报。',
    isVariant
      ? '- 最终必须把结果写到运行目录下的 `result.json`，并严格符合任务给出的字段约定。'
      : '- 最终必须把结果清单写到运行目录下的 `result.json`，并确保清单里登记的产物真实存在。',
    '',
    '## 本次可用工具',
    ...toolLines,
    '',
  ]
  if (skillName && skillBody) {
    lines.push(`## 内置技能：${skillName}（SKILL.md 正文）`)
    if (isVariant) {
      lines.push('说明：原 SKILL.md 中提到的读写文件请改用 `kidpilot_list_files` / `kidpilot_read_file` / `kidpilot_write_file`；除此之外，严格遵循下面的技能流程与红线。')
    } else {
      lines.push('说明：原 SKILL.md 中提到的 shell 命令请改用 `kidpilot_build_exam`；读写文件请改用 `kidpilot_list_files` / `kidpilot_read_file` / `kidpilot_write_file`；读图请改用 `kidpilot_view_image`。除此之外，严格遵循下面的技能流程与红线。')
    }
    lines.push('')
    lines.push(skillBody)
  }
  return lines.join('\n')
}

function loadBundledSkill(skillName: string | null): { dir: string | null; body: string } {
  if (!skillName) return { dir: null, body: '' }
  let dir: string
  if (skillName === EXAM_SKILL_NAME) {
    dir = process.env.KIDPILOT_EXAM_SKILL_DIR?.trim() || bundledExamSkillDir()
  } else if (skillName === VARIANT_SKILL_NAME) {
    dir = process.env.KIDPILOT_VARIANT_SKILL_DIR?.trim() || bundledVariantSkillDir()
  } else {
    return { dir: null, body: '' }
  }
  try {
    const file = join(dir, 'SKILL.md')
    if (!existsSync(file)) return { dir, body: '' }
    return { dir, body: parseExamSkillMarkdown(readFileSync(file, 'utf8'), { name: skillName }).body }
  } catch {
    return { dir, body: '' }
  }
}

function extractAssistantText(event: { data?: Record<string, unknown> } | undefined): string {
  const data = event?.data
  const message = data?.message as { content?: unknown } | undefined
  const content = message?.content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (block && typeof block === 'object' && (block as { type?: unknown }).type === 'text') {
      const text = (block as { text?: unknown }).text
      if (typeof text === 'string') parts.push(text)
    }
  }
  return parts.join('').trim()
}

function describeTurnFailure(reason: Record<string, unknown> | null | undefined, agentError: unknown): string {
  const kind = typeof reason?.kind === 'string' ? reason.kind : 'unknown'
  if (kind === 'aborted') return 'AI 回合被中止。'
  if (kind === 'max-tokens') return 'AI 回复达到输出上限，任务没有完成。'
  if (kind === 'error') {
    const error = reason?.error as { message?: unknown; code?: unknown } | undefined
    const detail = typeof error?.message === 'string'
      ? error.message
      : typeof error?.code === 'string' ? error.code : ''
    if (detail) return `AI 回合失败：${detail}`
  }
  if (agentError instanceof Error && agentError.message) return `AI 回合失败：${agentError.message}`
  if (typeof agentError === 'object' && agentError !== null && typeof (agentError as { message?: unknown }).message === 'string') {
    return `AI 回合失败：${String((agentError as { message: string }).message)}`
  }
  if (kind === 'completed') return ''
  return `AI 回合没有正常完成（${kind}）。`
}

/** Options for the DSH agent runner. */
export interface DshAgentRunnerOptions {
  /** Resolve a Cordis service by name from the KidPilot plugin context (never throws when absent). */
  getService: (name: string) => unknown
  /** Look up another registered tool (e.g. curriculum MCP tools) by public name. */
  getTool?: (name: string) => unknown
  log?: (level: 'info' | 'warn' | 'error', message: string) => void
}

/**
 * Create a runner that executes each KidPilot AI run as a real DSH agent session:
 * scoped tools only, cwd = feature workspace, one turn per prompt, full session log for audit.
 */
export function createDshAgentRunner(options: DshAgentRunnerOptions): AiAgentRunner {
  const { getService } = options
  const log = options.log

  return {
    progressToolName: EXAM_TYPESET_PROGRESS_TOOL,
    async start(request: AiRunnerRequest): Promise<AiAgentSession> {
      const agents = getService('agents') as AgentRegistryLike | undefined
      if (!agents || typeof agents.create !== 'function') {
        throw new AiRunnerUnavailableError('NO_AGENTS_SERVICE', 'DSH agents service is not mounted.')
      }
      const canonicalWorkspace = realpathSync(request.workspaceDir)
      const sessionId = `kp-${request.runId}`
      const skill = loadBundledSkill(request.skillName)
      const uploadsDir = resolveUploadsDir(request)
      const scope: AgentToolScope = {
        runId: request.runId,
        featureId: request.featureId,
        workspaceDir: canonicalWorkspace,
        runDir: request.runDir,
        artifactsDir: request.artifactsDir,
        uploadsDir,
        skillDir: skill.dir,
        getService,
        ...(options.getTool ? { getTool: options.getTool } : {}),
        emit: (event: AiProgressEvent) => request.onYield(event),
        log: (message: string) => log?.('info', `kidpilot ai tool: ${message}`),
      }
      let handle: AgentHandleLike | null = null
      let turnEndReason: Record<string, unknown> | null = null
      let agentError: unknown = null
      const toolNames = new Map<string, string>()
      let disposed = false

      const agentPromise = agents.create({
        sessionId,
        meta: { cwd: canonicalWorkspace },
        agentOptions: {
          provider: request.model.provider,
          model: request.model.model,
          ...(request.model.reasoningEffort ? { reasoningEffort: request.model.reasoningEffort } : {}),
        },
        setup: (agentCtx, agent) => {
          const scoped = agentCtx as AgentScopeLike
          try {
            // Hide every inherited (global / preset) tool; only our own registrations stay visible.
            scoped.tools.restrict({ allow: [] })
          } catch (error) {
            log?.('warn', `kidpilot: could not restrict inherited tools: ${error instanceof Error ? error.message : String(error)}`)
          }
          registerKidPilotAgentTools(scoped, scope)
          scoped.systemPrompt.section({
            name: 'kidpilot:task',
            order: 5000,
            interpolate: false,
            text: buildSystemPrompt(request.skillName, skill.body),
          })
          scoped.on('session/event', (_session: unknown, event: { type?: string; data?: Record<string, unknown> }) => {
            if (!event || typeof event !== 'object') return
            const data = (event.data ?? {}) as Record<string, unknown>
            if (event.type === 'tool/call') {
              const name = typeof data.name === 'string' ? data.name : ''
              const callId = typeof data.callId === 'string' ? data.callId : ''
              if (name && callId) toolNames.set(callId, name)
              if (name) request.onToolActivity(name, 'start')
            } else if (event.type === 'tool/result') {
              const message = data.message as { toolCallId?: unknown; isError?: unknown } | undefined
              const callId = typeof data.callId === 'string'
                ? data.callId
                : typeof message?.toolCallId === 'string' ? message.toolCallId : ''
              const name = (callId ? toolNames.get(callId) : undefined) ?? (typeof data.name === 'string' ? data.name : '')
              const failed = Boolean(data.error) || message?.isError === true
              if (name) request.onToolActivity(name, failed ? 'error' : 'done')
            } else if (event.type === 'turn/end') {
              turnEndReason = (data.reason as Record<string, unknown> | undefined) ?? null
            }
          })
          scoped.on('agent/error', (payload: unknown) => {
            const record = payload as { error?: unknown } | undefined
            agentError = record && typeof record === 'object' && 'error' in record ? record.error : payload
          })
          void agent
        },
      })

      try {
        handle = await agentPromise
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new AiRunnerUnavailableError('AGENT_CREATE_FAILED', `无法创建 KidPilot AI 会话：${message}`)
      }
      const live = handle
      const agent = live.agent
      // Give the audit session a readable sidebar title before the first turn starts.
      try {
        const titles = getService('sessionTitle') as SessionTitleLike | undefined
        const title = String(request.title || '').trim()
        if (title && titles && typeof titles.rename === 'function') {
          await Promise.resolve(titles.rename(agent.session, title))
        }
      } catch (error) {
        log?.('warn', `kidpilot: could not name audit session "${sessionId}": ${error instanceof Error ? error.message : String(error)}`)
      }
      // Group the session under the feature workspace in DSH's sidebar / audit view.
      try {
        const registry = getService('workspaceRegistry') as WorkspaceRegistryLike | undefined
        const workspace = await registry?.resolveByPath?.(canonicalWorkspace)
        if (workspace?.attachSession) await workspace.attachSession(sessionId)
      } catch (error) {
        log?.('warn', `kidpilot: could not attach audit session to workspace: ${error instanceof Error ? error.message : String(error)}`)
      }

      const flush = async (): Promise<void> => {
        try {
          const sessions = getService('sessions') as SessionStoreLike | undefined
          await sessions?.flush?.(agent.session)
        } catch {
          // Persistence flushing is best-effort; the live log is authoritative and disposed later.
        }
      }

      const runTurn = async (text: string): Promise<string> => {
        turnEndReason = null
        agentError = null
        if (request.signal.aborted) throw new Error('AI 回合被中止。')
        agent.followup({
          id: randomUUID(),
          role: 'user',
          content: [{ type: 'text', text }],
          source: { kind: 'user' },
        })
        await agent.whenIdle()
        await flush()
        const events = await agent.session.readEvents()
        const end = [...events].reverse().find((entry) => entry.type === 'turn/end')
        const reason = ((end?.data?.reason as Record<string, unknown> | undefined) ?? turnEndReason) ?? null
        const lastAssistant = [...events].reverse().find((entry) => entry.type === 'assistant/message')
        const finalText = extractAssistantText(lastAssistant)
        const failure = describeTurnFailure(reason, agentError)
        if (failure) throw new Error(failure)
        return finalText
      }

      const onAbort = (): void => {
        try {
          agent.cancel({ kind: 'hook', reason: 'kidpilot: cancelled' })
        } catch {
          // Agent may already be idle.
        }
      }
      if (request.signal.aborted) onAbort()
      else request.signal.addEventListener('abort', onAbort, { once: true })

      const done = runTurn(request.prompt).then(
        (finalText) => ({ finalText }),
        (error: unknown) => {
          throw error instanceof Error ? error : new Error(String(error))
        },
      )
      void done.catch(() => { /* rejection is observed by the runtime through session.done */ })

      const session: AiAgentSession = {
        sessionId,
        done,
        async repair(message: string): Promise<void> {
          await runTurn(message)
        },
        async cancel(): Promise<void> {
          if (disposed) return
          onAbort()
        },
        async dispose(): Promise<void> {
          if (disposed) return
          disposed = true
          request.signal.removeEventListener('abort', onAbort)
          await flush()
          try {
            await live.dispose()
          } catch (error) {
            log?.('warn', `kidpilot: AI session dispose failed: ${error instanceof Error ? error.message : String(error)}`)
          }
        },
      }
      return session
    },
  }
}

/**
 * Uploads directory derived from the run directory layout:
 * `<storageDir>/ai/workspaces/<feature>/runs/<runId>` → `<storageDir>/uploads`.
 */
function resolveUploadsDir(request: AiRunnerRequest): string {
  // runDir = <storageDir>/ai/workspaces/<feature>/runs/<runId>
  return join(request.runDir, '..', '..', '..', '..', '..', 'uploads')
}
