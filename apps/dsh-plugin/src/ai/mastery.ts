/** AI feature: estimate one mistake's mastery probability from its practice history. @module */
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

/** Feature id of AI mastery assessment. */
export const MASTERY_FEATURE = 'mastery' as const
/** Version tag of the mastery assessment prompt and result contract. */
export const MASTERY_PROMPT_VERSION = 'mastery/2026-12-26.1'

/** Fixed checklist stages shown in the run panel. */
export const MASTERY_STAGES = [
  { key: 'prepare', label: '整理练习记录' },
  { key: 'analyze', label: '分析掌握轨迹' },
  { key: 'evaluate', label: '估算掌握度' },
  { key: 'deliver', label: '写回掌握度' },
] as const

const RESULT_KEYS = ['summary', 'masteryProb', 'confidence', 'reason'] as const

function practiceSummary(practices: Array<Record<string, unknown>>): Record<string, number> {
  const summary = { total: practices.length, correct: 0, partial: 0, wrong: 0, unknown: 0 }
  for (const practice of practices) {
    const result = String(practice.result ?? '')
    if (result === 'correct') summary.correct += 1
    else if (result === 'partial') summary.partial += 1
    else if (result === 'wrong') summary.wrong += 1
    else summary.unknown += 1
  }
  return summary
}

function buildPrompt(options: {
  env: AiPrepareEnv
  mistake: ReturnType<typeof parseMistakeIdInput>['mistake']
  context: Record<string, unknown>
}): string {
  const { env, mistake, context } = options
  const practices = Array.isArray(context.practices) ? context.practices as Array<Record<string, unknown>> : []
  const counts = practiceSummary(practices)
  const masteryThreshold = isRecord(context.mastery) && typeof context.mastery.threshold === 'number'
    ? context.mastery.threshold
    : 50
  const lines: string[] = []
  lines.push('# 任务：根据练习历史评估这道错题的掌握度')
  lines.push('')
  lines.push('你是 KidPilot 的「学习评估老师」，正在 KidPilot 的 AI 工作区中独立完成本次任务。不要向用户提问，不要等待确认；必须把符合契约的评估结果写到指定文件。')
  lines.push('')
  lines.push('## 本次运行环境')
  lines.push(`- 工作区（当前工作目录）：${env.workspaceDir}`)
  lines.push(`- 本次运行目录：${env.runDir}`)
  lines.push(`- 结果文件（必须写入）：${join(env.runDir, STRUCTURED_RESULT_FILE)}`)
  lines.push('- 本次不生成任何文件产物，`artifacts/` 保持为空；只允许写运行目录下的 `result.json`，不要修改 KidPilot 数据，也不要更改复习排期。')
  lines.push('- 只使用本次错题与练习记录中的数据；不要复述与掌握度无关的个人隐私。')
  lines.push('')
  lines.push('## 评估要求')
  lines.push('1. 综合下面的练习历史、评分来源和错误作答，给出这道题当前「独立做对」的掌握概率 `masteryProb`（0–100 的数字，可以带一位小数）。')
  lines.push(`2. 判断参考：最近一次独立做对、正确次数比例、是否覆盖不同变式/试卷场景、是否仍有重复错误、时间远近；当前规则兜底 ${masteryThreshold}% 只是掌握线参考，不是你的答案。不要只看总次数。`)
  lines.push('3. `confidence`：0–1 的数字，表示你对这次评估的把握；练习记录很少（例如 0–1 次）时给较低把握。')
  lines.push('4. `reason`：1–300 字的中文理由，具体提到做对/做错的练习证据和建议下一步怎么做；不要写空泛套话。')
  lines.push('5. 只评估掌握度，不修改复习轮次、下次复习时间或错题的其它字段。')
  lines.push('')
  lines.push('## 错题信息')
  lines.push(`- 短 ID：${mistake.shortId}；科目：${mistake.subject || '未指定'}；年级/学期：${mistake.gradeTerm || '未指定'}`)
  lines.push(`- 题干：\n${mistake.stem}`)
  if (mistake.wrongAnswer) lines.push(`- 当时错误作答：${mistake.wrongAnswer}`)
  if (mistake.mistakeTypes && mistake.mistakeTypes.length > 0) lines.push(`- 错因分类：${mistake.mistakeTypes.join('、')}`)
  if (masteryThreshold) lines.push(`- 当前掌握判定阈值：${masteryThreshold}%`)
  lines.push('')
  lines.push(`## 最近练习历史（最近 ${practices.length} 条：做对 ${counts.correct} / 部分正确 ${counts.partial} / 做错 ${counts.wrong} / 其他 ${counts.unknown}；最新在前）`)
  if (practices.length === 0) {
    lines.push('- 还没有练习记录。')
  } else {
    for (const practice of practices) {
      const parts = [
        `- ${String(practice.ts ?? '')}`,
        `来源 ${String(practice.source ?? '未知')}`,
        `结果 ${String(practice.result ?? '待确认')}`,
      ]
      if (practice.gradingSource) parts.push(`评分 ${String(practice.gradingSource)}`)
      if (practice.note) parts.push(`备注 ${String(practice.note)}`)
      if (practice.variantStem) parts.push(`练习题干 ${String(practice.variantStem).slice(0, 200)}`)
      lines.push(parts.join(' · '))
    }
  }
  lines.push('')
  lines.push(`## 结果文件 ${STRUCTURED_RESULT_FILE}（必须严格符合）`)
  lines.push('只允许以下顶层字段，不要写注释、代码块围栏或多余说明（示例仅示意字段格式与粒度，数值和理由不可照抄）：')
  lines.push('```json')
  lines.push(JSON.stringify({
    summary: `已评估 ${mistake.shortId} 的掌握度约为 62%`,
    masteryProb: 62,
    confidence: 0.7,
    reason: '最近 3 次练习独立做对 2 次，但仍有一次移项符号错误；建议再做一道变式巩固。',
  }, null, 2))
  lines.push('```')
  lines.push('- `summary`：1–120 字；`masteryProb`：0–100 的数字；`confidence`：0–1 的数字；`reason`：1–300 字。')
  lines.push('')
  lines.push('## 写入前自检')
  lines.push('- [ ] masteryProb 是 0–100 的数字，confidence 是 0–1 的数字，reason 具体引用练习证据且不超过 300 字。')
  lines.push('- [ ] 只评估掌握度，不改变复习轮次、下次复习时间或其他字段；不把无关个人隐私写进 reason。')
  lines.push('- [ ] JSON 合法、顶层无多余字段、summary 1–120 字。')
  lines.push('- 若系统随后返回校验错误，请修正并重写 result.json。')
  if (env.progressToolName) {
    lines.push('')
    lines.push('## 关键节点上报')
    lines.push(`在关键里程碑调用 \`${env.progressToolName}\` 工具上报节点，stage 只能是 prepare / analyze / evaluate / deliver，整个任务 2–4 条即可。`)
  }
  lines.push('')
  lines.push('现在开始执行。完成后确保 result.json 已写入。')
  return lines.join('\n')
}

function prepare(rawInput: unknown, deps: AiPrepareDeps, env: AiPrepareEnv): AiPreparedRun {
  const { mistakeId, mistake } = parseMistakeIdInput(rawInput, deps)
  const summary = summarizeStem(mistake.stem)
  const practices = deps.store.listPractices(mistake.id)
    .slice()
    .sort((a, b) => String(b.ts).localeCompare(String(a.ts)))
    .slice(0, 30)
    .map((practice) => ({
      ts: practice.ts,
      source: practice.source,
      result: practice.result,
      gradingSource: practice.gradingSource,
      note: practice.note,
      ...(practice.variantStem ? { variantStem: practice.variantStem } : {}),
      ...(practice.examId ? { examId: practice.examId } : {}),
    }))
  const preferences = deps.store.getPreferences()
  const context: Record<string, unknown> = {
    feature: env.featureId,
    runId: env.runId,
    promptVersion: MASTERY_PROMPT_VERSION,
    createdAt: isoNow(),
    mistake: contextMistake(mistake),
    practices,
    practiceCounts: practiceSummary(practices),
    mastery: {
      masteryProb: mistake.masteryProb,
      masterySource: mistake.masterySource,
      masteryNote: mistake.masteryNote,
      threshold: preferences.masteryThreshold,
    },
    constraints: {
      resultFile: STRUCTURED_RESULT_FILE,
      artifactsAllowed: false,
      requiredFields: ['summary', 'masteryProb', 'confidence', 'reason'],
      scheduleUnchanged: true,
    },
  }
  const prompt = buildPrompt({ env, mistake, context })
  return {
    input: {
      mistakeId,
      shortId: mistake.shortId,
      prompt: `评估「${summary}」的掌握度`,
    },
    title: `掌握度评估 · ${summary}`,
    promptVersion: MASTERY_PROMPT_VERSION,
    prompt,
    context,
    initialYields: [
      { stage: 'prepare', title: '已整理题目与练习记录', detail: `错题 ${mistake.shortId} · 共 ${practices.length} 次练习`, status: 'done' },
    ],
  }
}

/**
 * Validate `result.json` for a mastery assessment run. No file artifacts are allowed.
 * @param runDir - absolute run directory.
 * @returns validated mastery data or a precise failure message.
 */
export function validateMasteryResult(runDir: string): AiResultValidation {
  const file = readStructuredResult(runDir)
  if (!file.ok) return file
  const { parsed } = file
  const unknownKey = rejectUnknownResultKeys(parsed, RESULT_KEYS)
  if (unknownKey) return { ok: false, message: unknownKey }
  const summary = readTrimmedText(parsed.summary, 'summary', 1, 120)
  if (!summary.ok) return summary
  if (typeof parsed.masteryProb !== 'number' || !Number.isFinite(parsed.masteryProb) || parsed.masteryProb < 0 || parsed.masteryProb > 100) {
    return { ok: false, message: 'masteryProb 必须是 0–100 之间的数字。' }
  }
  if (typeof parsed.confidence !== 'number' || !Number.isFinite(parsed.confidence) || parsed.confidence < 0 || parsed.confidence > 1) {
    return { ok: false, message: 'confidence 必须是 0–1 之间的数字。' }
  }
  const reason = readTrimmedText(parsed.reason, 'reason', 1, 300)
  if (!reason.ok) return reason
  const masteryProb = Math.round(parsed.masteryProb * 10) / 10
  const confidence = Math.round(parsed.confidence * 100) / 100
  return {
    ok: true,
    summary: summary.text,
    artifacts: [],
    checks: null,
    data: {
      mastery: {
        masteryProb,
        confidence,
        reason: reason.text,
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
    `1. 重新写 \`${join(runDir, STRUCTURED_RESULT_FILE)}\`，顶层只允许 summary、masteryProb、confidence、reason；`,
    '2. masteryProb 是 0–100 的数字，confidence 是 0–1 的数字，reason 是 1–300 字；',
    '3. 写完后自行核对 JSON 合法、字段无多余。只需要修正并重写 result.json，不要输出多余说明。',
  ].join('\n')
}

function applyResult(ctx: AiApplyResultContext): AiApplyResultOutcome {
  const mistakeId = typeof ctx.input.mistakeId === 'string' ? ctx.input.mistakeId : ''
  if (!mistakeId) throw kidpilotError(KIDPILOT_INVALID_INPUT, '运行记录缺少 mistakeId，无法保存掌握度评估。')
  const mastery = ctx.result.mastery
  if (!isRecord(mastery) || typeof mastery.masteryProb !== 'number' || typeof mastery.reason !== 'string') {
    throw kidpilotError(KIDPILOT_INVALID_INPUT, '运行结果缺少 mastery，无法保存掌握度评估。')
  }
  const item = ctx.deps.store.getMistake(mistakeId)
  if (!item) throw kidpilotError(KIDPILOT_MISTAKE_NOT_FOUND, '原错题可能已被删除，掌握度没有保存成功。')
  const masteryProb = Math.round(Math.max(0, Math.min(100, mastery.masteryProb)) * 10) / 10
  const masteryNote = mastery.reason.trim().slice(0, 300)
  if (item.masteryProb === masteryProb && item.masterySource === 'ai' && item.masteryNote === masteryNote) {
    return {}
  }
  const updated = ctx.deps.store.updateMistake(mistakeId, {
    masteryProb,
    masterySource: 'ai',
    masteryNote,
    updatedAt: isoNow(),
  })
  if (!updated) throw kidpilotError(KIDPILOT_MISTAKE_NOT_FOUND, '原错题可能已被删除，掌握度没有保存成功。')
  return {}
}

/** Descriptor of the AI mastery assessment feature. */
export const masteryFeature: AiFeatureDefinition = {
  id: MASTERY_FEATURE,
  title: '掌握度评估',
  workspaceTitle: 'KP · 掌握度评估',
  skillName: null,
  stages: [...MASTERY_STAGES],
  prepare,
  validateResult: validateMasteryResult,
  buildRepairMessage,
  applyResult,
  successYield: { title: '掌握度评估已更新', detail: '已写回 AI 掌握度评估（复习排期保持不变）' },
}
