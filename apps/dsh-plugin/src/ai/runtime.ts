/** KidPilot AI runtime: workspaces, runs, key-node yields, artifacts, and audit sessions. @module */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import {
  KIDPILOT_AI_ARTIFACT_NOT_FOUND,
  KIDPILOT_AI_BUSY,
  KIDPILOT_AI_COMMIT_FAILED,
  KIDPILOT_AI_RESULT_INVALID,
  KIDPILOT_AI_RUN_NOT_FOUND,
  KIDPILOT_AI_TURN_BUSY,
  KIDPILOT_AI_TURN_FAILED,
  KIDPILOT_AI_UNAVAILABLE,
  KIDPILOT_INVALID_INPUT,
  KIDPILOT_INVALID_STATE_TRANSITION,
  KIDPILOT_STORAGE_ERROR,
  KidPilotError,
  kidpilotError,
} from '../errors.js'
import type { HomeworkStore } from '../store.js'
import type { ResolvedKidPilotConfig } from '../types.js'
import type { AiFeatureDefinition, AiPrepareDeps, AiPrepareEnv, AiPreparedTurn } from './feature.js'
import type {
  AiAgentRunner,
  AiAgentSession,
  AiConversationHandle,
  AiRunnerRequest,
} from './runner.js'
import type { AiStateStore } from './store.js'
import type { ResolvedAiModel } from './model.js'
import {
  AI_ROUTE_BASE,
  isBusyRunStatus,
  isTerminalRunStatus,
  type AiArtifactKind,
  type AiArtifactRecord,
  type AiArtifactView,
  type AiConversationAction,
  type AiFeatureId,
  type AiModelSelection,
  type AiProgressEvent,
  type AiRunRecord,
  type AiRunView,
  type AiTurnValidation,
  type AiYieldRecord,
} from './types.js'

/** MIME type served for each artifact kind. */
export const AI_ARTIFACT_MIME: Record<AiArtifactKind, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  png: 'image/png',
  html: 'text/html; charset=utf-8',
  pdf: 'application/pdf',
  markdown: 'text/markdown; charset=utf-8',
  json: 'application/json; charset=utf-8',
}

/** Dependencies injected into the AI runtime. */
export interface AiRuntimeDeps {
  storageDir: string
  store: HomeworkStore
  config: ResolvedKidPilotConfig
  state: AiStateStore
  features: Record<string, AiFeatureDefinition>
  /** Returns the agent runner when the host can execute agents, otherwise null. */
  getRunner: () => AiAgentRunner | null
  /** Resolves the effective model, honoring the KP-only preference before DSH defaults. */
  resolveModel: (preference: AiModelSelection | null) => Promise<ResolvedAiModel | null>
  /** Optional hook to register the feature workspace as a DSH workspace/project. */
  registerWorkspace?: (directory: string, title: string) => void | Promise<void>
  log?: (level: 'info' | 'warn' | 'error', message: string) => void
}

interface ActiveRun {
  controller: AbortController
  session: AiAgentSession | null
  cancelRequested: boolean
  timedOut: boolean
  timeoutMs: number
}

interface RunPaths {
  workspaceDir: string
  runDir: string
  artifactsDir: string
  workDir: string
}

interface ActiveConversationTurn {
  controller: AbortController
  turnToken: string
  turnIndex: number
  action: AiConversationAction
  text: string
  handle: AiConversationHandle | null
  interruptRequested: boolean
  timedOut: boolean
  completeRequested: boolean
  cancelRunRequested: boolean
}

interface PooledConversation {
  handle: AiConversationHandle
  lastUsedAt: number
}

interface NormalizedTurnRequest {
  action: 'message' | 'hint' | 'reveal'
  text: string
}

const DEFAULT_WAIT_MS = 20_000
const MAX_WAIT_MS = 30_000
const TOOL_YIELD_DEDUPE_MS = 6_000
const ARTIFACT_ID_PATTERN = /^art_[A-Za-z0-9-]{8,80}$/

function isoNow(): string {
  return new Date().toISOString()
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function errorCodeOf(error: unknown, fallback: string): string {
  if (error instanceof KidPilotError) return error.code
  if (typeof error === 'object' && error !== null && 'code' in error && typeof (error as { code?: unknown }).code === 'string') {
    return (error as { code: string }).code
  }
  return fallback
}

/**
 * Owns every KidPilot AI run: feature workspaces on disk, the DSH session per run (audit),
 * key-node yields, result validation, and artifact registration.
 */
export class AiRuntime {
  private readonly deps: AiRuntimeDeps
  private readonly active = new Map<string, ActiveRun>()
  private readonly activeTurns = new Map<string, ActiveConversationTurn>()
  private readonly conversationPool = new Map<string, PooledConversation>()
  private readonly waiters = new Map<string, Set<() => void>>()
  private readonly conversationSweepTimer: ReturnType<typeof setInterval>
  private disposed = false
  /** Slots reserved by create calls that are still awaiting model/prepare work. */
  private reservations = 0

  private busySlots(): number {
    return this.active.size + this.activeTurns.size + this.reservations
  }

  private acquireSlot(): void {
    if (this.busySlots() >= this.deps.config.aiMaxConcurrentRuns) {
      throw kidpilotError(
        KIDPILOT_AI_BUSY,
        `同时运行的 KidPilot AI 任务已达上限（${this.deps.config.aiMaxConcurrentRuns} 个），请等待其中一个完成后再试。`,
      )
    }
    this.reservations += 1
  }

  private releaseSlot(): void {
    if (this.reservations > 0) this.reservations -= 1
  }

  constructor(deps: AiRuntimeDeps) {
    this.deps = deps
    this.recoverInterruptedRuns()
    this.conversationSweepTimer = setInterval(() => this.sweepConversationPool(), 60_000)
    this.conversationSweepTimer.unref?.()
  }

  /**
   * Runs left non-terminal by a previous process cannot still be alive; mark them failed
   * on startup so history never shows a permanently running task.
   */
  private recoverInterruptedRuns(): void {
    let runs: AiRunRecord[]
    try {
      runs = this.deps.state.listRuns()
    } catch (error) {
      this.deps.log?.('warn', `kidpilot: could not scan AI runs for recovery: ${error instanceof Error ? error.message : String(error)}`)
      return
    }
    for (const run of runs) {
      if (isTerminalRunStatus(run.status)) continue
      if (run.mode === 'conversation' || run.feature === 'tutor') {
        if (run.status === 'waiting_user') continue
        try {
          const now = isoNow()
          const action = run.activeTurn?.action
          this.pushYield(run, {
            stage: 'agent',
            title: '上次回复在 KidPilot 重载时中断',
            detail: '对话记录已保留，可重发或继续提问',
            status: 'warning',
          }, now)
          this.deps.state.saveRun({
            ...run,
            mode: 'conversation',
            status: 'waiting_user',
            activeTurn: null,
            updatedAt: now,
            lastTurnError: {
              turnToken: run.activeTurn?.turnToken ?? `ttok_${randomUUID()}`,
              code: 'KIDPILOT_AI_TURN_INTERRUPTED',
              message: '上次回复在 KidPilot 重载时中断，对话记录已保留，可重发或继续提问。',
              ...(action ? { action } : {}),
              ...(run.activeTurn?.text ? { text: run.activeTurn.text } : {}),
            },
          })
          this.notify(run.id)
        } catch (error) {
          this.deps.log?.('warn', `kidpilot: could not recover conversation run ${run.id}: ${error instanceof Error ? error.message : String(error)}`)
        }
        continue
      }
      try {
        const now = isoNow()
        this.pushYield(run, {
          stage: 'agent',
          title: 'KidPilot 已重新加载，上次运行被中断',
          detail: '已经写入工作区的文件会保留；可以重新发起一次运行',
          status: 'warning',
        }, now)
        this.deps.state.saveRun({
          ...run,
          status: 'failed',
          completedAt: now,
          updatedAt: now,
          error: { code: 'KIDPILOT_AI_INTERRUPTED', message: 'KidPilot 重新加载，上次运行被中断。' },
        })
      } catch (error) {
        this.deps.log?.('warn', `kidpilot: could not recover interrupted AI run ${run.id}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /** Storage directory for AI metadata (`<storageDir>/ai`). */
  get stateDir(): string {
    return this.deps.state.baseDir
  }

  /**
   * Absolute paths for one feature workspace and run.
   * @param featureId - feature identifier.
   * @param runId - optional run identifier.
   * @returns workspace directory and, when `runId` is given, its run directories.
   */
  pathsFor(featureId: string, runId?: string): { workspaceDir: string; runDir?: string; artifactsDir?: string; workDir?: string } {
    const workspaceDir = join(this.deps.storageDir, 'ai', 'workspaces', featureId)
    if (!runId) return { workspaceDir }
    const runDir = join(workspaceDir, 'runs', runId)
    return {
      workspaceDir,
      runDir,
      artifactsDir: join(runDir, 'artifacts'),
      workDir: join(runDir, 'work'),
    }
  }

  private requirePaths(featureId: string, runId: string): RunPaths {
    const paths = this.pathsFor(featureId, runId)
    return { workspaceDir: paths.workspaceDir, runDir: paths.runDir!, artifactsDir: paths.artifactsDir!, workDir: paths.workDir! }
  }

  /**
   * Validate input, prepare the workspace/context, create the run record, and start the agent.
   * @param featureId - registered feature id.
   * @param rawInput - untrusted request input validated by the feature.
   * @returns the newly created run view.
   */
  async createRun(
    featureId: string,
    rawInput: unknown,
    hooks?: { onCreated?: (runId: string) => void },
  ): Promise<AiRunView> {
    this.acquireSlot()
    try {
      return await this.createRunReserved(featureId, rawInput, hooks)
    } finally {
      this.releaseSlot()
    }
  }

  private async createRunReserved(
    featureId: string,
    rawInput: unknown,
    hooks?: { onCreated?: (runId: string) => void },
  ): Promise<AiRunView> {
    const feature = this.deps.features[featureId]
    if (!feature) throw kidpilotError('KIDPILOT_INVALID_INPUT', `Unknown KidPilot AI feature "${featureId}".`)
    const runner = this.deps.getRunner()
    if (!runner) {
      throw kidpilotError(KIDPILOT_AI_UNAVAILABLE, '当前 DSH 没有可用的 AI 执行服务（agent runtime），无法创建 KidPilot AI 任务。')
    }
    const preference = this.deps.state.getSettings().model
    const resolved = await this.deps.resolveModel(preference)
    if (!resolved) {
      throw kidpilotError(KIDPILOT_AI_UNAVAILABLE, '当前 DSH 没有可用的文本模型，请先登录或配置模型后再试。')
    }
    const runId = `airun_${randomUUID()}`
    const paths = this.requirePaths(feature.id, runId)
    let canonicalWorkspace = paths.workspaceDir
    try {
      mkdirSync(paths.workspaceDir, { recursive: true })
      canonicalWorkspace = realpathSync(paths.workspaceDir)
    } catch {
      canonicalWorkspace = paths.workspaceDir
    }
    const env: AiPrepareEnv = {
      runId,
      featureId: feature.id,
      workspaceDir: canonicalWorkspace,
      runDir: paths.runDir,
      artifactsDir: paths.artifactsDir,
      storageDir: this.deps.storageDir,
      workspaceTitle: feature.workspaceTitle,
      progressToolName: runner.progressToolName,
    }
    const prepared = feature.prepare(rawInput, { store: this.deps.store, config: this.deps.config }, env)
    try {
      mkdirSync(paths.artifactsDir, { recursive: true })
      mkdirSync(paths.workDir, { recursive: true })
      writeFileSync(join(paths.runDir, 'context.json'), `${JSON.stringify(prepared.context, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      writeFileSync(join(paths.runDir, 'task.md'), `${prepared.prompt}\n`, { encoding: 'utf8', mode: 0o600 })
    } catch (error) {
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, 'Failed to prepare the KidPilot AI run directory.', error)
    }
    await this.registerWorkspaceSafe(canonicalWorkspace, feature.workspaceTitle)

    const now = isoNow()
    const record: AiRunRecord = {
      id: runId,
      feature: feature.id,
      title: prepared.title,
      status: 'queued',
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      completedAt: null,
      sessionId: null,
      model: resolved.selection,
      modelSource: resolved.source,
      input: prepared.input,
      promptVersion: prepared.promptVersion,
      yields: [],
      artifacts: [],
      result: null,
      error: null,
    }
    for (const event of prepared.initialYields) this.pushYield(record, event, now)
    this.deps.state.createRun(record)
    if (hooks?.onCreated) {
      try {
        // Persist caller-owned pointers to this run before the agent can start
        // and finish. If this fails, fail the new run instead of leaving it queued.
        hooks.onCreated(runId)
      } catch (error) {
        const message = error instanceof Error && error.message ? error.message : '记录运行编号失败。'
        this.failRun(runId, errorCodeOf(error, KIDPILOT_STORAGE_ERROR), message)
        throw error
      }
    }

    const entry: ActiveRun = { controller: new AbortController(), session: null, cancelRequested: false, timedOut: false, timeoutMs: 0 }
    this.active.set(runId, entry)
    this.notify(runId)
    void this.executeRun(runId, feature, entry, runner, prepared.prompt).catch((error) => {
      this.deps.log?.('error', `kidpilot: AI run ${runId} crashed: ${error instanceof Error ? error.message : String(error)}`)
    })
    return this.toView(record)
  }

  /**
   * Create a multi-turn `conversation` run and start its opening turn in the background.
   * The run settles in `waiting_user` (not a terminal status) once a turn is committed.
   */
  async createConversationRun(featureId: string, rawInput: unknown): Promise<AiRunView> {
    this.acquireSlot()
    try {
      return await this.createConversationRunReserved(featureId, rawInput)
    } finally {
      this.releaseSlot()
    }
  }

  private async createConversationRunReserved(featureId: string, rawInput: unknown): Promise<AiRunView> {
    const feature = this.deps.features[featureId]
    if (!feature || feature.mode !== 'conversation') {
      throw kidpilotError(KIDPILOT_INVALID_INPUT, `"${featureId}" is not a multi-turn conversation AI feature.`)
    }
    this.assertConversationSupport(feature)
    const runner = this.deps.getRunner()
    if (!runner || typeof runner.openConversation !== 'function') {
      throw kidpilotError(KIDPILOT_AI_UNAVAILABLE, '当前 DSH 没有可用的多轮 AI 会话服务（openConversation），无法开始启发辅导。')
    }
    if (this.disposed) {
      throw kidpilotError(KIDPILOT_AI_UNAVAILABLE, 'KidPilot AI runtime 已关闭。')
    }
    const preference = this.deps.state.getSettings().model
    const resolved = await this.deps.resolveModel(preference)
    if (!resolved) {
      throw kidpilotError(KIDPILOT_AI_UNAVAILABLE, '当前 DSH 没有可用的文本模型，请先登录或配置模型后再试。')
    }
    const runId = `airun_${randomUUID()}`
    const paths = this.requirePaths(feature.id, runId)
    let canonicalWorkspace = paths.workspaceDir
    try {
      mkdirSync(paths.workspaceDir, { recursive: true })
      canonicalWorkspace = realpathSync(paths.workspaceDir)
    } catch {
      canonicalWorkspace = paths.workspaceDir
    }
    const env: AiPrepareEnv = {
      runId,
      featureId: feature.id,
      workspaceDir: canonicalWorkspace,
      runDir: paths.runDir,
      artifactsDir: paths.artifactsDir,
      storageDir: this.deps.storageDir,
      workspaceTitle: feature.workspaceTitle,
      progressToolName: runner.progressToolName,
    }
    const prepared = feature.prepare(rawInput, this.aiDeps(), env)
    try {
      mkdirSync(paths.artifactsDir, { recursive: true })
      mkdirSync(paths.workDir, { recursive: true })
      writeFileSync(join(paths.runDir, 'context.json'), `${JSON.stringify(prepared.context, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      writeFileSync(join(paths.runDir, 'task.md'), `${prepared.prompt}\n`, { encoding: 'utf8', mode: 0o600 })
    } catch (error) {
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, 'Failed to prepare the KidPilot conversation run directory.', error)
    }
    await this.registerWorkspaceSafe(canonicalWorkspace, feature.workspaceTitle)

    const now = isoNow()
    const record: AiRunRecord = {
      id: runId,
      feature: feature.id,
      mode: 'conversation',
      title: prepared.title,
      status: 'queued',
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      completedAt: null,
      sessionId: null,
      model: resolved.selection,
      modelSource: resolved.source,
      input: prepared.input,
      promptVersion: prepared.promptVersion,
      yields: [],
      artifacts: [],
      result: null,
      error: null,
      turnCount: 0,
      activeTurn: null,
      lastTurnError: null,
      previousSessionIds: [],
    }
    for (const event of prepared.initialYields) this.pushYield(record, event, now)
    this.deps.state.createRun(record)
    this.notify(runId)
    try {
      this.startConversationTurn(record.id, feature, runner, 'start', '', { action: 'start', text: '' }, true)
    } catch (error) {
      this.failRun(runId, errorCodeOf(error, 'KIDPILOT_AI_FAILED'), error instanceof Error ? error.message : String(error))
      throw error
    }
    return this.getRunView(runId)
  }

  /** Queue one student-triggered turn (`message` / `hint` / `reveal`) and return immediately. */
  async sendConversationTurn(runId: string, rawTurn: unknown): Promise<{ run: AiRunView; turnToken: string }> {
    const record = this.getRecordOrThrow(runId)
    if (record.mode !== 'conversation') {
      throw kidpilotError(KIDPILOT_INVALID_INPUT, `AI run "${runId}" is not a conversation run.`)
    }
    if (isTerminalRunStatus(record.status)) {
      throw kidpilotError(KIDPILOT_INVALID_STATE_TRANSITION, '本次辅导已经结束，不能再发送新消息；可以重新发起一段辅导。')
    }
    if (isBusyRunStatus(record.status) || this.activeTurns.has(runId)) {
      throw kidpilotError(KIDPILOT_AI_TURN_BUSY, '老师正在回复上一条，请稍等或先停止本轮思考。')
    }
    const input = this.normalizeTurnRequest(rawTurn)
    const feature = this.deps.features[record.feature]
    if (!feature) throw kidpilotError(KIDPILOT_INVALID_INPUT, `Unknown KidPilot AI feature "${record.feature}".`)
    const runner = this.deps.getRunner()
    if (!runner || typeof runner.openConversation !== 'function') {
      throw kidpilotError(KIDPILOT_AI_UNAVAILABLE, '当前 DSH 没有可用的多轮 AI 会话服务。')
    }
    return this.startConversationTurn(runId, feature, runner, input.action, input.text, { action: input.action, text: input.text })
  }

  /** Cancel only the in-flight turn of a conversation run; session and history stay alive. */
  async interruptConversationTurn(runId: string): Promise<AiRunView> {
    const record = this.getRecordOrThrow(runId)
    if (record.mode !== 'conversation') {
      throw kidpilotError(KIDPILOT_INVALID_INPUT, `AI run "${runId}" is not a conversation run; use /cancel for one-shot runs.`)
    }
    if (isTerminalRunStatus(record.status)) return this.getRunView(runId)
    const entry = this.activeTurns.get(runId)
    if (!entry) {
      if (isBusyRunStatus(record.status)) {
        const turnToken = record.activeTurn?.turnToken ?? `ttok_${randomUUID()}`
        const now = isoNow()
        this.pushYield(record, { stage: 'guide', title: '已停止本轮思考', detail: '对话进度已保留，可以继续提问', status: 'warning' }, now)
        this.deps.state.saveRun({
          ...record,
          status: 'waiting_user',
          activeTurn: null,
          lastTurnError: {
            turnToken,
            code: 'KIDPILOT_AI_TURN_INTERRUPTED',
            message: '已停止本轮思考，对话进度已保留，可以继续提问。',
            ...(record.activeTurn ? { action: record.activeTurn.action, text: record.activeTurn.text } : {}),
          },
          updatedAt: now,
        })
        this.notify(runId)
      }
      return this.getRunView(runId)
    }
    entry.interruptRequested = true
    try {
      entry.controller.abort(new Error('KidPilot turn interrupted.'))
    } catch {
      // Best-effort abort.
    }
    const handle = entry.handle ?? this.conversationPool.get(runId)?.handle ?? null
    if (handle) {
      try {
        await handle.cancelTurn()
      } catch {
        // Best-effort cancel.
      }
    }
    return this.getRunView(runId)
  }

  /** End the conversation run (`succeeded`) without unlocking the solution or rolling back data. */
  async completeConversationRun(runId: string): Promise<AiRunView> {
    const record = this.getRecordOrThrow(runId)
    if (record.mode !== 'conversation') {
      throw kidpilotError(KIDPILOT_INVALID_INPUT, `AI run "${runId}" is not a conversation run.`)
    }
    if (isTerminalRunStatus(record.status)) return this.getRunView(runId)
    const entry = this.activeTurns.get(runId)
    if (entry) {
      entry.completeRequested = true
      try {
        entry.controller.abort(new Error('KidPilot conversation completed.'))
      } catch {
        // Best-effort abort.
      }
      if (this.activeTurns.get(runId) === entry) this.activeTurns.delete(runId)
    }
    const pooledBefore = this.conversationPool.get(runId)?.handle ?? null
    await this.disposePooledConversation(runId)
    if (entry?.handle && entry.handle !== pooledBefore) {
      try { await entry.handle.dispose() } catch { /* best-effort */ }
    }
    const now = isoNow()
    this.pushYield(record, { stage: 'review', title: '本次辅导已结束', detail: '对话与练习记录已保存', status: 'done' }, now)
    this.deps.state.saveRun({
      ...record,
      status: 'succeeded',
      completedAt: now,
      updatedAt: now,
      activeTurn: null,
      error: null,
    })
    this.notify(runId)
    return this.getRunView(runId)
  }

  /** Feature-built conversation payload for `/events` (answer fields gated by `unlockedSolution`). */
  getConversationPayload(runId: string): Record<string, unknown> {
    const record = this.getRecordOrThrow(runId)
    const feature = this.deps.features[record.feature]
    if (!feature?.conversationView || (record.mode !== 'conversation' && feature.mode !== 'conversation')) {
      throw kidpilotError(KIDPILOT_INVALID_INPUT, `AI run "${runId}" does not expose a conversation payload.`)
    }
    return feature.conversationView({
      runId,
      run: this.toView(record),
      input: record.input,
      deps: this.aiDeps(),
    })
  }

  /** Number of currently executing conversation turns (used for concurrency cap diagnostics). */
  get activeConversationTurnCount(): number {
    return this.activeTurns.size
  }

  /**
   * Evict idle pooled conversation handles after `aiSessionIdleTtlMs` so they can be resumed later.
   * Runs synchronously against `activeTurns` so a turn about to start never races disposal.
   * @returns number of handles evicted.
   */
  sweepConversationPool(now = Date.now()): number {
    const ttl = this.deps.config.aiSessionIdleTtlMs
    let evicted = 0
    for (const [runId, pooled] of [...this.conversationPool.entries()]) {
      if (this.activeTurns.has(runId)) continue
      if (now - pooled.lastUsedAt < ttl) continue
      this.conversationPool.delete(runId)
      evicted += 1
      void pooled.handle.dispose().catch((error) => {
        this.deps.log?.('warn', `kidpilot: idle conversation dispose failed for ${runId}: ${error instanceof Error ? error.message : String(error)}`)
      })
    }
    return evicted
  }

  private aiDeps(): AiPrepareDeps {
    return { store: this.deps.store, config: this.deps.config }
  }

  private assertConversationSupport(feature: AiFeatureDefinition): void {
    if (!feature.prepareTurn || !feature.validateTurnResult || !feature.applyTurnResult || !feature.buildTurnRepairMessage) {
      throw kidpilotError(KIDPILOT_AI_UNAVAILABLE, `AI feature "${feature.id}" does not implement the conversation contract.`)
    }
  }

  private normalizeTurnRequest(rawTurn: unknown): NormalizedTurnRequest {
    if (!rawTurn || typeof rawTurn !== 'object' || Array.isArray(rawTurn)) {
      throw kidpilotError(KIDPILOT_INVALID_INPUT, 'Turn body must be a JSON object.')
    }
    const raw = rawTurn as Record<string, unknown>
    for (const key of Object.keys(raw)) {
      if (key !== 'action' && key !== 'text') {
        throw kidpilotError(KIDPILOT_INVALID_INPUT, `Unsupported turn field "${key}".`)
      }
    }
    const action = raw.action === undefined ? 'message' : raw.action
    if (action !== 'message' && action !== 'hint' && action !== 'reveal') {
      throw kidpilotError(KIDPILOT_INVALID_INPUT, 'action must be "message", "hint", or "reveal".')
    }
    if (raw.text !== undefined && typeof raw.text !== 'string') {
      throw kidpilotError(KIDPILOT_INVALID_INPUT, 'text must be a string.')
    }
    const trimmed = typeof raw.text === 'string' ? raw.text.trim() : ''
    if (action === 'message') {
      if (!trimmed || trimmed.length > 2000 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(trimmed)) {
        throw kidpilotError(KIDPILOT_INVALID_INPUT, 'message 的 text 必须是 1–2000 字的有效文本。')
      }
      return { action, text: trimmed }
    }
    const fallback = action === 'hint' ? '还是没懂，再给点提示' : '我想直接看解析'
    const text = trimmed || fallback
    if (text.length > 2000) throw kidpilotError(KIDPILOT_INVALID_INPUT, 'text 长度不能超过 2000 字。')
    return { action, text }
  }

  private readBusinessPhase(sessionId: string, questionKey: string): string {
    if (!sessionId) return ''
    try {
      const data = this.deps.store.readSession(sessionId)
      const question = data?.questions.find((entry) => entry.questionKey === questionKey) ?? data?.questions[0]
      return question?.tutorPhase ?? ''
    } catch {
      return ''
    }
  }

  private startConversationTurn(
    runId: string,
    feature: AiFeatureDefinition,
    runner: AiAgentRunner,
    action: AiConversationAction,
    text: string,
    rawTurn: unknown,
    reservedByCaller = false,
  ): { run: AiRunView; turnToken: string } {
    if (!reservedByCaller && this.busySlots() >= this.deps.config.aiMaxConcurrentRuns) {
      throw kidpilotError(KIDPILOT_AI_BUSY, `同时运行的 KidPilot AI 任务已达上限（${this.deps.config.aiMaxConcurrentRuns} 个），请稍后再试。`)
    }
    const record = this.getRecordOrThrow(runId)
    if (isTerminalRunStatus(record.status)) {
      throw kidpilotError(KIDPILOT_INVALID_STATE_TRANSITION, '本次辅导已经结束。')
    }
    const turnToken = `ttok_${randomUUID()}`
    const turnIndex = (record.turnCount ?? 0) + 1
    const businessSessionId = typeof record.input.sessionId === 'string' ? record.input.sessionId : ''
    const questionKey = typeof record.input.questionKey === 'string' ? record.input.questionKey : 'mistake'
    const preparedTurn: AiPreparedTurn = feature.prepareTurn!({ ...((rawTurn && typeof rawTurn === 'object') ? rawTurn as Record<string, unknown> : {}), action, ...(text ? { text } : {}) }, {
      runId,
      turnToken,
      turnIndex,
      action,
      text,
      businessSessionId,
      phaseBefore: this.readBusinessPhase(businessSessionId, questionKey),
      runDir: this.requirePaths(feature.id, runId).runDir,
    }, this.aiDeps())

    const now = isoNow()
    const entry: ActiveConversationTurn = {
      controller: new AbortController(),
      turnToken,
      turnIndex,
      action,
      text,
      handle: null,
      interruptRequested: false,
      timedOut: false,
      completeRequested: false,
      cancelRunRequested: false,
    }
    this.activeTurns.set(runId, entry)
    const paths = this.requirePaths(feature.id, runId)
    try {
      writeFileSync(join(paths.workDir, 'turn.json'), `${JSON.stringify({
        turnToken,
        turnIndex,
        action,
        ...(preparedTurn.contextUpdate ?? {}),
      }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      rmSync(join(paths.runDir, 'result.json'), { force: true })
    } catch (error) {
      if (this.activeTurns.get(runId) === entry) this.activeTurns.delete(runId)
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, 'Failed to prepare the turn files for conversation run.', error)
    }

    this.patchRun(runId, {
      status: 'running',
      startedAt: record.startedAt ?? now,
      activeTurn: { turnToken, turnIndex, action, text: clip(text, 500), startedAt: now },
      lastTurnError: null,
      error: null,
    })
    const startTitle = action === 'start'
      ? 'AI 老师正在读题，准备开场引导'
      : action === 'hint' ? 'AI 老师正在换角度想提示'
        : action === 'reveal' ? 'AI 老师正在准备解析引导'
          : '正在分析孩子的回复'
    this.appendYield(runId, { stage: action === 'start' ? 'diagnose' : 'guide', title: startTitle, detail: null, status: 'running' })
    this.notify(runId)

    void this.executeConversationTurn(runId, feature, runner, entry, preparedTurn.prompt).catch((error) => {
      this.deps.log?.('error', `kidpilot: conversation turn crashed for ${runId}: ${error instanceof Error ? error.message : String(error)}`)
      if (!this.disposed) {
        this.finishConversationTurnFailure(runId, entry, errorCodeOf(error, KIDPILOT_AI_TURN_FAILED), error instanceof Error ? error.message : String(error), '这一轮回复没有生成成功')
      }
      if (this.activeTurns.get(runId) === entry) this.activeTurns.delete(runId)
      this.notify(runId)
    })
    return { run: this.getRunView(runId), turnToken }
  }

  private async executeConversationTurn(
    runId: string,
    feature: AiFeatureDefinition,
    runner: AiAgentRunner,
    entry: ActiveConversationTurn,
    prompt: string,
  ): Promise<void> {
    const paths = this.requirePaths(feature.id, runId)
    let timer: ReturnType<typeof setTimeout> | undefined
    const signal = entry.controller.signal
    const aborted = (): boolean =>
      this.disposed
      || entry.cancelRunRequested
      || entry.completeRequested
      || entry.interruptRequested
      || entry.timedOut
      || signal.aborted
      || isTerminalRunStatus(this.deps.state.getRun(runId)?.status ?? 'succeeded')

    try {
      const record = this.getRecordOrThrow(runId)
      const model = record.model
      if (!model) {
        this.finishConversationTurnFailure(runId, entry, KIDPILOT_AI_UNAVAILABLE, '没有可用的模型配置。', '这一轮回复没有生成成功')
        return
      }

      timer = setTimeout(() => {
        entry.timedOut = true
        try { entry.controller.abort(new Error('KidPilot conversation turn timed out.')) } catch { /* best-effort */ }
        const handle = entry.handle ?? this.conversationPool.get(runId)?.handle
        if (handle) {
          try { void Promise.resolve(handle.cancelTurn()).catch(() => { /* best-effort */ }) } catch { /* best-effort */ }
        }
      }, this.deps.config.aiTurnTimeoutMs)
      timer.unref?.()

      let handle = this.conversationPool.get(runId)?.handle ?? null
      if (handle) {
        const pooled = this.conversationPool.get(runId)!
        pooled.lastUsedAt = Date.now()
        entry.handle = handle
      } else {
        const transcriptSeed = feature.buildTranscriptSeed?.({ runId, input: record.input, deps: this.aiDeps() }) ?? null
        handle = await runner.openConversation!({
          runId,
          featureId: feature.id,
          title: record.title,
          skillName: feature.skillName,
          workspaceDir: paths.workspaceDir,
          runDir: paths.runDir,
          artifactsDir: paths.artifactsDir,
          model,
          initialSessionId: `kp-${runId}`,
          resumeSessionId: record.sessionId,
          transcriptSeed,
          onYield: (event) => {
            if (!isTerminalRunStatus(this.deps.state.getRun(runId)?.status ?? 'succeeded')) {
              this.appendYieldDeduped(runId, event, 1_500)
            }
          },
          onToolActivity: (toolName, phase, detail) => {
            const event = feature.describeToolActivity?.(toolName, phase, detail)
            if (event && !isTerminalRunStatus(this.deps.state.getRun(runId)?.status ?? 'succeeded')) {
              this.appendYieldDeduped(runId, event, TOOL_YIELD_DEDUPE_MS)
            }
          },
          getAgentContext: () => {
            const live = this.deps.state.getRun(runId)
            return feature.agentContextView?.({
              runId,
              input: live?.input ?? record.input,
              deps: this.aiDeps(),
            }) ?? {}
          },
        })
        entry.handle = handle
        this.conversationPool.set(runId, { handle, lastUsedAt: Date.now() })
        if (handle.sessionId && handle.sessionId !== record.sessionId) {
          const previousSessionIds = [...(record.previousSessionIds ?? [])]
          if (record.sessionId && !previousSessionIds.includes(record.sessionId)) previousSessionIds.push(record.sessionId)
          this.patchRun(runId, { sessionId: handle.sessionId, previousSessionIds })
        }
      }

      if (this.disposed) return
      if (entry.cancelRunRequested || this.deps.state.getRun(runId)?.status === 'cancelled') {
        this.finalizeCancelled(runId)
        return
      }
      if (entry.completeRequested) {
        if (!isTerminalRunStatus(this.deps.state.getRun(runId)?.status ?? 'succeeded')) await this.completeConversationRun(runId)
        return
      }
      if (entry.interruptRequested || entry.timedOut || signal.aborted) {
        this.finishAbortedConversationTurn(runId, entry)
        return
      }

      // In case an interrupt arrived while `openConversation` was still resolving.
      if (entry.interruptRequested) {
        this.finishAbortedConversationTurn(runId, entry)
        return
      }

      const sendPrompt = async (text: string): Promise<void> => {
        rmSync(join(paths.runDir, 'result.json'), { force: true })
        await handle.sendTurn(text, { signal })
      }

      try {
        await handle.sendTurn(prompt, { signal })
      } catch (error) {
        if (aborted()) {
          this.finishAbortedConversationTurn(runId, entry)
          return
        }
        this.finishConversationTurnFailure(runId, entry, errorCodeOf(error, KIDPILOT_AI_TURN_FAILED), error instanceof Error ? error.message : String(error), '这一轮回复没有生成成功')
        return
      }
      if (aborted()) {
        this.finishAbortedConversationTurn(runId, entry)
        return
      }

      let validation: AiTurnValidation = feature.validateTurnResult!(paths.runDir, { turnToken: entry.turnToken, turnIndex: entry.turnIndex })
      if (!validation.ok) {
        this.appendYield(runId, { stage: 'guide', title: '本轮结果校验未通过，请 AI 修正', detail: clip(validation.message, 180), status: 'warning' })
        try {
          await sendPrompt(feature.buildTurnRepairMessage!(validation.message, entry.turnToken))
        } catch {
          // Re-validation below decides whether repair succeeded.
        }
        if (aborted()) {
          this.finishAbortedConversationTurn(runId, entry)
          return
        }
        validation = feature.validateTurnResult!(paths.runDir, { turnToken: entry.turnToken, turnIndex: entry.turnIndex })
      }

      let guardStillFailing = false
      if (validation.ok && feature.checkTurnSafety) {
        const checkSafety = (data: Record<string, unknown>) => feature.checkTurnSafety!({
          runId,
          turnToken: entry.turnToken,
          action: entry.action,
          input: record.input,
          result: { summary: validation.ok ? validation.summary : '', ...data },
          deps: this.aiDeps(),
        })
        const firstCheck = checkSafety(validation.data)
        if (!firstCheck.ok) {
          this.appendYield(runId, {
            stage: 'guide',
            title: '提示语检查未通过，请 AI 换一种引导说法',
            detail: '已请求老师不提前透露答案地重写本轮回复',
            status: 'warning',
          })
          try {
            await sendPrompt(feature.buildTurnRepairMessage!(firstCheck.message, entry.turnToken))
          } catch {
            // Checked by re-validation below.
          }
          if (aborted()) {
            this.finishAbortedConversationTurn(runId, entry)
            return
          }
          const afterRepair = feature.validateTurnResult!(paths.runDir, { turnToken: entry.turnToken, turnIndex: entry.turnIndex })
          if (afterRepair.ok) {
            validation = afterRepair
            if (!checkSafety(afterRepair.data).ok) guardStillFailing = true
          } else {
            // Validation failed after the safety rewrite: fall back to original validation if still on disk? Keep failing safely.
            validation = afterRepair
          }
        }
      }

      if (aborted()) {
        this.finishAbortedConversationTurn(runId, entry)
        return
      }
      if (!validation.ok) {
        this.finishConversationTurnFailure(runId, entry, KIDPILOT_AI_RESULT_INVALID, validation.message, '这一轮回复没有生成成功')
        return
      }

      let outcome
      try {
        outcome = await feature.applyTurnResult!({
          runId,
          featureId: feature.id,
          turnToken: entry.turnToken,
          turnIndex: entry.turnIndex,
          action: entry.action,
          text: entry.text,
          input: record.input,
          result: { summary: validation.summary, checks: validation.checks, ...validation.data },
          ...(guardStillFailing ? { forceSafeFallback: true } : {}),
          deps: this.aiDeps(),
        })
      } catch (error) {
        this.finishConversationTurnFailure(runId, entry, errorCodeOf(error, KIDPILOT_AI_COMMIT_FAILED), error instanceof Error && error.message ? error.message : '辅导进度保存失败。', '这一轮回复没有保存成功')
        return
      }

      const latest = this.deps.state.getRun(runId)
      if (!latest || isTerminalRunStatus(latest.status) || entry.cancelRunRequested || entry.completeRequested) {
        if (entry.cancelRunRequested && latest && !isTerminalRunStatus(latest.status)) this.finalizeCancelled(runId)
        return
      }

      if (outcome.guardApplied) {
        this.pushYield(latest, { stage: 'guide', title: '已拦截一次过早剧透，已换成安全提示', detail: null, status: 'warning' }, isoNow())
      }
      if (outcome.warning) {
        this.pushYield(latest, { stage: 'review', title: '本轮结果已保存，但有提醒', detail: clip(outcome.warning, 300), status: 'warning' }, isoNow())
      }
      const turnMilestoneStage = outcome.unlockedSolution ? 'review' : (entry.action === 'start' ? 'diagnose' : 'guide')
      this.pushYield(latest, { stage: turnMilestoneStage, title: outcome.resultSummary, detail: null, status: 'done' }, isoNow())
      // Persist the committed turn and the settled waiting_user status together so
      // no long-poll waiter can observe a reply that is already in turns while the
      // run still reports running/activeTurn (which would keep "thinking" showing).
      this.deps.state.saveRun({
        ...latest,
        status: 'waiting_user',
        activeTurn: null,
        lastTurnError: null,
        turnCount: (latest.turnCount ?? 0) + (outcome.alreadyCommitted ? 0 : 1),
        sessionId: handle.sessionId ?? latest.sessionId,
        result: {
          summary: outcome.resultSummary,
          reply: outcome.reply,
          phaseAfter: outcome.phaseAfter,
          attemptCount: outcome.attemptCount,
          unlockedSolution: outcome.unlockedSolution,
          turnToken: entry.turnToken,
          ...(outcome.data ?? {}),
        },
        error: null,
        updatedAt: isoNow(),
      })
      const pooled = this.conversationPool.get(runId)
      if (pooled && pooled.handle === handle) pooled.lastUsedAt = Date.now()
      this.notify(runId)
    } catch (error) {
      if (entry.cancelRunRequested) this.finalizeCancelled(runId)
      else if (aborted()) this.finishAbortedConversationTurn(runId, entry)
      else this.finishConversationTurnFailure(runId, entry, errorCodeOf(error, KIDPILOT_AI_TURN_FAILED), error instanceof Error ? error.message : String(error), '这一轮回复没有生成成功')
    } finally {
      if (timer) clearTimeout(timer)
      if (this.activeTurns.get(runId) === entry) this.activeTurns.delete(runId)
      const pooled = this.conversationPool.get(runId)
      if (pooled && entry.handle && pooled.handle === entry.handle) pooled.lastUsedAt = Date.now()
      this.notify(runId)
    }
  }

  private finishAbortedConversationTurn(runId: string, entry: ActiveConversationTurn): void {
    if (this.disposed) return
    if (entry.cancelRunRequested) {
      this.finalizeCancelled(runId)
      return
    }
    if (entry.completeRequested) return
    if (entry.timedOut) {
      const seconds = Math.max(1, Math.round(this.deps.config.aiTurnTimeoutMs / 1000))
      this.finishConversationTurnFailure(runId, entry, 'KIDPILOT_AI_TIMEOUT', `这一轮回复超过 ${seconds} 秒未完成，已停止且未修改辅导进度，可以重试。`, '本轮回复超时，对话进度未变')
      return
    }
    this.finishConversationTurnFailure(runId, entry, 'KIDPILOT_AI_TURN_INTERRUPTED', '已停止本轮思考，之前的对话和辅导进度都已保留，可以换个说法继续。', '已停止本轮思考')
  }

  private finishConversationTurnFailure(runId: string, entry: ActiveConversationTurn, code: string, message: string, title: string): void {
    if (this.disposed) return
    const record = this.deps.state.getRun(runId)
    if (!record || isTerminalRunStatus(record.status)) return
    const now = isoNow()
    this.pushYield(record, {
      stage: 'guide',
      title,
      detail: clip(message, 300),
      status: code === 'KIDPILOT_AI_TURN_INTERRUPTED' || code === 'KIDPILOT_AI_TIMEOUT' ? 'warning' : 'error',
    }, now)
    this.deps.state.saveRun({
      ...record,
      status: 'waiting_user',
      updatedAt: now,
      activeTurn: null,
      lastTurnError: {
        turnToken: entry.turnToken,
        code,
        message: clip(message, 300),
        action: entry.action,
        text: clip(entry.text, 500),
      },
      error: null,
    })
    this.notify(runId)
    this.deps.log?.('warn', `kidpilot: conversation turn ${entry.turnToken} on ${runId} returned to waiting_user (${code}): ${message}`)
  }

  private async disposePooledConversation(runId: string): Promise<void> {
    const pooled = this.conversationPool.get(runId)
    if (!pooled) return
    this.conversationPool.delete(runId)
    try {
      await pooled.handle.dispose()
    } catch (error) {
      this.deps.log?.('warn', `kidpilot: pooled conversation dispose failed for ${runId}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async registerWorkspaceSafe(directory: string, title: string): Promise<void> {
    if (!this.deps.registerWorkspace) return
    try {
      await this.deps.registerWorkspace(directory, title)
    } catch (error) {
      this.deps.log?.('warn', `kidpilot: could not register AI workspace "${directory}": ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  private async executeRun(
    runId: string,
    feature: AiFeatureDefinition,
    entry: ActiveRun,
    runner: AiAgentRunner,
    prompt: string,
  ): Promise<void> {
    let session: AiAgentSession | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const initial = this.deps.state.getRun(runId)
      if (!initial) return
      const paths = this.requirePaths(feature.id, runId)
      const model = initial.model
      if (!model) {
        this.failRun(runId, KIDPILOT_AI_UNAVAILABLE, '没有可用的模型配置。')
        return
      }
      this.patchRun(runId, { status: 'running', startedAt: isoNow() })
      this.appendYield(runId, { stage: 'agent', title: 'AI 老师开始工作', detail: '正在独立研读题目并规划本次任务', status: 'running' })
      const runTimeoutMs = this.effectiveAiRunTimeoutMs()
      entry.timeoutMs = runTimeoutMs
      if (runTimeoutMs > 0) {
        timer = setTimeout(() => {
          entry.timedOut = true
          try {
            entry.controller.abort(new Error('KidPilot AI run timed out.'))
          } catch {
            // Abort is best-effort; the session cancel below is the primary stop.
          }
          if (entry.session) {
            try {
              void Promise.resolve(entry.session.cancel()).catch(() => { /* best-effort stop */ })
            } catch {
              // Best-effort stop.
            }
          }
        }, runTimeoutMs)
        timer.unref?.()
      }

      const request: AiRunnerRequest = {
        runId,
        featureId: feature.id,
        title: initial.title,
        prompt,
        skillName: feature.skillName,
        workspaceDir: paths.workspaceDir,
        runDir: paths.runDir,
        artifactsDir: paths.artifactsDir,
        model,
        signal: entry.controller.signal,
        onYield: (event) => {
          this.appendYieldDeduped(runId, event, 1_500)
        },
        onToolActivity: (toolName, phase, detail) => {
          const event = feature.describeToolActivity?.(toolName, phase, detail)
          if (event) this.appendYieldDeduped(runId, event, TOOL_YIELD_DEDUPE_MS)
        },
      }
      session = await runner.start(request)
      entry.session = session
      if (session.sessionId) this.patchRun(runId, { sessionId: session.sessionId })
      await session.done
      if (entry.cancelRequested) {
        this.finalizeCancelled(runId)
        return
      }
      if (entry.timedOut) {
        this.finalizeTimeout(runId, entry.timeoutMs)
        return
      }

      this.appendYield(runId, { stage: 'deliver', title: '校验交付清单与产物文件', status: 'running' })
      let validation = feature.validateResult(paths.runDir, paths.artifactsDir)
      if (!validation.ok && typeof session.repair === 'function') {
        this.appendYield(runId, {
          stage: 'deliver',
          title: '交付校验未通过，请 AI 修正',
          detail: clip(validation.message, 180),
          status: 'warning',
        })
        try {
          await session.repair(feature.buildRepairMessage(validation.message, paths.runDir))
        } catch (error) {
          this.deps.log?.('warn', `kidpilot: AI repair turn failed for ${runId}: ${error instanceof Error ? error.message : String(error)}`)
        }
        if (entry.cancelRequested) {
          this.finalizeCancelled(runId)
          return
        }
        if (entry.timedOut) {
          this.finalizeTimeout(runId, entry.timeoutMs)
          return
        }
        validation = feature.validateResult(paths.runDir, paths.artifactsDir)
      }
      if (!validation.ok) {
        this.failRun(runId, KIDPILOT_AI_RESULT_INVALID, `交付校验未通过：${validation.message}`)
        return
      }

      const now = isoNow()
      const artifacts: AiArtifactRecord[] = validation.artifacts.map((artifact) => ({
        id: `art_${randomUUID()}`,
        runId,
        path: artifact.path,
        kind: artifact.kind,
        title: artifact.title,
        description: artifact.description,
        mime: AI_ARTIFACT_MIME[artifact.kind],
        size: artifact.size,
        sha256: artifact.sha256,
        createdAt: now,
      }))
      const result: Record<string, unknown> = {
        summary: validation.summary,
        checks: validation.checks,
        artifactCount: artifacts.length,
        ...(validation.data ?? {}),
      }
      if (feature.applyResult) {
        try {
          const outcome = await feature.applyResult({
            runId,
            featureId: feature.id,
            input: initial.input,
            result,
            artifacts: artifacts.map((artifact) => ({ path: artifact.path, kind: artifact.kind, title: artifact.title })),
            deps: { store: this.deps.store, config: this.deps.config },
          })
          if (outcome && typeof outcome.warning === 'string' && outcome.warning.trim()) {
            this.appendYield(runId, {
              stage: 'deliver',
              title: '结果已保存，但有提醒',
              detail: clip(outcome.warning.trim(), 300),
              status: 'warning',
            })
          }
        } catch (error) {
          const message = error instanceof Error && error.message ? error.message : 'AI 结果写回 KidPilot 数据失败。'
          this.failRun(runId, KIDPILOT_AI_COMMIT_FAILED, message)
          return
        }
      }
      this.patchRun(runId, {
        status: 'succeeded',
        completedAt: now,
        artifacts,
        result,
        error: null,
      })
      if (feature.successYield) {
        this.appendYield(runId, {
          stage: 'deliver',
          title: feature.successYield.title,
          detail: feature.successYield.detail ?? null,
          status: 'done',
        })
      } else if (artifacts.length > 0) {
        this.appendYield(runId, {
          stage: 'deliver',
          title: '排版完成，产物已就绪',
          detail: `${artifacts.length} 个产物已保存，可在本次运行中查看和下载`,
          status: 'done',
        })
      } else {
        this.appendYield(runId, {
          stage: 'deliver',
          title: '任务完成，结果已就绪',
          detail: '结果已保存，可在本次运行中查看',
          status: 'done',
        })
      }
    } catch (error) {
      if (entry.cancelRequested) {
        this.finalizeCancelled(runId)
      } else if (entry.timedOut) {
        this.finalizeTimeout(runId, entry.timeoutMs)
      } else {
        const message = error instanceof Error && error.message ? error.message : 'AI 运行失败。'
        this.failRun(runId, errorCodeOf(error, 'KIDPILOT_AI_FAILED'), message)
      }
    } finally {
      if (timer) clearTimeout(timer)
      if (session) {
        try {
          await session.dispose()
        } catch (error) {
          this.deps.log?.('warn', `kidpilot: AI session dispose failed for ${runId}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
      this.active.delete(runId)
      this.notify(runId)
    }
  }

  private pushYield(record: AiRunRecord, event: AiProgressEvent, ts: string): AiYieldRecord {
    const title = typeof event.title === 'string' ? event.title.trim() : ''
    const stage = typeof event.stage === 'string' ? event.stage.trim() : ''
    const detailText = typeof event.detail === 'string' ? event.detail.trim() : ''
    const status = event.status ?? 'done'
    const yieldRecord: AiYieldRecord = {
      seq: record.yields.length + 1,
      ts,
      stage: stage || 'agent',
      title: clip(title || '处理中', 120),
      detail: detailText ? clip(detailText, 400) : null,
      status: ['running', 'done', 'warning', 'error'].includes(status) ? status : 'done',
    }
    record.yields.push(yieldRecord)
    return yieldRecord
  }

  private appendYield(runId: string, event: AiProgressEvent): void {
    const record = this.deps.state.getRun(runId)
    if (!record) return
    const now = isoNow()
    this.pushYield(record, event, now)
    record.updatedAt = now
    this.deps.state.saveRun(record)
    this.notify(runId)
  }

  private appendYieldDeduped(runId: string, event: AiProgressEvent, dedupeMs: number): void {
    const record = this.deps.state.getRun(runId)
    if (!record) return
    const last = record.yields[record.yields.length - 1]
    if (
      last
      && last.title === clip(event.title.trim(), 120)
      && last.stage === event.stage
      && last.status !== 'error'
      && (event.status ?? 'done') !== 'error'
      && Date.now() - Date.parse(last.ts) < dedupeMs
    ) {
      return
    }
    const now = isoNow()
    this.pushYield(record, event, now)
    record.updatedAt = now
    this.deps.state.saveRun(record)
    this.notify(runId)
  }

  private patchRun(runId: string, patch: Partial<AiRunRecord>): AiRunRecord | undefined {
    const record = this.deps.state.getRun(runId)
    if (!record) return undefined
    const next: AiRunRecord = { ...record, ...patch, id: record.id, updatedAt: isoNow() }
    this.deps.state.saveRun(next)
    this.notify(runId)
    return next
  }

  private failRun(runId: string, code: string, message: string): void {
    const record = this.deps.state.getRun(runId)
    if (!record || isTerminalRunStatus(record.status)) return
    const now = isoNow()
    this.pushYield(record, { stage: 'deliver', title: '运行未完成', detail: clip(message, 300), status: 'error' }, now)
    const next: AiRunRecord = {
      ...record,
      status: 'failed',
      completedAt: now,
      updatedAt: now,
      error: { code, message },
    }
    this.deps.state.saveRun(next)
    this.notify(runId)
    this.deps.log?.('warn', `kidpilot: AI run ${runId} failed (${code}): ${message}`)
  }

  private finalizeCancelled(runId: string): void {
    const record = this.deps.state.getRun(runId)
    if (!record || isTerminalRunStatus(record.status)) return
    const now = isoNow()
    this.pushYield(record, { stage: 'agent', title: '已取消本次运行', detail: '已停止 AI 任务；已经写入工作区的文件会保留', status: 'warning' }, now)
    this.deps.state.saveRun({
      ...record,
      status: 'cancelled',
      completedAt: now,
      updatedAt: now,
      activeTurn: record.mode === 'conversation' ? null : record.activeTurn,
      error: { code: 'KIDPILOT_AI_CANCELLED', message: '运行已取消。' },
    })
    this.notify(runId)
  }

  private effectiveAiRunTimeoutMs(): number {
    try {
      const timeout = this.deps.store.getPreferences().aiRunTimeoutMs
      if (typeof timeout === 'number' && Number.isSafeInteger(timeout) && timeout >= 0) return timeout
    } catch (error) {
      this.deps.log?.('warn', `kidpilot: could not read aiRunTimeoutMs preference: ${error instanceof Error ? error.message : String(error)}`)
    }
    return this.deps.config.aiRunTimeoutMs
  }

  private finalizeTimeout(runId: string, timeoutMs = this.effectiveAiRunTimeoutMs()): void {
    const record = this.deps.state.getRun(runId)
    if (!record || isTerminalRunStatus(record.status)) return
    const minutes = Math.max(1, Math.round(timeoutMs / 60_000))
    const message = `AI 运行超过 ${minutes} 分钟未完成，已自动停止。已生成的文件保留在工作区。`
    this.failRun(runId, 'KIDPILOT_AI_TIMEOUT', message)
  }

  private notify(runId: string): void {
    const set = this.waiters.get(runId)
    if (!set) return
    for (const listener of [...set]) {
      try {
        listener()
      } catch {
        // Waiter failures must never break the run.
      }
    }
  }

  private toView(record: AiRunRecord): AiRunView {
    const feature = this.deps.features[record.feature]
    const artifacts: AiArtifactView[] = record.artifacts.map((artifact) => ({
      ...artifact,
      url: `${AI_ROUTE_BASE}/ai/artifacts/${encodeURIComponent(artifact.id)}/content`,
      downloadUrl: `${AI_ROUTE_BASE}/ai/artifacts/${encodeURIComponent(artifact.id)}/content?download=1`,
    }))
    const isConversation = record.mode === 'conversation' || feature?.mode === 'conversation'
    return {
      ...record,
      ...(isConversation
        ? {
            mode: 'conversation' as const,
            turnCount: record.turnCount ?? 0,
            activeTurn: record.activeTurn ?? null,
            lastTurnError: record.lastTurnError ?? null,
          }
        : {}),
      featureTitle: feature?.title ?? record.feature,
      stages: feature?.stages ? feature.stages.map((stage) => ({ ...stage })) : [],
      artifacts,
    }
  }

  /**
   * Read one run view.
   * @param runId - run identifier.
   * @throws KidPilotError `KIDPILOT_AI_RUN_NOT_FOUND` when absent.
   */
  getRunView(runId: string): AiRunView {
    const record = this.getRecordOrThrow(runId)
    return this.toView(record)
  }

  private getRecordOrThrow(runId: string): AiRunRecord {
    let record: AiRunRecord | undefined
    try {
      record = this.deps.state.getRun(runId)
    } catch (error) {
      if (error instanceof KidPilotError) throw error
      throw kidpilotError(KIDPILOT_AI_RUN_NOT_FOUND, `KidPilot AI run "${runId}" was not found.`)
    }
    if (!record) throw kidpilotError(KIDPILOT_AI_RUN_NOT_FOUND, `KidPilot AI run "${runId}" was not found.`)
    return record
  }

  /**
   * List run views, newest first.
   * @param featureId - optional feature filter.
   * @param limit - maximum number of runs.
   */
  listRunViews(featureId?: AiFeatureId, limit = 30): { items: AiRunView[]; total: number } {
    const all = this.deps.state.listRuns(featureId)
    const max = Math.max(1, Math.min(100, Math.trunc(limit)))
    return { items: all.slice(0, max).map((record) => this.toView(record)), total: all.length }
  }

  /**
   * Resolve one indexed artifact to its file.
   * @param artifactId - artifact identifier from the run view.
   * @returns the artifact record, owning run, and absolute file path inside the run's artifacts directory.
   */
  resolveArtifact(artifactId: string): { artifact: AiArtifactRecord; run: AiRunRecord; absolutePath: string } {
    if (!ARTIFACT_ID_PATTERN.test(artifactId)) {
      throw kidpilotError(KIDPILOT_AI_ARTIFACT_NOT_FOUND, `KidPilot AI artifact "${artifactId}" was not found.`)
    }
    for (const run of this.deps.state.listRuns()) {
      const artifact = run.artifacts.find((entry) => entry.id === artifactId)
      if (!artifact) continue
      const paths = this.requirePaths(run.feature, run.id)
      const absolutePath = resolve(paths.runDir, artifact.path)
      const insideArtifacts = absolutePath.startsWith(`${resolve(paths.artifactsDir)}${sep}`)
      if (!insideArtifacts || !existsSync(absolutePath)) {
        throw kidpilotError(KIDPILOT_AI_ARTIFACT_NOT_FOUND, `KidPilot AI artifact "${artifactId}" is no longer available on disk.`)
      }
      try {
        if (!statSync(absolutePath).isFile()) throw new Error('not a file')
      } catch {
        throw kidpilotError(KIDPILOT_AI_ARTIFACT_NOT_FOUND, `KidPilot AI artifact "${artifactId}" is no longer available on disk.`)
      }
      return { artifact, run, absolutePath }
    }
    throw kidpilotError(KIDPILOT_AI_ARTIFACT_NOT_FOUND, `KidPilot AI artifact "${artifactId}" was not found.`)
  }

  /**
   * Read the bytes of an indexed artifact.
   * @param artifactId - artifact identifier.
   * @returns artifact metadata and file contents.
   */
  readArtifact(artifactId: string): { artifact: AiArtifactRecord; run: AiRunRecord; data: Buffer } {
    const { artifact, run, absolutePath } = this.resolveArtifact(artifactId)
    try {
      return { artifact, run, data: readFileSync(absolutePath) }
    } catch (error) {
      throw kidpilotError(KIDPILOT_AI_ARTIFACT_NOT_FOUND, `KidPilot AI artifact "${artifactId}" could not be read.`, error)
    }
  }

  /**
   * Cancel an active run (or mark a stale non-terminal run cancelled).
   * @param runId - run identifier.
   * @returns the run view after the cancellation request.
   */
  async cancelRun(runId: string): Promise<AiRunView> {
    const record = this.getRecordOrThrow(runId)
    if (isTerminalRunStatus(record.status)) return this.toView(record)
    if (record.mode === 'conversation') {
      const turn = this.activeTurns.get(runId)
      if (turn) {
        turn.cancelRunRequested = true
        try { turn.controller.abort(new Error('KidPilot conversation cancelled.')) } catch { /* best-effort */ }
        if (this.activeTurns.get(runId) === turn) this.activeTurns.delete(runId)
        try {
          const pooled = this.conversationPool.get(runId)
          if (pooled) await pooled.handle.cancelTurn()
          else if (turn.handle) await turn.handle.cancelTurn()
        } catch { /* best-effort */ }
      }
      await this.disposePooledConversation(runId)
      const latest = this.deps.state.getRun(runId)
      if (latest && !isTerminalRunStatus(latest.status)) this.finalizeCancelled(runId)
      this.notify(runId)
      return this.getRunView(runId)
    }
    const entry = this.active.get(runId)
    if (entry) {
      entry.cancelRequested = true
      try {
        entry.controller.abort(new Error('KidPilot AI run cancelled.'))
      } catch {
        // Abort is best-effort.
      }
      if (entry.session) {
        try {
          await Promise.resolve(entry.session.cancel())
        } catch (error) {
          this.deps.log?.('warn', `kidpilot: AI cancel failed for ${runId}: ${error instanceof Error ? error.message : String(error)}`)
        }
      }
    }
    const latest = this.deps.state.getRun(runId)
    if (latest && !isTerminalRunStatus(latest.status)) {
      this.finalizeCancelled(runId)
    }
    return this.getRunView(runId)
  }

  /**
   * Wait until a run produces a yield after `afterSeq`, reaches a terminal state, or the timeout elapses.
   * @param runId - run identifier.
   * @param afterSeq - last sequence number already delivered to the caller.
   * @param waitMs - maximum wait in milliseconds (0 returns immediately).
   * @returns the latest run view; never rejects for a missing run (returns `null`).
   */
  waitForRunChange(runId: string, afterSeq: number, waitMs = DEFAULT_WAIT_MS): Promise<AiRunView | null> {
    const current = this.deps.state.getRun(runId)
    if (!current) return Promise.resolve(null)
    const ready = (record: AiRunRecord): boolean => record.yields.some((entry) => entry.seq > afterSeq) || isTerminalRunStatus(record.status)
    if (ready(current)) return Promise.resolve(this.toView(current))
    const bounded = Math.max(0, Math.min(MAX_WAIT_MS, Math.trunc(Number.isFinite(waitMs) ? waitMs : DEFAULT_WAIT_MS)))
    if (bounded === 0) return Promise.resolve(this.toView(current))
    return new Promise((resolveWait) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const set = this.waiters.get(runId) ?? new Set<() => void>()
      this.waiters.set(runId, set)
      const finish = (record: AiRunRecord | undefined): void => {
        if (settled) return
        settled = true
        if (timer) clearTimeout(timer)
        set.delete(onChange)
        if (set.size === 0) this.waiters.delete(runId)
        resolveWait(record ? this.toView(record) : null)
      }
      const onChange = (): void => {
        let record: AiRunRecord | undefined
        try {
          record = this.deps.state.getRun(runId)
        } catch {
          record = undefined
        }
        if (record && ready(record)) finish(record)
      }
      set.add(onChange)
      timer = setTimeout(() => {
        let record: AiRunRecord | undefined
        try {
          record = this.deps.state.getRun(runId)
        } catch {
          record = undefined
        }
        finish(record)
      }, bounded)
      timer.unref?.()
    })
  }

  /** Cancel every active run, dispose pooled conversations, and release waiters on plugin unload. */
  dispose(): void {
    this.disposed = true
    clearInterval(this.conversationSweepTimer)
    for (const [runId, turn] of this.activeTurns) {
      turn.cancelRunRequested = true
      try { turn.controller.abort(new Error('KidPilot plugin disposed.')) } catch { /* best-effort */ }
      try {
        if (turn.handle) void Promise.resolve(turn.handle.cancelTurn()).catch(() => { /* best-effort */ })
      } catch { /* best-effort */ }
      this.notify(runId)
    }
    this.activeTurns.clear()
    for (const pooled of this.conversationPool.values()) {
      try { void pooled.handle.dispose().catch(() => { /* best-effort */ }) } catch { /* best-effort */ }
    }
    this.conversationPool.clear()
    for (const [runId, entry] of this.active) {
      entry.cancelRequested = true
      try {
        entry.controller.abort(new Error('KidPilot plugin disposed.'))
      } catch {
        // Best-effort abort.
      }
      if (entry.session) {
        try {
          void Promise.resolve(entry.session.cancel()).catch(() => { /* best-effort stop */ })
        } catch {
          // Best-effort stop.
        }
      }
      this.notify(runId)
    }
    this.waiters.clear()
  }
}
