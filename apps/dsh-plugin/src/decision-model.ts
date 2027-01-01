/** Thin client for the OpenCode Go System One decision-model API. @module */
import { createHash } from 'node:crypto'

/** Default OpenCode Go System One base URL (without `/systemone`). */
export const DEFAULT_DECISION_MODEL_BASE_URL = 'https://opencode.ai/inference/go/systemone/v1'
/** Default decision model; Jev and GPT-6 Luna Decision are region-blocked for this deployment. */
export const DEFAULT_DECISION_MODEL_NAME = 'gemini-decision-2'
/** Default credential reference resolved through DSH's credentials service. */
export const DEFAULT_DECISION_CREDENTIAL_REF = 'OPENCODE_GO_API_KEY'
/** Default per-request timeout for one decision call (15 seconds). */
export const DEFAULT_DECISION_TIMEOUT_MS = 15_000
/** Smallest configurable decision-call timeout (1 second). */
export const MIN_DECISION_TIMEOUT_MS = 1_000
/** Largest configurable decision-call timeout (2 minutes). */
export const MAX_DECISION_TIMEOUT_MS = 120_000
/** Default minimum choice confidence required before auto-linking a mistake topic. */
export const DEFAULT_DECISION_TOPIC_MIN_CONFIDENCE = 0.5

/** One choice question accepted by {@link DecisionModelClient.classify}. */
export interface DecisionChoiceQuestion {
  type: 'choice'
  instructions: string
  /** Map of allowed wire value to its human-readable description. */
  criteria: Record<string, string>
}

/** One boolean predicate question accepted by {@link DecisionModelClient.classify}. */
export interface DecisionBoolQuestion {
  type: 'bool'
  instructions: string
  criteria?: { true?: string; false?: string }
}

/** Question supported by the lightweight decision-model client. */
export type DecisionQuestion = DecisionChoiceQuestion | DecisionBoolQuestion

/** Parsed choice answer returned by the System One API. */
export interface DecisionChoiceAnswer {
  type: 'choice'
  choice: string
  probabilities: Record<string, number>
  confidence: number
}

/** Parsed boolean answer returned by the System One API. */
export interface DecisionBoolAnswer {
  type: 'bool'
  probability: number
}

/** Parsed answers keyed by question name. */
export type DecisionAnswers = Record<string, DecisionChoiceAnswer | DecisionBoolAnswer>

/** Input for one decision-model classification call. */
export interface DecisionClassifyInput {
  /** Content the questions are asked about; sent as System One `state`. */
  state: string | Record<string, unknown>
  questions: Record<string, DecisionQuestion>
  /** Optional per-call model override (for example the user's saved decision-model preference). */
  model?: string
}

/** Minimal decision client contract used by KidPilot features and tests. */
export interface DecisionModelClient {
  /** Ask one set of typed questions about one state. May throw on unavailable credentials/transport. */
  classify(input: DecisionClassifyInput): Promise<DecisionAnswers>
}

/** Stable failure codes for decision-model calls. */
export type DecisionModelErrorCode =
  | 'DECISION_DISABLED'
  | 'DECISION_CREDENTIAL_UNAVAILABLE'
  | 'DECISION_REQUEST_FAILED'
  | 'DECISION_RESPONSE_INVALID'

/** Error thrown when a decision-model call cannot be completed. */
export class DecisionModelError extends Error {
  readonly code: DecisionModelErrorCode

  constructor(code: DecisionModelErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'DecisionModelError'
    this.code = code
  }
}

/** Options for {@link createDecisionModelClient}. */
export interface DecisionModelClientOptions {
  /** Whether decision-model calls are enabled; defaults to true. */
  enabled?: boolean
  /** System One base URL (without the trailing `/systemone`). */
  baseUrl: string
  /** Model id sent in the request body, e.g. `gemini-decision-2`. */
  model: string
  /** Credential reference resolved per call through {@link resolveCredential}. */
  credentialRef: string
  /** Per-request timeout in milliseconds. */
  timeoutMs: number
  /** Resolve one credential ref to its value; re-read per call so key rotation applies immediately. */
  resolveCredential: (ref: string) => Promise<string | undefined>
  /** Injectable fetch implementation for tests; defaults to global `fetch`. */
  fetchImpl?: typeof fetch
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function wireQuestions(questions: Record<string, DecisionQuestion>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(questions).map(([name, question]) => [
    name,
    question.type === 'bool'
      ? { type: 'noul', instructions: question.instructions, ...(question.criteria ? { criteria: question.criteria } : {}) }
      : question,
  ]))
}

function parseChoiceAnswer(name: string, raw: unknown): DecisionChoiceAnswer {
  if (!isRecord(raw) || raw.type !== 'choice' || typeof raw.choice !== 'string' || !isFiniteNumber(raw.confidence)) {
    throw new DecisionModelError('DECISION_RESPONSE_INVALID', `Decision model returned an invalid choice answer for "${name}".`)
  }
  const probabilities: Record<string, number> = {}
  if (isRecord(raw.probabilities)) {
    for (const [key, value] of Object.entries(raw.probabilities)) {
      if (isFiniteNumber(value)) probabilities[key] = value
    }
  }
  return {
    type: 'choice',
    choice: raw.choice,
    probabilities,
    confidence: raw.confidence,
  }
}

function parseBoolAnswer(name: string, raw: unknown): DecisionBoolAnswer {
  if (!isRecord(raw) || raw.type !== 'noul' || !isFiniteNumber(raw.noul)) {
    throw new DecisionModelError('DECISION_RESPONSE_INVALID', `Decision model returned an invalid bool answer for "${name}".`)
  }
  return { type: 'bool', probability: raw.noul }
}

/**
 * Create a small System One decision-model client backed by OpenCode Go.
 * @param options - endpoint, model, timeout, and credential resolution callback.
 * @returns a client that can classify one state with typed questions.
 */
export function createDecisionModelClient(options: DecisionModelClientOptions): DecisionModelClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, '')
  const endpoint = new URL('systemone', `${baseUrl}/`).toString()
  const timeoutMs = Math.max(MIN_DECISION_TIMEOUT_MS, Math.min(MAX_DECISION_TIMEOUT_MS, Math.trunc(options.timeoutMs)))
  const fetchImpl = options.fetchImpl ?? globalThis.fetch

  return {
    async classify(input: DecisionClassifyInput): Promise<DecisionAnswers> {
      if (options.enabled === false) {
        throw new DecisionModelError('DECISION_DISABLED', 'Decision model is disabled.')
      }
      if (typeof fetchImpl !== 'function') {
        throw new DecisionModelError('DECISION_REQUEST_FAILED', 'No fetch implementation is available for decision model calls.')
      }
      const credential = typeof options.resolveCredential === 'function'
        ? await options.resolveCredential(options.credentialRef)
        : undefined
      const apiKey = typeof credential === 'string' ? credential.trim() : ''
      if (!apiKey) {
        throw new DecisionModelError(
          'DECISION_CREDENTIAL_UNAVAILABLE',
          `Decision model credential "${options.credentialRef}" is not configured.`,
        )
      }
      const model = typeof input.model === 'string' && input.model.trim() ? input.model.trim() : options.model
      const payload = {
        model,
        state: input.state,
        questions: wireQuestions(input.questions),
      }
      let response: Response
      try {
        response = await fetchImpl(endpoint, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${apiKey}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (error) {
        const message = error instanceof Error && error.message ? error.message : 'request failed'
        throw new DecisionModelError('DECISION_REQUEST_FAILED', `Decision model request failed: ${message}`, { cause: error })
      }
      if (!response.ok) {
        let detail = ''
        try {
          detail = (await response.text()).slice(0, 300)
        } catch {
          detail = ''
        }
        throw new DecisionModelError(
          'DECISION_REQUEST_FAILED',
          `Decision model request failed with HTTP ${response.status}${detail ? `: ${detail}` : ''}`,
        )
      }
      let body: unknown
      try {
        body = await response.json()
      } catch (error) {
        throw new DecisionModelError('DECISION_RESPONSE_INVALID', 'Decision model returned invalid JSON.', { cause: error })
      }
      if (!isRecord(body) || !isRecord(body.answers)) {
        throw new DecisionModelError('DECISION_RESPONSE_INVALID', 'Decision model response is missing answers.')
      }
      const answers: DecisionAnswers = {}
      for (const [name, question] of Object.entries(input.questions)) {
        const raw = body.answers[name]
        answers[name] = question.type === 'choice' ? parseChoiceAnswer(name, raw) : parseBoolAnswer(name, raw)
      }
      return answers
    },
  }
}

/** Stable short fingerprint for logging a decision-model call without exposing content. */
export function decisionStateFingerprint(state: unknown): string {
  return createHash('sha256').update(typeof state === 'string' ? state : JSON.stringify(state)).digest('hex').slice(0, 12)
}
