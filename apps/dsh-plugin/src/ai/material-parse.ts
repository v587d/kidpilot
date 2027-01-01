/** AI feature: structure OCR/pasted review material into a parsed version (one-shot). @module */
import { join } from 'node:path'
import { KIDPILOT_INVALID_INPUT, kidpilotError } from '../errors.js'
import { validateMaterialParseData } from '../review-materials.js'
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
  rejectUnknownResultKeys,
  STRUCTURED_RESULT_FILE,
} from './structured-result.js'
import type { AiResultValidation } from './types.js'

/** Feature id of material parsing runs. */
export const MATERIAL_PARSE_FEATURE = 'material-parse' as const
/** Version tag of the material-parse prompt contract. */
export const MATERIAL_PARSE_PROMPT_VERSION = 'material-parse/2026-12-27.1'

/** Fixed checklist stages shown in the run panel. */
export const MATERIAL_PARSE_STAGES = [
  { key: 'prepare', label: '整理材料文本' },
  { key: 'extract', label: '提取题目与答案' },
  { key: 'map', label: '匹配知识点' },
  { key: 'deliver', label: '写入解析版本' },
] as const

const RESULT_KEYS = ['title', 'kind', 'summary', 'knowledgePoints', 'questions'] as const
const MAX_PROMPT_TEXT_CHARS = 60_000

function clipMaterialText(text: string): string {
  return text.length > MAX_PROMPT_TEXT_CHARS ? `${text.slice(0, MAX_PROMPT_TEXT_CHARS)}\n…（材料过长，已截断）` : text
}

function buildPrompt(options: {
  env: AiPrepareEnv
  title: string
  subject: string
  gradeTerm: string
  text: string
}): string {
  const { env, title, subject, gradeTerm, text } = options
  const lines: string[] = []
  lines.push('# 任务：把教辅材料整理成结构化题目与知识点')
  lines.push('')
  lines.push('你是 KidPilot 的「材料整理老师」，正在 KidPilot 的 AI 工作区中独立完成本次任务。不要向用户提问，不要等待确认；必须把符合契约的结果写到指定文件。')
  lines.push('')
  lines.push('## 本次运行环境')
  lines.push(`- 工作区（当前工作目录）：${env.workspaceDir}`)
  lines.push(`- 本次运行目录：${env.runDir}`)
  lines.push(`- 结果文件（必须写入）：${join(env.runDir, STRUCTURED_RESULT_FILE)}`)
  lines.push('- 本次不生成任何文件产物，`artifacts/` 保持为空；只允许写运行目录下的 `result.json`。')
  lines.push('- 材料文本只用于本次解析；不要把材料原文复制到摘要之外的多余字段，也不要输出姓名、学校、电话等隐私信息。')
  lines.push('')
  lines.push('## 解析要求')
  lines.push('1. 只根据材料文本提取，不要编造材料里没有的题目、答案或解析；材料没有答案/解析时对应字段填 null。')
  lines.push('2. `kind` 只能是 supplement（教辅材料）、handout（讲义/复习提纲）、exam（试卷）、worksheet（作业/专项练习）、notes（课本/笔记）、other（其他）。不区分来源，不要写老师发布等来源信息。')
  lines.push('3. `questions` 每题：stem（题干）、choices（如有，[{key,text}]）、answer、solution、accept（可接受答案数组，可选）、type（可选）、knowledgePoints（[{name, canonicalId?}]）、required（仅当材料明确标注必做时为 true，否则 false）。题面尽量保留公式（LaTeX 用 $...$）。最多 200 题。')
  lines.push('4. `knowledgePoints` 是整份材料涉及的知识点（[{name, canonicalId?}]，最多 30 个）。只有确定匹配课程知识点时才填 canonical ID，格式如 `@author/project:raw_id`；不确定就只写 name，不要猜 ID。')
  lines.push('5. `summary`：不超过 500 字的中文摘要，说明这份材料练什么；不含学生隐私。')
  lines.push('')
  lines.push('## 材料信息')
  lines.push(`- 标题：${title}`)
  lines.push(`- 学科：${subject || '未指定'}；年级学期：${gradeTerm || '未指定'}`)
  lines.push('')
  lines.push('## 材料文本')
  lines.push('```text')
  lines.push(clipMaterialText(text))
  lines.push('```')
  lines.push('')
  lines.push(`## 结果文件 ${STRUCTURED_RESULT_FILE}（必须严格符合）`)
  lines.push('只允许以下顶层字段：title、kind、summary、knowledgePoints、questions。不要写注释、代码块围栏或多余说明：')
  lines.push('```json')
  lines.push(JSON.stringify({
    title: '分数专项练习',
    kind: 'supplement',
    summary: '练习同分母分数加减法与简单应用题。',
    knowledgePoints: [{ name: '同分母分数加减法' }],
    questions: [
      {
        id: 'q_1',
        stem: '计算：$\\frac{2}{7}+\\frac{3}{7}=$',
        answer: '$\\frac{5}{7}$',
        solution: '分母不变，分子相加：$2+3=5$，得 $\\frac{5}{7}$。',
        knowledgePoints: [{ name: '同分母分数加减法' }],
        required: true,
      },
    ],
  }, null, 2))
  lines.push('```')
  lines.push('')
  lines.push('## 写入前自检')
  lines.push('- [ ] 只提取材料中真实存在的题目；没有答案/解析时填 null，没有编造。')
  lines.push('- [ ] kind 在允许值内；knowledgePoints 的 canonicalId 格式合法且不猜测；隐私信息未写入。')
  lines.push('- [ ] JSON 合法、字段无多余；若系统随后返回校验错误，请按提示修正并重写 result.json。')
  if (env.progressToolName) {
    lines.push('')
    lines.push('## 关键节点上报')
    lines.push(`在关键里程碑调用 \`${env.progressToolName}\` 工具上报节点，stage 只能是 prepare / extract / map / deliver，整个任务 2–4 条即可。`)
  }
  lines.push('')
  lines.push('现在开始执行。完成后确保 result.json 已写入。')
  return lines.join('\n')
}

function prepare(rawInput: unknown, deps: AiPrepareDeps, env: AiPrepareEnv): AiPreparedRun {
  if (!isRecord(rawInput) || typeof rawInput.materialId !== 'string' || !rawInput.materialId.trim()) {
    throw kidpilotError(KIDPILOT_INVALID_INPUT, 'materialId is required.')
  }
  const material = deps.store.getReviewMaterial(rawInput.materialId.trim())
  if (!material) throw kidpilotError(KIDPILOT_INVALID_INPUT, `Material "${rawInput.materialId}" was not found.`)
  const inputText = typeof rawInput.text === 'string' ? rawInput.text.trim() : ''
  const text = inputText || material.parsed?.text || material.text
  if (!text.trim()) {
    throw kidpilotError(KIDPILOT_INVALID_INPUT, '材料还没有可解析的文本：请先 OCR 或手动粘贴文本。')
  }
  const now = new Date().toISOString()
  const context: Record<string, unknown> = {
    feature: env.featureId,
    runId: env.runId,
    promptVersion: MATERIAL_PARSE_PROMPT_VERSION,
    createdAt: now,
    materialId: material.id,
    title: material.title,
    kind: material.kind,
    subject: material.subject,
    gradeTerm: material.gradeTerm,
    text,
    constraints: {
      resultFile: STRUCTURED_RESULT_FILE,
      artifactsAllowed: false,
      requiredFields: ['title', 'kind', 'summary', 'knowledgePoints', 'questions'],
    },
  }
  const prompt = buildPrompt({ env, title: material.title, subject: material.subject, gradeTerm: material.gradeTerm, text })
  return {
    input: {
      materialId: material.id,
      text,
      subject: material.subject,
      gradeTerm: material.gradeTerm,
      prompt: `整理教辅材料「${material.title}」`,
    },
    title: `整理材料 · ${material.title}`,
    promptVersion: MATERIAL_PARSE_PROMPT_VERSION,
    prompt,
    context,
    initialYields: [
      { stage: 'prepare', title: '已整理材料文本', detail: `${material.title} · ${text.length} 字`, status: 'done' },
    ],
  }
}

/**
 * Validate `result.json` for a material-parse run.
 * @param runDir - absolute run directory.
 * @returns normalized material data or a precise failure message.
 */
export function validateMaterialParseResult(runDir: string): AiResultValidation {
  const file = readStructuredResult(runDir)
  if (!file.ok) return file
  const parsed = file.parsed
  const unknownKey = rejectUnknownResultKeys(parsed, RESULT_KEYS)
  if (unknownKey) return { ok: false, message: unknownKey }
  const checked = validateMaterialParseData(parsed)
  if (!checked.ok) return { ok: false, message: checked.message }
  const data = checked.data
  return {
    ok: true,
    summary: `已整理「${data.title}」：${data.questions.length} 道题`,
    artifacts: [],
    checks: null,
    data: { materialParse: data },
  }
}

function buildRepairMessage(message: string, runDir: string): string {
  return [
    '上一次结果没有通过 KidPilot 的结果校验：',
    message,
    '',
    '请修正后重试：',
    `1. 重新写 \`${join(runDir, STRUCTURED_RESULT_FILE)}\`，顶层只允许 title、kind、summary、knowledgePoints、questions；`,
    '2. kind 只能是 supplement、handout、exam、worksheet、notes、other；每道题必须有非空 stem 与 knowledgePoints；canonicalId 只在确定匹配时填写合法格式；',
    '3. 只提取材料中真实存在的题目，不编造答案；写完后自行核对 JSON 合法、字段无多余。只需要修正并重写 result.json。',
  ].join('\n')
}

function applyResult(ctx: AiApplyResultContext): AiApplyResultOutcome {
  const materialId = typeof ctx.input.materialId === 'string' ? ctx.input.materialId : ''
  if (!materialId) throw kidpilotError(KIDPILOT_INVALID_INPUT, '运行记录缺少 materialId，无法保存解析结果。')
  const material = ctx.deps.store.getReviewMaterial(materialId)
  if (!material) return { warning: '材料可能已被删除，本次解析结果没有写回。' }
  if (material.parsed?.parseRunId === ctx.runId && material.parsed.status === 'parsed') return {}
  if (material.parsed?.parseRunId !== ctx.runId) {
    // A newer parse request (or manual edit) now owns this material; never let
    // a slower older run overwrite newer structured results.
    return { warning: '材料已开始新的解析或已被手动修改，本次旧解析结果已丢弃。' }
  }
  const parsed = ctx.result.materialParse
  if (!isRecord(parsed)) throw kidpilotError(KIDPILOT_INVALID_INPUT, '运行结果缺少 materialParse，无法保存解析结果。')
  const checked = validateMaterialParseData(parsed)
  if (!checked.ok) throw kidpilotError(KIDPILOT_INVALID_INPUT, checked.message)
  const data = checked.data
  const text = typeof ctx.input.text === 'string' ? ctx.input.text : material.parsed?.text || material.text
  const version = (material.parsed?.version ?? 0) + 1
  const now = new Date().toISOString()
  const updated = ctx.deps.store.saveReviewMaterial({
    ...material,
    title: material.title.trim() || data.title,
    parsed: {
      version,
      text,
      title: data.title,
      kind: data.kind,
      summary: data.summary,
      knowledgePoints: data.knowledgePoints,
      questions: data.questions,
      parseRunId: ctx.runId,
      status: 'parsed',
      parsedAt: now,
      error: null,
    },
    updatedAt: now,
  })
  if (!updated) throw kidpilotError(KIDPILOT_INVALID_INPUT, '材料解析结果没有保存成功。')
  return {}
}

/** Descriptor of the material-parse AI feature. */
export const materialParseFeature: AiFeatureDefinition = {
  id: MATERIAL_PARSE_FEATURE,
  title: '整理教辅材料',
  workspaceTitle: 'KP · 教辅材料解析',
  skillName: null,
  stages: [...MATERIAL_PARSE_STAGES],
  prepare,
  validateResult: validateMaterialParseResult,
  buildRepairMessage,
  applyResult,
  successYield: { title: '材料解析完成', detail: '已提取题目、知识点并生成新的解析版本' },
}
