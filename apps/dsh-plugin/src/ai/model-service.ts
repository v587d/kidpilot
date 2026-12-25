/** KP-only AI model preference: follows DSH agent default unless the family overrides it. @module */
import { KIDPILOT_AI_UNAVAILABLE, KIDPILOT_INVALID_INPUT, kidpilotError } from '../errors.js'
import {
  listAvailableModels,
  normalizeModelSelection,
  readDefaultModelSelection,
  resolveEffectiveModel,
  type AiDefaultModelLike,
  type AiLlmLike,
  type AiModelCatalogItem,
  type ResolvedAiModel,
} from './model.js'
import type { AiStateStore } from './store.js'
import type { AiModelSelection } from './types.js'

/** Snapshot returned to the settings UI. */
export interface AiModelState {
  /** KP-only override; null means "follow the DSH agent default". */
  preference: AiModelSelection | null
  /** DSH default model for newly created agents, when the service is mounted. */
  defaultSelection: AiModelSelection | null
  /** Effective route KidPilot uses for new runs and one-shot calls. */
  effective: ResolvedAiModel | null
  /** Selectable text models advertised by the host LLM service. */
  models: AiModelCatalogItem[]
  /** Available sources in priority order; always KP preference, then DSH default. */
  sources: Array<'preference' | 'agentDefault' | 'fallback'>
}

/** Dependencies for reading host model services. */
export interface AiModelServiceDeps {
  state: AiStateStore
  getLlm: () => AiLlmLike | undefined
  getDefaultModel: () => AiDefaultModelLike | undefined
}

/**
 * Reads and mutates the KP-only AI model preference. It never edits `cordis.patch.yml`
 * or the DSH default-model service.
 */
export class AiModelService {
  private readonly deps: AiModelServiceDeps

  constructor(deps: AiModelServiceDeps) {
    this.deps = deps
  }

  /**
   * Resolve the model KidPilot should use right now.
   * @returns effective model and source, or null when no model can be determined.
   */
  async resolve(): Promise<ResolvedAiModel | null> {
    const preference = this.deps.state.getSettings().model
    return resolveEffectiveModel({
      llm: this.deps.getLlm(),
      defaultModel: this.deps.getDefaultModel(),
      preference,
    })
  }

  /**
   * Read the complete model state for the settings UI.
   * @returns preferences, DSH default, effective route, and catalog.
   */
  async state(): Promise<AiModelState> {
    const preference = this.deps.state.getSettings().model
    const defaultSelection = readDefaultModelSelection(this.deps.getDefaultModel())
    const models = await listAvailableModels(this.deps.getLlm())
    const effective = await resolveEffectiveModel({
      llm: this.deps.getLlm(),
      defaultModel: this.deps.getDefaultModel(),
      preference,
    })
    return {
      preference,
      defaultSelection,
      effective,
      models,
      sources: ['preference', 'agentDefault', 'fallback'],
    }
  }

  /**
   * Save the KP-only model preference. `null` clears the override so DSH's default applies.
   * @param model - `null` or `{ provider, model, reasoningEffort? }`.
   * @returns the refreshed model state.
   */
  async setPreference(model: unknown): Promise<AiModelState> {
    if (model === null) {
      this.deps.state.saveSettings({ model: null })
      return this.state()
    }
    const selection = normalizeModelSelection(model)
    if (!selection) {
      throw kidpilotError(KIDPILOT_INVALID_INPUT, 'AI 模型设置格式无效：需要 provider 与 model，可选 reasoningEffort。')
    }
    const models = await listAvailableModels(this.deps.getLlm())
    if (models.length === 0) {
      throw kidpilotError(
        KIDPILOT_AI_UNAVAILABLE,
        '当前 DSH 没有可读取的模型列表，暂时不能指定 KidPilot 专用模型；可以继续跟随 DSH 默认模型。',
      )
    }
    if (!models.some((entry) => entry.provider === selection.provider && entry.model === selection.model)) {
      throw kidpilotError(
        KIDPILOT_INVALID_INPUT,
        `所选模型 ${selection.provider} / ${selection.model} 不在当前 DSH 可用模型列表中。`,
      )
    }
    this.deps.state.saveSettings({ model: selection })
    return this.state()
  }
}
