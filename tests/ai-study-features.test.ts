import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AI_FEATURES,
  EXAM_TYPESET_PROGRESS_TOOL,
  MASTERY_PROMPT_VERSION,
  SOLUTION_PROMPT_VERSION,
  TOPIC_EXPLAIN_PROMPT_VERSION,
  TOPICS_PROMPT_VERSION,
  masteryFeature,
  solutionFeature,
  topicExplainFeature,
  topicsFeature,
  validateMasteryResult,
  validateSolutionResult,
  validateTopicExplainResult,
  validateTopicsResult,
} from '../apps/dsh-plugin/src/ai/index.js'
import { registerKidPilotAgentTools } from '../apps/dsh-plugin/src/ai/agent-tools.js'
import { resolveKidPilotConfig } from '../apps/dsh-plugin/src/config.js'
import { recordPractice } from '../apps/dsh-plugin/src/domain.js'
import { JsonHomeworkStore } from '../apps/dsh-plugin/src/store.js'
import type { MistakeItemRecord } from '../apps/dsh-plugin/src/types.js'

const cleanups: Array<() => void> = []

afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup()
})

function tempDir(prefix = 'kidpilot-study-'): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function makeMistake(overrides: Partial<MistakeItemRecord> = {}): MistakeItemRecord {
  const now = '2026-12-25T08:00:00.000Z'
  return {
    id: 'mis_study_1',
    shortId: 'S1a2B3',
    notebookId: 'nb_default_math',
    stem: '解方程：$2x+4=10$',
    answer: 'x=3',
    solution: '移项得 $2x=6$，所以 $x=3$。',
    wrongAnswer: 'x=2',
    mistakeType: 'calculation',
    mistakeTypes: ['calculation'],
    subject: '数学',
    difficulty: 2,
    paperTier: '基础',
    gradeTerm: '七年级上',
    topicTags: ['一元一次方程'],
    canonicalTopicIds: [],
    customKnowledgePoints: [],
    prerequisiteIds: [],
    gradingSource: 'deterministic',
    originalImageRef: null,
    sourceSessionId: null,
    masteryProb: null,
    masterySource: null,
    masteryNote: null,
    reviewRound: 0,
    nextReviewAt: null,
    cachedVariant: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  }
}

function makeDeps() {
  const storageDir = tempDir()
  const store = new JsonHomeworkStore({ storageDir, storageBackend: 'json' })
  store.createMistake(makeMistake())
  const config = resolveKidPilotConfig({ storageDir })
  return { storageDir, store, config, deps: { store, config } }
}

function makeEnv(storageDir: string, runId: string, featureId: 'topics' | 'topic-explain' | 'mastery' | 'solution') {
  const workspaceDir = join(storageDir, 'ai', 'workspaces', featureId)
  const runDir = join(workspaceDir, 'runs', runId)
  return {
    runId,
    featureId,
    workspaceDir,
    runDir,
    artifactsDir: join(runDir, 'artifacts'),
    storageDir,
    workspaceTitle: 'KP · test',
    progressToolName: EXAM_TYPESET_PROGRESS_TOOL,
  }
}

function writeCandidate(runDir: string, ids: string[]): void {
  mkdirSync(join(runDir, 'work'), { recursive: true })
  writeFileSync(join(runDir, 'work', 'curriculum-topics.json'), JSON.stringify({
    topics: ids.map((id) => ({ id, name: id.split(':')[1] || id })),
  }))
}

describe('knowledge-point judgement feature (topics)', () => {
  const topicId = '@xiaoyang111222/cn-math-taxonomy:linear-equation'
  const prereqId = '@xiaoyang111222/cn-math-taxonomy:transposition'

  it('prepares a structured prompt and registers the feature', () => {
    const { storageDir, store, deps } = makeDeps()
    const env = makeEnv(storageDir, 'airun_topics_prepare', 'topics')
    expect(AI_FEATURES.topics).toBe(topicsFeature)
    expect(() => topicsFeature.prepare(null, deps, env)).toThrowError(/对象/)
    expect(() => topicsFeature.prepare({ mistakeId: 'mis_study_1', extra: 1 }, deps, env)).toThrowError(/不支持的字段/)
    expect(() => topicsFeature.prepare({ mistakeId: 'missing' }, deps, env)).toThrowError()
    const prepared = topicsFeature.prepare({ mistakeId: 'mis_study_1' }, deps, env)
    expect(prepared.title).toBe('知识点判断 · 解方程：2x+4=10')
    expect(prepared.promptVersion).toBe(TOPICS_PROMPT_VERSION)
    expect(prepared.input).toEqual({ mistakeId: 'mis_study_1', shortId: 'S1a2B3', prompt: '为「解方程：2x+4=10」判断知识点与先修知识点' })
    expect(prepared.prompt).toContain('kidpilot_search_curriculum')
    expect(prepared.prompt).toContain('kidpilot_get_curriculum_topic')
    expect(prepared.prompt).toContain('result.json')
    expect(prepared.prompt).toContain('写入前自检')
    expect(prepared.prompt).toContain('个人隐私')
    expect(prepared.initialYields[0]).toMatchObject({ stage: 'prepare', status: 'done' })
    expect(store.getMistake('mis_study_1')!.canonicalTopicIds).toEqual([])
  })

  it('validates canonical IDs against tool candidates or existing IDs and writes back idempotently', () => {
    const { storageDir, store, deps } = makeDeps()
    const env = makeEnv(storageDir, 'airun_topics_apply', 'topics')
    const runDir = env.runDir
    mkdirSync(runDir, { recursive: true })
    writeCandidate(runDir, [topicId, prereqId])
    const write = (value: unknown): void => { writeFileSync(join(runDir, 'result.json'), JSON.stringify(value)) }
    const base = {
      summary: '已更新 1 个知识点与 1 个先修知识点',
      canonicalTopicIds: [topicId],
      customKnowledgePoints: ['去分母'],
      prerequisiteIds: [prereqId],
      rationale: '本题考查一元一次方程的解法，移项是直接先修。',
    }
    write(base)
    const validated = validateTopicsResult(runDir)
    expect(validated.ok).toBe(true)
    if (!validated.ok) return
    expect(validated.data?.topicJudgement).toEqual({
      canonicalTopicIds: [topicId],
      customKnowledgePoints: ['去分母'],
      prerequisiteIds: [prereqId],
      rationale: base.rationale,
    })

    // Unknown/invalid IDs are rejected.
    write({ ...base, canonicalTopicIds: ['@author/project:never-returned'] })
    expect(validateTopicsResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('不是本次运行课标工具返回') })
    write({ ...base, canonicalTopicIds: ['bad-id'] })
    expect(validateTopicsResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('规范课标 ID') })
    write({ ...base, canonicalTopicIds: [], customKnowledgePoints: [] })
    expect(validateTopicsResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('至少需要给出') })
    write({ ...base, extra: true })
    expect(validateTopicsResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('不支持的字段') })

    write(base)
    const ctx = {
      runId: 'airun_topics_apply', featureId: 'topics' as const,
      input: { mistakeId: 'mis_study_1' },
      result: { summary: base.summary, topicJudgement: (validated.data as Record<string, unknown>).topicJudgement },
      artifacts: [], deps,
    }
    expect(topicsFeature.applyResult?.(ctx)).toEqual({})
    const first = store.getMistake('mis_study_1')!
    expect(first.canonicalTopicIds).toEqual([topicId])
    expect(first.customKnowledgePoints).toEqual(['去分母'])
    expect(first.prerequisiteIds).toEqual([prereqId])
    const updatedAt = first.updatedAt
    expect(topicsFeature.applyResult?.(ctx)).toEqual({})
    expect(store.getMistake('mis_study_1')!.updatedAt).toBe(updatedAt)
    expect(() => topicsFeature.applyResult?.({ ...ctx, input: { mistakeId: 'gone' } })).toThrowError(/原错题可能已被删除/)
  })
})

describe('prerequisite explanation feature (topic-explain)', () => {
  const citedId = '@xiaoyang111222/cn-math-taxonomy:linear-equation'

  it('supports mistakeId or topic inputs and builds a child-friendly prompt', () => {
    const { storageDir, deps } = makeDeps()
    const env = makeEnv(storageDir, 'airun_explain_prepare', 'topic-explain')
    expect(() => topicExplainFeature.prepare({}, deps, env)).toThrowError(/mistakeId|topic/)
    expect(() => topicExplainFeature.prepare({ topic: '一元一次方程', canonicalTopicIds: ['bad'] }, deps, env)).toThrowError(/规范课标 ID/)

    const byMistake = topicExplainFeature.prepare({ mistakeId: 'mis_study_1' }, deps, env)
    expect(byMistake.promptVersion).toBe(TOPIC_EXPLAIN_PROMPT_VERSION)
    expect(byMistake.input).toMatchObject({ mistakeId: 'mis_study_1', shortId: 'S1a2B3', prompt: '为错题 S1a2B3 讲解先修知识点' })
    expect(byMistake.prompt).toContain('解方程：$2x+4=10$')
    expect(byMistake.prompt).toContain('写入前自检')
    expect(byMistake.prompt).toContain('个人隐私')
    expect((byMistake.context.topic as Record<string, unknown>).name).toBe('一元一次方程')

    const byTopic = topicExplainFeature.prepare({
      topic: '一元一次方程', canonicalTopicIds: [citedId], prerequisiteIds: [], subject: '数学', gradeTerm: '七年级上',
    }, deps, env)
    expect(byTopic.input).toMatchObject({ topic: '一元一次方程', prompt: '讲解「一元一次方程」的先修知识点' })
    expect(byTopic.title).toBe('先修讲解 · 一元一次方程')
  })

  it('validates markdown/cited IDs/follow-ups and allows an empty citation list when curriculum is unavailable', () => {
    const { storageDir } = makeDeps()
    const env = makeEnv(storageDir, 'airun_explain_validate', 'topic-explain')
    const runDir = env.runDir
    mkdirSync(runDir, { recursive: true })
    writeFileSync(join(runDir, 'context.json'), JSON.stringify({ topic: { canonicalTopicIds: [citedId], prerequisiteIds: [] } }))
    const write = (value: unknown): void => { writeFileSync(join(runDir, 'result.json'), JSON.stringify(value)) }
    const base = {
      summary: '已生成「一元一次方程」的先修讲解',
      markdown: '## 先补哪一节\n先复习移项，再解方程。',
      citedTopicIds: [citedId],
      followUps: ['先复习移项', '试着解一道简单方程'],
    }
    write(base)
    const ok = validateTopicExplainResult(runDir)
    expect(ok.ok).toBe(true)
    if (!ok.ok) return
    expect(ok.data?.explanation).toEqual({
      markdown: base.markdown, citedTopicIds: [citedId], followUps: base.followUps,
    })

    write({ ...base, citedTopicIds: ['@author/project:unsearched'] })
    expect(validateTopicExplainResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('不是本次运行课标工具返回') })
    write({ ...base, citedTopicIds: [], markdown: '' })
    expect(validateTopicExplainResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('markdown') })
    write({ ...base, followUps: ['a', 'b', 'c', 'd'] })
    expect(validateTopicExplainResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('followUps') })
    write({ ...base, extra: 1 })
    expect(validateTopicExplainResult(runDir)).toMatchObject({ ok: false, message: expect.stringContaining('不支持的字段') })
  })
})

describe('mastery assessment feature (mastery)', () => {
  it('includes practice history and threshold in context, validates, and writes mastery back without touching schedule', () => {
    const { storageDir, store, config, deps } = makeDeps()
    recordPractice(store, config, { mistakeId: 'mis_study_1', source: 'tutor', result: 'correct', note: 'hub practice' })
    recordPractice(store, config, { mistakeId: 'mis_study_1', source: 'variant', result: 'wrong', note: 'variant practice' })
    const before = store.getMistake('mis_study_1')!
    const env = makeEnv(storageDir, 'airun_mastery_1', 'mastery')
    const prepared = masteryFeature.prepare({ mistakeId: 'mis_study_1' }, deps, env)
    expect(prepared.promptVersion).toBe(MASTERY_PROMPT_VERSION)
    expect(prepared.input).toMatchObject({ mistakeId: 'mis_study_1', shortId: 'S1a2B3', prompt: '评估「解方程：2x+4=10」的掌握度' })
    expect((prepared.context.practices as unknown[]).length).toBe(2)
    expect((prepared.context.mastery as Record<string, unknown>).threshold).toBe(50)
    expect(prepared.prompt).toContain('练习历史')
    expect(prepared.prompt).toContain('masteryProb')
    expect(prepared.prompt).toContain('写入前自检')
    expect(prepared.prompt).toContain('个人隐私')

    mkdirSync(env.runDir, { recursive: true })
    const write = (value: unknown): void => { writeFileSync(join(env.runDir, 'result.json'), JSON.stringify(value)) }
    const base = { summary: '已评估掌握度约为 62%', masteryProb: 62.34, confidence: 0.72, reason: '最近有做对也有做错，仍需巩固移项。' }
    write(base)
    const validated = validateMasteryResult(env.runDir)
    expect(validated.ok).toBe(true)
    if (!validated.ok) return
    expect(validated.data?.mastery).toEqual({ masteryProb: 62.3, confidence: 0.72, reason: base.reason })
    write({ ...base, masteryProb: 120 })
    expect(validateMasteryResult(env.runDir)).toMatchObject({ ok: false, message: expect.stringContaining('masteryProb') })
    write({ ...base, confidence: 1.5 })
    expect(validateMasteryResult(env.runDir)).toMatchObject({ ok: false, message: expect.stringContaining('confidence') })
    write({ ...base, reason: '' })
    expect(validateMasteryResult(env.runDir)).toMatchObject({ ok: false, message: expect.stringContaining('reason') })

    const ctx = {
      runId: 'airun_mastery_1', featureId: 'mastery' as const,
      input: { mistakeId: 'mis_study_1' },
      result: { summary: base.summary, mastery: (validated.data as Record<string, unknown>).mastery },
      artifacts: [], deps,
    }
    expect(masteryFeature.applyResult?.(ctx)).toEqual({})
    const after = store.getMistake('mis_study_1')!
    expect(after.masteryProb).toBe(62.3)
    expect(after.masterySource).toBe('ai')
    expect(after.masteryNote).toBe(base.reason)
    expect(after.reviewRound).toBe(before.reviewRound)
    expect(after.nextReviewAt).toBe(before.nextReviewAt)
    expect(masteryFeature.applyResult?.(ctx)).toEqual({})
    expect(() => masteryFeature.applyResult?.({ ...ctx, result: { summary: 'ok' } })).toThrowError(/mastery/)
    expect(() => masteryFeature.applyResult?.({ ...ctx, input: { mistakeId: 'gone' } })).toThrowError(/原错题可能已被删除/)
  })
})

describe('regenerate-solution feature (solution)', () => {
  it('validates answer/solution/checks and overwrites the mistake reference answer idempotently', () => {
    const { storageDir, store, deps } = makeDeps()
    const env = makeEnv(storageDir, 'airun_solution_1', 'solution')
    const prepared = solutionFeature.prepare({ mistakeId: 'mis_study_1' }, deps, env)
    expect(prepared.promptVersion).toBe(SOLUTION_PROMPT_VERSION)
    expect(prepared.input).toMatchObject({ mistakeId: 'mis_study_1', shortId: 'S1a2B3', prompt: '为「解方程：2x+4=10」重新生成参考答案与解析' })
    expect(prepared.prompt).toContain('独立')
    expect(prepared.prompt).toContain('answerVerified')
    expect(prepared.prompt).toContain('写入前自检')
    expect(prepared.prompt).toContain('不要臆造')
    expect(prepared.prompt).toContain('个人隐私')

    mkdirSync(env.runDir, { recursive: true })
    const write = (value: unknown): void => { writeFileSync(join(env.runDir, 'result.json'), JSON.stringify(value)) }
    const base = {
      summary: '已重新生成参考答案与解析',
      answer: 'x = 3',
      solution: '移项得 $2x=6$，两边同除以 2 得 $x=3$。代回验算成立。',
      checks: { answerVerified: true, matchesQuestion: true },
    }
    write(base)
    const validated = validateSolutionResult(env.runDir)
    expect(validated.ok).toBe(true)
    if (!validated.ok) return
    expect(validated.data?.regeneratedSolution).toEqual({ answer: base.answer, solution: base.solution })
    write({ ...base, checks: { answerVerified: false } })
    expect(validateSolutionResult(env.runDir)).toMatchObject({ ok: false, message: expect.stringContaining('answerVerified') })
    write({ ...base, checks: { answerVerified: true, extra: true } })
    expect(validateSolutionResult(env.runDir)).toMatchObject({ ok: false, message: expect.stringContaining('checks') })
    write({ ...base, answer: '' })
    expect(validateSolutionResult(env.runDir)).toMatchObject({ ok: false, message: expect.stringContaining('answer') })

    const ctx = {
      runId: 'airun_solution_1', featureId: 'solution' as const,
      input: { mistakeId: 'mis_study_1' },
      result: { summary: base.summary, regeneratedSolution: (validated.data as Record<string, unknown>).regeneratedSolution },
      artifacts: [], deps,
    }
    expect(solutionFeature.applyResult?.(ctx)).toEqual({})
    const first = store.getMistake('mis_study_1')!
    expect(first.answer).toBe('x = 3')
    expect(first.solution).toBe(base.solution)
    const updatedAt = first.updatedAt
    expect(solutionFeature.applyResult?.(ctx)).toEqual({})
    expect(store.getMistake('mis_study_1')!.updatedAt).toBe(updatedAt)
    expect(() => solutionFeature.applyResult?.({ ...ctx, result: { summary: 'ok' } })).toThrowError(/regeneratedSolution/)
    expect(() => solutionFeature.applyResult?.({ ...ctx, input: { mistakeId: 'gone' } })).toThrowError(/原错题可能已被删除/)
  })
})

describe('scoped agent tools for study features', () => {
  function setupFeature(featureId: string) {
    const runDir = tempDir(`kidpilot-${featureId}-tools-`)
    const tools = new Map<string, { description?: string; parameters?: unknown; execute: (args: Record<string, unknown>) => Promise<unknown> }>()
    const emitted: Array<Record<string, unknown>> = []
    const names = registerKidPilotAgentTools(
      { tools: { register(tool: unknown) {
        const typed = tool as { name: string; description?: string; parameters?: unknown; execute: (args: Record<string, unknown>) => Promise<unknown> }
        tools.set(typed.name, typed)
        return () => {}
      } } },
      {
        runId: 'airun_study_tools', featureId,
        workspaceDir: runDir, runDir, artifactsDir: join(runDir, 'artifacts'), uploadsDir: join(runDir, 'uploads'),
        skillDir: null, getService: () => undefined,
        emit: (event: Record<string, unknown>) => { emitted.push(event) },
      } as never,
    )
    return { runDir, tools, names, emitted }
  }

  it('serves only the needed tools per feature and restricts result-only features to result.json', async () => {
    const topics = setupFeature('topics')
    expect(topics.names).toEqual(expect.arrayContaining([
      'kidpilot_write_file', 'kidpilot_report_progress', 'kidpilot_search_curriculum',
      'kidpilot_get_curriculum_topic', 'kidpilot_get_curriculum_prerequisites',
    ]))
    expect(topics.names).not.toContain('kidpilot_list_files')
    expect(topics.names).not.toContain('kidpilot_build_exam')
    expect(topics.names).not.toContain('kidpilot_view_image')
    const progressTool = topics.tools.get('kidpilot_report_progress') as {
      parameters?: { properties?: { stage?: { description?: string } } }
    }
    expect(progressTool.parameters?.properties?.stage?.description).toContain('prepare / search / judge / deliver')
    expect(topics.tools.get('kidpilot_write_file')!.description).toContain('only permits result.json')
    await topics.tools.get('kidpilot_write_file')!.execute({ path: 'result.json', content: '{}' })
    expect(topics.emitted[topics.emitted.length - 1]).toMatchObject({
      stage: 'deliver', title: '已提交知识点判断结果 result.json', detail: '等待 KidPilot 校验并写回知识点',
    })
    await expect(topics.tools.get('kidpilot_write_file')!.execute({ path: 'work/x.json', content: '{}' }))
      .rejects.toThrowError(/只允许写入运行目录下的 result\.json/)

    const explain = setupFeature('topic-explain')
    expect(explain.names).toEqual(expect.arrayContaining(['kidpilot_get_curriculum_topic', 'kidpilot_get_curriculum_prerequisites', 'kidpilot_search_curriculum']))
    const solution = setupFeature('solution')
    expect(solution.names).toEqual(expect.arrayContaining(['kidpilot_write_file', 'kidpilot_report_progress']))
    expect(solution.names).not.toContain('kidpilot_search_curriculum')
    expect(solution.names).not.toContain('kidpilot_get_curriculum_topic')
    const mastery = setupFeature('mastery')
    expect(mastery.names).toEqual(expect.arrayContaining(['kidpilot_write_file', 'kidpilot_report_progress']))
    expect(mastery.names).not.toContain('kidpilot_search_curriculum')
  })

  it('wraps curriculum topic and prerequisite MCP tools and records candidates for validation', async () => {
    const runDir = tempDir('kidpilot-curriculum-detail-')
    const topicId = '@xiaoyang111222/cn-math-taxonomy:linear-equation'
    const prereqId = '@xiaoyang111222/cn-math-taxonomy:transposition'
    const calls: Array<{ name: string; args: Record<string, unknown> }> = []
    const makeMcp = (name: string, payload: Record<string, unknown>) => ({
      async execute(args: Record<string, unknown>) {
        calls.push({ name, args })
        return { content: [{ type: 'text', text: JSON.stringify(payload) }] }
      },
    })
    const toolsService = {
      get(name: string) {
        if (name === 'mcp__kidpilot__get_topic') {
          return makeMcp(name, {
            id: topicId, name: '一元一次方程的解法', subject: 'math', grade: 7, semester: '上', domain: '数与代数',
            description: '会解一元一次方程。', mastery_criteria: ['能正确移项'],
            prerequisites: [{ id: prereqId, name: '移项', strength: 'hard', reason: '移项是解方程基础' }],
            dependents: [], question_count: 3,
          })
        }
        if (name === 'mcp__kidpilot__get_prerequisites') {
          return makeMcp(name, {
            topic: { id: topicId, name: '一元一次方程的解法' },
            nodes: [{ id: topicId, name: '一元一次方程的解法', depth: 0 }, { id: prereqId, name: '移项', depth: 1 }],
            edges: [{ from: topicId, to: prereqId, strength: 'hard', depth: 1 }],
            roots: [{ id: prereqId, name: '移项' }],
            learning_order: [prereqId, topicId],
            truncated: false,
          })
        }
        return undefined
      },
    }
    const tools = new Map<string, { execute: (args: Record<string, unknown>) => Promise<unknown> }>()
    registerKidPilotAgentTools(
      { tools: { register(tool: unknown) {
        const typed = tool as { name: string; execute: (args: Record<string, unknown>) => Promise<unknown> }
        tools.set(typed.name, typed)
        return () => {}
      } } },
      {
        runId: 'airun_curriculum_detail', featureId: 'topics',
        workspaceDir: runDir, runDir, artifactsDir: join(runDir, 'artifacts'), uploadsDir: join(runDir, 'uploads'),
        skillDir: null, getService: (name: string) => (name === 'tools' ? toolsService : undefined),
        emit() {},
      } as never,
    )

    const detail = JSON.parse(String(await tools.get('kidpilot_get_curriculum_topic')!.execute({ topic_id: topicId }))) as Record<string, unknown>
    expect(detail).toMatchObject({ available: true, id: topicId, name: '一元一次方程的解法' })
    expect(detail.prerequisites).toEqual([{ id: prereqId, name: '移项', strength: 'hard', reason: '移项是解方程基础' }])
    expect(calls[0]).toMatchObject({ name: 'mcp__kidpilot__get_topic', args: { topic_id: topicId, response_format: 'json' } })

    const graph = JSON.parse(String(await tools.get('kidpilot_get_curriculum_prerequisites')!.execute({ topic_id: topicId, depth: 2 }))) as Record<string, unknown>
    expect(graph).toMatchObject({ available: true, direction: 'prerequisites', depth: 2 })
    expect((graph.nodes as unknown[]).length).toBe(2)
    expect(calls[1]).toMatchObject({ name: 'mcp__kidpilot__get_prerequisites', args: { topic_id: topicId, direction: 'prerequisites', depth: 2, strength: 'all', response_format: 'json' } })
    const manifestPath = join(runDir, 'work', 'curriculum-topics.json')
    expect(existsSync(manifestPath)).toBe(true)
    const manifest = readFileSync(manifestPath, 'utf8')
    expect(manifest).toContain(topicId)
    expect(manifest).toContain(prereqId)

    // Missing MCP server returns available=false instead of throwing.
    const fallbackTools = new Map<string, { execute: (args: Record<string, unknown>) => Promise<unknown> }>()
    registerKidPilotAgentTools(
      { tools: { register(tool: unknown) {
        const typed = tool as { name: string; execute: (args: Record<string, unknown>) => Promise<unknown> }
        fallbackTools.set(typed.name, typed)
        return () => {}
      } } },
      {
        runId: 'airun_curriculum_detail_missing', featureId: 'topics',
        workspaceDir: runDir, runDir, artifactsDir: join(runDir, 'artifacts'), uploadsDir: join(runDir, 'uploads'),
        skillDir: null, getService: () => undefined,
        emit() {},
      } as never,
    )
    const unavailable = JSON.parse(String(await fallbackTools.get('kidpilot_get_curriculum_topic')!.execute({ topic_id: topicId }))) as Record<string, unknown>
    expect(unavailable.available).toBe(false)
  })
})
