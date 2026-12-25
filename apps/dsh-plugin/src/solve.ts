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

/** Options shared by every LLM call in this module. */
export interface LlmCallOptions {
  timeoutMs: number
  signal?: AbortSignal
  /** Provider/model override (for example the KidPilot AI model setting); defaults to the first advertised text model. */
  provider?: string
  model?: string
  /** Optional adapter-owned reasoning effort for the override route. */
  reasoningEffort?: string
}

interface LlmCallConfig extends LlmCallOptions {
  label: string
  maxTokens: number
  temperature: number
}

/**
 * Stream one prompt through the host LLM and collect the full text reply.
 * @param llm - structural DSH LLM service.
 * @param system - system prompt.
 * @param userText - user message text.
 * @param config - label used in error messages, token limit, temperature, and timeout.
 * @returns raw text and the model route that produced it.
 */
async function collectLlmText(
  llm: LlmServiceLike,
  system: string,
  userText: string,
  config: LlmCallConfig,
): Promise<{ raw: string; provider: string; model: string }> {
  const picked = config.provider && config.model
    ? { provider: config.provider, model: config.model }
    : await pickLlmModel(llm)
  if (!picked) {
    throw kidpilotError(
      KIDPILOT_LLM_UNAVAILABLE,
      'No text model is advertised by the current DSH LLM service.',
    )
  }
  if (typeof llm.stream !== 'function') {
    throw kidpilotError(KIDPILOT_LLM_UNAVAILABLE, 'The current DSH LLM service cannot stream responses.')
  }
  const timeoutSignal = AbortSignal.timeout(config.timeoutMs)
  const signal = config.signal ? AbortSignal.any([config.signal, timeoutSignal]) : timeoutSignal
  let raw = ''
  try {
    for await (const chunk of llm.stream({
      provider: picked.provider,
      model: picked.model,
      ...(config.reasoningEffort ? { reasoningEffort: config.reasoningEffort } : {}),
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: userText }] }],
      temperature: config.temperature,
      maxTokens: config.maxTokens,
      signal,
    })) {
      if (!chunk || typeof chunk !== 'object') continue
      if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
        raw += chunk.text
      } else if (chunk.type === 'finish') {
        const reason = chunk.reason
        if (reason?.kind === 'error') {
          const detail = reason.failure?.message || reason.failure?.code || '模型服务返回错误。'
          throw kidpilotError(KIDPILOT_LLM_FAILED, `${config.label}失败：${detail}`)
        }
        if (reason?.kind === 'aborted') {
          throw kidpilotError(KIDPILOT_LLM_FAILED, `${config.label}已取消。`)
        }
      }
    }
  } catch (error) {
    if (error instanceof KidPilotError) throw error
    if (timeoutSignal.aborted) {
      throw kidpilotError(
        KIDPILOT_LLM_FAILED,
        `${config.label}超时（${Math.round(config.timeoutMs / 1000)} 秒），请稍后重试。`,
        error,
      )
    }
    if (config.signal?.aborted) {
      throw kidpilotError(KIDPILOT_LLM_FAILED, `${config.label}已取消。`, error)
    }
    const detail = error instanceof Error && error.message ? error.message : '未知错误'
    throw kidpilotError(KIDPILOT_LLM_FAILED, `${config.label}失败：${detail}`, error)
  }
  return { raw, provider: picked.provider, model: picked.model }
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
  options: LlmCallOptions,
): Promise<GeneratedSolution> {
  const { raw, provider, model } = await collectLlmText(llm, SYSTEM_PROMPT, `题目：\n${stem}`, {
    ...options,
    label: '生成解答',
    maxTokens: 1500,
    temperature: 0.2,
  })
  const parsed = parseGeneratedSolution(raw)
  if (!parsed.answer && !parsed.solution) {
    throw kidpilotError(KIDPILOT_LLM_FAILED, '模型没有返回可用的答案或解析，请重试。')
  }
  return { ...parsed, provider, model }
}

/** Maximum length of one answer text accepted for AI grading. */
export const MAX_GRADE_ANSWER_CHARS = 4000

/** Verdict produced by AI grading. */
export type GradeVerdict = 'correct' | 'partial' | 'incorrect'

/** Input for one AI grading call. */
export interface GradeAnswerInput {
  stem: string
  studentAnswer: string
  /** Reference answer shown to the model as an auxiliary hint only. */
  referenceAnswer?: string
}

/** Result of one AI grading call. */
export interface GradedAnswer {
  verdict: GradeVerdict
  reason: string
  provider: string
  model: string
}

const GRADE_SYSTEM_PROMPT = [
  '你是严谨、公正的中小学老师，请判断学生的作答是否正确。',
  '参考答案只作辅助参考：它可能只是其中一种写法，等价表达（如 0.5 与 1/2、x=2 与 2）同样算对；参考答案本身也可能不完整或有误，请以题目本身为准独立判断。',
  '不要因为写法和参考答案字面不同就判错，也不要因为字面相同就判对。',
  '只输出一个 JSON 对象，不要输出 Markdown 代码块或额外说明。',
  'JSON 格式：{"verdict":"correct|partial|incorrect","reason":"简短的中文理由（不超过 60 字）"}。',
  'verdict：correct=答案正确；partial=思路正确但答案不完整或有小错；incorrect=答案错误。',
].join('\n')

function normalizeVerdict(value: string): GradeVerdict | null {
  const text = value.trim().toLowerCase()
  if (!text) return null
  if (['correct', 'right', 'true', '正确', '对', '做对', '完全正确', '答对'].includes(text)) return 'correct'
  if (['partial', 'partially_correct', 'partly_correct', 'partially correct', '部分正确', '部分对'].includes(text)) return 'partial'
  if (['incorrect', 'wrong', 'false', '错误', '错', '做错', '不对', '答错'].includes(text)) return 'incorrect'
  return null
}

/**
 * Parse a model grading reply into a verdict and a short reason.
 * Accepts strict JSON, fenced JSON, or a `verdict + 理由：` layout.
 * @param raw - raw model text.
 * @returns verdict (null when nothing usable was returned) and reason.
 */
export function parseGradedAnswer(raw: string): { verdict: GradeVerdict | null; reason: string } {
  const text = String(raw ?? '').trim()
  if (!text) return { verdict: null, reason: '' }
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
        const verdict = normalizeVerdict(firstString(record, ['verdict', 'result', 'conclusion', '结论', '判定']))
        const reason = firstString(record, ['reason', 'explanation', '理由', '原因', '说明'])
        if (verdict) return { verdict, reason }
      }
    } catch {
      // Try the next candidate or fall back to line labels.
    }
  }
  const verdictMatch = /\b(correct|partial|incorrect|wrong)\b/i.exec(stripped)
  const reasonMatch = /(?:理由|原因|说明)\s*[:：]\s*([\s\S]+)$/.exec(stripped)
  const verdict = verdictMatch ? normalizeVerdict(verdictMatch[1]!) : null
  if (verdict) return { verdict, reason: reasonMatch ? reasonMatch[1]!.trim() : '' }
  return { verdict: null, reason: '' }
}

/**
 * Grade a student's answer through the host LLM, treating the reference answer as an auxiliary hint.
 * @param llm - structural DSH LLM service.
 * @param input - question stem, student answer, and optional reference answer.
 * @param options - timeout and optional cancellation signal.
 * @returns verdict, short reason, and the model route that produced them.
 */
export async function gradeAnswer(
  llm: LlmServiceLike,
  input: GradeAnswerInput,
  options: LlmCallOptions,
): Promise<GradedAnswer> {
  const lines = [`题目：\n${input.stem.trim()}`]
  const reference = String(input.referenceAnswer ?? '').trim()
  if (reference) lines.push(`参考答案（仅供辅助参考，可能有其他等价写法）：\n${reference}`)
  lines.push(`学生作答：\n${input.studentAnswer.trim()}`)
  const { raw, provider, model } = await collectLlmText(llm, GRADE_SYSTEM_PROMPT, lines.join('\n\n'), {
    ...options,
    label: 'AI 判定',
    maxTokens: 400,
    temperature: 0.1,
  })
  const parsed = parseGradedAnswer(raw)
  if (!parsed.verdict) {
    throw kidpilotError(KIDPILOT_LLM_FAILED, '模型没有返回可用的判定结果，请重试。')
  }
  return { verdict: parsed.verdict, reason: parsed.reason, provider, model }
}
