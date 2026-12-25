/** Agent execution seam for KidPilot AI runs (real DSH runner or test doubles). @module */
import type { AiFeatureId, AiModelSelection, AiProgressEvent } from './types.js'

/** Everything the executor needs to run one prepared AI task. */
export interface AiRunnerRequest {
  runId: string
  featureId: AiFeatureId
  title: string
  /** Complete model-visible task prompt. */
  prompt: string
  /** Bundled skill name the prompt asks the agent to load, when any. */
  skillName: string | null
  /** Absolute feature workspace directory; also the agent working directory. */
  workspaceDir: string
  /** Absolute directory of this run (`<workspaceDir>/runs/<runId>`). */
  runDir: string
  /** Absolute deliverable directory (`<runDir>/artifacts`). */
  artifactsDir: string
  model: AiModelSelection
  signal: AbortSignal
  /** Report a key node; persisted on the run by the runtime. */
  onYield(event: AiProgressEvent): void
  /** Report raw tool activity; the runtime maps it to a feature key node. */
  onToolActivity(toolName: string, phase: 'start' | 'done' | 'error', detail?: string): void
}

/** Handle of one started agent task. */
export interface AiAgentSession {
  /** DSH session id used for audit, when known. */
  readonly sessionId: string | null
  /** Resolves when the task's final turn ends; rejects on execution failure or cancellation. */
  readonly done: Promise<{ finalText: string }>
  /** Optional one-shot repair turn used when result validation fails. */
  repair?(message: string): Promise<void>
  /** Request cancellation; safe to call more than once. */
  cancel(): void | Promise<void>
  /** Release the underlying agent/session resources; idempotent. */
  dispose(): void | Promise<void>
}

/** Backend that turns an `AiRunnerRequest` into a running agent session. */
export interface AiAgentRunner {
  /** Scoped tool name available to the agent for progress reporting, or null when unsupported. */
  readonly progressToolName: string | null
  start(request: AiRunnerRequest): Promise<AiAgentSession>
}

/** Error thrown by runners when the host agent runtime is not available. */
export class AiRunnerUnavailableError extends Error {
  /** Stable reason code, e.g. `NO_AGENTS_SERVICE`. */
  readonly code: string

  constructor(code: string, message: string) {
    super(message)
    this.name = 'AiRunnerUnavailableError'
    this.code = code
  }
}
