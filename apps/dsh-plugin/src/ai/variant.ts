/** AI feature: design one same-knowledge-point variant question for a mistake and cache it back. @module */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isCanonicalId } from '../canonical.js'
import { requireMistake } from '../domain.js'
import { bundledVariantSkillDir } from '../exam-skill.js'
import { KIDPILOT_INVALID_INPUT, KIDPILOT_MISTAKE_NOT_FOUND, kidpilotError } from '../errors.js'
import type { CachedVariant, DifficultyLevel, MistakeItemRecord, VariantKnowledgePoint } from '../types.js'
import { normalizeVariantKnowledgePoints, VARIANT_CURRICULUM_CANDIDATES_FILE } from '../variant-knowledge.js'
import type {
  AiApplyResultContext,
  AiApplyResultOutcome,
  AiFeatureDefinition,
  AiPreparedRun,
  AiPrepareDeps,
  AiPrepareEnv,
} from './feature.js'
import type { AiProgressEvent, AiResultValidation } from './types.js'

/** Feature id of the variant-generation workspace. */
export const VARIANT_FEATURE = 'variant' as const
/** Version tag of the variant prompt and result contract. */
export const VARIANT_PROMPT_VERSION = 'variant/2026-12-25.2'
/** Result manifest file written by the agent inside the run directory. */
export const VARIANT_RESULT_FILE = 'result.json'
/** Maximum accepted size of `result.json` (128 KiB). */
export const VARIANT_MAX_RESULT_BYTES = 128 * 1024
/** Maximum characters of a stem summary used in run titles and Hub rows. */
export const VARIANT_STEM_SUMMARY_CHARS = 18

/** Fixed checklist stages shown in the run panel. */
export const VARIANT_STAGES = [
  { key: 'prepare', label: '准备题目' },
  { key: 'analyze', label: '分析知识点与难度' },
  { key: 'compose', label: '设计变式题' },
  { key: 'verify', label: '核对答案与难度' },
  { key: 'deliver', label: '生成变式题' },
] as const

const ALLOWED_CHECKS = ['sameKnowledgePoint', 'answerVerified', 'notCopied', 'withinGradeScope'] as const
const DIFFICULTY_LABELS: Record<number, string> = {
  1: '1 星（最基础，直接套用定义或公式）',
  2: '2 星（基础巩固，一步或两步计算）',
  3: '3 星（常规练习，需要两到三步推理）',
  4: '4 星（提高，需要综合运用或分类讨论）',
  5: '5 星（挑战，多步推理或含易错陷阱）',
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

function clampDifficulty(value: unknown, fallback: DifficultyLevel = 3): DifficultyLevel {
  const num = typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback
  return Math.max(1, Math.min(5, num)) as DifficultyLevel
}

/**
 * Build a short plain-text summary of a stem for run titles and Hub rows.
 * Strips common Markdown/LaTeX markers and collapses whitespace.
 * @param stem - raw question stem.
 * @returns summary of at most `VARIANT_STEM_SUMMARY_CHARS` characters.
 */
export function summarizeStem(stem: string): string {
  const plain = String(stem || '')
    .replace(/\$\$?([^$]*)\$\$?/g, (_match, inner: string) => inner.replace(/\\[a-zA-Z]+/g, '').replace(/[{}]/g, ''))
    .replace(/[#*_`>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (!plain) return '这道错题'
  return plain.length > VARIANT_STEM_SUMMARY_CHARS ? plain.slice(0, VARIANT_STEM_SUMMARY_CHARS) : plain
}

/** Parsed, validated input of one variant run. */
interface VariantInput {
  mistakeId: string
  difficulty: DifficultyLevel
}

function parseInput(raw: unknown, deps: AiPrepareDeps): { input: VariantInput; mistake: MistakeItemRecord } {
  if (!isRecord(raw)) badInput('请求内容必须是对象。')
  for (const key of Object.keys(raw)) {
    if (!['mistakeId', 'difficulty'].includes(key)) badInput(`不支持的字段：${key}`)
  }
  if (typeof raw.mistakeId !== 'string' || raw.mistakeId.trim().length === 0 || raw.mistakeId.length > 120) {
    badInput('mistakeId 必须是非空的错题 ID。')
  }
  const mistake = requireMistake(deps.store, raw.mistakeId.trim())
  let difficulty: DifficultyLevel
  if (raw.difficulty === undefined || raw.difficulty === null) {
    difficulty = clampDifficulty(mistake.difficulty, 3)
  } else {
    if (typeof raw.difficulty !== 'number' || !Number.isInteger(raw.difficulty) || raw.difficulty < 1 || raw.difficulty > 5) {
      badInput('difficulty 必须是 1–5 的整数。')
    }
    difficulty = raw.difficulty as DifficultyLevel
  }
  return { input: { mistakeId: mistake.id, difficulty }, mistake }
}

function contextMistake(item: MistakeItemRecord): Record<string, unknown> {
  return {
    id: item.id,
    shortId: item.shortId,
    stem: item.stem,
    answer: item.answer,
    solution: item.solution,
    wrongAnswer: item.wrongAnswer,
    mistakeTypes: item.mistakeTypes ?? (item.mistakeType ? [item.mistakeType] : []),
    subject: item.subject ?? null,
    gradeTerm: item.gradeTerm,
    difficulty: item.difficulty,
    paperTier: item.paperTier,
    topicTags: item.topicTags,
    canonicalTopicIds: (item.canonicalTopicIds ?? []).filter(isCanonicalId),
    customKnowledgePoints: item.customKnowledgePoints ?? [],
    prerequisiteIds: (item.prerequisiteIds ?? []).filter(isCanonicalId),
  }
}

function buildPrompt(options: {
  env: AiPrepareEnv
  mistake: MistakeItemRecord
  difficulty: DifficultyLevel
  context: Record<string, unknown>
  skillName: string
  skillDir: string
}): string {
  const { env, mistake, difficulty, context, skillName, skillDir } = options
  const summary = summarizeStem(mistake.stem)
  const recent = Array.isArray(context.recentPractices) ? context.recentPractices as Array<Record<string, unknown>> : []
  const lines: string[] = []
  lines.push('# 任务：为这道错题设计 1 道举一反三变式题')
  lines.push('')
  lines.push('你是 KidPilot 的「变式出题老师」，正在 KidPilot 的 AI 工作区中独立完成本次任务。请完整、自主地做完：不要向用户提问，不要等待确认，不要只给出讲解——必须把符合契约的结果写到指定文件。')
  lines.push('')
  lines.push('## 本次运行环境')
  lines.push(`- 工作区（DSH 工作区 / 当前工作目录）：${env.workspaceDir}`)
  lines.push(`- 本次运行目录：${env.runDir}`)
  lines.push(`- 结构化上下文（与下方题目信息一致，可读取）：${join(env.runDir, 'context.json')}`)
  lines.push(`- 结果文件（必须写入）：${join(env.runDir, VARIANT_RESULT_FILE)}`)
  lines.push('- 本次不需要生成任何文件产物、图片或 Word 文档；`artifacts/` 目录保持为空。不要写、改、删本次运行目录以外的任何文件，不要修改 KidPilot 错题本数据，不要安装任何环境。')
  lines.push('')
  lines.push('## 出题要求')
  lines.push(`1. 技能 \`${skillName}\` 的完整说明（SKILL.md 正文）已随系统提示提供；技能目录：${skillDir}（可用 kidpilot_read_file 继续读取其中的 references/ 补充资料，技能目录只读）。请严格遵循该技能的出题原则与自检清单。`)
  lines.push(`2. 只为下面这一道错题生成 **1 道** 变式题：保持考查的核心知识点与当前错因不变，只更换数字、条件顺序或生活情境；不要照抄原题。`)
  lines.push(`3. 目标难度：${difficulty} 星 —— ${DIFFICULTY_LABELS[difficulty] ?? `${difficulty} 星`}。结果的 difficulty 必须等于 ${difficulty}。`)
  lines.push('4. 题干自洽、条件充分、答案唯一；不使用超纲方法（按上海五四制与题目年级/学期控制）；题干里不能出现答案或解题提示；低年级题干尽量短。')
  lines.push('5. 题干、答案、解析都可以使用 Markdown 与 $...$ / $$...$$ LaTeX（与 KidPilot 的 RichText 渲染一致）。解析必须分步骤写清关键检查点，并自行把答案回代验算；若原题没有参考答案，请自行推导并验算。')
  lines.push('6. 变式只基于文字：原题可能含图片或 `[图]` 占位，不要复制图片占位，确保变式题是纯文本可读题。')
  lines.push('7. 知识点优先对应 KidPilot 课标（MCP）中的知识点：出题前先调用 `kidpilot_search_curriculum`（可用 `query`=知识点关键词、`subject`=原题科目、`grade`=原题年级；没找到就换关键词或去掉筛选再试），从返回的 `items` 中挑选最匹配的课标知识点，把它的 `id` 原样填进 `canonicalId`、`name` 用返回的课标名称。只有检索不到合适知识点（或工具返回 `available=false`）时，才写成不带 `canonicalId` 的自定义知识点。严禁编造 `canonicalId`：它只能原样来自 `kidpilot_search_curriculum` 返回的 `id`，或 context.json 中原错题已有的 `canonicalTopicIds`。')
  lines.push('')
  lines.push(`## 原题（短 ID：${mistake.shortId}）`)
  lines.push(mistake.stem)
  lines.push('')
  lines.push(`- 年级/学期：${mistake.gradeTerm || '未指定'}；科目：${mistake.subject || '未指定'}；原题难度：${mistake.difficulty} 星`)
  if (mistake.topicTags.length > 0) lines.push(`- 知识点标签：${mistake.topicTags.join('、')}`)
  if ((mistake.canonicalTopicIds ?? []).length > 0) {
    lines.push(`- 原错题已关联课标知识点 ID（若变式仍考查同一知识点，可直接沿用对应 ID）：${(mistake.canonicalTopicIds ?? []).join('、')}`)
  }
  if ((mistake.customKnowledgePoints ?? []).length > 0) {
    lines.push(`- 原错题自定义知识点（课标中未匹配）：${(mistake.customKnowledgePoints ?? []).join('、')}`)
  }
  if (mistake.answer) lines.push(`- 原题参考答案（仅供核对知识点）：${mistake.answer}`)
  if (mistake.solution) lines.push(`- 原题解析（仅供了解方法，不要照搬）：${mistake.solution}`)
  if (mistake.wrongAnswer) lines.push(`- 学生当时的错误作答（帮助你把变式落在同一错因上，绝不能出现在变式题题干里）：${mistake.wrongAnswer}`)
  if (recent.length > 0) {
    lines.push('')
    lines.push('## 最近练习记录（避免出到刚做过的同款，并让难度贴合掌握情况）')
    recent.forEach((entry) => {
      const note = typeof entry.note === 'string' && entry.note ? `；${entry.note}` : ''
      lines.push(`- ${String(entry.ts ?? '')} · ${String(entry.source ?? '')} · ${String(entry.result ?? '')}${note}`)
    })
  }
  lines.push('')
  lines.push(`## 结果文件 ${VARIANT_RESULT_FILE}（必须严格符合）`)
  lines.push(`把结果写到 \`${join(env.runDir, VARIANT_RESULT_FILE)}\`。只允许以下字段，不要写注释、代码块围栏或多余说明：`)
  lines.push('```json')
  lines.push(JSON.stringify({
    summary: `已为「${summary}」生成 1 道 ${difficulty} 星变式题`,
    variant: {
      stem: '解方程：$\\frac{x+1}{2} - \\frac{x-2}{3} = 2$',
      answer: 'x = 5',
      solution: '方程两边同乘 6：3(x+1) - 2(x-2) = 12；去括号得 3x + 3 - 2x + 4 = 12；合并得 x + 7 = 12；所以 x = 5。',
      difficulty,
      knowledgePoints: [{ canonicalId: '@author/project:sample-topic', name: '一元一次方程去分母' }],
      rationale: '换了分母与常数项，仍考查去分母时每一项都乘最小公倍数。',
    },
    checks: { sameKnowledgePoint: true, answerVerified: true, notCopied: true, withinGradeScope: true },
  }, null, 2))
  lines.push('```')
  lines.push('- `summary`：1–120 字，一句话说明为哪道题生成了几星变式题。')
  lines.push('- `variant.stem`：4–2000 字符；`answer`：1–2000 字符；`solution`：1–4000 字符（必填，分步骤解析）。')
  lines.push(`- \`variant.difficulty\`：必须是 ${difficulty}（与本次请求一致）。`)
  lines.push('- `variant.knowledgePoints`：1–6 个知识点对象，每个对象只允许 `name`（必填，1–40 字）和 `canonicalId`（可选，课标规范 ID，格式 `@<author>/<project>:<raw_id>`）。优先填写带 `canonicalId` 的课标知识点，`canonicalId` 必须原样来自 `kidpilot_search_curriculum` 返回的 `id`（示例中的 `@author/project:sample-topic` 只是格式示意，不能照抄）；确实找不到合适知识点时只写 `{ "name": "自定义知识点名称" }`，不要写 `canonicalId`。')
  lines.push('- `variant.rationale`：可选，≤ 300 字，说明这道变式换了什么、仍考查什么。')
  lines.push('- `checks`：可选，只允许布尔值字段 sameKnowledgePoint / answerVerified / notCopied / withinGradeScope；答案未自验通过（answerVerified=false）会被判定为不合格。')
  lines.push('- 写入后请自行确认：JSON 合法、字段无多余、难度与请求一致。若系统随后返回校验错误，请修正并重写 result.json。')
  if (env.progressToolName) {
    lines.push('')
    lines.push('## 关键节点上报（让家长在 KidPilot 里看到进度）')
    lines.push(`过程中在关键里程碑调用 \`${env.progressToolName}\` 工具上报节点，参数：{ "stage": "analyze|compose|verify|deliver", "title": "简短节点标题", "detail": "可选说明", "status": "running|done|warning|error" }。不要频繁调用；一个任务控制在 3–5 条。`)
  }
  lines.push('')
  lines.push('现在开始执行。完成后确保 result.json 已写入。')
  return lines.join('\n')
}

function prepare(rawInput: unknown, deps: AiPrepareDeps, env: AiPrepareEnv): AiPreparedRun {
  const { input, mistake } = parseInput(rawInput, deps)
  const summary = summarizeStem(mistake.stem)
  const promptSummary = `给「${summary}」出 1 道 ${input.difficulty} 星变式题`
  const title = `举一反三 · ${summary}`
  const recentPractices = deps.store.listPractices(mistake.id)
    .slice(-5)
    .reverse()
    .map((practice) => ({
      result: practice.result,
      source: practice.source,
      ts: practice.ts,
      note: practice.note,
    }))
  const context: Record<string, unknown> = {
    feature: env.featureId,
    runId: env.runId,
    promptVersion: VARIANT_PROMPT_VERSION,
    createdAt: isoNow(),
    mistake: contextMistake(mistake),
    requestedDifficulty: input.difficulty,
    recentPractices,
    constraints: {
      resultFile: VARIANT_RESULT_FILE,
      artifactsAllowed: false,
      difficultyMustEqual: input.difficulty,
      requiredVariantFields: ['stem', 'answer', 'solution', 'difficulty', 'knowledgePoints'],
      optionalVariantFields: ['rationale'],
      knowledgePointsPolicy: 'prefer canonicalId returned by kidpilot_search_curriculum; omit canonicalId for custom points',
    },
  }
  const rawSkillDir = process.env.KIDPILOT_VARIANT_SKILL_DIR?.trim()
  const skillDir = rawSkillDir ? resolve(rawSkillDir) : bundledVariantSkillDir()
  const prompt = buildPrompt({
    env,
    mistake,
    difficulty: input.difficulty,
    context,
    skillName: variantFeature.skillName ?? 'variant-designer',
    skillDir,
  })
  return {
    input: {
      mistakeId: input.mistakeId,
      shortId: mistake.shortId,
      difficulty: input.difficulty,
      prompt: promptSummary,
    },
    title,
    promptVersion: VARIANT_PROMPT_VERSION,
    prompt,
    context,
    initialYields: [
      { stage: 'prepare', title: '已整理原题与错因', detail: `目标难度 ${input.difficulty} 星 · 同知识点变式`, status: 'done' },
    ],
  }
}

function readRequestedDifficulty(runDir: string): number | null {
  try {
    const raw = readFileSync(join(runDir, 'context.json'), 'utf8').replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw) as { requestedDifficulty?: unknown }
    return typeof parsed.requestedDifficulty === 'number' && Number.isInteger(parsed.requestedDifficulty)
      ? parsed.requestedDifficulty
      : null
  } catch {
    return null
  }
}

/**
 * Collect canonical topic IDs the agent is allowed to cite for this run:
 * IDs returned by `kidpilot_search_curriculum` (recorded in the run manifest)
 * plus canonical IDs already linked to the source mistake.
 */
function readAllowedCanonicalIds(runDir: string): Set<string> {
  const allowed = new Set<string>()
  try {
    const raw = readFileSync(join(runDir, 'context.json'), 'utf8').replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw) as { mistake?: { canonicalTopicIds?: unknown } }
    const ids = parsed?.mistake?.canonicalTopicIds
    if (Array.isArray(ids)) {
      for (const id of ids) {
        if (isCanonicalId(id)) allowed.add(id)
      }
    }
  } catch {
    // context.json is optional in isolated validation tests.
  }
  try {
    const raw = readFileSync(join(runDir, ...VARIANT_CURRICULUM_CANDIDATES_FILE.split('/')), 'utf8').replace(/^\uFEFF/, '')
    const parsed = JSON.parse(raw) as { topics?: unknown }
    if (parsed && Array.isArray(parsed.topics)) {
      for (const topic of parsed.topics) {
        if (isRecord(topic) && typeof topic.id === 'string' && isCanonicalId(topic.id)) allowed.add(topic.id)
      }
    }
  } catch {
    // No curriculum search happened in this run.
  }
  return allowed
}

/**
 * Validate `result.json` for a variant run. No file artifacts are allowed.
 * @param runDir - absolute run directory.
 * @returns the validated variant result or a precise failure message.
 */
export function validateVariantResult(runDir: string, _artifactsDir?: string): AiResultValidation {
  const resultPath = join(runDir, VARIANT_RESULT_FILE)
  if (!existsSync(resultPath)) {
    return { ok: false, message: `未找到结果文件 ${VARIANT_RESULT_FILE}。请把最终结果写到 ${resultPath}，只写 JSON，不要代码块围栏。` }
  }
  let rawText: string
  try {
    const stat = statSync(resultPath)
    if (!stat.isFile()) return { ok: false, message: `${VARIANT_RESULT_FILE} 不是普通文件。` }
    if (stat.size > VARIANT_MAX_RESULT_BYTES) return { ok: false, message: `${VARIANT_RESULT_FILE} 超过大小上限。` }
    rawText = readFileSync(resultPath, 'utf8').replace(/^\uFEFF/, '').trim()
  } catch {
    return { ok: false, message: `无法读取 ${VARIANT_RESULT_FILE}。` }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch (error) {
    return { ok: false, message: `${VARIANT_RESULT_FILE} 不是合法 JSON：${error instanceof Error ? error.message : '解析失败'}。` }
  }
  if (!isRecord(parsed)) return { ok: false, message: `${VARIANT_RESULT_FILE} 顶层必须是 JSON 对象。` }
  for (const key of Object.keys(parsed)) {
    if (!['summary', 'variant', 'checks'].includes(key)) {
      return { ok: false, message: `${VARIANT_RESULT_FILE} 包含不支持的字段 "${key}"；只允许 summary、variant、checks（本功能不产生文件产物）。` }
    }
  }
  if (typeof parsed.summary !== 'string' || parsed.summary.trim().length === 0 || parsed.summary.trim().length > 120) {
    return { ok: false, message: 'summary 必须是 1–120 字的非空字符串。' }
  }
  if (!isRecord(parsed.variant)) return { ok: false, message: 'variant 必须是对象。' }
  const variant = parsed.variant
  for (const key of Object.keys(variant)) {
    if (!['stem', 'answer', 'solution', 'difficulty', 'knowledgePoints', 'rationale'].includes(key)) {
      return { ok: false, message: `variant 包含不支持的字段 "${key}"。` }
    }
  }
  if (typeof variant.stem !== 'string') return { ok: false, message: 'variant.stem 必须是字符串。' }
  const stem = variant.stem.trim()
  if (stem.length < 4 || stem.length > 2000) return { ok: false, message: 'variant.stem 长度必须在 4–2000 字符之间。' }
  if (/result\.json|artifacts\//i.test(stem)) return { ok: false, message: 'variant.stem 不能包含文件路径或 result.json 等内容。' }
  if (typeof variant.answer !== 'string') return { ok: false, message: 'variant.answer 必须是字符串。' }
  const answer = variant.answer.trim()
  if (answer.length < 1 || answer.length > 2000) return { ok: false, message: 'variant.answer 长度必须在 1–2000 字符之间。' }
  if (typeof variant.solution !== 'string') return { ok: false, message: 'variant.solution 必须是字符串。' }
  const solution = variant.solution.trim()
  if (solution.length < 1 || solution.length > 4000) return { ok: false, message: 'variant.solution 长度必须在 1–4000 字符之间。' }
  if (typeof variant.difficulty !== 'number' || !Number.isInteger(variant.difficulty) || variant.difficulty < 1 || variant.difficulty > 5) {
    return { ok: false, message: 'variant.difficulty 必须是 1–5 的整数。' }
  }
  const difficulty = variant.difficulty as DifficultyLevel
  const requested = readRequestedDifficulty(runDir)
  if (requested !== null && difficulty !== requested) {
    return { ok: false, message: `variant.difficulty 必须等于本次请求的难度 ${requested}，当前为 ${difficulty}。请按请求难度修正题目。` }
  }
  if (!Array.isArray(variant.knowledgePoints) || variant.knowledgePoints.length < 1 || variant.knowledgePoints.length > 6) {
    return { ok: false, message: 'variant.knowledgePoints 必须是 1–6 项的知识点数组（每项为 { name, canonicalId? } 对象）。' }
  }
  const allowedCanonicalIds = readAllowedCanonicalIds(runDir)
  const knowledgePoints: VariantKnowledgePoint[] = []
  const seenPoints = new Set<string>()
  for (const [index, entry] of variant.knowledgePoints.entries()) {
    if (typeof entry === 'string') {
      // Legacy plain-name format: treated as a custom point.
      const point = entry.trim()
      if (!point || point.length > 40) return { ok: false, message: `variant.knowledgePoints[${index}] 必须为 1–40 字的非空字符串或 { name, canonicalId? } 对象。` }
      const key = `name:${point}`
      if (!seenPoints.has(key)) {
        seenPoints.add(key)
        knowledgePoints.push({ name: point })
      }
      continue
    }
    if (!isRecord(entry)) {
      return { ok: false, message: `variant.knowledgePoints[${index}] 必须是 { name, canonicalId? } 对象（或旧版字符串）。` }
    }
    for (const key of Object.keys(entry)) {
      if (!['name', 'canonicalId'].includes(key)) {
        return { ok: false, message: `variant.knowledgePoints[${index}] 包含不支持的字段 "${key}"；只允许 name、canonicalId。` }
      }
    }
    if (typeof entry.name !== 'string') return { ok: false, message: `variant.knowledgePoints[${index}].name 必须是字符串。` }
    const name = entry.name.trim()
    if (!name || name.length > 40) return { ok: false, message: `variant.knowledgePoints[${index}].name 必须为 1–40 字的非空字符串。` }
    let canonicalId: string | undefined
    const rawCanonical = entry.canonicalId
    if (rawCanonical !== undefined && rawCanonical !== null) {
      if (typeof rawCanonical !== 'string') {
        return { ok: false, message: `variant.knowledgePoints[${index}].canonicalId 必须是字符串。` }
      }
      const trimmedId = rawCanonical.trim()
      if (trimmedId) {
        if (!isCanonicalId(trimmedId)) {
          return { ok: false, message: `variant.knowledgePoints[${index}].canonicalId 不是规范课标 ID（格式 @<author>/<project>:<raw_id>）；请原样使用 kidpilot_search_curriculum 返回的 id，找不到时省略 canonicalId。` }
        }
        if (!allowedCanonicalIds.has(trimmedId)) {
          return { ok: false, message: `variant.knowledgePoints[${index}].canonicalId "${trimmedId}" 不是本次运行 kidpilot_search_curriculum 返回的课标知识点，也不是原错题已有的课标知识点；请先调用 kidpilot_search_curriculum 检索并原样使用返回的 id，找不到合适知识点时省略 canonicalId（写成自定义知识点）。` }
        }
        canonicalId = trimmedId
      }
    }
    const key = canonicalId ? `id:${canonicalId}` : `name:${name}`
    if (seenPoints.has(key)) continue
    seenPoints.add(key)
    knowledgePoints.push(canonicalId ? { name, canonicalId } : { name })
  }
  if (knowledgePoints.length === 0) return { ok: false, message: 'variant.knowledgePoints 至少需要 1 个知识点。' }
  let rationale: string | undefined
  if (variant.rationale !== undefined && variant.rationale !== null) {
    if (typeof variant.rationale !== 'string' || variant.rationale.length > 300) {
      return { ok: false, message: 'variant.rationale 必须是不超过 300 字的字符串。' }
    }
    const trimmed = variant.rationale.trim()
    if (trimmed) rationale = trimmed
  }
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
      return { ok: false, message: 'checks.answerVerified 为 false：请把答案回代验算通过后再提交，或修正答案。' }
    }
    checks = { ...parsed.checks }
  }
  const cleanVariant: Record<string, unknown> = {
    stem,
    answer,
    solution,
    difficulty,
    knowledgePoints,
    ...(rationale ? { rationale } : {}),
  }
  return {
    ok: true,
    summary: parsed.summary.trim(),
    artifacts: [],
    checks,
    data: { variant: cleanVariant },
  }
}

function buildRepairMessage(message: string, runDir: string): string {
  return [
    '上一次结果没有通过 KidPilot 的结果校验：',
    message,
    '',
    '请修正后重试：',
    `1. 重新写 \`${join(runDir, VARIANT_RESULT_FILE)}\`，顶层只允许 summary、variant、checks；`,
    '2. variant 只允许 stem、answer、solution、difficulty、knowledgePoints、rationale；difficulty 必须等于本次请求难度；',
    '3. knowledgePoints 每项为 { name, canonicalId? }：canonicalId 只能原样来自本次运行 kidpilot_search_curriculum 返回的 id 或原错题已有的课标 ID，找不到合适知识点时省略 canonicalId；',
    '4. 写完后自行核对 JSON 合法、字段无多余、答案已回代验算。只需要修正并重写 result.json，不要输出多余说明。',
  ].join('\n')
}

function describeToolActivity(toolName: string, phase: 'start' | 'done' | 'error', detail?: string): AiProgressEvent | null {
  if (phase === 'start') return null
  const name = toolName.toLowerCase()
  if (name.startsWith('kidpilot_') || name.startsWith('kid_pilot_')) return null
  const failed = phase === 'error'
  if (name.includes('skill')) {
    return { stage: 'analyze', title: '加载举一反三技能', detail: detail ?? null, status: failed ? 'warning' : 'done' }
  }
  if (name.includes('write') || name.includes('edit') || name.includes('patch') || name.includes('replace')) {
    return { stage: 'compose', title: '设计变式题', detail: detail ?? null, status: failed ? 'warning' : 'done' }
  }
  return null
}

function applyResult(ctx: AiApplyResultContext): AiApplyResultOutcome {
  const mistakeId = typeof ctx.input.mistakeId === 'string' ? ctx.input.mistakeId : ''
  if (!mistakeId) throw kidpilotError(KIDPILOT_INVALID_INPUT, '运行记录缺少 mistakeId，无法保存变式题。')
  const rawVariant = ctx.result.variant
  if (!isRecord(rawVariant)) throw kidpilotError(KIDPILOT_INVALID_INPUT, '运行结果缺少 variant，无法保存变式题。')
  const item = ctx.deps.store.getMistake(mistakeId)
  if (!item) {
    throw kidpilotError(KIDPILOT_MISTAKE_NOT_FOUND, '原错题可能已被删除，变式题没有保存成功。')
  }
  if (item.cachedVariant && item.cachedVariant.runId === ctx.runId) {
    return {}
  }
  const existing = Array.isArray(item.variants) && item.variants.length > 0
    ? item.variants
    : (item.cachedVariant ? [item.cachedVariant] : [])
  if (existing.some((variant) => variant.runId === ctx.runId)) {
    return {}
  }
  const now = isoNow()
  const cachedVariant: CachedVariant = {
    stem: String(rawVariant.stem ?? ''),
    answer: String(rawVariant.answer ?? ''),
    solution: String(rawVariant.solution ?? ''),
    difficulty: clampDifficulty(rawVariant.difficulty, 3),
    knowledgePoints: normalizeVariantKnowledgePoints(rawVariant.knowledgePoints),
    ...(typeof rawVariant.rationale === 'string' && rawVariant.rationale ? { rationale: rawVariant.rationale } : {}),
    runId: ctx.runId,
    createdAt: now,
  }
  const variants: CachedVariant[] = [cachedVariant, ...existing.filter((variant) => variant.runId !== ctx.runId)]
  const updated = ctx.deps.store.updateMistake(mistakeId, { cachedVariant, variants, updatedAt: now })
  if (!updated) {
    throw kidpilotError(KIDPILOT_MISTAKE_NOT_FOUND, '原错题可能已被删除，变式题没有保存成功。')
  }
  return {}
}

/** Descriptor of the bundled variant-generation AI feature. */
export const variantFeature: AiFeatureDefinition = {
  id: VARIANT_FEATURE,
  title: '举一反三',
  workspaceTitle: 'KP · 举一反三',
  skillName: 'variant-designer',
  stages: [...VARIANT_STAGES],
  prepare,
  validateResult: validateVariantResult,
  buildRepairMessage,
  describeToolActivity,
  applyResult,
  successYield: { title: '变式题已生成', detail: '变式题已保存到这道错题上，可以开始练习' },
}
