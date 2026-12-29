/** AI feature: multi-turn Socratic tutoring for one mistake in the shared Agent drawer. @module */
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { recordPractice, requireMistake } from '../domain.js'
import { KIDPILOT_INVALID_INPUT, KIDPILOT_MISTAKE_NOT_FOUND, kidpilotError } from '../errors.js'
import { buildQuestionHints, promptHintsForPhase } from '../hints.js'
import { advanceQuestionPhase, isSolutionUnlocked } from '../state-machine.js'
import type { HomeworkStore } from '../store.js'
import type {
  HomeworkQuestionRecord,
  MistakeItemRecord,
  StoredHomeworkSession,
  TutorOutcome,
  TutorPhase,
  TutorTurnRecord,
} from '../types.js'
import type {
  AiApplyTurnContext,
  AiApplyTurnOutcome,
  AiFeatureDefinition,
  AiPreparedRun,
  AiPreparedTurn,
  AiPrepareDeps,
  AiPrepareEnv,
  AiTurnPrepareContext,
  AiTurnValidateContext,
} from './feature.js'
import { summarizeStem } from './variant.js'
import type { AiConversationAction, AiProgressEvent, AiResultValidation, AiTurnValidation } from './types.js'

/** Feature id of Socratic tutoring. */
export const TUTOR_FEATURE = 'tutor' as const
/** Prompt and per-turn result contract version tag. */
export const TUTOR_PROMPT_VERSION = 'tutor/2026-12-26.2'
/** Result manifest file rewritten by the agent on every turn. */
export const TUTOR_RESULT_FILE = 'result.json'
/** Maximum accepted byte size of a turn `result.json` (64 KiB). */
export const TUTOR_MAX_RESULT_BYTES = 64 * 1024
/** Business question key of the tutored mistake inside its homework session. */
export const TUTOR_QUESTION_KEY = 'mistake'

/** Checklist milestone stages of Socratic tutoring. */
export const TUTOR_STAGES = [
  { key: 'diagnose', label: '诊断卡点' },
  { key: 'guide', label: '启发引导' },
  { key: 'review', label: '反馈与巩固' },
] as const

const ASSESSMENTS = ['correct', 'partial', 'incorrect', 'question', 'off_topic'] as const
type TutorAssessment = (typeof ASSESSMENTS)[number]
const RESULT_KEYS = ['turnToken', 'summary', 'reply', 'assessment', 'askedForReveal', 'reason'] as const

interface ParsedTurnInput {
  action: AiConversationAction
  text: string
}

interface TurnTransitionPlan {
  phaseBefore: TutorPhase
  phase: TutorPhase
  attemptCount: number
  unlockedSolution: boolean
  outcome: TutorOutcome
  advance: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function badInput(message: string): never {
  throw kidpilotError(KIDPILOT_INVALID_INPUT, message)
}

function isoNow(): string {
  return new Date().toISOString()
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function normalizeTurnInput(rawTurn: unknown): ParsedTurnInput {
  if (!isRecord(rawTurn)) badInput('本轮输入必须是对象。')
  const rawAction = rawTurn.action === undefined ? 'message' : rawTurn.action
  if (rawAction !== 'start' && rawAction !== 'message' && rawAction !== 'hint' && rawAction !== 'reveal') {
    badInput('action 必须是 message、hint 或 reveal。')
  }
  if (rawTurn.text !== undefined && typeof rawTurn.text !== 'string') badInput('text 必须是字符串。')
  const text = typeof rawTurn.text === 'string' ? rawTurn.text.trim() : ''
  if (rawAction === 'message') {
    if (!text || text.length > 2000 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) {
      badInput('message 的 text 必须是 1–2000 字的文本。')
    }
    return { action: rawAction, text }
  }
  if (rawAction === 'start') return { action: 'start', text: '' }
  const fallback = rawAction === 'hint' ? '还是没懂，再给点提示' : '我想直接看解析'
  return { action: rawAction, text: text || fallback }
}

function locateSession(
  store: HomeworkStore,
  input: Record<string, unknown>,
): { data: StoredHomeworkSession; question: HomeworkQuestionRecord } {
  const sessionId = typeof input.sessionId === 'string' ? input.sessionId : ''
  if (!sessionId) throw kidpilotError(KIDPILOT_INVALID_INPUT, '辅导运行缺少业务会话 sessionId。')
  const data = store.readSession(sessionId)
  if (!data) throw kidpilotError(KIDPILOT_INVALID_INPUT, '辅导业务会话不存在或已被清理，本次对话仍可回看。')
  const questionKey = typeof input.questionKey === 'string' ? input.questionKey : TUTOR_QUESTION_KEY
  const question = data.questions.find((entry) => entry.questionKey === questionKey) ?? data.questions[0]
  if (!question) throw kidpilotError(KIDPILOT_INVALID_INPUT, '辅导业务会话中没有可辅导的题目。')
  return { data, question }
}

/** Build and synchronously persist a fresh `StoredHomeworkSession` for one AI tutor run. */
export function createTutorHomeworkSession(
  store: HomeworkStore,
  maxAttempts: number,
  item: MistakeItemRecord,
  runId: string,
): StoredHomeworkSession {
  const now = isoNow()
  const sessionId = `hw_${randomUUID()}`
  const safeMaxAttempts = Number.isSafeInteger(maxAttempts) && maxAttempts > 0 ? maxAttempts : 3
  const data: StoredHomeworkSession = {
    session: {
      sessionId,
      title: `启发辅导 · ${item.shortId}`,
      grade: item.gradeTerm || null,
      sourceMeta: { kind: 'mistake_tutor', mistakeId: item.id, aiRunId: runId },
      status: 'tutoring',
      questionKeys: [TUTOR_QUESTION_KEY],
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    },
    questions: [{
      sessionId,
      questionKey: TUTOR_QUESTION_KEY,
      order: 0,
      stem: item.stem,
      studentAnswer: item.wrongAnswer ?? '（未作答）',
      ocrConfidence: null,
      resultRecorded: true,
      isCorrect: false,
      needsReview: false,
      gradingSource: item.gradingSource ?? 'llm_inferred',
      mistakeType: item.mistakeType,
      topicIds: [...(item.canonicalTopicIds ?? [])],
      prerequisiteIds: [...(item.prerequisiteIds ?? [])],
      standardAnswer: item.answer ?? null,
      fullSolution: item.solution ?? null,
      tutorPhase: 'hint_1',
      attemptCount: 0,
      maxAttempts: safeMaxAttempts,
      gradedAt: now,
      updatedAt: now,
    }],
    turns: [],
  }
  store.writeSession(data)
  return data
}

function buildTurnPrompt(options: {
  action: AiConversationAction
  text: string
  question: HomeworkQuestionRecord
  item: MistakeItemRecord | undefined
  turnToken: string
  turnIndex: number
  runDir: string
}): string {
  const { action, text, question, item, turnToken, turnIndex } = options
  const unlocked = isSolutionUnlocked(question.tutorPhase)
  const opening = action === 'start'
  const hasWrongAnswer = Boolean(question.studentAnswer && question.studentAnswer !== '（未作答）')
  const lines: string[] = [
    `# 启发辅导 · 第 ${turnIndex} 轮（本轮 turnToken 必须原样使用）`,
    '',
    '你是 KidPilot 右上角 Agent 窗口里的 AI 启发辅导老师，正在同一会话中连续辅导。严格遵循内置 `socratic-tutor` 技能。',
    '',
    '## 当前状态（最新状态与已解锁解析可调用 `kidpilot_get_tutor_state`）',
    `- 阶段 phase：${question.tutorPhase}；已尝试 ${question.attemptCount} / ${question.maxAttempts} 次；答案${unlocked ? '已解锁' : '未解锁（严禁剧透最终答案和完整解题链）'}`,
  ]
  if (opening) {
    lines.push(
      `- 年级/学期：${item?.gradeTerm || '未指定'}；科目：${item?.subject || '未指定'}；错因分类：${question.mistakeType ?? '未标注'}`,
      question.topicIds.length > 0 ? `- 关联课标知识点 ID：${question.topicIds.join('、')}` : '',
      question.prerequisiteIds.length > 0 ? `- 先修知识点 ID：${question.prerequisiteIds.join('、')}` : '',
      '',
      '## 题目与孩子的原错答',
      question.stem,
      '',
      hasWrongAnswer
        ? `- 孩子当时的错误作答：${question.studentAnswer}`
        : '- 孩子当时没有作答（未作答）：不要虚构孩子写过什么。',
      item && item.topicTags.length > 0 ? `- 知识点标签：${item.topicTags.join('、')}` : '',
      '',
    )
  } else {
    lines.push('- 题目、孩子的原错答与年级信息沿用本会话开场轮；需要重读题干请调用 `kidpilot_get_tutor_state`。', '')
  }
  lines.push(`## 本轮任务（action = ${action}）`)
  if (action === 'start') {
    lines.push('这是开场轮，孩子还没有发言。请先看清题目结构：共有几道小题/几个空、题目要求按什么方法填（例如「先算 / 再算」要按题目给的格式）。给第一条破冰引导（1–3 句话，语气亲切）：指出一个真实的观察或容易入手的小线索（若未作答就如实说还没动笔，不要虚构错答），然后只问 1 个孩子容易入手的起步问题。开场轮 `assessment` 填 `"question"`、`askedForReveal` 填 `false`，不推进阶段、绝不剧透答案。')
  } else if (action === 'message') {
    lines.push('孩子刚刚对你说：')
    lines.push('> ' + text.replace(/\n/g, '\n> '))
    lines.push('')
    lines.push('处理顺序：')
    lines.push('1. 先核对孩子这句话在说什么：在解题、反问概念，还是在质疑你上一轮的方法/题目要求。若孩子在质疑方法，立刻重读题干并对照题目要求复核；孩子说得对就明确承认并改正，不要嘴硬或继续按原方法讲。')
    lines.push('2. 自己先验算，并按题目要求的格式核对，再决定 `assessment`（只答对一小题或一部分给 `partial`；只肯定孩子真实做对的细节，不虚夸）。')
    lines.push('3. `reply` 先回应孩子这句话，再只推进一步：最多问 1 个问题或给 1 个小提示；孩子只报一个数时，追问它填在哪个空或怎么想的。')
  } else if (action === 'hint') {
    lines.push(`孩子点击了「再给点提示」（学生侧显示文案：${text}）。请保持题目要求的方法不变，换一个更浅、更具体的角度，只给当前阶段够得着的 1 个小提示或 1 个小反问；不要照抄上一轮原话，不要换成题目没要求的方法，不要直接报答案。`)
    if (!unlocked && question.attemptCount + 1 >= question.maxAttempts) {
      lines.push('注意：本次提示后服务端会解锁答案与解析；`reply` 可以预告「接下来一起对照解析看看关键一步」，但此时仍不要把最终答案数值直接说出来。')
    }
  } else {
    lines.push(`孩子点击了「我想直接看解析」（学生侧显示文案：${text}）。服务端将解锁答案与解析并在界面展示答案块。请用 1–3 句话安抚孩子，并提醒看解析时重点对照哪一个关键步骤/空位；必要时调用 \`kidpilot_get_tutor_state\` 查看解析。若参考答案有明显笔误或与题目要求不符，不要照抄错误结果，按正确验算引导并提醒家长核对。`)
  }
  lines.push('', '## 交付要求（只写 result.json，不要在对话正文输出内容）')
  lines.push('用 `kidpilot_write_file` 覆盖写 `result.json`（path 传相对路径即可）。顶层只允许 `turnToken, summary, reply, assessment, askedForReveal, reason`（`reason` 可选）。')
  lines.push('格式示例（把内容换成针对本轮的）：')
  lines.push('```json')
  lines.push(JSON.stringify({
    turnToken,
    summary: '一句话进度摘要',
    reply: '对孩子说的具体引导或反馈',
    assessment: 'partial',
    askedForReveal: false,
  }))
  lines.push('```')
  lines.push(`- \`turnToken\` 必须原样等于 \`"${turnToken}"\`，不要改动任何一个字符。`)
  lines.push('- `summary`：1–60 字；`reply`：1–800 字（建议 200 字内）直接对孩子说，不要出现代码块围栏或文件名。')
  lines.push(`- \`assessment\` 只能是：${ASSESSMENTS.map((entry) => `"${entry}"`).join(' / ')}。`)
  lines.push('- `askedForReveal`：仅当孩子明确要求直接看答案/解析时为 `true`，其余 `false`；点击「我想直接看解析」的轮次无论如何都会解锁。')
  if (!unlocked) {
    lines.push('- **再次提醒：当前答案未解锁。`reply` 和 `reason` 里都不要写出最终答案、最终得数或「答案是…」句式，也不要给出完整解题链。**')
  } else {
    lines.push('- 当前解析已解锁：如需引用参考答案或完整解析的具体步骤，请调用 `kidpilot_get_tutor_state` 获取，不要凭猜测写。')
  }
  return lines.filter((line) => line !== '').join('\n')
}

function prepare(rawInput: unknown, deps: AiPrepareDeps, env: AiPrepareEnv): AiPreparedRun {
  if (!isRecord(rawInput)) badInput('请求内容必须是对象。')
  for (const key of Object.keys(rawInput)) {
    if (key !== 'mistakeId') badInput(`不支持的字段：${key}`)
  }
  if (typeof rawInput.mistakeId !== 'string' || !rawInput.mistakeId.trim()) badInput('mistakeId 必须是非空的错题 ID。')
  const mistake = requireMistake(deps.store, rawInput.mistakeId.trim())
  const business = createTutorHomeworkSession(deps.store, deps.config.maxHintAttempts, mistake, env.runId)
  const shortId = mistake.shortId
  const promptSummary = `陪孩子把 ${shortId} 这道题想明白`
  // Strictly non-sensitive context: never write answer or solution into runDir files.
  const context: Record<string, unknown> = {
    feature: TUTOR_FEATURE,
    runId: env.runId,
    promptVersion: TUTOR_PROMPT_VERSION,
    createdAt: isoNow(),
    mistakeId: mistake.id,
    shortId: mistake.shortId,
    stem: mistake.stem,
    wrongAnswer: mistake.wrongAnswer,
    mistakeType: mistake.mistakeType,
    topicTags: mistake.topicTags,
    canonicalTopicIds: mistake.canonicalTopicIds ?? [],
    customKnowledgePoints: mistake.customKnowledgePoints ?? [],
    prerequisiteIds: mistake.prerequisiteIds ?? [],
    maxAttempts: deps.config.maxHintAttempts,
    gradeTerm: mistake.gradeTerm,
    subject: mistake.subject ?? null,
    tutorSessionId: business.session.sessionId,
    constraints: {
      resultFile: TUTOR_RESULT_FILE,
      answerStorage: 'server-gated only; read via kidpilot_get_tutor_state after unlock',
    },
  }
  const prompt = buildTurnPrompt({
    action: 'start',
    text: '',
    question: business.questions[0]!,
    item: mistake,
    turnToken: '由每轮 prepareTurn 下发（见运行时 turn 消息）',
    turnIndex: 1,
    runDir: env.runDir,
  })
  return {
    input: {
      prompt: promptSummary,
      mistakeId: mistake.id,
      shortId: mistake.shortId,
      sessionId: business.session.sessionId,
      questionKey: TUTOR_QUESTION_KEY,
    },
    title: `启发辅导 · ${summarizeStem(mistake.stem)}`,
    promptVersion: TUTOR_PROMPT_VERSION,
    prompt,
    context,
    initialYields: [
      { stage: 'prepare', title: '已整理题干、错答与知识点', detail: '答案与解析在解锁前对模型和界面均隐藏', status: 'done' },
    ],
  }
}

function prepareTurn(rawTurn: unknown, ctx: AiTurnPrepareContext, deps: AiPrepareDeps): AiPreparedTurn {
  const parsed = normalizeTurnInput(rawTurn)
  const { question } = locateSession(deps.store, { sessionId: ctx.businessSessionId, questionKey: TUTOR_QUESTION_KEY })
  const session = deps.store.readSession(question.sessionId)
  const metaMistakeId = session?.session.sourceMeta?.mistakeId
  const mistakeId = typeof metaMistakeId === 'string' && metaMistakeId ? metaMistakeId : ''
  const item = mistakeId ? deps.store.getMistake(mistakeId) : undefined
  if (mistakeId && !item) {
    throw kidpilotError(KIDPILOT_MISTAKE_NOT_FOUND, '原错题已被移除，本次对话仍可回看。')
  }
  const prompt = buildTurnPrompt({
    action: parsed.action,
    text: parsed.text,
    question,
    item,
    turnToken: ctx.turnToken,
    turnIndex: ctx.turnIndex,
    runDir: ctx.runDir,
  })
  return {
    prompt,
    contextUpdate: {
      phase: question.tutorPhase,
      attemptCount: question.attemptCount,
      unlockedSolution: isSolutionUnlocked(question.tutorPhase),
    },
  }
}

interface ParsedTurnResultData {
  turnToken: string
  reply: string
  assessment: TutorAssessment
  askedForReveal: boolean
}

function parseTurnResultFile(runDir: string, expectedToken: string | null): { ok: true; summary: string; data: ParsedTurnResultData } | { ok: false; message: string } {
  const file = join(runDir, TUTOR_RESULT_FILE)
  if (!existsSync(file)) {
    return { ok: false, message: `未找到 ${TUTOR_RESULT_FILE}。请用 kidpilot_write_file 把本轮 JSON 写到 ${file}（相对路径 result.json）。` }
  }
  try {
    const stat = statSync(file)
    if (!stat.isFile() || stat.size > TUTOR_MAX_RESULT_BYTES) {
      return { ok: false, message: `${TUTOR_RESULT_FILE} 不是普通文件或超过 64 KiB 大小上限。` }
    }
  } catch {
    return { ok: false, message: `无法读取 ${TUTOR_RESULT_FILE}。` }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim())
  } catch {
    return { ok: false, message: `${TUTOR_RESULT_FILE} 不是合法 JSON，请写纯 JSON（不要 Markdown 代码块围栏）。` }
  }
  if (!isRecord(parsed)) return { ok: false, message: `${TUTOR_RESULT_FILE} 顶层必须是 JSON 对象。` }
  for (const key of Object.keys(parsed)) {
    if (!(RESULT_KEYS as readonly string[]).includes(key)) {
      return { ok: false, message: `result.json 包含不支持的字段 "${key}"；只允许 ${RESULT_KEYS.join('、')}。` }
    }
  }
  if (typeof parsed.turnToken !== 'string' || !parsed.turnToken) {
    return { ok: false, message: 'turnToken 必须是本轮任务给出的非空字符串。' }
  }
  if (expectedToken !== null && parsed.turnToken !== expectedToken) {
    return { ok: false, message: `turnToken 与本轮不一致（收到旧轮或其他令牌）；请原样填写本轮要求的 turnToken，不要修改它。` }
  }
  const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : ''
  if (!summary || summary.length > 60) return { ok: false, message: 'summary 必须是 1–60 字的非空字符串。' }
  const reply = typeof parsed.reply === 'string' ? parsed.reply.trim() : ''
  if (!reply || reply.length > 800 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(reply)) {
    return { ok: false, message: 'reply 必须是 1–800 字且不含控制字符的非空字符串。' }
  }
  if (reply.includes('```') || /result\.json/i.test(reply)) {
    return { ok: false, message: 'reply 是给孩子看的话，不能包含代码块围栏或 result.json 等文件名。' }
  }
  if (typeof parsed.assessment !== 'string' || !(ASSESSMENTS as readonly string[]).includes(parsed.assessment)) {
    return { ok: false, message: `assessment 必须是 ${ASSESSMENTS.join(' / ')} 之一。` }
  }
  if (typeof parsed.askedForReveal !== 'boolean') {
    return { ok: false, message: 'askedForReveal 必须是布尔值 true 或 false。' }
  }
  if (parsed.reason !== undefined && (typeof parsed.reason !== 'string' || parsed.reason.length > 200)) {
    return { ok: false, message: 'reason 若填写必须是不超过 200 字的字符串。' }
  }
  return {
    ok: true,
    summary,
    data: {
      turnToken: parsed.turnToken,
      reply,
      assessment: parsed.assessment as TutorAssessment,
      askedForReveal: parsed.askedForReveal,
    },
  }
}

function validateTurnResult(runDir: string, expected: AiTurnValidateContext): AiTurnValidation {
  const parsed = parseTurnResultFile(runDir, expected.turnToken)
  if (!parsed.ok) return parsed
  return {
    ok: true,
    summary: parsed.summary,
    checks: null,
    data: { ...parsed.data },
  }
}

function validateResult(runDir: string, _artifactsDir: string): AiResultValidation {
  const parsed = parseTurnResultFile(runDir, null)
  if (!parsed.ok) return parsed
  return { ok: true, summary: parsed.summary, artifacts: [], checks: null, data: { ...parsed.data } }
}

function buildTurnRepairMessage(message: string, turnToken: string): string {
  return [
    `上一轮写给孩子的 result.json 没有通过 KidPilot 校验（或防剧透检查）：${message}`,
    '',
    '请修正后重新写入运行目录的 `result.json`（用 `kidpilot_write_file`，path 传 `result.json`）：',
    `1. \`turnToken\` 必须原样等于 "${turnToken}"（不要照抄错误信息里的示例，写这个令牌）；`,
    '2. 顶层只允许 `turnToken, summary, reply, assessment, askedForReveal, reason`（reason 可省略）；summary 1–60 字，reply 1–800 字；',
    '3. assessment 只能是 correct / partial / incorrect / question / off_topic，askedForReveal 必须是布尔值；',
    '4. reply 只写对孩子说的引导或反馈，口语化、只推进一小步，不要写答案数值（未解锁时）、代码块围栏或 result.json 字样。',
  ].join('\n')
}

/** Pure phase transition decision: the model never mutates phase/attemptCount directly. */
export function planTutorTurnTransition(
  question: Pick<HomeworkQuestionRecord, 'tutorPhase' | 'attemptCount' | 'maxAttempts'>,
  action: AiConversationAction,
  assessment: TutorAssessment,
  askedForReveal: boolean,
): TurnTransitionPlan {
  const phaseBefore = question.tutorPhase
  if (action === 'start') {
    return {
      phaseBefore,
      phase: phaseBefore,
      attemptCount: question.attemptCount,
      unlockedSolution: isSolutionUnlocked(phaseBefore),
      outcome: 'partial',
      advance: false,
    }
  }
  // Post-done Q&A stays in `done` without touching the state machine or practice records.
  if (phaseBefore === 'done') {
    return {
      phaseBefore,
      phase: 'done',
      attemptCount: question.attemptCount,
      unlockedSolution: true,
      outcome: assessment === 'correct' ? 'correct' : 'partial',
      advance: false,
    }
  }
  if (action === 'reveal' || askedForReveal) {
    const next = advanceQuestionPhase(phaseBefore, question.attemptCount, question.maxAttempts, 'request_reveal')
    return { phaseBefore, phase: next.phase, attemptCount: next.attemptCount, unlockedSolution: next.unlockedSolution, outcome: 'request_reveal', advance: true }
  }
  if (action === 'hint') {
    const next = advanceQuestionPhase(phaseBefore, question.attemptCount, question.maxAttempts, 'incorrect')
    return { phaseBefore, phase: next.phase, attemptCount: next.attemptCount, unlockedSolution: next.unlockedSolution, outcome: 'incorrect', advance: true }
  }
  if (assessment === 'question' || assessment === 'off_topic') {
    return {
      phaseBefore,
      phase: phaseBefore,
      attemptCount: question.attemptCount,
      unlockedSolution: isSolutionUnlocked(phaseBefore),
      outcome: 'partial',
      advance: false,
    }
  }
  const next = advanceQuestionPhase(phaseBefore, question.attemptCount, question.maxAttempts, assessment)
  return { phaseBefore, phase: next.phase, attemptCount: next.attemptCount, unlockedSolution: next.unlockedSolution, outcome: assessment, advance: true }
}

function answerToken(answer: string): string {
  return answer
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\\[dt]frac/g, '\\frac')
    .replace(/\s+/g, '')
    .replace(/\$/g, '')
    .replace(/[。．.,，！!？?]+$/g, '')
}

/**
 * Conservative anti-spoiler detector: returns true when a reply leaks the final answer
 * or uses direct "the answer is..." phrasing while the solution is still locked.
 */
export function tutorReplyLeaksAnswer(reply: string, answer: string | null | undefined): boolean {
  const directPatterns = [/答案\s*(是|为|就是|：|:)/, /最终答案/, /所以\s*[a-zA-Z]\s*=\s*[-+]?\d/]
  if (directPatterns.some((pattern) => pattern.test(reply))) return true
  if (!answer || !answer.trim()) return false
  const normalizedAnswer = answerToken(answer)
  if (normalizedAnswer.length < 3) return false
  const normalizedReply = reply
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/\$/g, '')
    .replace(/\\[dt]frac/g, '\\frac')
  return normalizedReply.includes(normalizedAnswer)
}

function safeFallbackHint(question: Pick<HomeworkQuestionRecord, 'mistakeType'>, phase: TutorPhase): string {
  const hints = buildQuestionHints(question)
  const index = phase === 'hint_2' ? 1 : phase === 'hint_3' ? 2 : 0
  return `${hints[index]!} 你先只试这一小步，写完发给我看看。`
}

function studentSummaryForTurn(action: AiConversationAction, text: string): string | null {
  if (action === 'start') return null
  return clip(text, 500)
}

function checkTurnSafety(ctx: Parameters<NonNullable<AiFeatureDefinition['checkTurnSafety']>>[0]): { ok: true } | { ok: false; message: string } {
  try {
    const { question } = locateSession(ctx.deps.store, ctx.input)
    const assessment = typeof ctx.result.assessment === 'string' && (ASSESSMENTS as readonly string[]).includes(ctx.result.assessment)
      ? ctx.result.assessment as TutorAssessment
      : 'partial'
    const plan = planTutorTurnTransition(question, ctx.action, assessment, ctx.result.askedForReveal === true)
    if (plan.unlockedSolution) return { ok: true }
    const mistakeId = typeof ctx.input.mistakeId === 'string' ? ctx.input.mistakeId : ''
    const item = mistakeId ? ctx.deps.store.getMistake(mistakeId) : undefined
    const answer = question.standardAnswer ?? item?.answer ?? null
    const reply = typeof ctx.result.reply === 'string' ? ctx.result.reply : ''
    if (tutorReplyLeaksAnswer(reply, answer)) {
      return { ok: false, message: 'reply 疑似提前说出了最终答案或用了直报答案句式；请改成不写出最终结果的具体引导语，只带孩子想当前这一步。' }
    }
    return { ok: true }
  } catch {
    // Safety check must never crash a turn on its own; applyTurnResult re-checks defensively.
    return { ok: true }
  }
}

async function applyTurnResult(ctx: AiApplyTurnContext): Promise<AiApplyTurnOutcome> {
  const { data, question } = locateSession(ctx.deps.store, ctx.input)
  const mistakeId = typeof ctx.input.mistakeId === 'string'
    ? ctx.input.mistakeId
    : (typeof data.session.sourceMeta?.mistakeId === 'string' ? data.session.sourceMeta.mistakeId : '')
  const item = mistakeId ? ctx.deps.store.getMistake(mistakeId) : undefined
  if (item === undefined && mistakeId) {
    throw new Error('原错题已被移除，本次对话仍可回看；可以结束辅导或新开一段辅导。')
  }

  const assessment: TutorAssessment = typeof ctx.result.assessment === 'string' && (ASSESSMENTS as readonly string[]).includes(ctx.result.assessment)
    ? ctx.result.assessment as TutorAssessment
    : 'partial'
  const askedForReveal = ctx.result.askedForReveal === true
  const plan = planTutorTurnTransition(question, ctx.action, assessment, askedForReveal)

  const existingTurn = data.turns.find((turn) => turn.turnToken === ctx.turnToken)
  if (existingTurn) {
    return {
      phaseAfter: question.tutorPhase,
      attemptCount: question.attemptCount,
      unlockedSolution: isSolutionUnlocked(question.tutorPhase),
      resultSummary: `已完成本轮辅导`,
      reply: existingTurn.tutorReply ?? promptHintsForPhase(question, question.tutorPhase)[0] ?? '我们可以接着再想一想。',
      alreadyCommitted: true,
      data: { phase: question.tutorPhase },
    }
  }

  const rawReply = typeof ctx.result.reply === 'string' ? ctx.result.reply.trim() : ''
  const answer = question.standardAnswer ?? item?.answer ?? null
  const guardTriggered = !plan.unlockedSolution
    && Boolean(rawReply)
    && (ctx.forceSafeFallback === true || tutorReplyLeaksAnswer(rawReply, answer))
  const reply = guardTriggered ? safeFallbackHint(question, plan.phase) : (rawReply || safeFallbackHint(question, plan.phase))
  const source: 'ai' | 'fallback' = guardTriggered || !rawReply ? 'fallback' : 'ai'

  // Practice recording rules (idempotent by note token):
  // 1) transition into `done` from a non-done phase -> record `correct` (at most once before done,
  //    plus one `reveal -> done` self-correction after viewing the solution);
  // 2) first unlock into `reveal` (solution shown without independent correct) -> record `wrong`.
  const priorTurns = data.turns.filter((turn) => turn.turnToken !== ctx.turnToken)
  let practiceResult: 'correct' | 'wrong' | null = null
  if (ctx.action !== 'start') {
    if (plan.phase === 'done' && plan.phaseBefore !== 'done') {
      const alreadyReachedDone = priorTurns.some((turn) => turn.phaseAfter === 'done' && turn.phaseBefore !== 'done')
      if (!alreadyReachedDone) practiceResult = 'correct'
    } else if (!isSolutionUnlocked(plan.phaseBefore) && plan.phase === 'reveal') {
      practiceResult = 'wrong'
    }
  }

  if (practiceResult && mistakeId && item) {
    const note = `辅导会话 ${data.session.sessionId} · ${ctx.turnToken}`
    const existingPractice = ctx.deps.store.listPractices(item.id).find(
      (entry) => entry.source === 'tutor' && entry.note === note,
    )
    if (!existingPractice) {
      recordPractice(ctx.deps.store, ctx.deps.config, {
        mistakeId: item.id,
        source: 'tutor',
        result: practiceResult,
        gradingSource: 'llm_inferred',
        note,
      })
    }
  }

  const now = isoNow()
  question.tutorPhase = plan.phase
  question.attemptCount = plan.attemptCount
  question.updatedAt = now
  if (data.session.status === 'created' || data.session.status === 'graded') data.session.status = 'tutoring'
  data.session.updatedAt = now

  const turn: TutorTurnRecord = {
    sessionId: data.session.sessionId,
    questionKey: question.questionKey,
    outcome: plan.outcome,
    studentReplySummary: studentSummaryForTurn(ctx.action, ctx.text),
    phaseBefore: plan.phaseBefore,
    phaseAfter: plan.phase,
    attemptCount: plan.attemptCount,
    ts: now,
    turnToken: ctx.turnToken,
    action: ctx.action,
    tutorReply: reply,
    source,
    ...(guardTriggered ? { guardApplied: true } : {}),
  }
  data.turns.push(turn)
  ctx.deps.store.writeSession(data)

  const summary = typeof ctx.result.summary === 'string' && ctx.result.summary.trim()
    ? ctx.result.summary.trim()
    : plan.unlockedSolution ? '本轮引导完成，解析已解锁' : '已给出新一轮引导'

  return {
    phaseAfter: plan.phase,
    attemptCount: plan.attemptCount,
    unlockedSolution: plan.unlockedSolution,
    resultSummary: clip(summary, 60),
    reply,
    ...(guardTriggered ? { guardApplied: true } : {}),
    data: {
      assessment,
      phase: plan.phase,
      attemptCount: plan.attemptCount,
      unlockedSolution: plan.unlockedSolution,
    },
  }
}

function agentContextView(ctx: { runId: string; input: Record<string, unknown>; deps: AiPrepareDeps }): Record<string, unknown> {
  try {
    const { data, question } = locateSession(ctx.deps.store, ctx.input)
    const mistakeId = typeof ctx.input.mistakeId === 'string' ? ctx.input.mistakeId : ''
    const item = mistakeId ? ctx.deps.store.getMistake(mistakeId) : undefined
    const unlocked = isSolutionUnlocked(question.tutorPhase)
    return {
      phase: question.tutorPhase,
      attemptCount: question.attemptCount,
      maxAttempts: question.maxAttempts,
      unlockedSolution: unlocked,
      stem: question.stem,
      wrongAnswer: question.studentAnswer,
      mistakeType: question.mistakeType,
      topicTags: item?.topicTags ?? [],
      canonicalTopicIds: question.topicIds,
      customKnowledgePoints: item?.customKnowledgePoints ?? [],
      prerequisiteIds: question.prerequisiteIds,
      promptHints: promptHintsForPhase(question, question.tutorPhase),
      recentTurns: data.turns.slice(-8).map((turn) => ({
        action: turn.action ?? 'message',
        student: turn.studentReplySummary,
        teacher: turn.tutorReply ?? null,
        phaseAfter: turn.phaseAfter,
      })),
      ...(unlocked
        ? {
            ...(question.standardAnswer !== null || item?.answer ? { standardAnswer: question.standardAnswer ?? item?.answer } : {}),
            ...(question.fullSolution !== null || item?.solution ? { fullSolution: question.fullSolution ?? item?.solution } : {}),
          }
        : {}),
    }
  } catch (error) {
    return { error: error instanceof Error ? error.message : '辅导状态暂不可用。' }
  }
}

function conversationView(ctx: { run: import('./types.js').AiRunView; input: Record<string, unknown>; deps: AiPrepareDeps }): Record<string, unknown> {
  const { run, input, deps } = ctx
  const base: Record<string, unknown> = {
    tutorSessionId: typeof input.sessionId === 'string' ? input.sessionId : '',
    questionKey: typeof input.questionKey === 'string' ? input.questionKey : TUTOR_QUESTION_KEY,
    shortId: typeof input.shortId === 'string' ? input.shortId : '',
    activeTurn: run.activeTurn ?? null,
    lastTurnError: run.lastTurnError ?? null,
    completedRun: run.status === 'succeeded' || run.status === 'failed' || run.status === 'cancelled',
  }
  try {
    const { data, question } = locateSession(deps.store, input)
    const mistakeId = typeof input.mistakeId === 'string' ? input.mistakeId : ''
    const item = mistakeId ? deps.store.getMistake(mistakeId) : undefined
    const unlocked = isSolutionUnlocked(question.tutorPhase)
    return {
      ...base,
      shortId: item?.shortId ?? base.shortId,
      stem: question.stem,
      wrongAnswer: question.studentAnswer,
      mistakeType: question.mistakeType,
      topicTags: item?.topicTags ?? [],
      canonicalTopicIds: question.topicIds,
      customKnowledgePoints: item?.customKnowledgePoints ?? [],
      prerequisiteIds: question.prerequisiteIds,
      phase: question.tutorPhase,
      attemptCount: question.attemptCount,
      maxAttempts: question.maxAttempts,
      unlockedSolution: unlocked,
      promptHints: promptHintsForPhase(question, question.tutorPhase),
      turns: data.turns,
      ...(unlocked && question.standardAnswer !== null ? { standardAnswer: question.standardAnswer } : {}),
      ...(unlocked && question.fullSolution !== null ? { fullSolution: question.fullSolution } : {}),
    }
  } catch (error) {
    return {
      ...base,
      error: error instanceof Error ? error.message : '辅导会话数据读取失败。',
      phase: 'hint_1',
      attemptCount: 0,
      maxAttempts: deps.config.maxHintAttempts,
      unlockedSolution: false,
      promptHints: [],
      turns: [],
    }
  }
}

function buildTranscriptSeed(ctx: { runId: string; input: Record<string, unknown>; deps: AiPrepareDeps }): string {
  try {
    const { data, question } = locateSession(ctx.deps.store, ctx.input)
    const unlocked = isSolutionUnlocked(question.tutorPhase)
    const lines: string[] = [
      '【前情回顾】这是同一道错题辅导的延续会话（原会话日志未能恢复，系统根据 KidPilot 记录为你恢复上下文）。请直接接着下面的进度继续辅导，不要重新做自我介绍或从头开场。',
      `题目：${question.stem}`,
      `孩子当时的错误作答：${question.studentAnswer}`,
      `当前阶段：${question.tutorPhase}（已尝试 ${question.attemptCount}/${question.maxAttempts} 次，答案${unlocked ? '已解锁，可调用 kidpilot_get_tutor_state 查看' : '未解锁，严禁剧透'}）。`,
      '最近的对话记录（不含任何未解锁答案）：',
    ]
    const recent = data.turns.slice(-12)
    for (const turn of recent) {
      if (turn.action !== 'start' && turn.studentReplySummary) lines.push(`孩子：${clip(turn.studentReplySummary, 300)}`)
      const teacherText = turn.tutorReply ?? promptHintsForPhase(question, turn.phaseAfter)[0] ?? ''
      if (teacherText) lines.push(`老师：${clip(teacherText, 300)}`)
    }
    lines.push('下面是孩子在这一轮的新输入：')
    return lines.join('\n')
  } catch {
    return ''
  }
}

function describeToolActivity(toolName: string, phase: 'start' | 'done' | 'error', detail?: string): AiProgressEvent | null {
  if (phase === 'start' || toolName !== 'kidpilot_search_curriculum') return null
  return { stage: 'guide', title: '查阅课标先修概念', detail: detail ? clip(detail, 120) : null, status: phase === 'error' ? 'warning' : 'done' }
}

/** Descriptor of the multi-turn Socratic tutoring AI feature. */
export const tutorFeature: AiFeatureDefinition = {
  id: TUTOR_FEATURE,
  mode: 'conversation',
  title: '启发辅导',
  workspaceTitle: 'KP · 启发辅导',
  skillName: 'socratic-tutor',
  stages: [...TUTOR_STAGES],
  prepare,
  validateResult,
  buildRepairMessage: (message: string) => buildTurnRepairMessage(message, '（见当前轮次）'),
  prepareTurn,
  validateTurnResult,
  applyTurnResult,
  buildTurnRepairMessage,
  checkTurnSafety,
  agentContextView,
  conversationView,
  buildTranscriptSeed,
  describeToolActivity,
}
