/** Shared contracts for the KidPilot AI workspace runtime. @module */

/** AI features registered in this build. New features append their id here. */
export const AI_FEATURE_IDS = ['exam-typeset', 'variant', 'tutor', 'topics', 'topic-explain', 'mastery', 'solution', 'review-plan', 'material-parse'] as const

/** Identifier of one KidPilot AI feature; each feature owns one DSH workspace. */
export type AiFeatureId = (typeof AI_FEATURE_IDS)[number]

/** Authenticated HTTP prefix under which AI artifacts are served. */
export const AI_ROUTE_BASE = '/kidpilot/api' as const

/** Provider/model route used for one KidPilot AI run. */
export interface AiModelSelection {
  provider: string
  model: string
  /** Adapter-owned reasoning effort; omission follows provider defaults. */
  reasoningEffort?: string
}

/** Where the effective model selection came from. */
export type AiModelSource = 'preference' | 'agentDefault' | 'fallback'

/** Persisted KP-only AI model preference; `model: null` follows the DSH agent default. */
export interface AiSettings {
  model: AiModelSelection | null
}

/** Lifecycle of one KidPilot AI run. `waiting_user` is non-terminal and not busy. */
export type AiRunStatus = 'queued' | 'running' | 'waiting_user' | 'succeeded' | 'failed' | 'cancelled'

/** Execution shape of a feature/run: one-shot task or multi-turn conversation. */
export type AiRunMode = 'one-shot' | 'conversation'

/** Trigger kind of one conversation turn. */
export type AiConversationAction = 'start' | 'message' | 'hint' | 'reveal'

/** Currently executing conversation turn recorded on the run. */
export interface AiActiveTurn {
  turnToken: string
  turnIndex: number
  action: AiConversationAction
  text: string
  startedAt: string
}

/** Failure of the most recent turn (run stays `waiting_user` for retry). */
export interface AiLastTurnError {
  turnToken: string
  code: string
  message: string
  action?: AiConversationAction
  text?: string
}

/** Visual/semantic status of a single key-node yield. */
export type AiYieldStatus = 'running' | 'done' | 'warning' | 'error'

/** One key node emitted while an AI run is in flight. */
export interface AiYieldRecord {
  /** Monotonic sequence number inside the run, starting at 1. */
  seq: number
  ts: string
  /** Stable machine key of the node (e.g. `prepare`, `study`, `build`). */
  stage: string
  /** Short child/parent-friendly headline. */
  title: string
  detail: string | null
  status: AiYieldStatus
}

/** File kinds accepted as AI artifacts. */
export type AiArtifactKind = 'docx' | 'png' | 'html' | 'pdf' | 'markdown' | 'json'

/** One validated, indexed file produced by an AI run. */
export interface AiArtifactRecord {
  id: string
  runId: string
  /** POSIX-style path relative to the run directory; always inside `artifacts/`. */
  path: string
  kind: AiArtifactKind
  title: string
  description: string | null
  mime: string
  size: number
  /** Lowercase hex SHA-256 of the file content at indexing time. */
  sha256: string
  createdAt: string
}

/** Structured failure recorded on a run. */
export interface AiRunError {
  code: string
  message: string
}

/** Complete persisted record of one KidPilot AI run. */
export interface AiRunRecord {
  id: string
  feature: AiFeatureId
  title: string
  status: AiRunStatus
  /** Defaults to `one-shot` when omitted on legacy records. */
  mode?: AiRunMode
  /** Number of successfully committed turns (including the opening turn). */
  turnCount?: number
  activeTurn?: AiActiveTurn | null
  lastTurnError?: AiLastTurnError | null
  previousSessionIds?: string[]
  createdAt: string
  updatedAt: string
  startedAt: string | null
  completedAt: string | null
  /** DSH session id that holds the full audit log; null until the agent is created. */
  sessionId: string | null
  model: AiModelSelection | null
  modelSource: AiModelSource | null
  /** Validated, non-sensitive task input (for example mistake ids and a title). */
  input: Record<string, unknown>
  /** Version tag of the prompt/contract used for this run. */
  promptVersion: string
  yields: AiYieldRecord[]
  artifacts: AiArtifactRecord[]
  /** Validated result manifest; null until the run succeeds. */
  result: Record<string, unknown> | null
  error: AiRunError | null
}

/** Artifact record enriched with the URLs served by the KidPilot route. */
export interface AiArtifactView extends AiArtifactRecord {
  url: string
  downloadUrl: string
}

/** API/UI view of a run. */
export interface AiRunView extends Omit<AiRunRecord, 'artifacts'> {
  featureTitle: string
  /** Fixed checklist stages of the feature, in display order. */
  stages: Array<{ key: string; label: string }>
  artifacts: AiArtifactView[]
}

/** One key node reported by the runtime or the agent. */
export interface AiProgressEvent {
  stage: string
  title: string
  detail?: string | null
  status?: AiYieldStatus
}

/** Terminal or non-terminal state helper. */
export function isTerminalRunStatus(status: AiRunStatus): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'cancelled'
}

/** Busy runs occupy an execution slot and show topbar loading (`queued` / `running` only). */
export function isBusyRunStatus(status: AiRunStatus): boolean {
  return status === 'queued' || status === 'running'
}

/** Result of validating one conversation turn's `result.json`. */
export type AiTurnValidation =
  | {
    ok: true
    summary: string
    checks: Record<string, unknown> | null
    data: Record<string, unknown>
  }
  | { ok: false; message: string }

/** Result of validating a run's `result.json` and artifact files. */
export type AiResultValidation =
  | {
    ok: true
    summary: string
    artifacts: Array<{
      path: string
      kind: AiArtifactKind
      title: string
      description: string | null
      size: number
      sha256: string
    }>
    checks: Record<string, unknown> | null
    /** Feature-specific structured result merged into the persisted run result. */
    data?: Record<string, unknown>
  }
  | { ok: false; message: string }
