/** Model selection for KidPilot AI: DSH default first, KP-only preference override. @module */
import type { AiModelSelection, AiModelSource } from './types.js'

/** Structural view of the host LLM service used for model discovery and one-shot calls. */
export interface AiLlmLike {
  listProviders?: () => Array<{ id?: string; name?: string }>
  listModels?: (
    provider: string,
  ) => Promise<Array<{ id?: string; inputModalities?: readonly string[] }>> | Array<{ id?: string; inputModalities?: readonly string[] }>
}

/** Structural view of the DSH default-model service for newly created agents. */
export interface AiDefaultModelLike {
  currentSelection?: () => { provider?: unknown; model?: unknown; reasoningEffort?: unknown } | undefined
}

/** One selectable text model advertised by the host. */
export interface AiModelCatalogItem {
  provider: string
  providerName: string
  model: string
}

/** Effective model plus where it came from. */
export interface ResolvedAiModel {
  selection: AiModelSelection
  source: AiModelSource
}

/**
 * Validate and normalize a model selection value.
 * @param value - untrusted value from settings or an API body.
 * @returns a detached selection, or `null` when invalid or absent.
 */
export function normalizeModelSelection(value: unknown): AiModelSelection | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  for (const key of Object.keys(record)) {
    if (!['provider', 'model', 'reasoningEffort'].includes(key)) return null
  }
  if (typeof record.provider !== 'string' || typeof record.model !== 'string') return null
  const provider = record.provider.trim()
  const model = record.model.trim()
  if (!provider || !model || provider.length > 120 || model.length > 200) return null
  const selection: AiModelSelection = { provider, model }
  if (record.reasoningEffort !== undefined && record.reasoningEffort !== null && record.reasoningEffort !== '') {
    if (typeof record.reasoningEffort !== 'string') return null
    const effort = record.reasoningEffort.trim()
    if (!effort || effort.length > 80) return null
    selection.reasoningEffort = effort
  }
  return selection
}

/**
 * Read the DSH default model selection for new agents.
 * @param defaultModel - structural default-model service, when mounted.
 * @returns the selection or `null` when unavailable.
 */
export function readDefaultModelSelection(defaultModel: AiDefaultModelLike | undefined): AiModelSelection | null {
  try {
    return normalizeModelSelection(defaultModel?.currentSelection?.())
  } catch {
    return null
  }
}

/**
 * Enumerate text models advertised by the host LLM service.
 * Providers that cannot list models are skipped rather than failing the catalog.
 * @param llm - structural LLM service.
 * @returns selectable models in provider order.
 */
export async function listAvailableModels(llm: AiLlmLike | undefined): Promise<AiModelCatalogItem[]> {
  if (!llm || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') return []
  let providers: Array<{ id?: string; name?: string }> = []
  try {
    providers = llm.listProviders() ?? []
  } catch {
    return []
  }
  const items: AiModelCatalogItem[] = []
  for (const provider of providers) {
    const providerId = typeof provider?.id === 'string' ? provider.id.trim() : ''
    if (!providerId) continue
    let models: Array<{ id?: string; inputModalities?: readonly string[] }> = []
    try {
      models = (await llm.listModels(providerId)) ?? []
    } catch {
      models = []
    }
    for (const model of models) {
      const modelId = typeof model?.id === 'string' ? model.id.trim() : ''
      if (!modelId) continue
      const modalities = model.inputModalities
      if (Array.isArray(modalities) && modalities.length > 0 && !modalities.includes('text')) continue
      items.push({ provider: providerId, providerName: provider.name || providerId, model: modelId })
    }
  }
  return items
}

/**
 * Resolve the model KidPilot should use: KP preference → DSH agent default → first advertised text model.
 * @param input - available services and the KP-only preference.
 * @returns effective selection and source, or `null` when no model can be chosen.
 */
export async function resolveEffectiveModel(input: {
  llm?: AiLlmLike
  defaultModel?: AiDefaultModelLike
  preference?: AiModelSelection | null
}): Promise<ResolvedAiModel | null> {
  const preference = normalizeModelSelection(input.preference)
  if (preference) return { selection: preference, source: 'preference' }
  const fromDefault = readDefaultModelSelection(input.defaultModel)
  if (fromDefault) return { selection: fromDefault, source: 'agentDefault' }
  const catalog = await listAvailableModels(input.llm)
  if (catalog.length > 0) {
    const first = catalog[0]!
    return { selection: { provider: first.provider, model: first.model }, source: 'fallback' }
  }
  return null
}

/**
 * Human-readable label for a model selection.
 * @param selection - provider/model route.
 * @returns `provider / model`.
 */
export function modelSelectionLabel(selection: AiModelSelection): string {
  return `${selection.provider} / ${selection.model}`
}
