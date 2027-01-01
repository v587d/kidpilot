/** AI feature: generate or replan a complete stage-review schedule (one-shot). @module */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { KIDPILOT_INVALID_INPUT, kidpilotError } from '../errors.js'
import { deriveReviewState } from '../review-engine.js'
import {
  REVIEW_PLAN_HORIZON_DAYS,
  addDaysKey,
  buildScheduleInputForPlan,
  localDateKey,
  publicQuestion,
  questionRefKey,
  validatePlanDraft,
  type RuleScheduleInput,
} from '../review-plan.js'
import type { QuestionRef, ReviewPlan, ReviewSprint } from '../types.js'
import type {
  AiApplyResultContext,
  AiApplyResultOutcome,
  AiFeatureDefinition,
  AiPreparedRun,
  AiPrepareDeps,
  AiPrepareEnv,
} from './feature.js'
import {
  isRecord,
  readStructuredResult,
  readTrimmedText,
  rejectUnknownResultKeys,
  STRUCTURED_RESULT_FILE,
} from './structured-result.js'
import type { AiProgressEvent, AiResultValidation } from './types.js'

/** Feature id of the stage-review plan orchestrator. */
export const REVIEW_PLAN_FEATURE = 'review-plan' as const
/** Version tag of the review-plan prompt and result contract. */
export const REVIEW_PLAN_PROMPT_VERSION = 'review-plan/2027-01-01.1'

/** Fixed checklist stages shown in the run panel. */
export const REVIEW_PLAN_STAGES = [
  { key: 'prepare', label: '整理范围与材料' },
  { key: 'plan', label: '分配每天的小任务' },
  { key: 'check', label: '核对覆盖与预算' },
  { key: 'deliver', label: '写入复习计划' },
] as const

const RESULT_KEYS = ['summary', 'phases', 'sprints'] as const

interface PlanRunContext {
  planId: string
  mode: 'generate' | 'replan'
  baseRevision: number
  today: string
  scheduleInput: RuleScheduleInput
  topicNames: Record<string, string>
}

function readPlanContext(runDir: string): PlanRunContext | null {
  try {
    const raw = readFileSync(join(runDir, 'context.json'), 'utf8').replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!isRecord(parsed)) return null
    const planId = typeof parsed.planId === 'string' ? parsed.planId : ''
    const mode = parsed.mode === 'replan' ? 'replan' : 'generate'
    const today = typeof parsed.today === 'string' ? parsed.today : localDateKey(new Date())
    const baseRevision = typeof parsed.baseRevision === 'number' ? parsed.baseRevision : 0
    const scheduleInput = parsed.scheduleInput
    if (!planId || !isRecord(scheduleInput)) return null
    const input = scheduleInput as unknown as RuleScheduleInput
    if (!Array.isArray(input.topics)) return null
    return {
      planId,
      mode,
      baseRevision,
      today,
      scheduleInput: input,
      topicNames: isRecord(parsed.topicNames) ? parsed.topicNames as Record<string, string> : {},
    }
  } catch {
    return null
  }
}

function refKeyForPrompt(question: QuestionRef): string {
  return questionRefKey(question)
}

function buildPrompt(options: {
  env: AiPrepareEnv
  plan: ReviewPlan
  context: PlanRunContext
}): string {
  const { env, plan, context } = options
  const input = context.scheduleInput
  const lines: string[] = []
  lines.push('# 任务：为阶段复习排一份逐日计划')
  lines.push('')
  lines.push('你是 KidPilot 的「复习计划老师」，正在 KidPilot 的 AI 工作区中独立完成本次任务。不要向用户提问，不要等待确认；必须把符合契约的结果写到指定文件。')
  lines.push('')
  lines.push('## 本次运行环境')
  lines.push(`- 工作区（当前工作目录）：${env.workspaceDir}`)
  lines.push(`- 本次运行目录：${env.runDir}`)
  lines.push(`- 结果文件（必须写入）：${join(env.runDir, STRUCTURED_RESULT_FILE)}`)
  lines.push('- 本次不生成任何文件产物，`artifacts/` 保持为空；只允许写运行目录下的 `result.json`，不要修改 KidPilot 数据。')
  lines.push('- 你只能在白名单内选择题目并排序/排日期，不能编造题目、不能新增知识点、不能改计划参数。')
  lines.push('- 候选错题在下方只提供 ID 列表（不含题干）；请调用 `kidpilot_read_plan_mistakes`（入参 `{"ids":["mistake_id", ...]}`）读取题干、练习次数、掌握度、上次练习结果等详情后再挑选，禁止使用列表之外的 ID。')
  lines.push('')
  lines.push('## 计划参数')
  lines.push(`- 计划：${plan.title}（${plan.kind === 'midterm' ? '期中复习' : plan.kind === 'final' ? '期末复习' : '专项训练'}）；学科：${plan.subject}；年级学期：${plan.gradeTerm}`)
  lines.push(`- 可排日期：${input.startDate} 至 ${input.endDate}（今天 ${context.today}；不补排今天之前的日期；单次最多 ${REVIEW_PLAN_HORIZON_DAYS} 天）`)
  lines.push(`- 每日题量：${input.dailyTasks} 道题（按题目总数算）、${input.dailyMinutes} 分钟；不排课的星期：${(input.skipWeekdays ?? []).length > 0 ? (input.skipWeekdays ?? []).join('、') : '无'}`)
  lines.push(`- 模式：${input.autonomy === 'together' ? 'together（亲子共做）' : input.autonomy === 'solo' ? 'solo（独立完成）' : '按年级默认'}。每个练习只能使用一套题源（材料 > 错题 > 课标题库）。`)
  lines.push('')
  lines.push('## 硬约束（任一违反都会被服务端拒绝）')
  lines.push('1. 所有 sprint 日期必须在可排日期内且不落在不排课的星期；日期不重复；同一个知识点同一天最多 1 个练习。')
  lines.push(`2. 每天题目总数 ≤ ${input.dailyTasks} 道题、总预计分钟 ≤ ${input.dailyMinutes}；每天至少有 1 个必做项（focus/core）；focus 每天最多 1 个；同一知识点同一天最多 1 个练习，该知识点的多道题可以放进同一个练习（每个练习 1–10 道题），尽量把每天题量排满。`)
  lines.push(`2b. 重复练习也要排满每一天：除不排课的星期外，从最早可排日期到截止日，每个可排日期都必须至少有 1 个必做项，不能留空。题量少、只有一个知识点或一道题时，可以在不同日期重复练习同一道题，但同一天不要重复同一道题；不要为了铺满而超出每日题量/分钟上限。`)
  lines.push('3. 范围内每个有可用材料题、题库题或候选错题的知识点至少出现 1 次；材料中 required=true 的题必须全部至少出现 1 次（之后可在其他日期重复练习）。')
  lines.push('3b. 错题与题库题都是可用题源，请根据题干质量、练习次数、掌握度、上次练习结果、是否同类重复等自行权衡；错题不受知识点状态限制（未开始、学习中、巩固中、已掌握都可以选用），候选错题数量也没有上限，但必须在调用 `kidpilot_read_plan_mistakes` 看过详情后选择。若某知识点只有候选错题，也必须从中至少选 1 道（已掌握时用 check）。')
  lines.push('4. 靠后顺序的知识点不能排在靠前知识点第一次出现之前；已掌握（mastered）知识点只能排 `check`；`mistake-fix` 不能作为 focus，且每天错题回炉 ≤ ⌈必做项数 ÷ 2⌉。')
  lines.push('5. 题目的 `questions` 必须写下面白名单里的 `ref` 对象（refKind + id 字段）；错题只能写候选列表里的 `{ refKind: "mistake", mistakeId }`；不能改写题干/答案，不能编造。')
  lines.push('6. 任务类型默认规则：未开始→diagnose；学习中→mistake-fix 或 practice；巩固中→practice；已掌握→check；隔日复测/复习可用 check。`tier` 只能是 focus/core/bonus（加餐最多 2 项）。')
  lines.push('7. `reason` 不超过 24 字，孩子能看懂，说「为什么今天做它」；`reasonCodes` 用简短英文码（如 diagnose、practice、mistake_fix、check、material_required）。`estMinutes` 为正整数（建议每题 2–4 分钟，任务 2–5 分钟）。')
  lines.push('')
  lines.push('## 范围内知识点与题目白名单（候选题不含答案与解析；错题只给 ID）')
  if (!input.topics || input.topics.length === 0) {
    lines.push('- 本次没有可用知识点。')
  }
  const candidateMistakesByTopic: Array<{ topicName: string; topicId: string; ids: string[] }> = []
  for (const topic of input.topics ?? []) {
    lines.push(`### 知识点：${topic.name}（id: ${topic.id}；顺序 ${topic.order ?? 0}；状态 ${topic.state ?? 'not_started'}）`)
    const questions = topic.questions ?? []
    const nonMistakes = questions.filter((question) => question.refKind !== 'mistake')
    const mistakeIds = [...new Set(questions
      .filter((question) => question.refKind === 'mistake' && question.mistakeId)
      .map((question) => question.mistakeId!))]
    if (mistakeIds.length > 0) candidateMistakesByTopic.push({ topicName: topic.name, topicId: topic.id, ids: mistakeIds })
    if (nonMistakes.length === 0) {
      lines.push(mistakeIds.length > 0 ? '- 暂无材料题/题库题（候选错题 ID 见下方）' : '- 暂无可用题目')
    }
    for (const question of nonMistakes) {
      const ref = publicQuestion(question)
      const refPayload: Record<string, unknown> = { refKind: ref.refKind }
      if (ref.materialId) refPayload.materialId = ref.materialId
      if (ref.materialQuestionId) refPayload.materialQuestionId = ref.materialQuestionId
      if (ref.questionId) refPayload.questionId = ref.questionId
      lines.push(`- ref: ${JSON.stringify(refPayload)}；题源 ${ref.refKind}${ref.required ? '；必做' : ''}；题干：${String(ref.stem ?? '').slice(0, 240)}`)
    }
  }
  lines.push('')
  lines.push('## 候选错题（只给 ID，不含题干；没有数量上限）')
  lines.push('下面是本次创建计划时按所选知识点匹配到的全部候选错题 ID。请先调用 `kidpilot_read_plan_mistakes` 读取题干、练习次数、掌握度、上次练习结果等详情，再自行判断质量和是否选用；工具一次可传多个 ID，也可分批。列表外的 ID 一律不可用，不能编造。')
  if (candidateMistakesByTopic.length === 0) {
    lines.push('- 本次没有候选错题。')
  } else {
    for (const entry of candidateMistakesByTopic) {
      lines.push(`- 知识点「${entry.topicName}」（id: ${entry.topicId}）：${entry.ids.join('、')}`)
    }
  }
  lines.push('')
  lines.push(`## 结果文件 ${STRUCTURED_RESULT_FILE}（必须严格符合）`)
  lines.push('只允许以下顶层字段：summary、phases（可选）、sprints。不要写注释、代码块围栏或多余说明（示例仅示意格式与粒度，题目与理由不要照抄）：')
  lines.push('```json')
  lines.push(JSON.stringify({
    summary: '把 4 个知识点均匀排到 7 天里，先摸底再练习，最后复测。',
    phases: [
      { name: '摸底与专项', startDate: input.startDate, endDate: input.endDate },
    ],
    sprints: [
      {
        date: input.startDate,
        items: [
          {
            topicId: 'topic_example',
            taskKind: 'diagnose',
            tier: 'focus',
            mode: input.autonomy === 'together' ? 'together' : 'solo',
            reason: '先摸底，看看哪里还不清楚',
            reasonCodes: ['diagnose'],
            estMinutes: 3,
            questions: [{ refKind: 'bank', questionId: 'question_example' }],
          },
        ],
      },
    ],
  }, null, 2))
  lines.push('```')
  lines.push('- `summary`：1–120 字的一句话计划说明。`sprints` 每项 `{ date, items }`；item 只允许 topicId、taskKind、tier、mode、reason、reasonCodes、estMinutes、questions（不要写 id、state、result）。')
  lines.push('')
  lines.push('## 写入前自检')
  lines.push('- [ ] 日期都在范围内、避开不排课的星期；每个可排日期至少 1 个必做项，没有空白天；每天题目总数/分钟不超上限；focus 每天最多 1 个。')
  lines.push('- [ ] 覆盖每个有题知识点（含只有候选错题的知识点）；所有 required 材料题都至少出现 1 次；同一道题同一天不重复；同一知识点同一天最多 1 项；顺序不倒退。')
  lines.push('- [ ] 所有题目都来自白名单 ref；错题 ID 来自候选列表且已用 `kidpilot_read_plan_mistakes` 查看详情；已掌握只排 check；mistake-fix 不做 focus；reason ≤ 24 字且孩子听得懂。')
  lines.push('- [ ] JSON 合法、字段无多余；若系统随后返回校验错误，请按提示修正并重写 result.json。')
  if (env.progressToolName) {
    lines.push('')
    lines.push('## 关键节点上报')
    lines.push(`在关键里程碑调用 \`${env.progressToolName}\` 工具上报节点，stage 只能是 prepare / plan / check / deliver，整个任务 2–4 条即可。`)
  }
  lines.push('')
  lines.push('现在开始执行。完成后确保 result.json 已写入。')
  return lines.join('\n')
}

function whitelistQuestion(question: QuestionRef): QuestionRef {
  if (question.refKind === 'mistake') {
    // Mistake candidates are exposed to the model as IDs only; the stem and
    // metadata are fetched through kidpilot_read_plan_mistakes.
    return {
      refKind: 'mistake',
      ...(question.mistakeId ? { mistakeId: question.mistakeId } : {}),
      stem: '',
      answer: null,
      solution: null,
      knowledgePointIds: [],
      required: false,
    }
  }
  const { answer: _answer, solution: _solution, accept: _accept, ...rest } = question
  return { ...rest, answer: null, solution: null }
}

function scheduleInputForContext(plan: ReviewPlan, deps: AiPrepareDeps, today: string, mode: 'generate' | 'replan'): { input: RuleScheduleInput; topicNames: Record<string, string> } {
  const prefs = deps.store.getPreferences()
  const attempts = deps.store.listReviewAttempts(plan.id)
  const overrides = deps.store.listTopicOverrides()
  const base = buildScheduleInputForPlan(plan, attempts, overrides, prefs, today)
  const tomorrow = addDaysKey(today, 1)
  const startDate = mode === 'replan' && tomorrow > base.startDate ? tomorrow : base.startDate
  const completedQuestionKeys: string[] = []
  for (const sprint of plan.sprints ?? []) {
    for (const item of sprint.items ?? []) {
      if (item.state !== 'done') continue
      for (const question of item.questions) {
        if (question.refKind === 'material' || question.refKind === 'bank') completedQuestionKeys.push(questionRefKey(question))
      }
    }
  }
  const { context: _fullContext, ...baseWithoutContext } = base
  void _fullContext
  const input: RuleScheduleInput = {
    ...baseWithoutContext,
    ...(mode === 'replan' ? { startDate } : {}),
    // Repeated practice may reuse completed questions; only required-material
    // coverage remembers what was already placed before this replan.
    completedQuestionKeys: [...new Set(completedQuestionKeys)],
    topics: (base.topics ?? []).map((topic) => ({
      ...topic,
      questions: (topic.questions ?? []).map(whitelistQuestion),
    })),
  }
  const topicNames: Record<string, string> = {}
  for (const topic of input.topics ?? []) topicNames[topic.id] = topic.name
  return { input, topicNames }
}

interface PlanMistakeCandidate {
  id: string
  shortId: string
  stem: string
  subject?: string
  gradeTerm?: string
  knowledgePointNames: string[]
  topicIds: string[]
  topicTags: string[]
  customKnowledgePoints: string[]
  mistakeTypes: string[]
  practiceCount: number
  lastPracticeResult: string | null
  lastPracticedAt: string | null
  masteryProb: number | null
  masteryState: 'new' | 'reviewing' | 'mastered'
  reviewRound: number
  nextReviewAt: string | null
  difficulty?: number
  paperTier?: string
  createdAt: string | null
  updatedAt: string | null
}

/**
 * Build the strip-down candidate mistake details served by the
 * kidpilot_read_plan_mistakes tool. Never includes answers, explanations,
 * wrong answers, screenshots, or other media references.
 */
function buildMistakeCandidates(plan: ReviewPlan, deps: AiPrepareDeps): PlanMistakeCandidate[] {
  const masteryThreshold = deps.store.getPreferences().masteryThreshold
  return (plan.context.mistakes ?? []).map((snapshot) => {
    const record = deps.store.getMistake(snapshot.mistakeId)
    const practices = deps.store.listPractices(snapshot.mistakeId)
    const last = practices.length > 0
      ? practices.slice().sort((a, b) => a.ts.localeCompare(b.ts))[practices.length - 1]
      : undefined
    return {
      id: snapshot.mistakeId,
      shortId: record?.shortId ?? snapshot.shortId,
      stem: record?.stem ?? snapshot.stem,
      ...(record?.subject ? { subject: record.subject } : {}),
      ...(record?.gradeTerm ? { gradeTerm: record.gradeTerm } : {}),
      knowledgePointNames: snapshot.knowledgePointNames,
      topicIds: record?.canonicalTopicIds ?? [],
      topicTags: record?.topicTags ?? [],
      customKnowledgePoints: record?.customKnowledgePoints ?? [],
      mistakeTypes: record?.mistakeTypes ?? (record?.mistakeType ? [record.mistakeType] : []),
      practiceCount: practices.length,
      lastPracticeResult: last?.result ?? null,
      lastPracticedAt: last?.ts ?? null,
      masteryProb: record?.masteryProb ?? null,
      masteryState: record ? deriveReviewState(record, practices, masteryThreshold) : 'new',
      reviewRound: record?.reviewRound ?? 0,
      nextReviewAt: record?.nextReviewAt ?? null,
      ...(record?.difficulty !== undefined ? { difficulty: record.difficulty } : {}),
      ...(record?.paperTier !== undefined ? { paperTier: record.paperTier } : {}),
      createdAt: record?.createdAt ?? null,
      updatedAt: record?.updatedAt ?? null,
    }
  })
}

function prepare(rawInput: unknown, deps: AiPrepareDeps, env: AiPrepareEnv): AiPreparedRun {
  if (!isRecord(rawInput) || typeof rawInput.planId !== 'string' || !rawInput.planId.trim()) {
    throw kidpilotError(KIDPILOT_INVALID_INPUT, 'planId is required.')
  }
  const plan = deps.store.getReviewPlan(rawInput.planId.trim())
  if (!plan) throw kidpilotError(KIDPILOT_INVALID_INPUT, `Review plan "${rawInput.planId}" was not found.`)
  const mode: 'generate' | 'replan' = rawInput.mode === 'replan' ? 'replan' : 'generate'
  const today = localDateKey(new Date())
  const { input, topicNames } = scheduleInputForContext(plan, deps, today, mode)
  const context: PlanRunContext = {
    planId: plan.id,
    mode,
    baseRevision: plan.revision,
    today,
    scheduleInput: input,
    topicNames,
  }
  const prompt = buildPrompt({ env, plan, context })
  const mistakeCandidates = buildMistakeCandidates(plan, deps)
  const serializableContext: Record<string, unknown> = {
    feature: env.featureId,
    runId: env.runId,
    promptVersion: REVIEW_PLAN_PROMPT_VERSION,
    createdAt: new Date().toISOString(),
    planId: plan.id,
    mode,
    baseRevision: plan.revision,
    today,
    topicNames,
    scheduleInput: input,
    mistakeCandidates,
    constraints: {
      resultFile: STRUCTURED_RESULT_FILE,
      artifactsAllowed: false,
      requiredFields: ['summary', 'sprints'],
      optionalFields: ['phases'],
      whitelistOnly: true,
    },
  }
  const topicCount = (input.topics ?? []).filter((topic) => (topic.questions ?? []).length > 0).length
  const mistakeCount = mistakeCandidates.length
  return {
    input: {
      planId: plan.id,
      mode,
      baseRevision: plan.revision,
      today,
      prompt: mode === 'replan' ? `重排「${plan.title}」明天起的剩余计划` : `生成复习计划「${plan.title}」（${input.startDate} 至 ${input.endDate}）`,
    },
    title: `${mode === 'replan' ? '重排复习计划' : '生成复习计划'} · ${plan.title}`,
    promptVersion: REVIEW_PLAN_PROMPT_VERSION,
    prompt,
    context: serializableContext,
    initialYields: [
      { stage: 'prepare', title: '已整理范围与材料', detail: `${topicCount} 个有题知识点 · ${mistakeCount} 道候选错题 · ${input.startDate} 至 ${input.endDate}`, status: 'done' },
    ],
  }
}

/**
 * Validate `result.json` for a review-plan run against every hard constraint
 * from ADR 0007 §2.2 and the run's server-side whitelist.
 * @param runDir - absolute run directory.
 * @returns normalized sprints/phases or a precise failure message.
 */
export function validateReviewPlanResult(runDir: string): AiResultValidation {
  const file = readStructuredResult(runDir)
  if (!file.ok) return file
  const parsed = file.parsed
  const unknownKey = rejectUnknownResultKeys(parsed, RESULT_KEYS)
  if (unknownKey) return { ok: false, message: unknownKey }
  const summary = readTrimmedText(parsed.summary, 'summary', 1, 120)
  if (!summary.ok) return summary
  const context = readPlanContext(runDir)
  if (!context) return { ok: false, message: '缺少或无法读取本次运行的 context.json（计划参数与题目白名单），无法校验计划。' }
  const checked = validatePlanDraft({ phases: parsed.phases, sprints: parsed.sprints }, context.scheduleInput)
  if (!checked.ok) return { ok: false, message: checked.message }
  return {
    ok: true,
    summary: summary.text,
    artifacts: [],
    checks: { days: checked.sprints.length, tasks: checked.sprints.reduce((sum, sprint) => sum + sprint.items.length, 0) },
    data: {
      planSprints: checked.sprints,
      ...(checked.phases ? { planPhases: checked.phases } : {}),
    },
  }
}

function describeToolActivity(toolName: string, phase: 'start' | 'done' | 'error'): AiProgressEvent | null {
  if (toolName !== 'kidpilot_read_plan_mistakes' || phase === 'start') return null
  return {
    stage: 'plan',
    title: phase === 'error' ? '读取候选错题详情失败' : '已读取候选错题详情',
    status: phase === 'error' ? 'warning' : 'done',
  }
}

function buildRepairMessage(message: string, runDir: string): string {
  return [
    '上一次结果没有通过 KidPilot 的硬约束校验：',
    message,
    '',
    '请修正后重试：',
    `1. 重新写 \`${join(runDir, STRUCTURED_RESULT_FILE)}\`，顶层只允许 summary、phases（可选）、sprints；`,
    `2. 日期必须在可排范围内并避开不排课的星期；最多 ${REVIEW_PLAN_HORIZON_DAYS} 天；每个可排日期至少 1 个必做项，不能留空；每天题目总数/总分钟不超上限；focus 最多 1 个；`,
    '3. 覆盖每个有题知识点；required 材料题全部至少出现 1 次；同一道题同一天不重复；同知识点同一天最多 1 项；靠后的知识点不排在靠前之前；',
    '4. 题目 refs 只能来自白名单；已掌握只排 check；mistake-fix 不能做 focus；reason ≤ 24 字；写完后自行核对 JSON 合法、字段无多余。只需要修正并重写 result.json。',
  ].join('\n')
}

function resolveQuestionFromPlan(plan: ReviewPlan, topicId: string, ref: QuestionRef): QuestionRef {
  if (ref.refKind === 'material') {
    for (const material of plan.context.materials ?? []) {
      const found = material.questions.find((question) => question.materialId === ref.materialId && question.materialQuestionId === ref.materialQuestionId)
      if (found) return { ...found }
    }
  } else if (ref.refKind === 'bank') {
    const found = (plan.context.bankQuestions ?? []).find((question) => question.refKind === 'bank' && question.questionId === ref.questionId && (question.knowledgePointIds ?? []).includes(topicId))
      ?? (plan.context.bankQuestions ?? []).find((question) => question.refKind === 'bank' && question.questionId === ref.questionId)
    if (found) return { ...found }
  } else if (ref.refKind === 'mistake') {
    const found = (plan.context.mistakes ?? []).find((mistake) => mistake.mistakeId === ref.mistakeId)
    if (found) {
      return {
        refKind: 'mistake',
        mistakeId: found.mistakeId,
        stem: found.stem,
        answer: found.answer,
        solution: found.solution,
        knowledgePointIds: [found.topicId],
        required: false,
      }
    }
  }
  return { ...ref }
}

function hydrateSprints(plan: ReviewPlan, sprints: ReviewSprint[]): ReviewSprint[] {
  return sprints.map((sprint) => ({
    date: sprint.date,
    items: sprint.items.map((item) => ({
      ...item,
      questions: item.questions.map((question) => resolveQuestionFromPlan(plan, item.topicId, question)),
    })),
  }))
}

function applyResult(ctx: AiApplyResultContext): AiApplyResultOutcome {
  const planId = typeof ctx.input.planId === 'string' ? ctx.input.planId : ''
  if (!planId) throw kidpilotError(KIDPILOT_INVALID_INPUT, '运行记录缺少 planId，无法写入复习计划。')
  const plan = ctx.deps.store.getReviewPlan(planId)
  if (!plan) return { warning: '计划可能已被删除，本次 AI 结果没有写入。' }
  const mode: 'generate' | 'replan' = ctx.input.mode === 'replan' ? 'replan' : 'generate'
  const baseRevision = typeof ctx.input.baseRevision === 'number' ? ctx.input.baseRevision : 0
  if (plan.revision !== baseRevision) {
    return { warning: '计划在生成期间已被修改或重排，本次 AI 结果已丢弃，保留你的改动。' }
  }
  const sprints = ctx.result.planSprints
  if (!Array.isArray(sprints)) throw kidpilotError(KIDPILOT_INVALID_INPUT, '运行结果缺少 planSprints，无法写入复习计划。')
  const phases = Array.isArray(ctx.result.planPhases) ? ctx.result.planPhases as ReviewPlan['phases'] : plan.phases
  const now = new Date()
  const nowIso = now.toISOString()
  const today = typeof ctx.input.today === 'string' ? ctx.input.today : localDateKey(now)
  let nextSprints: ReviewSprint[]
  if (mode === 'generate') {
    if (plan.status !== 'generating' && plan.aiRunId !== ctx.runId) {
      return { warning: '计划已不是生成中状态，本次 AI 结果没有覆盖现有计划。' }
    }
    nextSprints = hydrateSprints(plan, sprints as ReviewSprint[])
  } else {
    const preserved = (plan.sprints ?? []).filter((sprint) => sprint.date <= today)
    const preservedFutureDone = (plan.sprints ?? [])
      .filter((sprint) => sprint.date > today)
      .flatMap((sprint) => sprint.items.filter((item) => item.state === 'done' || item.state === 'skipped').map((item) => ({ date: sprint.date, item })))
    const futureByDate = new Map<string, ReviewSprint>()
    for (const sprint of hydrateSprints(plan, sprints as ReviewSprint[])) {
      futureByDate.set(sprint.date, { date: sprint.date, items: sprint.items })
    }
    for (const entry of preservedFutureDone) {
      const existing = futureByDate.get(entry.date)
      if (existing) {
        if (!existing.items.some((item) => item.id === entry.item.id)) existing.items.push(entry.item)
      } else {
        futureByDate.set(entry.date, { date: entry.date, items: [entry.item] })
      }
    }
    nextSprints = [
      ...preserved.map((sprint) => ({ ...sprint, items: sprint.items.map((item) => ({ ...item })) })),
      ...[...futureByDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
    ]
  }
  const effectiveReplans = plan.replanDate === today ? plan.replanCount : 0
  const next: ReviewPlan = {
    ...plan,
    sprints: nextSprints,
    ...(phases ? { phases } : {}),
    status: 'active',
    source: 'ai',
    revision: plan.revision + 1,
    aiRunId: mode === 'generate' ? ctx.runId : (plan.aiRunId ?? null),
    replanRunId: null,
    updatedAt: nowIso,
    ...(mode === 'generate'
      ? { generatedAt: nowIso }
      : { replannedAt: nowIso, replanCount: effectiveReplans + 1, replanDate: today }),
  }
  ctx.deps.store.saveReviewPlan(next)
  return {}
}

/** Descriptor of the stage-review plan AI feature. */
export const reviewPlanFeature: AiFeatureDefinition = {
  id: REVIEW_PLAN_FEATURE,
  title: '复习计划',
  workspaceTitle: 'KP · 复习计划',
  skillName: null,
  stages: [...REVIEW_PLAN_STAGES],
  prepare,
  validateResult: validateReviewPlanResult,
  buildRepairMessage,
  describeToolActivity,
  applyResult,
  successYield: { title: '复习计划已就绪', detail: '已写入逐日计划；之后可随时在计划详情里调整或重排' },
}
