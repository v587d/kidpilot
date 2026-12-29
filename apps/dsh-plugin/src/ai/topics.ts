/** AI feature: judge knowledge points and prerequisites for one mistake and write them back. @module */
import { join } from 'node:path'
import { isCanonicalId } from '../canonical.js'
import { KIDPILOT_INVALID_INPUT, KIDPILOT_MISTAKE_NOT_FOUND, kidpilotError } from '../errors.js'
import type {
  AiApplyResultContext,
  AiApplyResultOutcome,
  AiFeatureDefinition,
  AiPreparedRun,
  AiPrepareDeps,
  AiPrepareEnv,
} from './feature.js'
import { readAllowedCanonicalIds } from './curriculum-ids.js'
import { contextMistake, isoNow, parseMistakeIdInput, sameStringList } from './mistake-context.js'
import {
  isRecord,
  readStructuredResult,
  readTrimmedText,
  rejectUnknownResultKeys,
  STRUCTURED_RESULT_FILE,
} from './structured-result.js'
import type { AiProgressEvent, AiResultValidation } from './types.js'
import { summarizeStem } from './variant.js'

/** Feature id of knowledge-point judgement. */
export const TOPICS_FEATURE = 'topics' as const
/** Version tag of the knowledge-point judgement prompt and result contract. */
export const TOPICS_PROMPT_VERSION = 'topics/2026-12-26.1'

/** Fixed checklist stages shown in the run panel. */
export const TOPICS_STAGES = [
  { key: 'prepare', label: '整理题目' },
  { key: 'search', label: '检索课标知识点' },
  { key: 'judge', label: '判断知识点与先修' },
  { key: 'deliver', label: '写回知识点' },
] as const

const RESULT_KEYS = ['summary', 'canonicalTopicIds', 'customKnowledgePoints', 'prerequisiteIds', 'rationale'] as const

function buildPrompt(options: { env: AiPrepareEnv; mistake: ReturnType<typeof parseMistakeIdInput>['mistake'] }): string {
  const { env, mistake } = options
  const lines: string[] = []
  lines.push('# 任务：为这道错题判断知识点与先修知识点，并写回 KidPilot')
  lines.push('')
  lines.push('你是 KidPilot 的「知识点教研老师」，正在 KidPilot 的 AI 工作区中独立完成本次任务。不要向用户提问，不要等待确认，不要把猜测当课标事实——必须把符合契约的结果写到指定文件。')
  lines.push('')
  lines.push('## 本次运行环境')
  lines.push(`- 工作区（当前工作目录）：${env.workspaceDir}`)
  lines.push(`- 本次运行目录：${env.runDir}`)
  lines.push(`- 结果文件（必须写入）：${join(env.runDir, STRUCTURED_RESULT_FILE)}`)
  lines.push('- 本次不生成任何文件产物，`artifacts/` 保持为空；只允许写运行目录下的 `result.json`，不要修改 KidPilot 错题本数据，不要安装软件。')
  lines.push('- 只使用本次错题与课标工具返回的数据；不要把无关个人隐私写进结果或进度。')
  lines.push('')
  lines.push('## 判断要求')
  lines.push('1. 先用 `kidpilot_search_curriculum` 按题目关键词、科目、年级检索课标知识点（response 已固定为紧凑 JSON）。找到候选后，用 `kidpilot_get_curriculum_topic` 查看知识点详情与直接先修知识点；需要更多先修关系时用 `kidpilot_get_curriculum_prerequisites`（depth 建议 1–2）。')
  lines.push('2. `canonicalTopicIds`：只保留这道题真正会考到的直接知识点（通常 1–4 个，最多 8 个），不要把泛泛的章节名、单元名或仅相关但未考查的知识点凑进来。ID 必须原样来自本次工具返回的 `id`（格式 `@author/project:raw_id`），或这个错题已经关联的课标知识点 ID；绝不编造 ID。')
  lines.push('3. `prerequisiteIds`：从上面选中知识点的详情或先修图谱里，挑出 0–3 个最直接、最该先补稳的先修知识点（优先 hard 依赖、depth 1）；没有可靠数据就传空数组，不要编造。')
  lines.push('4. `customKnowledgePoints`：只在课标数据里确实找不到对应知识点（或课程数据服务不可用）时填写简短中文概念名（每个 1–80 字，最多 30 个）；不要同时把同一个知识点既写成课标 ID 又重复写成自定义。')
  lines.push('5. `rationale`：用 1–300 字说明为什么选这些知识点和先修知识点，语气让家长看得懂。')
  lines.push('6. 至少给出一个课标知识点或一个自定义知识点。所有字段去重，保持稳定顺序。')
  lines.push('')
  lines.push('## 待判断错题')
  lines.push(`- 短 ID：${mistake.shortId}；科目：${mistake.subject || '未指定'}；年级/学期：${mistake.gradeTerm || '未指定'}`)
  lines.push(`- 题干：\n${mistake.stem}`)
  if (mistake.wrongAnswer) lines.push(`- 孩子当时的错误作答：${mistake.wrongAnswer}`)
  if (mistake.answer) lines.push(`- 参考答案（仅供判断知识点，注意可能有笔误）：${mistake.answer}`)
  if (mistake.topicTags.length > 0) lines.push(`- 现有筛选标签：${mistake.topicTags.join('、')}`)
  if ((mistake.canonicalTopicIds ?? []).length > 0) lines.push(`- 现有课标知识点 ID（可沿用、可纠正）：${(mistake.canonicalTopicIds ?? []).join('、')}`)
  if ((mistake.customKnowledgePoints ?? []).length > 0) lines.push(`- 现有自定义知识点：${(mistake.customKnowledgePoints ?? []).join('、')}`)
  if ((mistake.prerequisiteIds ?? []).length > 0) lines.push(`- 现有先修知识点 ID（可沿用、可纠正）：${(mistake.prerequisiteIds ?? []).join('、')}`)
  lines.push('')
  lines.push(`## 结果文件 ${STRUCTURED_RESULT_FILE}（必须严格符合）`)
  lines.push('只允许以下顶层字段，不要写注释、代码块围栏或多余说明（示例仅示意字段格式与粒度，数量和 ID 不可照抄）：')
  lines.push('```json')
  lines.push(JSON.stringify({
    summary: `已为 ${mistake.shortId} 更新 2 个知识点与 1 个先修知识点`,
    canonicalTopicIds: ['@author/project:sample-topic'],
    customKnowledgePoints: [],
    prerequisiteIds: ['@author/project:sample-prerequisite'],
    rationale: '本题主要考查……，其中……是直接前置知识。',
  }, null, 2))
  lines.push('```')
  lines.push('- `summary`：1–120 字；`rationale`：1–300 字。')
  lines.push('- `canonicalTopicIds` 0–8 个、`prerequisiteIds` 0–5 个：每个都必须是规范 ID 且来自本次工具返回或原错题已有 ID；示例中的 ID 只是格式示意，不能照抄。')
  lines.push('- `customKnowledgePoints` 0–30 个字符串，每个 1–80 字。')
  lines.push('')
  lines.push('## 写入前自检')
  lines.push('- [ ] 每个课标 ID 都原样来自本次工具返回或原错题已有 ID，没有编造或照抄示例。')
  lines.push('- [ ] 没有把同一个知识点同时写进 canonicalTopicIds 与 customKnowledgePoints，列表内无重复。')
  lines.push('- [ ] 至少有一个课标知识点或自定义知识点；各字段数量与字数都在上方范围内，JSON 合法且字段无多余。')
  lines.push('- [ ] rationale 用家长能看懂的话说明判断依据；课标数据不足处如实说明。')
  lines.push('- 若系统随后返回校验错误，请修正并重写 result.json。')
  if (env.progressToolName) {
    lines.push('')
    lines.push('## 关键节点上报')
    lines.push(`在关键里程碑调用 \`${env.progressToolName}\` 工具上报节点，stage 只能是 prepare / search / judge / deliver，整个任务 2–4 条即可。`)
  }
  lines.push('')
  lines.push('现在开始执行。完成后确保 result.json 已写入。')
  return lines.join('\n')
}

function prepare(rawInput: unknown, deps: AiPrepareDeps, env: AiPrepareEnv): AiPreparedRun {
  const { mistakeId, mistake } = parseMistakeIdInput(rawInput, deps)
  const summary = summarizeStem(mistake.stem)
  const promptSummary = `为「${summary}」判断知识点与先修知识点`
  const context: Record<string, unknown> = {
    feature: env.featureId,
    runId: env.runId,
    promptVersion: TOPICS_PROMPT_VERSION,
    createdAt: isoNow(),
    mistake: contextMistake(mistake),
    constraints: {
      resultFile: STRUCTURED_RESULT_FILE,
      artifactsAllowed: false,
      requiredFields: ['summary', 'canonicalTopicIds', 'customKnowledgePoints', 'prerequisiteIds', 'rationale'],
      canonicalIdsPolicy: 'only IDs returned by curriculum tools or already linked to the mistake',
    },
  }
  const prompt = buildPrompt({ env, mistake })
  return {
    input: { mistakeId, shortId: mistake.shortId, prompt: promptSummary },
    title: `知识点判断 · ${summary}`,
    promptVersion: TOPICS_PROMPT_VERSION,
    prompt,
    context,
    initialYields: [
      { stage: 'prepare', title: '已整理题目与现有知识点', detail: `错题 ${mistake.shortId} · 待核对课标知识点`, status: 'done' },
    ],
  }
}

function readStringIdList(
  value: unknown,
  label: string,
  max: number,
  allowed: Set<string>,
): { ok: true; ids: string[] } | { ok: false; message: string } {
  if (!Array.isArray(value)) return { ok: false, message: `${label} 必须是字符串数组。` }
  if (value.length > max) return { ok: false, message: `${label} 最多 ${max} 个。` }
  const ids: string[] = []
  for (const [index, entry] of value.entries()) {
    if (typeof entry !== 'string' || !entry.trim()) return { ok: false, message: `${label}[${index}] 必须是非空字符串。` }
    const id = entry.trim()
    if (!isCanonicalId(id)) {
      return { ok: false, message: `${label}[${index}] 不是规范课标 ID（格式 @<author>/<project>:<raw_id>）。` }
    }
    if (!allowed.has(id)) {
      return { ok: false, message: `${label}[${index}] "${id}" 不是本次运行课标工具返回的知识点，也不是原错题已有 ID；请先检索课标并原样使用返回的 id。` }
    }
    if (!ids.includes(id)) ids.push(id)
  }
  return { ok: true, ids }
}

function readCustomPoints(value: unknown): { ok: true; points: string[] } | { ok: false; message: string } {
  if (!Array.isArray(value)) return { ok: false, message: 'customKnowledgePoints 必须是字符串数组。' }
  if (value.length > 30) return { ok: false, message: 'customKnowledgePoints 最多 30 个。' }
  const points: string[] = []
  for (const [index, entry] of value.entries()) {
    if (typeof entry !== 'string') return { ok: false, message: `customKnowledgePoints[${index}] 必须是字符串。` }
    const text = entry.trim()
    if (!text || text.length > 80) return { ok: false, message: `customKnowledgePoints[${index}] 必须为 1–80 字的非空字符串。` }
    if (!points.includes(text)) points.push(text)
  }
  return { ok: true, points }
}

/**
 * Validate `result.json` for a knowledge-point judgement run. No file artifacts are allowed.
 * @param runDir - absolute run directory.
 * @returns validated judgement data or a precise failure message.
 */
export function validateTopicsResult(runDir: string): AiResultValidation {
  const file = readStructuredResult(runDir)
  if (!file.ok) return file
  const { parsed } = file
  const unknownKey = rejectUnknownResultKeys(parsed, RESULT_KEYS)
  if (unknownKey) return { ok: false, message: unknownKey }
  const summary = readTrimmedText(parsed.summary, 'summary', 1, 120)
  if (!summary.ok) return summary
  const allowed = readAllowedCanonicalIds(runDir)
  const canonical = readStringIdList(parsed.canonicalTopicIds, 'canonicalTopicIds', 8, allowed)
  if (!canonical.ok) return canonical
  const prerequisites = readStringIdList(parsed.prerequisiteIds, 'prerequisiteIds', 5, allowed)
  if (!prerequisites.ok) return prerequisites
  const custom = readCustomPoints(parsed.customKnowledgePoints)
  if (!custom.ok) return custom
  const rationale = readTrimmedText(parsed.rationale, 'rationale', 1, 300)
  if (!rationale.ok) return rationale
  if (canonical.ids.length === 0 && custom.points.length === 0) {
    return { ok: false, message: '至少需要给出一个课标知识点（canonicalTopicIds）或一个自定义知识点（customKnowledgePoints）。' }
  }
  return {
    ok: true,
    summary: summary.text,
    artifacts: [],
    checks: null,
    data: {
      topicJudgement: {
        canonicalTopicIds: canonical.ids,
        customKnowledgePoints: custom.points,
        prerequisiteIds: prerequisites.ids,
        rationale: rationale.text,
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
    `1. 重新写 \`${join(runDir, STRUCTURED_RESULT_FILE)}\`，顶层只允许 summary、canonicalTopicIds、customKnowledgePoints、prerequisiteIds、rationale；`,
    '2. canonicalTopicIds 与 prerequisiteIds 只能原样使用本次课标工具返回的 id 或原错题已有 ID，找不到时留空并改用 customKnowledgePoints；',
    '3. 至少给出一个课标知识点或自定义知识点；',
    '4. 写完后自行核对 JSON 合法、字段无多余。只需要修正并重写 result.json，不要输出多余说明。',
  ].join('\n')
}

function describeToolActivity(toolName: string, phase: 'start' | 'done' | 'error', detail?: string): AiProgressEvent | null {
  if (phase === 'start') return null
  const failed = phase === 'error'
  if (toolName === 'kidpilot_search_curriculum') {
    return { stage: 'search', title: '检索课标知识点', detail: detail ?? null, status: failed ? 'warning' : 'done' }
  }
  if (toolName === 'kidpilot_get_curriculum_topic') {
    return { stage: 'search', title: '核对知识点详情', detail: detail ?? null, status: failed ? 'warning' : 'done' }
  }
  if (toolName === 'kidpilot_get_curriculum_prerequisites') {
    return { stage: 'judge', title: '核对先修知识点', detail: detail ?? null, status: failed ? 'warning' : 'done' }
  }
  return null
}

function applyResult(ctx: AiApplyResultContext): AiApplyResultOutcome {
  const mistakeId = typeof ctx.input.mistakeId === 'string' ? ctx.input.mistakeId : ''
  if (!mistakeId) throw kidpilotError(KIDPILOT_INVALID_INPUT, '运行记录缺少 mistakeId，无法保存知识点。')
  const judgement = ctx.result.topicJudgement
  if (!isRecord(judgement)) throw kidpilotError(KIDPILOT_INVALID_INPUT, '运行结果缺少 topicJudgement，无法保存知识点。')
  const canonicalTopicIds = Array.isArray(judgement.canonicalTopicIds) ? judgement.canonicalTopicIds.map(String) : []
  const customKnowledgePoints = Array.isArray(judgement.customKnowledgePoints) ? judgement.customKnowledgePoints.map(String) : []
  const prerequisiteIds = Array.isArray(judgement.prerequisiteIds) ? judgement.prerequisiteIds.map(String) : []
  const item = ctx.deps.store.getMistake(mistakeId)
  if (!item) throw kidpilotError(KIDPILOT_MISTAKE_NOT_FOUND, '原错题可能已被删除，知识点没有保存成功。')
  if (
    sameStringList(item.canonicalTopicIds, canonicalTopicIds)
    && sameStringList(item.customKnowledgePoints, customKnowledgePoints)
    && sameStringList(item.prerequisiteIds, prerequisiteIds)
  ) {
    return {}
  }
  const updated = ctx.deps.store.updateMistake(mistakeId, {
    canonicalTopicIds,
    customKnowledgePoints,
    prerequisiteIds,
    updatedAt: isoNow(),
  })
  if (!updated) throw kidpilotError(KIDPILOT_MISTAKE_NOT_FOUND, '原错题可能已被删除，知识点没有保存成功。')
  return {}
}

/** Descriptor of the knowledge-point / prerequisite judgement AI feature. */
export const topicsFeature: AiFeatureDefinition = {
  id: TOPICS_FEATURE,
  title: '知识点判断',
  workspaceTitle: 'KP · 知识点判断',
  skillName: null,
  stages: [...TOPICS_STAGES],
  prepare,
  validateResult: validateTopicsResult,
  buildRepairMessage,
  describeToolActivity,
  applyResult,
  successYield: { title: '知识点已更新', detail: '已写回直接关联知识点、先修知识点与自定义知识点' },
}
