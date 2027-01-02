/** AI feature: typeset selected mistakes into printable A4 Word exams inside KidPilot. @module */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { isCanonicalId } from '../canonical.js'
import { requireMistake } from '../domain.js'
import { KIDPILOT_INVALID_INPUT, kidpilotError } from '../errors.js'
import { bundledExamSkillDir } from '../exam-skill.js'
import type { CachedVariant, MistakeItemRecord } from '../types.js'
import { variantKnowledgePointNames } from '../variant-knowledge.js'
import type { AiPreparedRun, AiPrepareDeps, AiPrepareEnv, AiFeatureDefinition } from './feature.js'
import type { AiArtifactKind, AiProgressEvent, AiResultValidation } from './types.js'

/** Feature id of the exam typesetting workspace. */
export const EXAM_TYPESET_FEATURE = 'exam-typeset' as const
/** Version tag of the exam-typeset prompt and result contract. */
export const EXAM_TYPESET_PROMPT_VERSION = 'exam-typeset/2026-12-25.1'
/** Maximum number of mistakes accepted in one typesetting run. */
export const EXAM_TYPESET_MAX_MISTAKES = 100
/** Tool name the agent calls to report a key node when the runner supports progress tools. */
export const EXAM_TYPESET_PROGRESS_TOOL = 'kidpilot_report_progress' as const
/** Result manifest file written by the agent inside the run directory. */
export const EXAM_TYPESET_RESULT_FILE = 'result.json'
/** Deliverable directory inside the run directory. */
export const EXAM_TYPESET_ARTIFACTS_DIR = 'artifacts'
/** Maximum accepted size of one artifact file (64 MiB). */
export const EXAM_TYPESET_MAX_ARTIFACT_BYTES = 64 * 1024 * 1024
/** Maximum accepted size of `result.json` (256 KiB). */
export const EXAM_TYPESET_MAX_RESULT_BYTES = 256 * 1024
/** Maximum number of artifacts listed in one result manifest. */
export const EXAM_TYPESET_MAX_ARTIFACTS = 40

const ARTIFACT_KINDS = ['docx', 'png', 'markdown'] as const
type ExamArtifactKind = (typeof ARTIFACT_KINDS)[number]

const ARTIFACT_EXTENSIONS: Record<ExamArtifactKind, readonly string[]> = {
  docx: ['.docx'],
  png: ['.png'],
  markdown: ['.md', '.markdown'],
}

/** MIME type for each accepted artifact kind. */
export const EXAM_ARTIFACT_MIME: Record<ExamArtifactKind, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  png: 'image/png',
  markdown: 'text/markdown; charset=utf-8',
}

/** Fixed checklist stages shown in the run panel. */
export const EXAM_TYPESET_STAGES = [
  { key: 'prepare', label: '整理题目' },
  { key: 'study', label: '研读题目与原图' },
  { key: 'compose', label: '编排试卷' },
  { key: 'build', label: '生成 Word 试卷' },
  { key: 'verify', label: '逐页验收' },
  { key: 'deliver', label: '交付产物' },
] as const

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function badInput(message: string): never {
  throw kidpilotError(KIDPILOT_INVALID_INPUT, message)
}

/** Parsed, validated input of one exam typesetting run. */
interface ExamTypesetInput {
  mistakeIds: string[]
  variantMistakeIds: string[]
  reviewQuestions: ReviewPrintQuestion[]
  title: string | null
}

/** One cached variant question included in an exam-typesetting run. */
interface ExamTypesetVariant {
  mistake: MistakeItemRecord
  variant: CachedVariant
}

/** One snapshot question printed from the today review list. */
interface ReviewPrintQuestion {
  id: string
  stem: string
  choices: Array<{ key: string; text: string }>
  answer: string | null
  solution: string | null
  subject: string | null
  gradeTerm: string | null
  topicName: string | null
}

function parseIdList(raw: unknown, label: string): string[] {
  if (!Array.isArray(raw)) badInput(`${label} 必须是错题 ID 列表。`)
  const ids: string[] = []
  for (const entry of raw) {
    if (typeof entry !== 'string' || entry.trim().length === 0 || entry.length > 120) {
      badInput(`${label} 中包含无效的错题 ID。`)
    }
    const id = entry.trim()
    if (!ids.includes(id)) ids.push(id)
  }
  return ids
}

function parseOptionalText(raw: unknown, label: string, maxLength: number): string | null {
  if (raw === undefined || raw === null) return null
  if (typeof raw !== 'string') badInput(`${label} 必须是字符串。`)
  const trimmed = raw.trim()
  if (trimmed.length > maxLength) badInput(`${label} 不能超过 ${maxLength} 个字符。`)
  return trimmed || null
}

function parseReviewQuestions(raw: unknown): ReviewPrintQuestion[] {
  if (!Array.isArray(raw)) badInput('questions 必须是题目列表。')
  const questions: ReviewPrintQuestion[] = []
  const seen = new Set<string>()
  for (const [index, entry] of raw.entries()) {
    const label = `questions[${index}]`
    if (!isRecord(entry)) badInput(`${label} 必须是对象。`)
    for (const key of Object.keys(entry)) {
      if (!['id', 'stem', 'choices', 'answer', 'solution', 'subject', 'gradeTerm', 'topicName'].includes(key)) {
        badInput(`${label} 不支持的字段：${key}`)
      }
    }
    const id = parseOptionalText(entry.id, `${label}.id`, 120)
    if (!id) badInput(`${label}.id 不能为空。`)
    if (seen.has(id)) badInput(`questions 中存在重复的题目 ID：${id}`)
    seen.add(id)
    const stem = parseOptionalText(entry.stem, `${label}.stem`, 8000)
    if (!stem) badInput(`${label}.stem 不能为空。`)
    let choices: Array<{ key: string; text: string }> = []
    if (entry.choices !== undefined && entry.choices !== null) {
      if (!Array.isArray(entry.choices) || entry.choices.length > 8) badInput(`${label}.choices 必须是最多 8 项的选项数组。`)
      choices = entry.choices.map((choice, choiceIndex) => {
        if (!isRecord(choice)) badInput(`${label}.choices[${choiceIndex}] 必须是对象。`)
        const key = parseOptionalText(choice.key, `${label}.choices[${choiceIndex}].key`, 20)
        const text = parseOptionalText(choice.text, `${label}.choices[${choiceIndex}].text`, 500)
        if (!key || !text) badInput(`${label}.choices[${choiceIndex}] 需要非空的 key 和 text。`)
        return { key, text }
      })
    }
    questions.push({
      id,
      stem,
      choices,
      answer: parseOptionalText(entry.answer, `${label}.answer`, 4000),
      solution: parseOptionalText(entry.solution, `${label}.solution`, 4000),
      subject: parseOptionalText(entry.subject, `${label}.subject`, 80),
      gradeTerm: parseOptionalText(entry.gradeTerm, `${label}.gradeTerm`, 80),
      topicName: parseOptionalText(entry.topicName, `${label}.topicName`, 120),
    })
  }
  return questions
}

function parseInput(
  raw: unknown,
  deps: AiPrepareDeps,
): { input: ExamTypesetInput; mistakes: MistakeItemRecord[]; variants: ExamTypesetVariant[]; reviewQuestions: ReviewPrintQuestion[] } {
  if (!isRecord(raw)) badInput('请求内容必须是对象。')
  for (const key of Object.keys(raw)) {
    if (!['mistakeIds', 'variantMistakeIds', 'questions', 'title'].includes(key)) badInput(`不支持的字段：${key}`)
  }
  const mistakeIds = raw.mistakeIds === undefined || raw.mistakeIds === null
    ? []
    : parseIdList(raw.mistakeIds, 'mistakeIds')
  const variantMistakeIds = raw.variantMistakeIds === undefined || raw.variantMistakeIds === null
    ? []
    : parseIdList(raw.variantMistakeIds, 'variantMistakeIds')
  const reviewQuestions = raw.questions === undefined || raw.questions === null ? [] : parseReviewQuestions(raw.questions)
  if (mistakeIds.length === 0 && variantMistakeIds.length === 0 && reviewQuestions.length === 0) badInput('请至少选择一道题。')
  if (mistakeIds.length + variantMistakeIds.length + reviewQuestions.length > EXAM_TYPESET_MAX_MISTAKES) {
    badInput(`一次最多排版 ${EXAM_TYPESET_MAX_MISTAKES} 道题。`)
  }
  let title: string | null = null
  if (raw.title !== undefined && raw.title !== null) {
    if (typeof raw.title !== 'string') badInput('title 必须是字符串。')
    const trimmed = raw.title.trim()
    if (trimmed.length > 80) badInput('title 不能超过 80 个字符。')
    title = trimmed || null
  }
  const mistakes = mistakeIds.map((id) => requireMistake(deps.store, id))
  const variants: ExamTypesetVariant[] = variantMistakeIds.map((id) => {
    const mistake = requireMistake(deps.store, id)
    const variant = mistake.cachedVariant
    if (!variant || !variant.stem || !variant.answer) {
      badInput(`错题「${mistake.shortId}」还没有可用的变式题，请先生成变式题再加入试卷。`)
    }
    return { mistake, variant }
  })
  return { input: { mistakeIds, variantMistakeIds, reviewQuestions, title }, mistakes, variants, reviewQuestions }
}

function isoNow(): string {
  return new Date().toISOString()
}

function imagePathFor(item: MistakeItemRecord, storageDir: string): string | null {
  if (!item.originalImageRef) return null
  if (!/^img_[A-Za-z0-9-]+\.[a-z0-9]+$/i.test(item.originalImageRef)) return null
  const path = join(storageDir, 'uploads', item.originalImageRef)
  return existsSync(path) ? resolve(path) : null
}

function contextMistake(item: MistakeItemRecord, index: number, storageDir: string): Record<string, unknown> {
  return {
    order: index + 1,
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
    prerequisiteIds: (item.prerequisiteIds ?? []).filter(isCanonicalId),
    originalImageRef: item.originalImageRef,
    originalImagePath: imagePathFor(item, storageDir),
  }
}

function buildPrompt(options: {
  env: AiPrepareEnv
  title: string
  context: Record<string, unknown>
  mistakes: MistakeItemRecord[]
  variants: ExamTypesetVariant[]
  reviewQuestions: ReviewPrintQuestion[]
  gradeTerms: string[]
  subjects: string[]
  skillName: string
  skillDir: string
}): string {
  const { env, title, context, mistakes, variants, reviewQuestions, gradeTerms, subjects, skillName, skillDir } = options
  const totalCount = mistakes.length + variants.length + reviewQuestions.length
  const practiceOnly = mistakes.length === 0 && variants.length === 0 && reviewQuestions.length > 0
  const lines: string[] = []
  lines.push(practiceOnly
    ? '# 任务：把 KidPilot 今日复习题排版成可打印的 A4 Word 练习卷'
    : '# 任务：把 KidPilot 错题排版成可打印的 A4 Word 试卷')
  lines.push('')
  lines.push('你是 KidPilot 的「试卷排版老师」，正在 KidPilot 的 AI 工作区中独立完成本次任务。请完整、自主地做完：不要向用户提问，不要等待确认，不要把文件路径当作最终交付——必须把文件真正写到指定目录并登记清单。')
  lines.push('')
  lines.push('## 本次运行环境')
  lines.push(`- 工作区（DSH 工作区 / 当前工作目录）：${env.workspaceDir}`)
  lines.push(`- 本次运行目录：${env.runDir}`)
  lines.push(`- 交付目录（所有最终产物必须放在这里）：${env.artifactsDir}`)
  lines.push(`- 过程文件目录（排版草稿、中间文件）：${join(env.runDir, 'work')}`)
  lines.push(`- 结构化上下文（与下方题目列表一致，可读取）：${join(env.runDir, 'context.json')}`)
  lines.push(`- 最终结果清单（必须写入）：${join(env.runDir, EXAM_TYPESET_RESULT_FILE)}`)
  lines.push(`- 原题上传图片目录（只读参考）：${join(env.storageDir, 'uploads')}`)
  lines.push('- 绝对不要写、改、删本次运行目录以外的任何文件；不要修改 KidPilot 错题本数据；不要安装或下载任何环境（Python、pip 包、字体、LibreOffice 等）。')
  lines.push('')
  lines.push('## 必须遵守的流程与排版要求')
  lines.push(`1. 技能 \`${skillName}\` 的完整说明（SKILL.md 正文）已随系统提示提供；技能目录：${skillDir}（可用 kidpilot_list_files / kidpilot_read_file 查看其中的 references/ 补充资料，技能目录只读；技能目录路径请直接传绝对路径，相对路径按运行目录解析）。请严格按照该技能的流程与排版规范完成；本消息只补充 KidPilot 的交付约定，排版红线以技能为准。`)
  lines.push('   - 本环境没有通用 shell：用 `kidpilot_write_file` 把排版 spec 写到 `work/exam_spec.json`，用 `kidpilot_build_exam` 生成 Word 并渲染逐页预览（等价于运行技能的 `exam.mjs build ... --render --render-student`，会自动发现本机已有的 Python 与 LibreOffice，不会安装任何东西）；随后用 `kidpilot_read_file` 读 `artifacts/build_report.json`，用 `kidpilot_view_image` 查看预览页。')
  lines.push('   - 首轮审阅后若发现跨页断题、孤立题、图片或留白问题：修改 `work/exam_spec.json`（例如设置 `page_break_before`、调整版式参数）后再次调用 `kidpilot_build_exam`，直到验收通过。不要把过程文件写进技能目录。')
  lines.push('2. 按 Skill 的标准流程工作：整理 `exam_spec.json` → 检查题目图片（必须实际看图后再决定是否嵌入）→ 生成原生可编辑 Word（.docx）→ 静态校验 → 真实分页渲染 → 用读图工具逐页查看渲染图，确认无跨页断题、无裁切、无乱码 → 修正后交付。不要用 Markdown 或 HTML 充当最终试卷。')
  const batchParts = [`原错题 ${mistakes.length} 道`, `举一反三变式题 ${variants.length} 道`]
  if (reviewQuestions.length > 0) batchParts.push(`复习练习题 ${reviewQuestions.length} 道`)
  if (mistakes.length === 0 && variants.length === 0) {
    lines.push(`3. 本批练习共 ${totalCount} 道题：年级学期「${gradeTerms.join('、') || '见各题标注'}」，科目「${subjects.join('、') || '见各题标注'}」，标题「${title}」。`)
  } else {
    lines.push(`3. 本批共 ${totalCount} 道题（${batchParts.join('，')}）：年级学期「${gradeTerms.join('、') || '见各题标注'}」，科目「${subjects.join('、') || '见各题标注'}」，标题「${title}」。`)
  }
  lines.push('4. 纸张与颜色：A4 纵向（210mm × 297mm），所有文字、边框、填空线一律纯黑（#000000），不使用灰色、浅灰或灰底纹。')
  lines.push('5. 版面：题目之间间隔清晰；每道题完整落在同一页内，绝不能跨页断题（宁可留白）；题号 1 到 N 连续；填空长度匹配答案长度；表格美观；emoji 图标映射成黑白打印清晰的几何图形。')
  lines.push('6. 保真与答案：保持原题内容不变，不漏题、不擅自改数字或合并不同考点的题；参考答案统一放在卷尾独立部分；学生卷不得含任何答案、解析或核对说明；发现 OCR 漏字/错字或原答案笔误时写入《核对说明》（提醒家长留存，不发给孩子）。原题没有参考答案时，按 Skill 规则标注 `answer_origin: "ai_inferred"` 并在核对说明中提醒家长复核。')
  lines.push('7. 图片防剧透：题干中的原题图片链接在嵌入前必须先用读图工具实际查看；凡含手写作答、答案或批改痕迹的图片一律不嵌入学生卷；需要示意图时优先用 Skill 的干净线段图组件重绘。整页原卷照片默认不放进卷子。')
  lines.push('8. 零安装与真分页验收：直接运行 Skill 自带脚本（会使用当前环境已有的 Python / LibreOffice 能力）；找不到运行时就把原因写清楚并停下，不要安装。生成后必须逐页查看渲染图再交付。')
  if (variants.length > 0) {
    lines.push('9. 变式题：清单中标注为「变式题」的题目来自 KidPilot「举一反三」，请把它们作为独立题目正常排版（题号接在原错题之后连续编号、学生卷只给题干）；变式题的题干与参考答案保持原样，不要替换回来源错题，不要改动数字或条件；来源短 ID 仍标注为来源错题短 ID；变式题若有解析/出题思路，仅供核对与答案卷参考，不得进入学生卷。')
  }
  lines.push('')
  lines.push('## 交付物（缺一不可）')
  lines.push(`- 学生纯题目卷：.docx（不含参考答案、解析、核对说明）`)
  lines.push(`- 含答案卷：.docx（参考答案集中在卷尾独立部分）`)
  lines.push(`- 核对说明：.md（OCR 疑点、AI 核算的答案、勘误提醒；只给家长）`)
  lines.push(`- 逐页预览图：.png（至少覆盖学生卷全部页面，使用 Skill 的真实分页渲染结果）`)
  lines.push(`所有交付物必须实际写入 \`${env.artifactsDir}\`（可在其中建子目录）；过程文件可放在 \`${join(env.runDir, 'work')}\`，不要把过程文件当作交付物。`)
  lines.push('')
  lines.push(`## 结果清单 ${EXAM_TYPESET_RESULT_FILE}（必须严格符合）`)
  lines.push(`全部产物写好并自检通过后，把清单写到 \`${join(env.runDir, EXAM_TYPESET_RESULT_FILE)}\`。只允许以下字段，不要写注释、代码块围栏或多余说明：`)
  lines.push('```json')
  lines.push(JSON.stringify({
    summary: '已完成 N 道题的 A4 Word 排版：学生卷、含答案卷、核对说明与逐页预览图均已生成并检查。',
    artifacts: [
      { path: 'artifacts/学生卷.docx', kind: 'docx', title: '学生卷（纯题目）', description: '可直接打印，不含答案' },
      { path: 'artifacts/含答案卷.docx', kind: 'docx', title: '含答案卷', description: '答案集中在卷尾' },
      { path: 'artifacts/核对说明.md', kind: 'markdown', title: '核对说明（家长）' },
      { path: 'artifacts/预览/page-1.png', kind: 'png', title: '学生卷第 1 页预览' },
    ],
    checks: { studentPaperHasNoAnswers: true, noPageBreakInsideQuestion: true, reviewedPreviewPages: 1 },
  }, null, 2))
  lines.push('```')
  lines.push('- `path`：相对本次运行目录的路径，必须以 `artifacts/` 开头，文件必须真实存在；禁止绝对路径和 `..`。')
  lines.push('- 上面的文件名只是示例：`kidpilot_build_exam` 会按试卷标题生成实际文件名（例如 `artifacts/<标题>-学生纯题目.docx`、`artifacts/<标题>-含答案.docx`、`artifacts/核对说明.md`、`artifacts/preview-student/preview_v1/page-0001.png`），清单中的 path 必须与磁盘上的实际文件一一对应。')
  lines.push('- `kind`：只能是 `docx`、`png`、`markdown`，且与扩展名匹配；`title` 为 1–80 字；`description` 可选。')
  lines.push('- 交付物必须至少包含 1 份 `.docx` 与 1 张 `.png` 预览图；`result.json` 本身不要登记为产物。')
  lines.push('- `checks` 可选，只放简短的事实自查（布尔值/数字/短字符串），例如是否逐页看过预览、共检查几页。')
  lines.push('- 写入后请自行确认：JSON 合法、字段无多余、清单中每个文件都存在且非空。若系统随后返回校验错误，请修正文件并重写 `result.json`。')
  if (env.progressToolName) {
    lines.push('')
    lines.push('## 关键节点上报（让家长在 KidPilot 里看到进度）')
    lines.push(`过程中在关键里程碑调用 \`${env.progressToolName}\` 工具上报节点，参数：{ "stage": "study|compose|build|verify|deliver", "title": "简短节点标题", "detail": "可选说明", "status": "running|done|warning|error" }。不要频繁调用；阶段开始时可用 running，完成时用 done，发现问题或修正时用 warning。至少覆盖：开始研读题目与原图 → 完成 exam_spec 编排 → Word 已生成 → 开始逐页渲染验收 → 修正完成（如有） → 全部产物就绪。`)
  }
  lines.push('')
  const contextItems = Array.isArray(context.mistakes) ? context.mistakes as Array<Record<string, unknown>> : []
  if (mistakes.length > 0) {
    lines.push(`## 本批错题（共 ${mistakes.length} 道，按顺序）`)
  }
  contextItems.forEach((entry, index) => {
    const item = mistakes[index]!
    lines.push('')
    lines.push(`### 第 ${index + 1} 题（短 ID：${item.shortId}）`)
    lines.push('题干：')
    lines.push(String(entry.stem ?? ''))
    const meta = [item.gradeTerm, item.subject].filter(Boolean).join(' · ')
    if (meta) lines.push(`年级/科目：${meta}`)
    if (item.answer) lines.push(`参考答案（仅辅助，按 Skill 核对）：${item.answer}`)
    if (item.solution) lines.push(`解析：${item.solution}`)
    if (item.wrongAnswer) lines.push(`当时的错误作答（仅供了解学情，严禁出现在学生卷或答案卷）：${item.wrongAnswer}`)
    if (item.topicTags.length > 0) lines.push(`知识点标签：${item.topicTags.join('、')}`)
    const imagePath = typeof entry.originalImagePath === 'string' ? entry.originalImagePath : null
    if (imagePath) lines.push(`原卷照片（仅供核对与防剧透检查，默认不嵌入）：${imagePath}`)
  })
  if (variants.length > 0) {
    lines.push('')
    lines.push(`## 本批变式题（共 ${variants.length} 道，题号接在原错题之后）`)
    variants.forEach((entry, variantIndex) => {
      const { mistake, variant } = entry
      const order = mistakes.length + variantIndex + 1
      lines.push('')
      lines.push(`### 第 ${order} 题（变式题 · 来源短 ID：${mistake.shortId}）`)
      lines.push('题干：')
      lines.push(variant.stem)
      const meta = [mistake.gradeTerm, mistake.subject].filter(Boolean).join(' · ')
      if (meta) lines.push(`年级/科目：${meta}`)
      lines.push(`参考答案：${variant.answer}`)
      if (variant.solution) lines.push(`解析（仅供答案卷与核对，不得进入学生卷）：${variant.solution}`)
      if (variant.difficulty) lines.push(`变式难度：${variant.difficulty} 星`)
      const variantPoints = variantKnowledgePointNames(variant.knowledgePoints)
      if (variantPoints.length > 0) lines.push(`变式知识点：${variantPoints.join('、')}`)
      if (variant.rationale) lines.push(`出题思路（仅供家长核对）：${variant.rationale}`)
      if (variant.runId) lines.push(`来源运行：${variant.runId}`)
    })
  }
  if (reviewQuestions.length > 0) {
    lines.push('')
    lines.push(`## 本批复习练习题（共 ${reviewQuestions.length} 道，按顺序接在已有题目之后）`)
    reviewQuestions.forEach((question, questionIndex) => {
      const order = mistakes.length + variants.length + questionIndex + 1
      lines.push('')
      lines.push(`### 第 ${order} 题（今日复习练习）`)
      lines.push('题干：')
      lines.push(question.stem)
      if (question.choices.length > 0) {
        lines.push('选项：')
        for (const choice of question.choices) lines.push(`${choice.key}. ${choice.text}`)
      }
      const meta = [question.gradeTerm, question.subject, question.topicName].filter(Boolean).join(' · ')
      if (meta) lines.push(`年级/科目/知识点：${meta}`)
      if (question.answer) lines.push(`参考答案（仅辅助，按 Skill 核对）：${question.answer}`)
      if (question.solution) lines.push(`解析：${question.solution}`)
    })
  }
  lines.push('')
  lines.push('现在开始执行。完成后确保 `result.json` 已写入，且所有交付物都在交付目录中。')
  return lines.join('\n')
}

function contextVariant(entry: ExamTypesetVariant, order: number): Record<string, unknown> {
  const { mistake, variant } = entry
  return {
    order,
    kind: 'variant',
    id: mistake.id,
    shortId: mistake.shortId,
    stem: variant.stem,
    answer: variant.answer,
    solution: variant.solution ?? null,
    difficulty: variant.difficulty ?? mistake.difficulty,
    knowledgePoints: variantKnowledgePointNames(variant.knowledgePoints),
    rationale: variant.rationale ?? null,
    sourceRunId: variant.runId ?? null,
    subject: mistake.subject ?? null,
    gradeTerm: mistake.gradeTerm,
    topicTags: mistake.topicTags,
  }
}

function prepare(rawInput: unknown, deps: AiPrepareDeps, env: AiPrepareEnv): AiPreparedRun {
  const { input, mistakes, variants, reviewQuestions } = parseInput(rawInput, deps)
  const totalCount = mistakes.length + variants.length + reviewQuestions.length
  const allItems: MistakeItemRecord[] = [...mistakes, ...variants.map((entry) => entry.mistake)]
  const gradeTerms = Array.from(new Set([
    ...allItems.map((item) => item.gradeTerm),
    ...reviewQuestions.map((question) => question.gradeTerm || ''),
  ].filter(Boolean)))
  const subjects = Array.from(new Set([
    ...allItems.map((item) => item.subject || ''),
    ...reviewQuestions.map((question) => question.subject || ''),
  ].filter(Boolean)))
  const practiceOnly = allItems.length === 0 && reviewQuestions.length > 0
  const title = input.title ?? (practiceOnly ? `练习排版 · ${totalCount} 道题` : `错题排版 · ${totalCount} 道题`)
  const context: Record<string, unknown> = {
    feature: env.featureId,
    runId: env.runId,
    promptVersion: EXAM_TYPESET_PROMPT_VERSION,
    createdAt: isoNow(),
    title,
    uploadsDir: join(env.storageDir, 'uploads'),
    summary: { count: totalCount, mistakeCount: mistakes.length, variantCount: variants.length, reviewQuestionCount: reviewQuestions.length, gradeTerms, subjects },
    paperTierLabels: deps.store.getPreferences().paperTierLabels,
    mistakes: mistakes.map((item, index) => contextMistake(item, index, env.storageDir)),
    variants: variants.map((entry, index) => contextVariant(entry, mistakes.length + index)),
    reviewQuestions: reviewQuestions.map((question, index) => ({
      order: allItems.length + index + 1,
      kind: 'review',
      id: question.id,
      stem: question.stem,
      choices: question.choices,
      answer: question.answer,
      solution: question.solution,
      subject: question.subject,
      gradeTerm: question.gradeTerm,
      topicName: question.topicName,
    })),
  }
  const rawSkillDir = process.env.KIDPILOT_EXAM_SKILL_DIR?.trim()
  const skillDir = rawSkillDir ? resolve(rawSkillDir) : bundledExamSkillDir()
  const prompt = buildPrompt({
    env,
    title,
    context,
    mistakes,
    variants,
    reviewQuestions,
    gradeTerms,
    subjects,
    skillName: examTypesetFeature.skillName ?? 'exam-paper-typesetter',
    skillDir,
  })
  const persistedInput: Record<string, unknown> = { mistakeIds: input.mistakeIds, title: input.title }
  if (input.variantMistakeIds.length > 0) persistedInput.variantMistakeIds = input.variantMistakeIds
  if (reviewQuestions.length > 0) persistedInput.questions = reviewQuestions
  return {
    input: persistedInput,
    title,
    promptVersion: EXAM_TYPESET_PROMPT_VERSION,
    prompt,
    context,
    initialYields: [
      {
        stage: 'prepare',
        title: practiceOnly
          ? `已整理 ${reviewQuestions.length} 道今日复习题与完整上下文`
          : variants.length > 0
            ? `已整理 ${mistakes.length} 道错题与 ${variants.length} 道变式题`
            : `已整理 ${mistakes.length} 道错题与完整上下文`,
        detail: practiceOnly
          ? '题目、参考答案与交付要求已准备就绪'
          : variants.length > 0
            ? `任务、题目、变式题与交付要求已准备就绪`
            : '任务、题目、原图与交付要求已准备就绪',
        status: 'done',
      },
    ],
  }
}

function normalizeArtifactRelativePath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  let value = raw.trim().replace(/\\/g, '/')
  while (value.startsWith('./')) value = value.slice(2)
  if (!value || value.length > 220 || value.startsWith('/') || /^[A-Za-z]:/.test(value) || value.includes('\0')) return null
  const segments = value.split('/')
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) return null
  if (segments[0] !== EXAM_TYPESET_ARTIFACTS_DIR) return null
  return value
}

function kindFromPath(path: string): ExamArtifactKind | null {
  const ext = extname(path).toLowerCase()
  for (const kind of ARTIFACT_KINDS) {
    if (ARTIFACT_EXTENSIONS[kind].includes(ext)) return kind
  }
  return null
}

function validateArtifactFile(
  runDir: string,
  realArtifactsDir: string,
  relPath: string,
  kind: ExamArtifactKind,
): { ok: true; size: number; sha256: string } | { ok: false; message: string } {
  const absolute = resolve(runDir, relPath)
  const expectedPrefix = `${realArtifactsDir}${sep}`
  let real: string
  try {
    real = realpathSync(absolute)
  } catch {
    return { ok: false, message: `清单中的产物不存在：${relPath}` }
  }
  if (!real.startsWith(expectedPrefix)) {
    return { ok: false, message: `产物路径必须位于交付目录内：${relPath}` }
  }
  let stat
  try {
    stat = statSync(real)
  } catch {
    return { ok: false, message: `无法读取产物：${relPath}` }
  }
  if (!stat.isFile()) return { ok: false, message: `产物不是普通文件：${relPath}` }
  if (stat.size <= 0) return { ok: false, message: `产物是空文件：${relPath}` }
  if (stat.size > EXAM_TYPESET_MAX_ARTIFACT_BYTES) return { ok: false, message: `产物超过大小上限：${relPath}` }
  const ext = extname(real).toLowerCase()
  if (!ARTIFACT_EXTENSIONS[kind].includes(ext)) {
    return { ok: false, message: `产物扩展名与 kind 不匹配：${relPath}（kind=${kind}）` }
  }
  let data: Buffer
  try {
    data = readFileSync(real)
  } catch {
    return { ok: false, message: `无法读取产物内容：${relPath}` }
  }
  if (kind === 'docx') {
    const isZip = data.length > 4 && data[0] === 0x50 && data[1] === 0x4B && data[2] === 0x03 && data[3] === 0x04
    if (!isZip || !data.includes(Buffer.from('word/document.xml'))) {
      return { ok: false, message: `不是有效的 Word（.docx）文档：${relPath}` }
    }
  } else if (kind === 'png') {
    const signature = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
    if (data.length < 24 || !data.subarray(0, 8).equals(signature)) {
      return { ok: false, message: `不是有效的 PNG 图片：${relPath}` }
    }
  } else if (kind === 'markdown') {
    const text = data.toString('utf8').trim()
    if (!text) return { ok: false, message: `核对说明内容为空：${relPath}` }
  }
  return { ok: true, size: stat.size, sha256: createHash('sha256').update(data).digest('hex') }
}

/**
 * Validate `result.json` and every artifact declared in it for an exam-typeset run.
 * @param runDir - absolute run directory.
 * @param artifactsDir - absolute deliverable directory (`<runDir>/artifacts`).
 * @returns the validated manifest or a precise failure message.
 */
export function validateExamTypesetResult(runDir: string, artifactsDir: string): AiResultValidation {
  const resultPath = join(runDir, EXAM_TYPESET_RESULT_FILE)
  if (!existsSync(resultPath)) {
    return { ok: false, message: `未找到结果清单 ${EXAM_TYPESET_RESULT_FILE}。请把最终交付物登记到 ${resultPath}，只写 JSON，不要代码块围栏。` }
  }
  let rawText: string
  try {
    const stat = statSync(resultPath)
    if (!stat.isFile()) return { ok: false, message: `${EXAM_TYPESET_RESULT_FILE} 不是普通文件。` }
    if (stat.size > EXAM_TYPESET_MAX_RESULT_BYTES) return { ok: false, message: `${EXAM_TYPESET_RESULT_FILE} 超过大小上限。` }
    rawText = readFileSync(resultPath, 'utf8').replace(/^\uFEFF/, '').trim()
  } catch {
    return { ok: false, message: `无法读取 ${EXAM_TYPESET_RESULT_FILE}。` }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawText)
  } catch (error) {
    return { ok: false, message: `${EXAM_TYPESET_RESULT_FILE} 不是合法 JSON：${error instanceof Error ? error.message : '解析失败'}。` }
  }
  if (!isRecord(parsed)) return { ok: false, message: `${EXAM_TYPESET_RESULT_FILE} 顶层必须是 JSON 对象。` }
  const allowedTop = ['summary', 'artifacts', 'checks']
  for (const key of Object.keys(parsed)) {
    if (!allowedTop.includes(key)) return { ok: false, message: `${EXAM_TYPESET_RESULT_FILE} 包含不支持的字段 "${key}"；只允许 summary、artifacts、checks。` }
  }
  if (typeof parsed.summary !== 'string' || parsed.summary.trim().length === 0 || parsed.summary.length > 1000) {
    return { ok: false, message: 'summary 必须是 1–1000 字的非空字符串。' }
  }
  if (!Array.isArray(parsed.artifacts) || parsed.artifacts.length === 0 || parsed.artifacts.length > EXAM_TYPESET_MAX_ARTIFACTS) {
    return { ok: false, message: `artifacts 必须是 1–${EXAM_TYPESET_MAX_ARTIFACTS} 项的数组。` }
  }
  let realArtifactsDir: string
  try {
    realArtifactsDir = realpathSync(artifactsDir)
  } catch {
    return { ok: false, message: '交付目录不存在：请把产物实际写入 artifacts 目录后再登记清单。' }
  }
  const seen = new Set<string>()
  const artifacts: Extract<AiResultValidation, { ok: true }>['artifacts'] = []
  const allowedItem = ['path', 'kind', 'title', 'description']
  for (let index = 0; index < parsed.artifacts.length; index += 1) {
    const entry = parsed.artifacts[index]
    const label = `artifacts[${index}]`
    if (!isRecord(entry)) return { ok: false, message: `${label} 必须是对象。` }
    for (const key of Object.keys(entry)) {
      if (!allowedItem.includes(key)) return { ok: false, message: `${label} 包含不支持的字段 "${key}"。` }
    }
    const relPath = normalizeArtifactRelativePath(entry.path)
    if (!relPath) return { ok: false, message: `${label}.path 必须是 artifacts/ 下的相对路径，不能包含 .. 或绝对路径。` }
    const kind = entry.kind
    if (typeof kind !== 'string' || !(ARTIFACT_KINDS as readonly string[]).includes(kind)) {
      return { ok: false, message: `${label}.kind 只能是 docx、png 或 markdown。` }
    }
    const pathKind = kindFromPath(relPath)
    if (pathKind !== kind) return { ok: false, message: `${label}.kind 与文件扩展名不匹配：${relPath}` }
    if (typeof entry.title !== 'string' || entry.title.trim().length === 0 || entry.title.trim().length > 80) {
      return { ok: false, message: `${label}.title 必须是 1–80 字的非空字符串。` }
    }
    let description: string | null = null
    if (entry.description !== undefined && entry.description !== null) {
      if (typeof entry.description !== 'string' || entry.description.length > 300) {
        return { ok: false, message: `${label}.description 必须是不超过 300 字的字符串。` }
      }
      description = entry.description.trim() || null
    }
    if (seen.has(relPath)) return { ok: false, message: `清单中重复登记了同一个产物：${relPath}` }
    seen.add(relPath)
    const file = validateArtifactFile(runDir, realArtifactsDir, relPath, pathKind)
    if (!file.ok) return { ok: false, message: file.message }
    artifacts.push({
      path: relPath,
      kind: pathKind,
      title: entry.title.trim(),
      description,
      size: file.size,
      sha256: file.sha256,
    })
  }
  const hasDocx = artifacts.some((item) => item.kind === 'docx')
  const hasPng = artifacts.some((item) => item.kind === 'png')
  if (!hasDocx) return { ok: false, message: '交付物中至少需要一份 .docx 试卷（kind: docx）。' }
  if (!hasPng) return { ok: false, message: '交付物中至少需要一张 .png 预览图（kind: png）；请用真实分页渲染生成并逐页查看。' }
  let checks: Record<string, unknown> | null = null
  if (parsed.checks !== undefined && parsed.checks !== null) {
    if (!isRecord(parsed.checks)) return { ok: false, message: 'checks 必须是对象。' }
    const entries = Object.entries(parsed.checks)
    if (entries.length > 20) return { ok: false, message: 'checks 最多 20 项。' }
    for (const [key, value] of entries) {
      if (key.length === 0 || key.length > 60) return { ok: false, message: 'checks 的键名过长。' }
      const valid = typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string' || value === null
      if (!valid) return { ok: false, message: `checks.${key} 只能是布尔值、数字或短字符串。` }
      if (typeof value === 'string' && value.length > 120) return { ok: false, message: `checks.${key} 字符串过长。` }
    }
    checks = { ...parsed.checks }
  }
  return { ok: true, summary: parsed.summary.trim(), artifacts, checks }
}

function buildRepairMessage(message: string, runDir: string): string {
  return [
    '上一次交付没有通过 KidPilot 的结果校验：',
    message,
    '',
    '请修正后重试：',
    `1. 确认所有交付物真实写入 \`${join(runDir, EXAM_TYPESET_ARTIFACTS_DIR)}\`，不要只写路径或说明；`,
    `2. 重新写 \`${join(runDir, EXAM_TYPESET_RESULT_FILE)}\`，字段严格按任务要求（summary、artifacts、checks），路径以 artifacts/ 开头，kind 与扩展名一致；`,
    '3. 写完后自行核对 JSON 合法且每个文件存在、非空。只需要修正并重写清单，不要重复整个排版流程。',
  ].join('\n')
}

function describeToolActivity(toolName: string, phase: 'start' | 'done' | 'error', detail?: string): AiProgressEvent | null {
  if (phase === 'start') return null
  const name = toolName.toLowerCase()
  // KidPilot's own scoped tools emit context-aware yields from inside their execute handlers.
  if (name.startsWith('kidpilot_') || name.startsWith('kid_pilot_')) return null
  const failed = phase === 'error'
  let event: AiProgressEvent | null = null
  if (name.includes('skill')) {
    event = { stage: 'study', title: '加载试卷排版技能', detail: detail ?? null, status: failed ? 'warning' : 'done' }
  } else if (name.includes('read_image') || name.includes('image') || name.includes('vision')) {
    event = { stage: 'study', title: '查看题目图片，判断能否嵌入', detail: detail ?? null, status: failed ? 'warning' : 'done' }
  } else if (name.includes('present')) {
    event = { stage: 'deliver', title: '整理交付文件', detail: detail ?? null, status: failed ? 'warning' : 'done' }
  } else if (name.includes('write') || name.includes('edit') || name.includes('patch') || name.includes('replace')) {
    event = { stage: 'compose', title: '编排试卷内容与版式', detail: detail ?? null, status: failed ? 'warning' : 'done' }
  } else if (name.includes('pwsh') || name.includes('bash') || name.includes('shell') || name.includes('terminal') || name.includes('exec')) {
    event = { stage: 'build', title: '生成并渲染 Word 试卷', detail: detail ?? null, status: failed ? 'warning' : 'done' }
  } else if (name.includes('workspace_dependenc')) {
    event = { stage: 'study', title: '检查排版运行环境（Python / 渲染器）', detail: detail ?? null, status: failed ? 'warning' : 'done' }
  }
  return event
}

/** Descriptor of the bundled exam-typesetting AI feature. */
export const examTypesetFeature: AiFeatureDefinition = {
  id: EXAM_TYPESET_FEATURE,
  title: 'AI 试卷排版',
  workspaceTitle: 'KP · 试卷排版',
  skillName: 'exam-paper-typesetter',
  stages: [...EXAM_TYPESET_STAGES],
  prepare,
  validateResult: validateExamTypesetResult,
  buildRepairMessage,
  describeToolActivity,
}
