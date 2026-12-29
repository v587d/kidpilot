/** AI feature: explain a knowledge point's prerequisites in child-friendly Markdown. @module */
import { join } from 'node:path'
import { isCanonicalId } from '../canonical.js'
import { requireMistake } from '../domain.js'
import { KIDPILOT_INVALID_INPUT, kidpilotError } from '../errors.js'
import type { MistakeItemRecord } from '../types.js'
import type {
  AiFeatureDefinition,
  AiPreparedRun,
  AiPrepareDeps,
  AiPrepareEnv,
} from './feature.js'
import { readAllowedCanonicalIds } from './curriculum-ids.js'
import { contextMistake, isoNow } from './mistake-context.js'
import {
  isRecord,
  readStructuredResult,
  readTrimmedText,
  rejectUnknownResultKeys,
  STRUCTURED_RESULT_FILE,
} from './structured-result.js'
import type { AiProgressEvent, AiResultValidation } from './types.js'
import { summarizeStem } from './variant.js'

/** Feature id of knowledge-point / prerequisite explanation. */
export const TOPIC_EXPLAIN_FEATURE = 'topic-explain' as const
/** Version tag of the prerequisite explanation prompt and result contract. */
export const TOPIC_EXPLAIN_PROMPT_VERSION = 'topic-explain/2026-12-26.1'

/** Fixed checklist stages shown in the run panel. */
export const TOPIC_EXPLAIN_STAGES = [
  { key: 'prepare', label: '整理知识点' },
  { key: 'research', label: '查阅课标与先修' },
  { key: 'explain', label: '撰写先修讲解' },
  { key: 'deliver', label: '生成讲解' },
] as const

const RESULT_KEYS = ['summary', 'markdown', 'citedTopicIds', 'followUps'] as const

interface TopicExplainInput {
  mistakeId?: string
  shortId?: string
  topicName: string
  canonicalTopicIds: string[]
  prerequisiteIds: string[]
  subject: string | null
  gradeTerm: string | null
  mistake: MistakeItemRecord | null
}

function optionalIdList(value: unknown, label: string): string[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw kidpilotError(KIDPILOT_INVALID_INPUT, `${label} 必须是规范 ID 数组。`)
  if (value.length > 30) throw kidpilotError(KIDPILOT_INVALID_INPUT, `${label} 最多 30 个。`)
  const ids: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string' || !isCanonicalId(entry.trim())) {
      throw kidpilotError(KIDPILOT_INVALID_INPUT, `${label} 中包含不是规范课标 ID 的值。`)
    }
    const id = entry.trim()
    if (!ids.includes(id)) ids.push(id)
  }
  return ids
}

function optionalLabel(value: unknown, label: string, max = 60): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') throw kidpilotError(KIDPILOT_INVALID_INPUT, `${label} 必须是字符串。`)
  const text = value.trim()
  if (!text) return null
  if (text.length > max) throw kidpilotError(KIDPILOT_INVALID_INPUT, `${label} 不能超过 ${max} 个字符。`)
  return text
}

function parseInput(raw: unknown, deps: AiPrepareDeps): TopicExplainInput {
  if (!isRecord(raw)) throw kidpilotError(KIDPILOT_INVALID_INPUT, '请求内容必须是对象。')
  for (const key of Object.keys(raw)) {
    if (!['mistakeId', 'topic', 'canonicalTopicIds', 'prerequisiteIds', 'subject', 'gradeTerm'].includes(key)) {
      throw kidpilotError(KIDPILOT_INVALID_INPUT, `不支持的字段：${key}`)
    }
  }
  const topicFromInput = optionalLabel(raw.topic, 'topic', 80)
  const providedCanonical = optionalIdList(raw.canonicalTopicIds, 'canonicalTopicIds')
  const providedPrerequisites = optionalIdList(raw.prerequisiteIds, 'prerequisiteIds')
  if (raw.mistakeId !== undefined && raw.mistakeId !== null) {
    if (typeof raw.mistakeId !== 'string' || !raw.mistakeId.trim() || raw.mistakeId.length > 120) {
      throw kidpilotError(KIDPILOT_INVALID_INPUT, 'mistakeId 必须是非空的错题 ID。')
    }
    const mistake = requireMistake(deps.store, raw.mistakeId.trim())
    return {
      mistakeId: mistake.id,
      shortId: mistake.shortId,
      topicName: topicFromInput || mistake.topicTags[0] || summarizeStem(mistake.stem),
      canonicalTopicIds: providedCanonical.length > 0 ? providedCanonical : (mistake.canonicalTopicIds ?? []).filter(isCanonicalId),
      prerequisiteIds: providedPrerequisites.length > 0 ? providedPrerequisites : (mistake.prerequisiteIds ?? []).filter(isCanonicalId),
      subject: optionalLabel(raw.subject, 'subject') ?? (mistake.subject ?? null),
      gradeTerm: optionalLabel(raw.gradeTerm, 'gradeTerm') ?? (mistake.gradeTerm || null),
      mistake,
    }
  }
  if (!topicFromInput) {
    throw kidpilotError(KIDPILOT_INVALID_INPUT, '需要提供 mistakeId，或提供 topic（知识点名称）。')
  }
  return {
    topicName: topicFromInput,
    canonicalTopicIds: providedCanonical,
    prerequisiteIds: providedPrerequisites,
    subject: optionalLabel(raw.subject, 'subject'),
    gradeTerm: optionalLabel(raw.gradeTerm, 'gradeTerm'),
    mistake: null,
  }
}

function buildPrompt(options: { env: AiPrepareEnv; input: TopicExplainInput }): string {
  const { env, input } = options
  const lines: string[] = []
  lines.push('# 任务：为孩子讲解这个知识点最该先补稳的先修知识点')
  lines.push('')
  lines.push('你是 KidPilot 的「先修讲解老师」，正在 KidPilot 的 AI 工作区中独立完成本次任务。不要向用户提问，不要等待确认；讲解要准确、适合孩子年级，并且只把符合契约的结果写到指定文件。')
  lines.push('')
  lines.push('## 本次运行环境')
  lines.push(`- 工作区（当前工作目录）：${env.workspaceDir}`)
  lines.push(`- 本次运行目录：${env.runDir}`)
  lines.push(`- 结果文件（必须写入）：${join(env.runDir, STRUCTURED_RESULT_FILE)}`)
  lines.push('- 本次不生成任何文件产物，`artifacts/` 保持为空；只允许写运行目录下的 `result.json`，不要修改 KidPilot 数据。')
  lines.push('- 只使用本次知识点、错题与课标工具返回的数据；不要把无关个人隐私写进讲解或进度。')
  lines.push('')
  lines.push('## 讲解要求')
  lines.push('1. 先用 `kidpilot_search_curriculum` 查这个知识点（可用科目、年级筛选），再用 `kidpilot_get_curriculum_topic` 看详情与直接先修知识点；需要更多关系时用 `kidpilot_get_curriculum_prerequisites`（depth 1–2）。如果输入已给出规范 ID，优先用 `kidpilot_get_curriculum_topic` 核对这些 ID。')
  lines.push('2. `markdown`：用 300–1500 字左右的中文 Markdown 写成，适合孩子直接阅读。先说明「这个知识点在考什么」，再按「最该先补的先修知识点 → 它为什么是基础 → 一个生活化或最小数字例子 → 回到原知识点怎么用」展开；优先推荐 1–2 个最直接、最该先补稳的先修知识点，不要罗列整棵知识树。数学公式用 `$...$`，不要写代码块围栏。')
  lines.push('3. 只引用本次工具返回或输入中已有的课标知识点规范 ID，把用到的放进 `citedTopicIds`（0–8 个）；课程数据服务不可用时不要编造 ID，直接用自己的准确知识讲解并把 `citedTopicIds` 留空。')
  lines.push('4. `followUps`：0–3 条简短可执行建议或小问题（每条 1–80 字），例如先复习哪一步、试着做哪个小练习。')
  lines.push('5. 语气亲切、平等、不夸大；如果题目/知识点信息不足，在讲解里明确说明并给出可以怎么补，不要编造课标结论。')
  lines.push('')
  lines.push('## 本次讲解对象')
  lines.push(`- 知识点：${input.topicName}`)
  lines.push(`- 科目：${input.subject || '未指定'}；年级/学期：${input.gradeTerm || '未指定'}`)
  if (input.shortId) lines.push(`- 来源错题短 ID：${input.shortId}`)
  if (input.canonicalTopicIds.length > 0) lines.push(`- 已有直接关联课标知识点 ID：${input.canonicalTopicIds.join('、')}`)
  if (input.prerequisiteIds.length > 0) lines.push(`- 已有先修知识点 ID：${input.prerequisiteIds.join('、')}`)
  if (input.mistake) {
    lines.push('')
    lines.push('## 来源错题（帮助你把讲解落在孩子卡住的地方）')
    lines.push(`- 题干：\n${input.mistake.stem}`)
    if (input.mistake.wrongAnswer) lines.push(`- 孩子当时的错误作答：${input.mistake.wrongAnswer}`)
    if (input.mistake.topicTags.length > 0) lines.push(`- 现有筛选标签：${input.mistake.topicTags.join('、')}`)
  }
  lines.push('')
  lines.push(`## 结果文件 ${STRUCTURED_RESULT_FILE}（必须严格符合）`)
  lines.push('只允许以下顶层字段，不要写注释、代码块围栏或多余说明（示例仅示意字段格式，ID 不可照抄）：')
  lines.push('```json')
  lines.push(JSON.stringify({
    summary: `已生成「${input.topicName}」的先修知识点讲解`,
    markdown: '## 这个知识点在考什么\n……\n\n## 先补哪一节\n……\n\n## 一个小例子\n……',
    citedTopicIds: ['@author/project:sample-topic'],
    followUps: ['先复习……', '试着用最小例子算一遍'],
  }, null, 2))
  lines.push('```')
  lines.push('- `summary`：1–120 字；`markdown`：1–4000 字；`citedTopicIds`：0–8 个规范课标 ID，必须来自本次工具返回或输入已有 ID（示例只是格式示意，不能照抄）；`followUps`：0–3 个字符串，每个 1–80 字。')
  lines.push('')
  lines.push('## 写入前自检')
  lines.push('- [ ] citedTopicIds 全部来自本次工具返回或输入已有 ID，没有编造或照抄示例；没有可靠依据时留空。')
  lines.push('- [ ] markdown 适合孩子阅读，先修知识点聚焦 1–2 个，公式用 `$...$` 且没有代码块围栏。')
  lines.push('- [ ] summary 1–120 字、markdown 1–4000 字、followUps 最多 3 条且每条 1–80 字；JSON 合法且字段无多余。')
  lines.push('- [ ] 信息不足或课标数据缺失时明确说明，不编造课标结论。')
  lines.push('- 若系统随后返回校验错误，请修正并重写 result.json。')
  if (env.progressToolName) {
    lines.push('')
    lines.push('## 关键节点上报')
    lines.push(`在关键里程碑调用 \`${env.progressToolName}\` 工具上报节点，stage 只能是 prepare / research / explain / deliver，整个任务 2–4 条即可。`)
  }
  lines.push('')
  lines.push('现在开始执行。完成后确保 result.json 已写入。')
  return lines.join('\n')
}

function prepare(rawInput: unknown, deps: AiPrepareDeps, env: AiPrepareEnv): AiPreparedRun {
  const input = parseInput(rawInput, deps)
  const shortTitle = input.mistake ? input.shortId ?? summarizeStem(input.mistake.stem) : input.topicName
  const topicLabel = input.topicName.length > 40 ? `${input.topicName.slice(0, 39)}…` : input.topicName
  const promptSummary = input.mistake
    ? `为错题 ${input.shortId} 讲解先修知识点`
    : `讲解「${topicLabel}」的先修知识点`
  const context: Record<string, unknown> = {
    feature: env.featureId,
    runId: env.runId,
    promptVersion: TOPIC_EXPLAIN_PROMPT_VERSION,
    createdAt: isoNow(),
    topic: {
      name: input.topicName,
      canonicalTopicIds: input.canonicalTopicIds,
      prerequisiteIds: input.prerequisiteIds,
      subject: input.subject,
      gradeTerm: input.gradeTerm,
    },
    ...(input.mistake ? { mistake: contextMistake(input.mistake) } : {}),
    constraints: {
      resultFile: STRUCTURED_RESULT_FILE,
      artifactsAllowed: false,
      requiredFields: ['summary', 'markdown', 'citedTopicIds', 'followUps'],
      canonicalIdsPolicy: 'citedTopicIds only from curriculum tools or provided IDs',
    },
  }
  const prompt = buildPrompt({ env, input })
  return {
    input: {
      ...(input.mistakeId ? { mistakeId: input.mistakeId, shortId: input.shortId } : {}),
      topic: input.topicName,
      prompt: promptSummary,
    },
    title: `先修讲解 · ${topicLabel || shortTitle}`,
    promptVersion: TOPIC_EXPLAIN_PROMPT_VERSION,
    prompt,
    context,
    initialYields: [
      { stage: 'prepare', title: '已整理知识点与来源错题', detail: `待查阅「${topicLabel}」的课标与先修知识点`, status: 'done' },
    ],
  }
}

/**
 * Validate `result.json` for a prerequisite explanation run. No file artifacts are allowed.
 * @param runDir - absolute run directory.
 * @returns validated explanation data or a precise failure message.
 */
export function validateTopicExplainResult(runDir: string): AiResultValidation {
  const file = readStructuredResult(runDir)
  if (!file.ok) return file
  const { parsed } = file
  const unknownKey = rejectUnknownResultKeys(parsed, RESULT_KEYS)
  if (unknownKey) return { ok: false, message: unknownKey }
  const summary = readTrimmedText(parsed.summary, 'summary', 1, 120)
  if (!summary.ok) return summary
  const markdown = readTrimmedText(parsed.markdown, 'markdown', 1, 4000)
  if (!markdown.ok) return markdown
  if (parsed.citedTopicIds !== undefined && !Array.isArray(parsed.citedTopicIds)) {
    return { ok: false, message: 'citedTopicIds 必须是字符串数组。' }
  }
  const rawCited = Array.isArray(parsed.citedTopicIds) ? parsed.citedTopicIds : []
  if (rawCited.length > 8) return { ok: false, message: 'citedTopicIds 最多 8 个。' }
  const allowed = readAllowedCanonicalIds(runDir)
  const citedTopicIds: string[] = []
  for (const [index, entry] of rawCited.entries()) {
    if (typeof entry !== 'string' || !entry.trim()) return { ok: false, message: `citedTopicIds[${index}] 必须是非空字符串。` }
    const id = entry.trim()
    if (!isCanonicalId(id)) return { ok: false, message: `citedTopicIds[${index}] 不是规范课标 ID（格式 @<author>/<project>:<raw_id>）。` }
    if (!allowed.has(id)) {
      return { ok: false, message: `citedTopicIds[${index}] "${id}" 不是本次运行课标工具返回的知识点，也不是输入已有 ID；请先检索课标并原样使用返回的 id。` }
    }
    if (!citedTopicIds.includes(id)) citedTopicIds.push(id)
  }
  if (parsed.followUps !== undefined && !Array.isArray(parsed.followUps)) {
    return { ok: false, message: 'followUps 必须是字符串数组。' }
  }
  const rawFollowUps = Array.isArray(parsed.followUps) ? parsed.followUps : []
  if (rawFollowUps.length > 3) return { ok: false, message: 'followUps 最多 3 条。' }
  const followUps: string[] = []
  for (const [index, entry] of rawFollowUps.entries()) {
    if (typeof entry !== 'string') return { ok: false, message: `followUps[${index}] 必须是字符串。` }
    const text = entry.trim()
    if (!text || text.length > 80) return { ok: false, message: `followUps[${index}] 必须为 1–80 字的非空字符串。` }
    if (!followUps.includes(text)) followUps.push(text)
  }
  return {
    ok: true,
    summary: summary.text,
    artifacts: [],
    checks: null,
    data: {
      explanation: {
        markdown: markdown.text,
        citedTopicIds,
        followUps,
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
    `1. 重新写 \`${join(runDir, STRUCTURED_RESULT_FILE)}\`，顶层只允许 summary、markdown、citedTopicIds、followUps；`,
    '2. citedTopicIds 只能原样使用本次课标工具返回的 id 或输入已有 ID，找不到时留空；',
    '3. followUps 最多 3 条，每条 1–80 字；',
    '4. 写完后自行核对 JSON 合法、字段无多余。只需要修正并重写 result.json，不要输出多余说明。',
  ].join('\n')
}

function describeToolActivity(toolName: string, phase: 'start' | 'done' | 'error', detail?: string): AiProgressEvent | null {
  if (phase === 'start') return null
  const failed = phase === 'error'
  if (toolName === 'kidpilot_search_curriculum') {
    return { stage: 'research', title: '检索课标知识点', detail: detail ?? null, status: failed ? 'warning' : 'done' }
  }
  if (toolName === 'kidpilot_get_curriculum_topic') {
    return { stage: 'research', title: '查阅知识点详情', detail: detail ?? null, status: failed ? 'warning' : 'done' }
  }
  if (toolName === 'kidpilot_get_curriculum_prerequisites') {
    return { stage: 'research', title: '梳理先修关系', detail: detail ?? null, status: failed ? 'warning' : 'done' }
  }
  return null
}

/** Descriptor of the prerequisite explanation AI feature. */
export const topicExplainFeature: AiFeatureDefinition = {
  id: TOPIC_EXPLAIN_FEATURE,
  title: '先修讲解',
  workspaceTitle: 'KP · 先修讲解',
  skillName: null,
  stages: [...TOPIC_EXPLAIN_STAGES],
  prepare,
  validateResult: validateTopicExplainResult,
  buildRepairMessage,
  describeToolActivity,
  successYield: { title: '先修讲解已生成', detail: '可查看适合孩子阅读的先修知识点讲解' },
}
