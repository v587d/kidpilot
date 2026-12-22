/** LLM-backed solution generation for the intake confirmation modal. @module */
import {
  KIDPILOT_LLM_FAILED,
  KIDPILOT_LLM_UNAVAILABLE,
  KidPilotError,
  kidpilotError,
} from './errors.js'

/** Maximum stem length accepted for one solution-generation call. */
export const MAX_SOLVE_STEM_CHARS = 8000

/** Structural view of the DSH `llm` service used by this plugin. */
export interface LlmServiceLike {
  listProviders?: () => Array<{ id?: string; name?: string }>
  listModels?: (provider: string) => Promise<Array<{ id?: string; inputModalities?: readonly string[] }>> | Array<{ id?: string; inputModalities?: readonly string[] }>
  stream?: (options: Record<string, unknown>) => AsyncIterable<LlmStreamChunkLike>
}

/** Minimal stream-chunk shape consumed while collecting text deltas. */
export interface LlmStreamChunkLike {
  type?: string
  text?: string
  reason?: {
    kind?: string
    failure?: { message?: string; code?: string }
  }
}

/** Parsed answer and solution returned by the model. */
export interface GeneratedSolution {
  answer: string
  solution: string
  provider: string
  model: string
}

const SYSTEM_PROMPT = [
  '你是严谨的中小学错题辅导老师，请解答学生给出的题目。',
  '只输出一个 JSON 对象，不要输出 Markdown 代码块或额外说明。',
  'JSON 格式：{"answer":"最终答案","solution":"分步解析"}。',
  'answer 尽量简短；solution 按步骤写清思路；数学公式使用 LaTeX，行内公式用 $...$，独立公式用 $$...$$。',
  '如果题目中出现 [图] 占位或 Markdown 图片（如 ![图](...)），说明插图没有随文本提供，不要臆造图中信息，可在解析里提醒学生对照原题图。',
].join('\n')

function firstString(record: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim().length > 0) return value.trim()
  }
  return ''
}

/**
 * Parse a model reply into an answer and a solution.
 * Accepts strict JSON, fenced JSON, or a plain `答案：/解析：` layout.
 * @param raw - raw model text.
 * @returns extracted answer and solution (both may be empty when nothing usable was returned).
 */
export function parseGeneratedSolution(raw: string): { answer: string; solution: string } {
  const text = String(raw ?? '').trim()
  if (!text) return { answer: '', solution: '' }
  const stripped = text
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim()
  const candidates = [stripped]
  const start = stripped.indexOf('{')
  const end = stripped.lastIndexOf('}')
  if (start >= 0 && end > start) candidates.push(stripped.slice(start, end + 1))
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>
        const answer = firstString(record, ['answer', 'final_answer', 'finalAnswer', '答案', '结果'])
        const solution = firstString(record, ['solution', 'explanation', '解析', '解答', '过程'])
        if (answer || solution) return { answer, solution }
      }
    } catch {
      // Try the next candidate or fall back to line labels.
    }
  }
  const answerMatch = /(?:^|\n)\s*(?:最终)?答案\s*[:：]\s*([\s\S]*?)(?=\n\s*(?:解析|解答|过程)\s*[:：]|$)/.exec(text)
  const solutionMatch = /(?:^|\n)\s*(?:解析|解答|过程)\s*[:：]\s*([\s\S]*)$/.exec(text)
  if (answerMatch || solutionMatch) {
    return {
      answer: answerMatch ? answerMatch[1]!.trim() : '',
      solution: solutionMatch ? solutionMatch[1]!.trim() : '',
    }
  }
  return { answer: '', solution: text }
}

/**
 * Pick the first provider/model pair advertised by the host LLM service.
 * @param llm - structural DSH LLM service.
 * @returns the chosen route, or `null` when no text model is advertised.
 */
export async function pickLlmModel(llm: LlmServiceLike): Promise<{ provider: string; model: string } | null> {
  if (typeof llm.listProviders !== 'function') return null
  let providers: Array<{ id?: string; name?: string }> = []
  try {
    providers = llm.listProviders() ?? []
  } catch {
    return null
  }
  for (const provider of providers) {
    const providerId = typeof provider?.id === 'string' ? provider.id.trim() : ''
    if (!providerId) continue
    let models: Array<{ id?: string; inputModalities?: readonly string[] }> = []
    try {
      models = (await llm.listModels?.(providerId)) ?? []
    } catch {
      models = []
    }
    for (const model of models) {
      const modelId = typeof model?.id === 'string' ? model.id.trim() : ''
      if (!modelId) continue
      const modalities = model.inputModalities
      if (Array.isArray(modalities) && modalities.length > 0 && !modalities.includes('text')) continue
      return { provider: providerId, model: modelId }
    }
  }
  return null
}

/**
 * Generate a reference answer and step-by-step solution through the host LLM.
 * @param llm - structural DSH LLM service.
 * @param stem - normalized question stem (Markdown / LaTeX).
 * @param options - timeout and optional cancellation signal.
 * @returns parsed answer, solution, and the model route that produced them.
 */
export async function generateSolution(
  llm: LlmServiceLike,
  stem: string,
  options: { timeoutMs: number; signal?: AbortSignal },
): Promise<GeneratedSolution> {
  const picked = await pickLlmModel(llm)
  if (!picked) {
    throw kidpilotError(
      KIDPILOT_LLM_UNAVAILABLE,
      'No text model is advertised by the current DSH LLM service.',
    )
  }
  if (typeof llm.stream !== 'function') {
    throw kidpilotError(KIDPILOT_LLM_UNAVAILABLE, 'The current DSH LLM service cannot stream responses.')
  }
  const timeoutSignal = AbortSignal.timeout(options.timeoutMs)
  const signal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal
  let raw = ''
  try {
    for await (const chunk of llm.stream({
      provider: picked.provider,
      model: picked.model,
      system: SYSTEM_PROMPT,
      messages: [{ role: 'user', content: [{ type: 'text', text: `题目：\n${stem}` }] }],
      temperature: 0.2,
      maxTokens: 1500,
      signal,
    })) {
      if (!chunk || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
        raw += chunk.text
      } else if (chunk.type === 'finish') {
        const reason = chunk.reason
        if (reason?.kind === 'error') {
          const detail = reason.failure?.message || reason.failure?.code || '模型服务返回错误。'
          throw kidpilotError(KIDPILOT_LLM_FAILED, `生成解答失败：${detail}`)
        }
        if (reason?.kind === 'aborted') {
          throw kidpilotError(KIDPILOT_LLM_FAILED, '生成解答已取消。')
        }
      }
    }
  } catch (error) {
    if (error instanceof KidPilotError) throw error
    if (timeoutSignal.aborted) {
      throw kidpilotError(
        KIDPILOT_LLM_FAILED,
        `生成解答超时（${Math.round(options.timeoutMs / 1000)} 秒），请稍后重试。`,
        error,
      )
    }
    if (options.signal?.aborted) {
      throw kidpilotError(KIDPILOT_LLM_FAILED, '生成解答已取消。', error)
    }
    const detail = error instanceof Error && error.message ? error.message : '未知错误'
    throw kidpilotError(KIDPILOT_LLM_FAILED, `生成解答失败：${detail}`, error)
  }
  const parsed = parseGeneratedSolution(raw)
  if (!parsed.answer && !parsed.solution) {
    throw kidpilotError(KIDPILOT_LLM_FAILED, '模型没有返回可用的答案或解析，请重试。')
  }
  return { ...parsed, provider: picked.provider, model: picked.model }
}
