import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type ToolDefinition } from '@deepseek-ai/dsh-tools'
import Schema from '@deepseek-ai/schemastery'
import { createDshAgentRunner } from './ai/dsh-agent-runner.js'
import { AI_FEATURES } from './ai/features.js'
import {
  AiModelService,
} from './ai/model-service.js'
import type { AiDefaultModelLike, AiLlmLike } from './ai/model.js'
import { AiRuntime } from './ai/runtime.js'
import { AiStateStore } from './ai/store.js'
import {
  DEFAULT_AI_MAX_CONCURRENT_RUNS,
  DEFAULT_AI_RUN_TIMEOUT_MS,
  DEFAULT_AI_SESSION_IDLE_TTL_MS,
  DEFAULT_AI_TURN_TIMEOUT_MS,
  DEFAULT_CONFIRM_BEFORE_IMPORT,
  DEFAULT_EXAM_SKILL_ENABLED,
  DEFAULT_VARIANT_SKILL_ENABLED,
  DEFAULT_TUTOR_SKILL_ENABLED,
  DEFAULT_DEDUP_THRESHOLD,
  DEFAULT_GREETING,
  DEFAULT_MASTERY_THRESHOLD,
  DEFAULT_MAX_INTAKE_IMAGES,
  DEFAULT_MAX_UPLOAD_IMAGE_BYTES,
  DEFAULT_MAX_HINT_ATTEMPTS,
  DEFAULT_OCR_SERVER_NAME,
  DEFAULT_OCR_TIMEOUT_MS,
  DEFAULT_LLM_TIMEOUT_MS,
  MAX_OCR_TIMEOUT_MS,
  MAX_AI_MAX_CONCURRENT_RUNS,
  MAX_AI_RUN_TIMEOUT_MS,
  MAX_AI_SESSION_IDLE_TTL_MS,
  MAX_AI_TURN_TIMEOUT_MS,
  MAX_LLM_TIMEOUT_MS,
  MAX_MAX_INTAKE_IMAGES,
  MAX_MAX_UPLOAD_IMAGE_BYTES,
  MIN_OCR_TIMEOUT_MS,
  MIN_AI_RUN_TIMEOUT_MS,
  MIN_AI_SESSION_IDLE_TTL_MS,
  MIN_AI_TURN_TIMEOUT_MS,
  MIN_LLM_TIMEOUT_MS,
  MIN_MAX_UPLOAD_IMAGE_BYTES,
  DEFAULT_STORAGE_BACKEND,
  resolveKidPilotConfig,
} from './config.js'
import { registerKidPilotRoute } from './route.js'
import {
  DEFAULT_DECISION_CREDENTIAL_REF,
  DEFAULT_DECISION_MODEL_BASE_URL,
  DEFAULT_DECISION_MODEL_NAME,
  DEFAULT_DECISION_TIMEOUT_MS,
  DEFAULT_DECISION_TOPIC_MIN_CONFIDENCE,
  MAX_DECISION_TIMEOUT_MS,
  MIN_DECISION_TIMEOUT_MS,
  createDecisionModelClient,
} from './decision-model.js'
import { registerExamTypesetSkill, registerTutorSkill, registerVariantSkill } from './exam-skill.js'
import { createHomeworkStore } from './store.js'
import { registerKidPilotTools } from './tools.js'
import type { KidPilotConfig } from './types.js'

/** Display name used in loader diagnostics. */
export const name = 'kidpilot'

/** Services that must be ready before `apply` runs; undeclared access is denied. */
export const inject = ['tools']

/** Deployment-tunable values, supplied through `cordis.yml` or the bundle patch. */
export const Config = Schema.object({
  greeting: Schema.string().default(DEFAULT_GREETING),
  storageBackend: Schema.union(['json', 'sqlite']).default(DEFAULT_STORAGE_BACKEND),
  storageDir: Schema.string().description(
    'Local state directory; defaults to <DSH_HOME or ~/.dsh>/storages/kidpilot-state.',
  ),
  maxHintAttempts: Schema.natural().min(1).default(DEFAULT_MAX_HINT_ATTEMPTS),
  defaultDedupThreshold: Schema.number().min(0.5).max(1).default(DEFAULT_DEDUP_THRESHOLD),
  defaultMasteryThreshold: Schema.number().min(30).max(95).default(DEFAULT_MASTERY_THRESHOLD),
  defaultConfirmBeforeImport: Schema.boolean().default(DEFAULT_CONFIRM_BEFORE_IMPORT),
  maxUploadImageBytes: Schema.natural()
    .min(MIN_MAX_UPLOAD_IMAGE_BYTES)
    .max(MAX_MAX_UPLOAD_IMAGE_BYTES)
    .default(DEFAULT_MAX_UPLOAD_IMAGE_BYTES),
  maxIntakeImages: Schema.natural()
    .min(1)
    .max(MAX_MAX_INTAKE_IMAGES)
    .default(DEFAULT_MAX_INTAKE_IMAGES),
  ocrServerName: Schema.string().default(DEFAULT_OCR_SERVER_NAME),
  ocrInputDir: Schema.string().description(
    'Directory visible to the OCR MCP allow-list; defaults to <DSH_HOME or ~/.dsh>/storages/kidpilot-uploads.',
  ),
  ocrTimeoutMs: Schema.natural()
    .min(MIN_OCR_TIMEOUT_MS)
    .max(MAX_OCR_TIMEOUT_MS)
    .default(DEFAULT_OCR_TIMEOUT_MS),
  llmTimeoutMs: Schema.natural()
    .min(MIN_LLM_TIMEOUT_MS)
    .max(MAX_LLM_TIMEOUT_MS)
    .default(DEFAULT_LLM_TIMEOUT_MS),
  aiRunTimeoutMs: Schema.natural()
    .min(MIN_AI_RUN_TIMEOUT_MS)
    .max(MAX_AI_RUN_TIMEOUT_MS)
    .default(DEFAULT_AI_RUN_TIMEOUT_MS),
  aiMaxConcurrentRuns: Schema.natural()
    .min(1)
    .max(MAX_AI_MAX_CONCURRENT_RUNS)
    .default(DEFAULT_AI_MAX_CONCURRENT_RUNS),
  examSkillEnabled: Schema.boolean()
    .description('Register the bundled exam-paper-typesetter Word skill in DSH in memory (no local files copied).')
    .default(DEFAULT_EXAM_SKILL_ENABLED),
  variantSkillEnabled: Schema.boolean()
    .description('Register the bundled variant-designer skill in DSH in memory (no local files copied).')
    .default(DEFAULT_VARIANT_SKILL_ENABLED),
  aiTurnTimeoutMs: Schema.natural()
    .min(MIN_AI_TURN_TIMEOUT_MS)
    .max(MAX_AI_TURN_TIMEOUT_MS)
    .default(DEFAULT_AI_TURN_TIMEOUT_MS),
  aiSessionIdleTtlMs: Schema.natural()
    .min(MIN_AI_SESSION_IDLE_TTL_MS)
    .max(MAX_AI_SESSION_IDLE_TTL_MS)
    .default(DEFAULT_AI_SESSION_IDLE_TTL_MS),
  tutorSkillEnabled: Schema.boolean()
    .description('Register the bundled socratic-tutor skill in DSH in memory (no local files copied).')
    .default(DEFAULT_TUTOR_SKILL_ENABLED),
  decisionModelEnabled: Schema.boolean()
    .description('Use the lightweight decision model for intake-time mistake knowledge-point linking.')
    .default(true),
  decisionModelBaseUrl: Schema.string()
    .description('System One API base URL for the decision model.')
    .default(DEFAULT_DECISION_MODEL_BASE_URL),
  decisionModelName: Schema.string()
    .description('Decision model id; defaults to gemini-decision-2.')
    .default(DEFAULT_DECISION_MODEL_NAME),
  decisionCredentialRef: Schema.string()
    .description('Credential reference resolved through DSH credentials for the decision model API.')
    .default(DEFAULT_DECISION_CREDENTIAL_REF),
  decisionTimeoutMs: Schema.natural()
    .min(MIN_DECISION_TIMEOUT_MS)
    .max(MAX_DECISION_TIMEOUT_MS)
    .default(DEFAULT_DECISION_TIMEOUT_MS),
  decisionTopicMinConfidence: Schema.number()
    .min(0)
    .max(1)
    .default(DEFAULT_DECISION_TOPIC_MIN_CONFIDENCE),
})

/** Mount the plugin: register every contribution as an effect on `ctx`. */
export function apply(ctx: Context, config: KidPilotConfig): void {
  const resolved = resolveKidPilotConfig(config)
  const store = createHomeworkStore({
    storageBackend: resolved.storageBackend,
    storageDir: resolved.storageDir,
    defaultPreferences: {
      dedupThreshold: resolved.defaultDedupThreshold,
      masteryThreshold: resolved.defaultMasteryThreshold,
      confirmBeforeImport: resolved.defaultConfirmBeforeImport,
      aiRunTimeoutMs: resolved.aiRunTimeoutMs,
      decisionModelName: resolved.decisionModelName,
      decisionTopicMinConfidence: resolved.decisionTopicMinConfidence,
    },
  })
  ctx.effect(() => () => store.close())
  registerExamTypesetSkill(ctx, { enabled: resolved.examSkillEnabled })
  registerVariantSkill(ctx, { enabled: resolved.variantSkillEnabled })
  registerTutorSkill(ctx, { enabled: resolved.tutorSkillEnabled })

  const readService = <T>(name: string): T | undefined => {
    try {
      const getter = (ctx as unknown as { get?: (key: string) => unknown }).get
      if (typeof getter !== 'function') return undefined
      return getter.call(ctx, name) as T | undefined
    } catch {
      return undefined
    }
  }
  const log = (level: 'info' | 'warn' | 'error', message: string): void => {
    try {
      ctx.logger[level](message)
    } catch {
      // The host logger is optional in minimal test contexts.
    }
  }
  const resolveCredential = async (ref: string): Promise<string | undefined> => {
    try {
      const credentials = readService<{ resolve?: (value: string) => Promise<{ value?: unknown } | undefined> }>('credentials')
      if (credentials && typeof credentials.resolve === 'function') {
        const resolved = await credentials.resolve(ref)
        if (resolved && typeof resolved.value === 'string' && resolved.value.length > 0) return resolved.value
        return undefined
      }
    } catch {
      // Fall through to the launch environment when the credentials service is unavailable.
    }
    const ambient = process.env[ref]
    return ambient && ambient.length > 0 ? ambient : undefined
  }
  const decision = createDecisionModelClient({
    enabled: resolved.decisionModelEnabled,
    baseUrl: resolved.decisionModelBaseUrl,
    model: resolved.decisionModelName,
    credentialRef: resolved.decisionCredentialRef,
    timeoutMs: resolved.decisionTimeoutMs,
    resolveCredential,
  })
  const readTool = (name: string): ToolDefinition | undefined => {
    try {
      return typeof ctx.tools.get === 'function' ? ctx.tools.get(name) : undefined
    } catch {
      return undefined
    }
  }
  const aiState = new AiStateStore(resolved.storageDir)
  const aiModels = new AiModelService({
    state: aiState,
    getLlm: () => readService<AiLlmLike>('llm'),
    getDefaultModel: () => readService<AiDefaultModelLike>('agentDefaultModel'),
  })
  let dshRunner: ReturnType<typeof createDshAgentRunner> | undefined
  const aiRuntime = new AiRuntime({
    storageDir: resolved.storageDir,
    store,
    config: resolved,
    state: aiState,
    features: AI_FEATURES,
    getRunner: () => {
      const agents = readService<{ create?: unknown }>('agents')
      if (!agents || typeof agents.create !== 'function') return null
      if (!dshRunner) dshRunner = createDshAgentRunner({ getService: readService, getTool: readTool, log })
      return dshRunner
    },
    resolveModel: async (preference) => {
      try {
        const resolvedModel = await aiModels.resolve()
        if (resolvedModel) return resolvedModel
        return preference ? { selection: preference, source: 'preference' as const } : null
      } catch {
        return null
      }
    },
    registerWorkspace: async (directory, title) => {
      const registry = readService<{ create?: (dir: string, title?: string) => unknown }>('workspaceRegistry')
      if (!registry || typeof registry.create !== 'function') return
      await registry.create(directory, title)
    },
    log,
  })
  ctx.effect(() => () => aiRuntime.dispose())

  // Registration is an effect: unloading this plugin unregisters every tool.
  ctx.effect(() => ctx.tools.register(defineTool({
    name: 'kid_pilot_ping',
    description: 'Check that the KidPilot plugin is loaded and healthy.',
    parameters: {},
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      return `${resolved.greeting} KidPilot is ready.`
    },
  })))

  const tools = registerKidPilotTools(ctx, resolved, store)
  registerKidPilotRoute(ctx, {
    store,
    config: resolved,
    tools,
    getTool: readTool,
    decision,
    getLlm: () => {
      try {
        const get = (ctx as unknown as { get?: (name: string) => unknown }).get
        return typeof get === 'function' ? get.call(ctx, 'llm') as never : undefined
      } catch {
        return undefined
      }
    },
    ai: {
      runtime: aiRuntime,
      models: aiModels,
    },
    log: (level, message) => {
      try {
        ctx.logger[level](message)
      } catch {
        // The host logger is optional in minimal test contexts.
      }
    },
  })
}

export type * from './types.js'
export * from './errors.js'
export * from './canonical.js'
export * from './config.js'
export * from './state-machine.js'
export * from './store.js'
export * from './summary.js'
export * from './route.js'
export * from './domain.js'
export * from './review-engine.js'
export * from './dedup.js'
export * from './exam-builder.js'
export * from './stats.js'
export * from './intake.js'
export * from './solve.js'
export * from './decision-model.js'
export * from './mistake-topic-link.js'
export * from './ai/index.js'
export { registerKidPilotTools } from './tools.js'
export {
  registerExamTypesetSkill,
  registerVariantSkill,
  registerTutorSkill,
  bundledExamSkillDir,
  bundledVariantSkillDir,
  bundledTutorSkillDir,
  EXAM_SKILL_NAME,
  VARIANT_SKILL_NAME,
  TUTOR_SKILL_NAME,
} from './exam-skill.js'
