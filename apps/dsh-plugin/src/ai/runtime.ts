/** KidPilot AI runtime: workspaces, runs, key-node yields, artifacts, and audit sessions. @module */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import {
  KIDPILOT_AI_ARTIFACT_NOT_FOUND,
  KIDPILOT_AI_BUSY,
  KIDPILOT_AI_COMMIT_FAILED,
  KIDPILOT_AI_RESULT_INVALID,
  KIDPILOT_AI_RUN_NOT_FOUND,
  KIDPILOT_AI_UNAVAILABLE,
  KIDPILOT_STORAGE_ERROR,
  KidPilotError,
  kidpilotError,
} from '../errors.js'
import type { HomeworkStore } from '../store.js'
import type { ResolvedKidPilotConfig } from '../types.js'
import type { AiFeatureDefinition, AiPrepareEnv } from './feature.js'
import type { AiAgentRunner, AiAgentSession, AiRunnerRequest } from './runner.js'
import type { AiStateStore } from './store.js'
import type { ResolvedAiModel } from './model.js'
import {
  AI_ROUTE_BASE,
  isTerminalRunStatus,
  type AiArtifactKind,
  type AiArtifactRecord,
  type AiArtifactView,
  type AiFeatureId,
  type AiModelSelection,
  type AiProgressEvent,
  type AiRunRecord,
  type AiRunView,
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
}

interface RunPaths {
  workspaceDir: string
  runDir: string
  artifactsDir: string
  workDir: string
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
  private readonly waiters = new Map<string, Set<() => void>>()

  constructor(deps: AiRuntimeDeps) {
    this.deps = deps
    this.recoverInterruptedRuns()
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
  async createRun(featureId: string, rawInput: unknown): Promise<AiRunView> {
    const feature = this.deps.features[featureId]
    if (!feature) throw kidpilotError('KIDPILOT_INVALID_INPUT', `Unknown KidPilot AI feature "${featureId}".`)
    const runner = this.deps.getRunner()
    if (!runner) {
      throw kidpilotError(KIDPILOT_AI_UNAVAILABLE, '当前 DSH 没有可用的 AI 执行服务（agent runtime），无法创建 KidPilot AI 任务。')
    }
    if (this.active.size >= this.deps.config.aiMaxConcurrentRuns) {
      throw kidpilotError(
        KIDPILOT_AI_BUSY,
        `同时运行的 KidPilot AI 任务已达上限（${this.deps.config.aiMaxConcurrentRuns} 个），请等待其中一个完成后再试。`,
      )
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

    const entry: ActiveRun = { controller: new AbortController(), session: null, cancelRequested: false, timedOut: false }
    this.active.set(runId, entry)
    this.notify(runId)
    void this.executeRun(runId, feature, entry, runner, prepared.prompt).catch((error) => {
      this.deps.log?.('error', `kidpilot: AI run ${runId} crashed: ${error instanceof Error ? error.message : String(error)}`)
    })
    return this.toView(record)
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
      }, this.deps.config.aiRunTimeoutMs)
      timer.unref?.()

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
        this.finalizeTimeout(runId)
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
          this.finalizeTimeout(runId)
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
        this.finalizeTimeout(runId)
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
      error: { code: 'KIDPILOT_AI_CANCELLED', message: '运行已取消。' },
    })
    this.notify(runId)
  }

  private finalizeTimeout(runId: string): void {
    const record = this.deps.state.getRun(runId)
    if (!record || isTerminalRunStatus(record.status)) return
    const minutes = Math.max(1, Math.round(this.deps.config.aiRunTimeoutMs / 60_000))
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
    return {
      ...record,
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

  /** Cancel every active run and release waiters; called when the plugin unloads. */
  dispose(): void {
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
