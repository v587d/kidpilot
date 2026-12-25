/** Descriptor contract every KidPilot AI feature implements. @module */
import type { HomeworkStore } from '../store.js'
import type { ResolvedKidPilotConfig } from '../types.js'
import type { AiFeatureId, AiProgressEvent, AiResultValidation, AiYieldStatus } from './types.js'

/** Absolute directories prepared for one run before the feature builds its prompt. */
export interface AiPrepareEnv {
  runId: string
  featureId: AiFeatureId
  /** Feature workspace directory; also the DSH workspace / agent cwd. */
  workspaceDir: string
  /** Per-run directory under `<workspaceDir>/runs/<runId>`. */
  runDir: string
  /** Deliverable directory `<runDir>/artifacts`; the only place final artifacts may live. */
  artifactsDir: string
  storageDir: string
  workspaceTitle: string
  /** Title of a scoped progress tool, or null when the runner cannot register one. */
  progressToolName: string | null
}

/** Runtime services a feature may read while preparing a run. */
export interface AiPrepareDeps {
  store: HomeworkStore
  config: ResolvedKidPilotConfig
}

/** Output of preparing one feature run. */
export interface AiPreparedRun {
  /** Validated, non-sensitive task input persisted on the run record. */
  input: Record<string, unknown>
  title: string
  promptVersion: string
  /** Complete model-visible task prompt, also written to `<runDir>/task.md`. */
  prompt: string
  /** Structured context persisted as `<runDir>/context.json`. */
  context: Record<string, unknown>
  /** Key nodes recorded at creation, before the agent starts. */
  initialYields: AiProgressEvent[]
}

/** One fixed stage shown in the run checklist. */
export interface AiFeatureStage {
  key: string
  label: string
}

/** Context handed to a feature's `applyResult` hook after validation succeeds. */
export interface AiApplyResultContext {
  runId: string
  featureId: AiFeatureId
  /** Validated task input persisted on the run record. */
  input: Record<string, unknown>
  /** Validated result merged from the feature's `result.json` plus `summary`, `checks`, `artifactCount`. */
  result: Record<string, unknown>
  /** Indexed artifacts; empty for structured-result features. */
  artifacts: ReadonlyArray<{ path: string; kind: string; title: string }>
  deps: AiPrepareDeps
}

/** Optional outcome of `applyResult`; a warning is surfaced as a key node. */
export interface AiApplyResultOutcome {
  warning?: string
}

/** Declarative description of one AI feature. */
export interface AiFeatureDefinition {
  id: AiFeatureId
  /** Short feature name shown in KP. */
  title: string
  /** DSH workspace (project) title for the feature workspace. */
  workspaceTitle: string
  /** Bundled skill the agent should load, when any. */
  skillName: string | null
  /** Fixed checklist stages shown in the run panel. */
  stages: AiFeatureStage[]
  /**
   * Validate the request input and build the complete prompt/context.
   * @throws KidPilotError with `KIDPILOT_INVALID_INPUT` or `KIDPILOT_MISTAKE_NOT_FOUND` for bad input.
   */
  prepare(rawInput: unknown, deps: AiPrepareDeps, env: AiPrepareEnv): AiPreparedRun
  /**
   * Validate `<runDir>/result.json` and every declared artifact file.
   */
  validateResult(runDir: string, artifactsDir: string): AiResultValidation
  /**
   * Build the follow-up message sent to the agent when validation fails.
   */
  buildRepairMessage(message: string, runDir: string): string
  /**
   * Persist a validated result into KidPilot domain data.
   * Called once after `validateResult` succeeds and before the run is marked succeeded.
   * Must be idempotent for the same `runId`; throwing fails the run with `KIDPILOT_AI_COMMIT_FAILED`.
   */
  applyResult?(ctx: AiApplyResultContext): void | AiApplyResultOutcome | Promise<void | AiApplyResultOutcome>
  /** Optional success key node; defaults to an artifact or generic completion message. */
  successYield?: { title: string; detail?: string }
  /**
   * Translate a raw tool call/result from the agent session into a user-facing key node.
   * @returns `null` when the activity is too low-level to surface.
   */
  describeToolActivity?(toolName: string, phase: 'start' | 'done' | 'error', detail?: string): AiProgressEvent | null
}

/** Default yield status for a progress event. */
export function progressStatus(event: AiProgressEvent): AiYieldStatus {
  return event.status ?? 'done'
}
