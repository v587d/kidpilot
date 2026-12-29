/** AI feature: regenerate a mistake's reference answer and step-by-step solution. @module */
import { join } from 'node:path'
import { KIDPILOT_INVALID_INPUT, KIDPILOT_MISTAKE_NOT_FOUND, kidpilotError } from '../errors.js'
import type {
  AiApplyResultContext,
  AiApplyResultOutcome,
  AiFeatureDefinition,
  AiPreparedRun,
  AiPrepareDeps,
  AiPrepareEnv,
} from './feature.js'
import { contextMistake, isoNow, parseMistakeIdInput } from './mistake-context.js'
import {
  isRecord,
  readStructuredResult,
  readTrimmedText,
  rejectUnknownResultKeys,
  STRUCTURED_RESULT_FILE,
} from './structured-result.js'
import type { AiResultValidation } from './types.js'
import { summarizeStem } from './variant.js'

/** Feature id of regenerate-solution runs. */
export const SOLUTION_FEATURE = 'solution' as const
/** Version tag of the regenerate-solution prompt and result contract. */
export const SOLUTION_PROMPT_VERSION = 'solution/2026-12-26.1'

/** Fixed checklist stages shown in the run panel. */
export const SOLUTION_STAGES = [
  { key: 'prepare', label: '整理题目' },
  { key: 'solve', label: '独立求解与验算' },
  { key: 'verify', label: '核对题目要求' },
  { key: 'deliver', label: '写回参考答案' },
] as const

const RESULT_KEYS = ['summary', 'answer', 'solution', 'checks'] as const
const ALLOWED_CHECKS = ['answerVerified', 'matchesQuestion'] as const

function buildPrompt(options: { env: AiPrepareEnv; mistake: ReturnType<typeof parseMistakeIdInput>['mistake'] }): string {
  const { env, mistake } = options
  const lines: string[] = []
  lines.push('# 任务：为这道错题重新生成参考答案与分步解析')
  lines.push('')
  lines.push('你是 KidPilot 的「解题与验算老师」，正在 KidPilot 的 AI 工作区中独立完成本次任务。不要向用户提问，不要等待确认；必须把符合契约的结果写到指定文件。')
  lines.push('')
  lines.push('## 本次运行环境')
  lines.push(`- 工作区（当前工作目录）：${env.workspaceDir}`)
  lines.push(`- 本次运行目录：${env.runDir}`)
  lines.push(`- 结果文件（必须写入）：${join(env.runDir, STRUCTURED_RESULT_FILE)}`)
  lines.push('- 本次不生成任何文件产物，`artifacts/` 保持为空；只允许写运行目录下的 `result.json`，不要修改 KidPilot 错题本数据。')
  lines.push('- 只使用本次错题数据；不要把无关个人隐私写进答案、解析或进度。')
  lines.push('')
  lines.push('## 解题要求')
  lines.push('1. 先独立读题并按题目要求的格式与课本方法求解（例如「先算 / 再算」这类填空要按题目原有空位写；优先使用孩子所在年级/学期允许的方法），不要照抄原有参考答案或解析——原有内容可能 OCR 有误或本身有笔误。')
  lines.push('2. 答案必须自行验算（代入/逆运算/检查所有小题与空位）；只有实际验算通过才把 `checks.answerVerified` 设为 `true`。若题目信息不完整、含 `[图]` 占位或图片缺失，不要臆造图中数据或谎报已验算：在 `answer` / `solution` 中明确说明需对照原题图核对，并把 `checks.matchesQuestion` 设为 `false`；无法确定答案时不要编造，让本次运行按校验失败处理。')
  lines.push('3. `answer`：尽量简短、直接可写入错题本参考答案（1–2000 字，可使用 Markdown 与 LaTeX）。`solution`：分步骤中文解析（1–4000 字），写清关键检查点；数学公式用 `$...$` / `$$...$$`，不要写代码块围栏。')
  lines.push('4. `summary`：1–120 字的一句话结果摘要。')
  lines.push('')
  lines.push('## 待重新解答的错题')
  lines.push(`- 短 ID：${mistake.shortId}；科目：${mistake.subject || '未指定'}；年级/学期：${mistake.gradeTerm || '未指定'}；难度：${mistake.difficulty} 星`)
  lines.push(`- 题干：\n${mistake.stem}`)
  if (mistake.wrongAnswer) lines.push(`- 孩子当时的错误作答（仅供了解卡点，不要照抄）：${mistake.wrongAnswer}`)
  if (mistake.answer) lines.push(`- 当前参考答案（可能不完整或有误，请独立验算，不要照抄）：${mistake.answer}`)
  if (mistake.solution) lines.push(`- 当前解析（可能不完整或有误，仅供了解，不要照抄）：${mistake.solution}`)
  lines.push('')
  lines.push(`## 结果文件 ${STRUCTURED_RESULT_FILE}（必须严格符合）`)
  lines.push('只允许以下顶层字段，不要写注释、代码块围栏或多余说明（示例仅示意字段格式与粒度，答案和解析不可照抄）：')
  lines.push('```json')
  lines.push(JSON.stringify({
    summary: `已为 ${mistake.shortId} 重新生成参考答案与解析`,
    answer: 'x = 3',
    solution: '移项得 $2x = 6$，两边同时除以 2 得 $x = 3$。把 $x = 3$ 代回原方程：左边 $2\\times 3 + 4 = 10$，等于右边，验算正确。',
    checks: { answerVerified: true, matchesQuestion: true },
  }, null, 2))
  lines.push('```')
  lines.push('- `answer`：1–2000 字；`solution`：1–4000 字；`summary`：1–120 字。')
  lines.push('- `checks`：可选对象，只允许布尔字段 answerVerified / matchesQuestion；`checks.answerVerified` 为 false 会被判定为不合格。')
  lines.push('')
  lines.push('## 写入前自检')
  lines.push('- [ ] 已独立读题并按题目要求的格式、空位与年级/课本方法求解，没有照抄原答案或因原答案笔误将错就错。')
  lines.push('- [ ] 已把答案回代/逆运算并核对所有小题与空位；只有确实通过才设 `checks.answerVerified = true`。')
  lines.push('- [ ] answer 1–2000 字、solution 1–4000 字、summary 1–120 字；信息不足或含 `[图]` 缺失时如实说明并设 `matchesQuestion = false`。')
  lines.push('- [ ] JSON 合法、字段无多余；若系统随后返回校验错误，请修正并重写 result.json。')
  if (env.progressToolName) {
    lines.push('')
    lines.push('## 关键节点上报')
    lines.push(`在关键里程碑调用 \`${env.progressToolName}\` 工具上报节点，stage 只能是 prepare / solve / verify / deliver，整个任务 2–4 条即可。`)
  }
  lines.push('')
  lines.push('现在开始执行。完成后确保 result.json 已写入。')
  return lines.join('\n')
}

function prepare(rawInput: unknown, deps: AiPrepareDeps, env: AiPrepareEnv): AiPreparedRun {
  const { mistakeId, mistake } = parseMistakeIdInput(rawInput, deps)
  const summary = summarizeStem(mistake.stem)
  const context: Record<string, unknown> = {
    feature: env.featureId,
    runId: env.runId,
    promptVersion: SOLUTION_PROMPT_VERSION,
    createdAt: isoNow(),
    mistake: contextMistake(mistake),
    constraints: {
      resultFile: STRUCTURED_RESULT_FILE,
      artifactsAllowed: false,
      requiredFields: ['summary', 'answer', 'solution'],
      optionalFields: ['checks'],
      overwriteFields: ['answer', 'solution'],
    },
  }
  const prompt = buildPrompt({ env, mistake })
  return {
    input: {
      mistakeId,
      shortId: mistake.shortId,
      prompt: `为「${summary}」重新生成参考答案与解析`,
    },
    title: `重新生成解答 · ${summary}`,
    promptVersion: SOLUTION_PROMPT_VERSION,
    prompt,
    context,
    initialYields: [
      { stage: 'prepare', title: '已整理题目与现有解答', detail: `错题 ${mistake.shortId} · 待独立求解与验算`, status: 'done' },
    ],
  }
}

/**
 * Validate `result.json` for a regenerate-solution run. No file artifacts are allowed.
 * @param runDir - absolute run directory.
 * @returns validated solution data or a precise failure message.
 */
export function validateSolutionResult(runDir: string): AiResultValidation {
  const file = readStructuredResult(runDir)
  if (!file.ok) return file
  const { parsed } = file
  const unknownKey = rejectUnknownResultKeys(parsed, RESULT_KEYS)
  if (unknownKey) return { ok: false, message: unknownKey }
  const summary = readTrimmedText(parsed.summary, 'summary', 1, 120)
  if (!summary.ok) return summary
  const answer = readTrimmedText(parsed.answer, 'answer', 1, 2000)
  if (!answer.ok) return answer
  const solution = readTrimmedText(parsed.solution, 'solution', 1, 4000)
  if (!solution.ok) return solution
  let checks: Record<string, unknown> | null = null
  if (parsed.checks !== undefined && parsed.checks !== null) {
    if (!isRecord(parsed.checks)) return { ok: false, message: 'checks 必须是对象。' }
    for (const [key, value] of Object.entries(parsed.checks)) {
      if (!(ALLOWED_CHECKS as readonly string[]).includes(key)) {
        return { ok: false, message: `checks 包含不支持的字段 "${key}"；只允许 ${ALLOWED_CHECKS.join('、')}。` }
      }
      if (typeof value !== 'boolean') return { ok: false, message: `checks.${key} 必须是布尔值。` }
    }
    if (parsed.checks.answerVerified === false) {
      return { ok: false, message: 'checks.answerVerified 为 false：请把答案验算通过后再提交，或修正答案；若题目缺图/信息不足确实无法确认，不要编造或谎报 true。' }
    }
    checks = { ...parsed.checks }
  }
  return {
    ok: true,
    summary: summary.text,
    artifacts: [],
    checks,
    data: {
      regeneratedSolution: {
        answer: answer.text,
        solution: solution.text,
      },
    },
  }
}

function buildRepairMessage(message: string, runDir: string): string {
  return [
    '上一次结果没有通过 KidPilot 的结果校验：',
    message,
    '',
    '请修正后重试：',
    `1. 重新写 \`${join(runDir, STRUCTURED_RESULT_FILE)}\`，顶层只允许 summary、answer、solution、checks；`,
    '2. answer 1–2000 字、solution 1–4000 字；checks 只允许布尔字段 answerVerified、matchesQuestion；只有实际验算通过才把 answerVerified 设为 true，无法验证时不要编造或谎报；',
    '3. 写完后自行核对 JSON 合法、字段无多余、答案已验算。只需要修正并重写 result.json，不要输出多余说明。',
  ].join('\n')
}

function applyResult(ctx: AiApplyResultContext): AiApplyResultOutcome {
  const mistakeId = typeof ctx.input.mistakeId === 'string' ? ctx.input.mistakeId : ''
  if (!mistakeId) throw kidpilotError(KIDPILOT_INVALID_INPUT, '运行记录缺少 mistakeId，无法保存参考答案。')
  const regenerated = ctx.result.regeneratedSolution
  if (!isRecord(regenerated) || typeof regenerated.answer !== 'string' || typeof regenerated.solution !== 'string') {
    throw kidpilotError(KIDPILOT_INVALID_INPUT, '运行结果缺少 regeneratedSolution，无法保存参考答案。')
  }
  const item = ctx.deps.store.getMistake(mistakeId)
  if (!item) throw kidpilotError(KIDPILOT_MISTAKE_NOT_FOUND, '原错题可能已被删除，参考答案没有保存成功。')
  const answer = regenerated.answer.trim()
  const solution = regenerated.solution.trim()
  if (item.answer === answer && item.solution === solution) return {}
  const updated = ctx.deps.store.updateMistake(mistakeId, {
    answer,
    solution,
    updatedAt: isoNow(),
  })
  if (!updated) throw kidpilotError(KIDPILOT_MISTAKE_NOT_FOUND, '原错题可能已被删除，参考答案没有保存成功。')
  return {}
}

/** Descriptor of the regenerate-solution AI feature. */
export const solutionFeature: AiFeatureDefinition = {
  id: SOLUTION_FEATURE,
  title: '重新生成解答',
  workspaceTitle: 'KP · 重新生成解答',
  skillName: null,
  stages: [...SOLUTION_STAGES],
  prepare,
  validateResult: validateSolutionResult,
  buildRepairMessage,
  applyResult,
  successYield: { title: '参考答案与解析已更新', detail: '已覆盖写入这道错题的参考答案与解析' },
}
