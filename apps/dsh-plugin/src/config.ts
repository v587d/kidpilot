import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  DEFAULT_DECISION_CREDENTIAL_REF,
  DEFAULT_DECISION_MODEL_BASE_URL,
  DEFAULT_DECISION_MODEL_NAME,
  DEFAULT_DECISION_TIMEOUT_MS,
  DEFAULT_DECISION_TOPIC_MIN_CONFIDENCE,
  MAX_DECISION_TIMEOUT_MS,
  MIN_DECISION_TIMEOUT_MS,
} from './decision-model.js'
import type { KidPilotConfig, ResolvedKidPilotConfig, StorageBackend } from './types.js'

/** Default greeting returned by the health-check tool. */
export const DEFAULT_GREETING = "Hi, I'm KidPilot."
/** Default storage backend. */
export const DEFAULT_STORAGE_BACKEND: StorageBackend = 'json'
/** Default maximum attempts before the full solution unlocks. */
export const DEFAULT_MAX_HINT_ATTEMPTS = 3
/** Default stem similarity threshold for duplicate detection. */
export const DEFAULT_DEDUP_THRESHOLD = 0.9
/** Default mastery percentage threshold separating reviewing from mastered. */
export const DEFAULT_MASTERY_THRESHOLD = 50
/** Default pre-import confirmation preference. */
export const DEFAULT_CONFIRM_BEFORE_IMPORT = true
/** Default maximum original-image upload size (50 MiB), matching the OCR server and PaddleOCR upload default. */
export const DEFAULT_MAX_UPLOAD_IMAGE_BYTES = 50 * 1024 * 1024
/** Smallest accepted maximum upload size (1 MiB). */
export const MIN_MAX_UPLOAD_IMAGE_BYTES = 1024 * 1024
/** Largest accepted maximum upload size (50 MiB). */
export const MAX_MAX_UPLOAD_IMAGE_BYTES = 50 * 1024 * 1024
/** Default maximum number of images in one bulk intake batch. */
export const DEFAULT_MAX_INTAKE_IMAGES = 200
/** Maximum configurable number of images in one bulk intake batch. */
export const MAX_MAX_INTAKE_IMAGES = 500
/** Default OCR MCP serverName used for automatic image recognition. */
export const DEFAULT_OCR_SERVER_NAME = 'kidpilot_ocr'
/** Default per-image OCR tool-call timeout (6 minutes; above the OCR MCP 5-minute job poll timeout). */
export const DEFAULT_OCR_TIMEOUT_MS = 360_000
/** Smallest configurable OCR timeout (10 seconds). */
export const MIN_OCR_TIMEOUT_MS = 10_000
/** Largest configurable OCR timeout (10 minutes). */
export const MAX_OCR_TIMEOUT_MS = 600_000
/** Default per-request LLM solution-generation timeout (60 seconds). */
export const DEFAULT_LLM_TIMEOUT_MS = 60_000
/** Default enablement for the bundled `exam-paper-typesetter` skill provider. */
export const DEFAULT_EXAM_SKILL_ENABLED = true
/** Default enablement for the bundled `variant-designer` skill provider. */
export const DEFAULT_VARIANT_SKILL_ENABLED = true
/** Default enablement for the bundled `socratic-tutor` skill provider. */
export const DEFAULT_TUTOR_SKILL_ENABLED = true
/** Default per-turn timeout for conversation AI runs (3 minutes). */
export const DEFAULT_AI_TURN_TIMEOUT_MS = 180_000
/** Minimum per-turn timeout (10 seconds). */
export const MIN_AI_TURN_TIMEOUT_MS = 10_000
/** Maximum per-turn timeout (15 minutes). */
export const MAX_AI_TURN_TIMEOUT_MS = 900_000
/** Default idle TTL for pooled conversation agent handles (30 minutes). */
export const DEFAULT_AI_SESSION_IDLE_TTL_MS = 1_800_000
/** Minimum idle TTL (1 minute). */
export const MIN_AI_SESSION_IDLE_TTL_MS = 60_000
/** Maximum idle TTL (2 hours). */
export const MAX_AI_SESSION_IDLE_TTL_MS = 7_200_000
/** Smallest configurable LLM timeout (10 seconds). */
export const MIN_LLM_TIMEOUT_MS = 10_000
/** Largest configurable LLM timeout (10 minutes). */
export const MAX_LLM_TIMEOUT_MS = 600_000
/** Default wall-clock timeout for one KidPilot AI run (1 hour). */
export const DEFAULT_AI_RUN_TIMEOUT_MS = 3_600_000
/** Smallest configurable AI run timeout (0 disables the automatic timeout). */
export const MIN_AI_RUN_TIMEOUT_MS = 0
/** Largest configurable AI run timeout (24 hours). */
export const MAX_AI_RUN_TIMEOUT_MS = 86_400_000
/** Default cap on concurrently active KidPilot AI runs. */
export const DEFAULT_AI_MAX_CONCURRENT_RUNS = 2
/** Largest configurable cap on concurrently active KidPilot AI runs. */
export const MAX_AI_MAX_CONCURRENT_RUNS = 8

/**
 * Resolve the default state directory under the DSH home.
 * @param env - environment variables to inspect.
 * @returns absolute path `<DSH_HOME or ~/.dsh>/storages/kidpilot-state`.
 */
export function defaultStorageDir(env: NodeJS.ProcessEnv = process.env): string {
  const dshHome = env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  return resolve(dshHome, 'storages', 'kidpilot-state')
}

/**
 * Resolve the default OCR staging directory shared with the OCR MCP allow-list.
 * @param env - environment variables to inspect.
 * @returns absolute path `<DSH_HOME or ~/.dsh>/storages/kidpilot-uploads`.
 */
export function defaultOcrInputDir(env: NodeJS.ProcessEnv = process.env): string {
  const dshHome = env.DSH_HOME?.trim() || join(homedir(), '.dsh')
  return resolve(dshHome, 'storages', 'kidpilot-uploads')
}

/**
 * Normalize plugin configuration and fail loud on invalid values.
 * @param config - partial configuration supplied by Cordis or tests.
 * @param env - environment variables used for the default storage directory.
 * @returns fully resolved configuration.
 */
export function resolveKidPilotConfig(
  config: Partial<KidPilotConfig> | undefined,
  env: NodeJS.ProcessEnv = process.env,
): ResolvedKidPilotConfig {
  const storageBackend = config?.storageBackend ?? DEFAULT_STORAGE_BACKEND
  if (storageBackend !== 'json' && storageBackend !== 'sqlite') {
    throw new Error(`KidPilot storageBackend must be "json" or "sqlite"; got ${JSON.stringify(storageBackend)}.`)
  }
  const maxHintAttempts = config?.maxHintAttempts ?? DEFAULT_MAX_HINT_ATTEMPTS
  if (!Number.isSafeInteger(maxHintAttempts) || maxHintAttempts < 1) {
    throw new Error(`KidPilot maxHintAttempts must be a positive integer; got ${JSON.stringify(maxHintAttempts)}.`)
  }
  const rawDir = config?.storageDir?.trim()
  const storageDir = rawDir && rawDir.length > 0 ? resolve(rawDir) : defaultStorageDir(env)
  const defaultDedupThreshold = config?.defaultDedupThreshold ?? DEFAULT_DEDUP_THRESHOLD
  if (
    typeof defaultDedupThreshold !== 'number'
    || !Number.isFinite(defaultDedupThreshold)
    || defaultDedupThreshold < 0.5
    || defaultDedupThreshold > 1
  ) {
    throw new Error(
      `KidPilot defaultDedupThreshold must be between 0.5 and 1; got ${JSON.stringify(defaultDedupThreshold)}.`,
    )
  }
  const defaultMasteryThreshold = config?.defaultMasteryThreshold ?? DEFAULT_MASTERY_THRESHOLD
  if (
    typeof defaultMasteryThreshold !== 'number'
    || !Number.isFinite(defaultMasteryThreshold)
    || defaultMasteryThreshold < 30
    || defaultMasteryThreshold > 95
  ) {
    throw new Error(
      `KidPilot defaultMasteryThreshold must be between 30 and 95; got ${JSON.stringify(defaultMasteryThreshold)}.`,
    )
  }
  const defaultConfirmBeforeImport = config?.defaultConfirmBeforeImport ?? DEFAULT_CONFIRM_BEFORE_IMPORT
  if (typeof defaultConfirmBeforeImport !== 'boolean') {
    throw new Error('KidPilot defaultConfirmBeforeImport must be a boolean.')
  }
  const maxUploadImageBytes = config?.maxUploadImageBytes ?? DEFAULT_MAX_UPLOAD_IMAGE_BYTES
  if (
    !Number.isSafeInteger(maxUploadImageBytes)
    || maxUploadImageBytes < MIN_MAX_UPLOAD_IMAGE_BYTES
    || maxUploadImageBytes > MAX_MAX_UPLOAD_IMAGE_BYTES
  ) {
    throw new Error(
      `KidPilot maxUploadImageBytes must be an integer between ${MIN_MAX_UPLOAD_IMAGE_BYTES} and ${MAX_MAX_UPLOAD_IMAGE_BYTES}; got ${JSON.stringify(maxUploadImageBytes)}.`,
    )
  }
  const maxIntakeImages = config?.maxIntakeImages ?? DEFAULT_MAX_INTAKE_IMAGES
  if (
    !Number.isSafeInteger(maxIntakeImages)
    || maxIntakeImages < 1
    || maxIntakeImages > MAX_MAX_INTAKE_IMAGES
  ) {
    throw new Error(
      `KidPilot maxIntakeImages must be an integer between 1 and ${MAX_MAX_INTAKE_IMAGES}; got ${JSON.stringify(maxIntakeImages)}.`,
    )
  }
  const ocrServerName = (config?.ocrServerName ?? DEFAULT_OCR_SERVER_NAME).trim()
  if (!/^[A-Za-z0-9_-]{1,32}$/.test(ocrServerName)) {
    throw new Error('KidPilot ocrServerName must match [A-Za-z0-9_-]{1,32}.')
  }
  const rawOcrInputDir = config?.ocrInputDir?.trim()
  const ocrInputDir = rawOcrInputDir && rawOcrInputDir.length > 0
    ? resolve(rawOcrInputDir)
    : defaultOcrInputDir(env)
  const ocrTimeoutMs = config?.ocrTimeoutMs ?? DEFAULT_OCR_TIMEOUT_MS
  if (
    !Number.isSafeInteger(ocrTimeoutMs)
    || ocrTimeoutMs < MIN_OCR_TIMEOUT_MS
    || ocrTimeoutMs > MAX_OCR_TIMEOUT_MS
  ) {
    throw new Error(
      `KidPilot ocrTimeoutMs must be an integer between ${MIN_OCR_TIMEOUT_MS} and ${MAX_OCR_TIMEOUT_MS}; got ${JSON.stringify(ocrTimeoutMs)}.`,
    )
  }
  const examSkillEnabled = config?.examSkillEnabled ?? DEFAULT_EXAM_SKILL_ENABLED
  if (typeof examSkillEnabled !== 'boolean') {
    throw new Error('KidPilot examSkillEnabled must be a boolean.')
  }
  const variantSkillEnabled = config?.variantSkillEnabled ?? DEFAULT_VARIANT_SKILL_ENABLED
  if (typeof variantSkillEnabled !== 'boolean') {
    throw new Error('KidPilot variantSkillEnabled must be a boolean.')
  }
  const tutorSkillEnabled = config?.tutorSkillEnabled ?? DEFAULT_TUTOR_SKILL_ENABLED
  if (typeof tutorSkillEnabled !== 'boolean') {
    throw new Error('KidPilot tutorSkillEnabled must be a boolean.')
  }
  const aiTurnTimeoutMs = config?.aiTurnTimeoutMs ?? DEFAULT_AI_TURN_TIMEOUT_MS
  if (
    !Number.isSafeInteger(aiTurnTimeoutMs)
    || aiTurnTimeoutMs < MIN_AI_TURN_TIMEOUT_MS
    || aiTurnTimeoutMs > MAX_AI_TURN_TIMEOUT_MS
  ) {
    throw new Error(
      `KidPilot aiTurnTimeoutMs must be an integer between ${MIN_AI_TURN_TIMEOUT_MS} and ${MAX_AI_TURN_TIMEOUT_MS}; got ${JSON.stringify(aiTurnTimeoutMs)}.`,
    )
  }
  const aiSessionIdleTtlMs = config?.aiSessionIdleTtlMs ?? DEFAULT_AI_SESSION_IDLE_TTL_MS
  if (
    !Number.isSafeInteger(aiSessionIdleTtlMs)
    || aiSessionIdleTtlMs < MIN_AI_SESSION_IDLE_TTL_MS
    || aiSessionIdleTtlMs > MAX_AI_SESSION_IDLE_TTL_MS
  ) {
    throw new Error(
      `KidPilot aiSessionIdleTtlMs must be an integer between ${MIN_AI_SESSION_IDLE_TTL_MS} and ${MAX_AI_SESSION_IDLE_TTL_MS}; got ${JSON.stringify(aiSessionIdleTtlMs)}.`,
    )
  }
  const llmTimeoutMs = config?.llmTimeoutMs ?? DEFAULT_LLM_TIMEOUT_MS
  if (
    !Number.isSafeInteger(llmTimeoutMs)
    || llmTimeoutMs < MIN_LLM_TIMEOUT_MS
    || llmTimeoutMs > MAX_LLM_TIMEOUT_MS
  ) {
    throw new Error(
      `KidPilot llmTimeoutMs must be an integer between ${MIN_LLM_TIMEOUT_MS} and ${MAX_LLM_TIMEOUT_MS}; got ${JSON.stringify(llmTimeoutMs)}.`,
    )
  }
  const aiRunTimeoutMs = config?.aiRunTimeoutMs ?? DEFAULT_AI_RUN_TIMEOUT_MS
  if (
    !Number.isSafeInteger(aiRunTimeoutMs)
    || aiRunTimeoutMs < MIN_AI_RUN_TIMEOUT_MS
    || aiRunTimeoutMs > MAX_AI_RUN_TIMEOUT_MS
  ) {
    throw new Error(
      `KidPilot aiRunTimeoutMs must be an integer between ${MIN_AI_RUN_TIMEOUT_MS} and ${MAX_AI_RUN_TIMEOUT_MS} (0 disables the timeout); got ${JSON.stringify(aiRunTimeoutMs)}.`,
    )
  }
  const aiMaxConcurrentRuns = config?.aiMaxConcurrentRuns ?? DEFAULT_AI_MAX_CONCURRENT_RUNS
  if (
    !Number.isSafeInteger(aiMaxConcurrentRuns)
    || aiMaxConcurrentRuns < 1
    || aiMaxConcurrentRuns > MAX_AI_MAX_CONCURRENT_RUNS
  ) {
    throw new Error(
      `KidPilot aiMaxConcurrentRuns must be an integer between 1 and ${MAX_AI_MAX_CONCURRENT_RUNS}; got ${JSON.stringify(aiMaxConcurrentRuns)}.`,
    )
  }
  const decisionModelEnabled = config?.decisionModelEnabled ?? true
  if (typeof decisionModelEnabled !== 'boolean') {
    throw new Error('KidPilot decisionModelEnabled must be a boolean.')
  }
  const decisionModelBaseUrl = (config?.decisionModelBaseUrl ?? DEFAULT_DECISION_MODEL_BASE_URL).trim().replace(/\/+$/, '')
  let parsedDecisionUrl: URL
  try {
    parsedDecisionUrl = new URL(decisionModelBaseUrl)
  } catch {
    throw new Error(`KidPilot decisionModelBaseUrl must be an absolute HTTP(S) URL; got ${JSON.stringify(decisionModelBaseUrl)}.`)
  }
  if (parsedDecisionUrl.protocol !== 'https:' && parsedDecisionUrl.protocol !== 'http:') {
    throw new Error('KidPilot decisionModelBaseUrl must use http or https.')
  }
  const decisionModelName = (config?.decisionModelName ?? DEFAULT_DECISION_MODEL_NAME).trim()
  if (!decisionModelName || decisionModelName.length > 120) {
    throw new Error('KidPilot decisionModelName must be a non-empty string of at most 120 characters.')
  }
  const decisionCredentialRef = (config?.decisionCredentialRef ?? DEFAULT_DECISION_CREDENTIAL_REF).trim()
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(decisionCredentialRef)) {
    throw new Error(`KidPilot decisionCredentialRef must match [A-Za-z_][A-Za-z0-9_]*; got ${JSON.stringify(decisionCredentialRef)}.`)
  }
  const decisionTimeoutMs = config?.decisionTimeoutMs ?? DEFAULT_DECISION_TIMEOUT_MS
  if (
    !Number.isSafeInteger(decisionTimeoutMs)
    || decisionTimeoutMs < MIN_DECISION_TIMEOUT_MS
    || decisionTimeoutMs > MAX_DECISION_TIMEOUT_MS
  ) {
    throw new Error(
      `KidPilot decisionTimeoutMs must be an integer between ${MIN_DECISION_TIMEOUT_MS} and ${MAX_DECISION_TIMEOUT_MS}; got ${JSON.stringify(decisionTimeoutMs)}.`,
    )
  }
  const decisionTopicMinConfidence = config?.decisionTopicMinConfidence ?? DEFAULT_DECISION_TOPIC_MIN_CONFIDENCE
  if (
    typeof decisionTopicMinConfidence !== 'number'
    || !Number.isFinite(decisionTopicMinConfidence)
    || decisionTopicMinConfidence < 0
    || decisionTopicMinConfidence > 1
  ) {
    throw new Error(
      `KidPilot decisionTopicMinConfidence must be a number between 0 and 1; got ${JSON.stringify(decisionTopicMinConfidence)}.`,
    )
  }
  return {
    greeting: config?.greeting ?? DEFAULT_GREETING,
    storageBackend,
    storageDir,
    maxHintAttempts,
    defaultDedupThreshold,
    defaultMasteryThreshold,
    defaultConfirmBeforeImport,
    maxUploadImageBytes,
    maxIntakeImages,
    ocrServerName,
    ocrInputDir,
    ocrTimeoutMs,
    llmTimeoutMs,
    aiRunTimeoutMs,
    aiMaxConcurrentRuns,
    examSkillEnabled,
    variantSkillEnabled,
    aiTurnTimeoutMs,
    aiSessionIdleTtlMs,
    tutorSkillEnabled,
    decisionModelEnabled,
    decisionModelBaseUrl,
    decisionModelName,
    decisionCredentialRef,
    decisionTimeoutMs,
    decisionTopicMinConfidence,
  }
}
