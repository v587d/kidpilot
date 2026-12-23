import { describe, expect, it } from 'vitest'
import { generateSolution, gradeAnswer, parseGradedAnswer, parseGeneratedSolution } from '../apps/dsh-plugin/src/solve.js'

describe('solution generation parsing', () => {
  it('parses strict and fenced JSON replies', () => {
    expect(parseGeneratedSolution('{"answer":"x = 3","solution":"移项得 $2x=6$。"}')).toEqual({
      answer: 'x = 3',
      solution: '移项得 $2x=6$。',
    })
    expect(parseGeneratedSolution('```json\n{"答案":"42","解析":"直接计算"}\n```')).toEqual({
      answer: '42',
      solution: '直接计算',
    })
  })

  it('falls back to 答案/解析 labels and plain text', () => {
    expect(parseGeneratedSolution('答案：$x=1$\n解析：两边同时减 2。')).toEqual({
      answer: '$x=1$',
      solution: '两边同时减 2。',
    })
    expect(parseGeneratedSolution('直接给出推导过程')).toEqual({ answer: '', solution: '直接给出推导过程' })
  })
})

describe('solution generation service', () => {
  const llm = {
    listProviders: () => [{ id: 'deepseek' }],
    listModels: async () => [{ id: 'deepseek-v4-flash' }],
    stream: () => (async function* () {
      yield { type: 'text-delta', text: '{"answer":"x = 1","solution":"步骤"}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    })(),
  }

  it('collects streamed text and returns the chosen route', async () => {
    const result = await generateSolution(llm, '解方程 $2x=2$', { timeoutMs: 5000 })
    expect(result).toMatchObject({ answer: 'x = 1', solution: '步骤', provider: 'deepseek', model: 'deepseek-v4-flash' })
  })

  it('fails loudly when no text model is advertised', async () => {
    await expect(generateSolution({ listProviders: () => [], listModels: async () => [] }, '题', { timeoutMs: 5000 }))
      .rejects.toMatchObject({ code: 'KIDPILOT_LLM_UNAVAILABLE' })
  })

  it('surfaces model stream errors as KIDPILOT_LLM_FAILED', async () => {
    const failing = {
      listProviders: () => [{ id: 'deepseek' }],
      listModels: async () => [{ id: 'deepseek-v4-flash' }],
      stream: () => (async function* () {
        yield { type: 'finish', reason: { kind: 'error', failure: { message: 'rate limited', code: 'RATE_LIMIT' } } }
      })(),
    }
    await expect(generateSolution(failing, '题', { timeoutMs: 5000 }))
      .rejects.toMatchObject({ code: 'KIDPILOT_LLM_FAILED' })
  })
})

describe('AI grading parsing', () => {
  it('parses strict JSON, fenced JSON, and verdict labels', () => {
    expect(parseGradedAnswer('{"verdict":"correct","reason":"等价写法，答案正确"}')).toEqual({
      verdict: 'correct',
      reason: '等价写法，答案正确',
    })
    expect(parseGradedAnswer('```json\n{"结论":"部分正确","理由":"少写了单位"}\n```')).toEqual({
      verdict: 'partial',
      reason: '少写了单位',
    })
    expect(parseGradedAnswer('verdict: incorrect\n理由：把加号看成了减号')).toEqual({
      verdict: 'incorrect',
      reason: '把加号看成了减号',
    })
    expect(parseGradedAnswer('我觉得还行')).toEqual({ verdict: null, reason: '' })
  })
})

describe('AI grading service', () => {
  it('passes the reference answer as an auxiliary hint and returns the verdict', async () => {
    let seen = ''
    const llm = {
      listProviders: () => [{ id: 'deepseek' }],
      listModels: async () => [{ id: 'deepseek-v4-flash' }],
      stream: (options: Record<string, unknown>) => (async function* () {
        seen = JSON.stringify(options.messages)
        expect(String(options.system)).toContain('参考答案只作辅助参考')
        yield { type: 'text-delta', text: '{"verdict":"correct","reason":"与参考答案等价"}' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })(),
    }
    const result = await gradeAnswer(
      llm,
      { stem: '解方程 $2x=4$', studentAnswer: 'x=2', referenceAnswer: '$2$' },
      { timeoutMs: 5000 },
    )
    expect(result).toMatchObject({
      verdict: 'correct',
      reason: '与参考答案等价',
      provider: 'deepseek',
      model: 'deepseek-v4-flash',
    })
    expect(seen).toContain('参考答案（仅供辅助参考')
    expect(seen).toContain('x=2')
  })

  it('rejects when the model returns no usable verdict', async () => {
    const llm = {
      listProviders: () => [{ id: 'deepseek' }],
      listModels: async () => [{ id: 'deepseek-v4-flash' }],
      stream: () => (async function* () {
        yield { type: 'text-delta', text: '不知道' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })(),
    }
    await expect(gradeAnswer(llm, { stem: '题', studentAnswer: '答' }, { timeoutMs: 5000 }))
      .rejects.toMatchObject({ code: 'KIDPILOT_LLM_FAILED' })
  })
})
