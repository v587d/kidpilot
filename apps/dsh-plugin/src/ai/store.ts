/** File-backed persistence for KidPilot AI workspaces, runs, and settings. @module */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { KIDPILOT_STORAGE_ERROR, kidpilotError } from '../errors.js'
import { normalizeModelSelection } from './model.js'
import type { AiFeatureId, AiRunRecord, AiSettings } from './types.js'

const RUN_ID_PATTERN = /^airun_[A-Za-z0-9-]{8,80}$/
const RUN_STATUSES = ['queued', 'running', 'waiting_user', 'succeeded', 'failed', 'cancelled'] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function assertRunId(runId: string): void {
  if (!RUN_ID_PATTERN.test(runId)) {
    throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Invalid KidPilot AI run id "${runId}".`)
  }
}

/**
 * Validate a persisted run record read back from disk.
 * @param value - parsed JSON value.
 * @param source - source path used in diagnostics.
 * @returns the validated record.
 */
function parseRunRecord(value: unknown, source: string): AiRunRecord {
  if (
    !isRecord(value)
    || typeof value.id !== 'string'
    || !RUN_ID_PATTERN.test(value.id)
    || typeof value.feature !== 'string'
    || typeof value.title !== 'string'
    || typeof value.status !== 'string'
    || !(RUN_STATUSES as readonly string[]).includes(value.status)
    || !Array.isArray(value.yields)
    || !Array.isArray(value.artifacts)
  ) {
    throw kidpilotError(KIDPILOT_STORAGE_ERROR, `KidPilot AI run file ${source} has an invalid structure.`)
  }
  return value as unknown as AiRunRecord
}

/**
 * Storage for the KP AI runtime. Metadata lives under `<storageDir>/ai/`:
 * `runs/<runId>.json` per run and `settings.json` for the KP-only model preference.
 */
export class AiStateStore {
  /** Absolute path of `<storageDir>/ai`. */
  readonly baseDir: string
  /** Absolute path of `<storageDir>/ai/runs`. */
  readonly runsDir: string
  /** Absolute path of `<storageDir>/ai/settings.json`. */
  readonly settingsPath: string

  constructor(storageDir: string) {
    this.baseDir = join(storageDir, 'ai')
    this.runsDir = join(this.baseDir, 'runs')
    this.settingsPath = join(this.baseDir, 'settings.json')
  }

  private writeJson(target: string, value: unknown, label: string): void {
    const temporaryPath = `${target}.${process.pid}.${randomUUID()}.tmp`
    try {
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      renameSync(temporaryPath, target)
    } catch (error) {
      try {
        if (existsSync(temporaryPath)) unlinkSync(temporaryPath)
      } catch {
        // Best-effort cleanup only; keep the original storage failure.
      }
      if (error instanceof Error && 'code' in error && error.code === 'KIDPILOT_STORAGE_ERROR') throw error
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to write KidPilot ${label} to ${target}.`, error)
    }
  }

  /**
   * Read the KP-only AI settings.
   * @returns settings with a validated model selection or `null` for "follow DSH default".
   */
  getSettings(): AiSettings {
    if (!existsSync(this.settingsPath)) return { model: null }
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(this.settingsPath, 'utf8'))
    } catch (error) {
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to read KidPilot AI settings from ${this.settingsPath}.`, error)
    }
    if (!isRecord(parsed)) {
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `KidPilot AI settings file ${this.settingsPath} has an invalid structure.`)
    }
    return { model: normalizeModelSelection(parsed.model) }
  }

  /**
   * Persist the KP-only AI settings atomically.
   * @param settings - validated settings.
   */
  saveSettings(settings: AiSettings): void {
    this.writeJson(this.settingsPath, { model: settings.model }, 'AI settings')
  }

  /**
   * Create a new run record. Fails when the run id already exists.
   * @param record - complete run record.
   */
  createRun(record: AiRunRecord): void {
    assertRunId(record.id)
    const target = join(this.runsDir, `${record.id}.json`)
    if (existsSync(target)) {
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `KidPilot AI run "${record.id}" already exists.`)
    }
    this.writeJson(target, record, 'AI run')
  }

  /**
   * Persist an updated run record, replacing the previous version atomically.
   * @param record - complete run record.
   */
  saveRun(record: AiRunRecord): void {
    assertRunId(record.id)
    this.writeJson(join(this.runsDir, `${record.id}.json`), record, 'AI run')
  }

  /**
   * Read one run by id.
   * @param runId - run identifier.
   * @returns the record or `undefined` when it does not exist.
   */
  getRun(runId: string): AiRunRecord | undefined {
    if (!RUN_ID_PATTERN.test(runId)) return undefined
    const target = join(this.runsDir, `${runId}.json`)
    if (!existsSync(target)) return undefined
    try {
      return parseRunRecord(JSON.parse(readFileSync(target, 'utf8')), target)
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'KIDPILOT_STORAGE_ERROR') throw error
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to read KidPilot AI run from ${target}.`, error)
    }
  }

  /**
   * List persisted runs, newest first.
   * @param featureId - optional feature filter.
   * @returns matching run records.
   */
  listRuns(featureId?: AiFeatureId): AiRunRecord[] {
    if (!existsSync(this.runsDir)) return []
    let names: string[]
    try {
      names = readdirSync(this.runsDir)
    } catch (error) {
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to list KidPilot AI runs in ${this.runsDir}.`, error)
    }
    const runs: AiRunRecord[] = []
    for (const name of names) {
      if (!name.endsWith('.json')) continue
      const runId = name.slice(0, -'.json'.length)
      if (!RUN_ID_PATTERN.test(runId)) continue
      const target = join(this.runsDir, name)
      let parsed: unknown
      try {
        parsed = JSON.parse(readFileSync(target, 'utf8'))
      } catch (error) {
        throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to read KidPilot AI run file ${target}.`, error)
      }
      const record = parseRunRecord(parsed, target)
      if (featureId === undefined || record.feature === featureId) runs.push(record)
    }
    return runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
  }

  /**
   * Delete one run metadata file. Artifact files are managed by the runtime.
   * @param runId - run identifier.
   * @returns whether a record existed.
   */
  deleteRun(runId: string): boolean {
    assertRunId(runId)
    const target = join(this.runsDir, `${runId}.json`)
    if (!existsSync(target)) return false
    try {
      unlinkSync(target)
      return true
    } catch (error) {
      throw kidpilotError(KIDPILOT_STORAGE_ERROR, `Failed to delete KidPilot AI run ${target}.`, error)
    }
  }
}
