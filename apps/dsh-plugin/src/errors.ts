import { HarnessError } from '@deepseek-ai/dsh-error'

/** Error code: the requested homework session does not exist. */
export const KIDPILOT_SESSION_NOT_FOUND = 'KIDPILOT_SESSION_NOT_FOUND' as const
/** Error code: the requested question key does not exist in the session. */
export const KIDPILOT_QUESTION_NOT_FOUND = 'KIDPILOT_QUESTION_NOT_FOUND' as const
/** Error code: a topic or prerequisite ID is not in canonical form. */
export const KIDPILOT_INVALID_CANONICAL_ID = 'KIDPILOT_INVALID_CANONICAL_ID' as const
/** Error code: the requested state transition is not allowed. */
export const KIDPILOT_INVALID_STATE_TRANSITION = 'KIDPILOT_INVALID_STATE_TRANSITION' as const
/** Error code: local persistence failed. */
export const KIDPILOT_STORAGE_ERROR = 'KIDPILOT_STORAGE_ERROR' as const
/** Error code: arguments are structurally invalid or violate the privacy boundary. */
export const KIDPILOT_INVALID_INPUT = 'KIDPILOT_INVALID_INPUT' as const
/** Error code: the requested mistake item or shortId does not exist. */
export const KIDPILOT_MISTAKE_NOT_FOUND = 'KIDPILOT_MISTAKE_NOT_FOUND' as const
/** Error code: the requested paper exam does not exist. */
export const KIDPILOT_EXAM_NOT_FOUND = 'KIDPILOT_EXAM_NOT_FOUND' as const
/** Error code: a strict mistake insert matched an existing similar item. */
export const KIDPILOT_DUPLICATE_DETECTED = 'KIDPILOT_DUPLICATE_DETECTED' as const
/** Error code: the requested notebook does not exist. */
export const KIDPILOT_NOTEBOOK_NOT_FOUND = 'KIDPILOT_NOTEBOOK_NOT_FOUND' as const
/** Error code: the OCR MCP service or its parse tool is not available. */
export const KIDPILOT_OCR_UNAVAILABLE = 'KIDPILOT_OCR_UNAVAILABLE' as const
/** Error code: the OCR MCP call failed or returned an unusable result. */
export const KIDPILOT_OCR_FAILED = 'KIDPILOT_OCR_FAILED' as const
/** Error code: no DSH LLM service or text model is available for solution generation. */
export const KIDPILOT_LLM_UNAVAILABLE = 'KIDPILOT_LLM_UNAVAILABLE' as const
/** Error code: the LLM solution-generation call failed or returned unusable output. */
export const KIDPILOT_LLM_FAILED = 'KIDPILOT_LLM_FAILED' as const
/** Error code: the curriculum MCP service or its topic tools are not available. */
export const KIDPILOT_CURRICULUM_UNAVAILABLE = 'KIDPILOT_CURRICULUM_UNAVAILABLE' as const
/** Error code: the curriculum MCP call failed or returned an unusable result. */
export const KIDPILOT_CURRICULUM_FAILED = 'KIDPILOT_CURRICULUM_FAILED' as const
/** Error code: no DSH agent runtime or model is available for a KidPilot AI run. */
export const KIDPILOT_AI_UNAVAILABLE = 'KIDPILOT_AI_UNAVAILABLE' as const
/** Error code: the requested KidPilot AI run does not exist. */
export const KIDPILOT_AI_RUN_NOT_FOUND = 'KIDPILOT_AI_RUN_NOT_FOUND' as const
/** Error code: the requested KidPilot AI artifact does not exist. */
export const KIDPILOT_AI_ARTIFACT_NOT_FOUND = 'KIDPILOT_AI_ARTIFACT_NOT_FOUND' as const
/** Error code: the AI run finished without a valid result manifest or usable artifacts. */
export const KIDPILOT_AI_RESULT_INVALID = 'KIDPILOT_AI_RESULT_INVALID' as const
/** Error code: too many KidPilot AI runs are active; retry after one finishes. */
export const KIDPILOT_AI_BUSY = 'KIDPILOT_AI_BUSY' as const
/** Error code: a validated AI result could not be committed back into KidPilot domain data. */
export const KIDPILOT_AI_COMMIT_FAILED = 'KIDPILOT_AI_COMMIT_FAILED' as const
/** Error code: the requested stage-review plan does not exist. */
export const KIDPILOT_REVIEW_PLAN_NOT_FOUND = 'KIDPILOT_REVIEW_PLAN_NOT_FOUND' as const
/** Error code: the requested review material does not exist. */
export const KIDPILOT_REVIEW_MATERIAL_NOT_FOUND = 'KIDPILOT_REVIEW_MATERIAL_NOT_FOUND' as const
/** Error code: the requested term progress does not exist. */
export const KIDPILOT_REVIEW_PROGRESS_NOT_FOUND = 'KIDPILOT_REVIEW_PROGRESS_NOT_FOUND' as const
/** Error code: a conversation run already has a turn being generated. */
export const KIDPILOT_AI_TURN_BUSY = 'KIDPILOT_AI_TURN_BUSY' as const
/** Error code: one turn of a conversation run failed (the conversation itself stays resumable). */
export const KIDPILOT_AI_TURN_FAILED = 'KIDPILOT_AI_TURN_FAILED' as const

/** Stable KidPilot error codes documented in the ADR and README. */
export type KidPilotErrorCode =
  | typeof KIDPILOT_SESSION_NOT_FOUND
  | typeof KIDPILOT_QUESTION_NOT_FOUND
  | typeof KIDPILOT_INVALID_CANONICAL_ID
  | typeof KIDPILOT_INVALID_STATE_TRANSITION
  | typeof KIDPILOT_STORAGE_ERROR
  | typeof KIDPILOT_INVALID_INPUT
  | typeof KIDPILOT_MISTAKE_NOT_FOUND
  | typeof KIDPILOT_EXAM_NOT_FOUND
  | typeof KIDPILOT_DUPLICATE_DETECTED
  | typeof KIDPILOT_NOTEBOOK_NOT_FOUND
  | typeof KIDPILOT_OCR_UNAVAILABLE
  | typeof KIDPILOT_OCR_FAILED
  | typeof KIDPILOT_LLM_UNAVAILABLE
  | typeof KIDPILOT_LLM_FAILED
  | typeof KIDPILOT_CURRICULUM_UNAVAILABLE
  | typeof KIDPILOT_CURRICULUM_FAILED
  | typeof KIDPILOT_AI_UNAVAILABLE
  | typeof KIDPILOT_AI_RUN_NOT_FOUND
  | typeof KIDPILOT_AI_ARTIFACT_NOT_FOUND
  | typeof KIDPILOT_AI_RESULT_INVALID
  | typeof KIDPILOT_AI_BUSY
  | typeof KIDPILOT_AI_COMMIT_FAILED
  | typeof KIDPILOT_REVIEW_PLAN_NOT_FOUND
  | typeof KIDPILOT_REVIEW_MATERIAL_NOT_FOUND
  | typeof KIDPILOT_REVIEW_PROGRESS_NOT_FOUND
  | typeof KIDPILOT_AI_TURN_BUSY
  | typeof KIDPILOT_AI_TURN_FAILED

/** Domain error carrying a stable machine-routable `HarnessError.code`. */
export class KidPilotError extends HarnessError {
  /** Optional structured details safe to return to the workbench (never secrets). */
  readonly details?: unknown

  constructor(message: string, code: KidPilotErrorCode, options?: ErrorOptions & { details?: unknown }) {
    super(message, code, options)
    this.name = 'KidPilotError'
    this.details = options?.details
  }
}

/**
 * Create a `KidPilotError` with a stable code.
 * @param code - stable machine-routable failure code.
 * @param message - human-readable explanation.
 * @param cause - optional underlying failure.
 * @returns the domain error.
 */
export function kidpilotError(
  code: KidPilotErrorCode,
  message: string,
  cause?: unknown,
  details?: unknown,
): KidPilotError {
  return new KidPilotError(
    message,
    code,
    cause === undefined && details === undefined ? undefined : { cause, details },
  )
}
