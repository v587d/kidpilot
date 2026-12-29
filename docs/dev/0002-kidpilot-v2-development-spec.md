# KidPilot v2 开发文档（家庭 AI 错题与启发学习工作台）

- **状态**：Implemented（依据 [kidpilot-v2-requirements.md](../prd/kidpilot-v2-requirements.md) 与 [index.html](../prd/prototype/index.html) 编写；Phase 1–4 已完成并通过 `npm run check` / `npm run build`）
- **日期**：2026-12-22
- **前置决议**：[ADR 0001：混合编排架构](./0001-core-orchestration-hybrid.md)
- **改造范围**：`@v587d/kidpilot-dsh`（数据层、纯逻辑模块、领域工具、工作台路由与前端视图）；**不修改** `@v587d/kidpilot-curriculum-mcp` 与 `@v587d/kidpilot-ocr-mcp` 两个独立 MCP 服务。

---

## 1. 架构目标与模块边界

### 1.1 硬约束（延续 `AGENTS.md` 与 ADR 0001）
1. 仅通过 `@deepseek-ai/*` 导入宿主能力，不修改 DeepSeek Harness Agent loop。
2. 两个独立 MCP server 保持零耦合、零改动；插件继续通过 `ctx.tools.register()`、`ctx.on()`、`ctx.effect()` 注册能力。
3. 所有工具使用 `defineTool()`，返回规范 JSON；预期错误抛出带稳定 `code` 的 `KidPilotError`（继承 `HarnessError`）。
4. 向后兼容既有 5 个作业会话工具（`kidpilot_create_homework_session`、`kidpilot_record_question_result`、`kidpilot_get_tutor_context`、`kidpilot_advance_tutor_step`、`kidpilot_get_session_summary`）以及既有 `storageBackend: 'json' | 'sqlite'` 配置。
5. 隐私红线：本地存储不写入明文密钥或 OCR 原始 Base64 图片；图片仅以脱敏索引引用（`originalImageRef`）保存，上传前提醒用户裁剪姓名/学校信息。

### 1.2 源码目录演进（`apps/dsh-plugin/src/`）

| 文件 | 变更类型 | 职责 |
| --- | --- | --- |
| `types.ts` | 扩展 | 保留既有会话类型；新增 `NotebookRecord`、`MistakeItemRecord`、`PracticeRecord`、`PaperExamRecord`、`UserPreferences`、`ReviewState` 等 v2 实体类型。 |
| `errors.ts` | 扩展 | 保留既有 6 个错误码；新增错题、试卷、去重与校验相关稳定错误码。 |
| `config.ts` | 扩展 | 新增可配置默认值（`defaultDedupThreshold`、`defaultMasteryThreshold`、`defaultConfirmBeforeImport`）。 |
| `canonical.ts` | 保留 | 继续校验 `@<author>/<project>:<raw_id>`。 |
| `state-machine.ts` | 保留 | 继续守卫单题启发式辅导状态机（`pending → hint_1..3 → reveal/done`）。 |
| `review-engine.ts` | **新增** | 纯函数模块：三态自动推导、艾宾浩斯 `1/2/4/7/15/30` 天调度、掌握度规则兜底估算。 |
| `dedup.ts` | **新增** | 纯函数模块：题干规范化、相似度计算、默认 A/B 卷映射、6 位可读短 ID 生成。 |
| `exam-builder.ts` | **新增** | 纯函数模块：从错题生成试卷实体、A4 离线可打印 HTML 渲染（含来源短 ID、自动留白、可选答案页）。 |
| `stats.ts` | **新增** | 纯函数模块：聚合错题存量统计、薄弱知识点排行、练习活跃统计与 26 周学习日历热力图。 |
| `store.ts` | 扩展 | 扩展 `HomeworkStore` 接口及 `JsonHomeworkStore` / `SqliteHomeworkStore` 实现，新增错题本、错题、练习记录、试卷、偏好持久化与原子写入。 |
| `tools.ts` | 扩展 | 保留既有 5 个工具；新增错题入库/判重、复习队列、变式记录、试卷回填等工具。 |
| `route.ts` | 扩展 | 为 6 大浅色工作台视图提供 REST JSON 接口、打印预览 HTML 接口及备份导出/导入接口。 |
| `client/index.cjs` | **重构** | 移除旧版深色侧边栏调试风界面，按 `docs/prd/prototype/index.html` 实现 6 视图 + 响应式底栏 + 角色视角切换。 |

---

## 2. 数据模型与持久化设计

### 2.1 新增实体类型（`types.ts`）

```ts
/** 三态复习状态（仅由 review-engine.ts 纯函数推导，禁止手动覆盖） */
export type ReviewState = 'new' | 'reviewing' | 'mastered'

/** 练习来源 */
export type PracticeSource =
  | 'tutor'          // 启发式辅导
  | 'variant'        // 举一反三变式
  | 'exam'           // 纸质试卷回填
  | 'manual'         // 手动补录
  | 'dedup_reerror'  // 重复导入命中的“再错一次”

export interface NotebookRecord {
  id: string
  name: string            // 例如 "数学"
  stage: string           // 例如 "上海五四制"
  subject: string         // 例如 "math"
  createdAt: string
}

export interface MistakeItemRecord {
  id: string
  shortId: string         // 6 位去混淆字母数字（排除 0/O/1/I/l），用作“借书证”与打印来源 ID
  notebookId: string
  stem: string            // 支持 Markdown / LaTeX
  answer: string | null
  solution: string | null
  wrongAnswer: string | null
  mistakeType: MistakeType | null  // 兼容字段：等于 mistakeTypes[0]
  mistakeTypes?: MistakeType[]     // 错因多选（旧数据可能缺省）
  subject?: string                 // 科目，如 "数学"（旧数据可能缺省）
  difficulty: 1 | 2 | 3 | 4 | 5
  paperTier: string       // 难度分组，默认：1~3 星 -> "基础"，4~5 星 -> "提高"，支持自定义；旧数据 A卷/B卷 读取时自动映射
  gradeTerm: string       // 例如 "七年级上"
  topicTags: string[]     // 展示用中文知识点名
  canonicalTopicIds: string[]      // 底层规范 ID（不在列表卡片裸露）
  prerequisiteIds: string[]        // 关联前置规范 ID
  gradingSource: GradingSource | null
  originalImageRef: string | null  // 仅存储受控目录内的相对文件名，禁 Base64
  sourceSessionId: string | null
  masteryProb: number | null       // 0..100，null 表示尚无评估值
  masterySource: 'ai' | 'rule' | null
  masteryNote: string | null
  reviewRound: number              // 0..6（连续做对 6 轮后不再排入今日复习）
  nextReviewAt: string | null      // ISO 日期；null 表示未排期或已毕业
  cachedVariant: { stem: string; answer: string; solution?: string } | null
  createdAt: string
  updatedAt: string
}

export interface PracticeRecord {
  id: string
  mistakeId: string
  source: PracticeSource
  result: 'correct' | 'wrong' | 'unknown'
  variantStem: string | null
  variantAnswer: string | null
  gradingSource: GradingSource | null
  examId: string | null
  note: string | null
  ts: string
}

export interface PaperExamItem {
  mistakeId: string
  shortId: string
  order: number
  stem: string
  answer: string | null
  solution: string | null
  questionType: 'choice' | 'fill' | 'judge' | 'essay'
  blankHeightPx: number | null     // null 表示按题型自动计算
  attempts: Array<{ ts: string; result: 'correct' | 'wrong' | 'unknown' }>
}

export interface PaperExamRecord {
  id: string
  title: string
  status: 'generated' | 'completed'
  items: PaperExamItem[]
  createdAt: string
  completedAt: string | null
}

export interface UserPreferences {
  confirmBeforeImport: boolean
  dedupThreshold: number           // 默认 0.90（范围 0.50..1.00）
  masteryThreshold: number         // 默认 50（范围 30..95）
  enableSvgAnimation: boolean      // 默认 false
  enableGeoGebra: boolean          // 默认 false
  paperTierLabels: string[]        // 难度分组标签，默认 ["基础", "提高", "其他"]；旧值 A卷/B卷 读取时自动映射
}
```

### 2.2 存储目录布局（`JsonHomeworkStore`）
在既有 `<storageDir>`（默认 `<DSH_HOME or ~/.dsh>/storages/kidpilot-state`）下保持兼容并按集合分文件保存：

```text
kidpilot-state/
├── sessions/          # 既有单次作业会话 JSON（不变）
├── notebooks.json     # 错题本列表（启动时若不存在则自动创建默认“数学”本）
├── mistakes.json      # MistakeItemRecord[]（按 shortId 建内存索引）
├── practices.json     # PracticeRecord[]
├── exams.json         # PaperExamRecord[]
└── preferences.json   # UserPreferences
```

**并发与原子写入要求**：
- 所有写入操作经由插件内串行 Promise 队列（`writeQueue`）执行，先写 `<file>.tmp`，再 `rename` 覆盖目标文件，避免半截 JSON 损坏。
- `SqliteHomeworkStore` 同步建立对应 5 张表（`notebooks`、`mistakes`、`practices`、`exams`、`preferences`），并在 `mistakes(shortId)`、`practices(mistakeId, ts)` 上建索引；两种后端共享完全一致的单元测试套件。

---

## 3. 核心纯函数与算法设计

### 3.1 三态自动推导（`review-engine.ts`）
保证列表、详情、统计、组卷口径 100% 一致：

```ts
export function deriveReviewState(
  item: Pick<MistakeItemRecord, 'masteryProb'>,
  practices: PracticeRecord[],
  masteryThreshold = 50,
): ReviewState {
  const effective = practices.filter(p => p.result === 'correct' || p.result === 'wrong')
  if (effective.length === 0) return 'new'
  if (item.masteryProb === null || item.masteryProb < masteryThreshold) return 'reviewing'
  return 'mastered'
}
```

### 3.2 艾宾浩斯间隔调度（`review-engine.ts`）
固定间隔表：`const REVIEW_INTERVAL_DAYS = [1, 2, 4, 7, 15, 30] as const`

- **首次入库**：`reviewRound = 0`，`nextReviewAt = today`（立即进入今日复习队列）。
- **记录做对（`correct`）**：
  - `nextRound = Math.min(6, currentRound + 1)`
  - 若 `nextRound === 6` 且此前已连续做对 5 轮：`nextReviewAt = null`（毕业，不再排入到期队列）；否则 `nextReviewAt = today + REVIEW_INTERVAL_DAYS[nextRound - 1]` 天。
- **记录做错（`wrong`）**：
  - `nextRound = 1`，`nextReviewAt = today + 1` 天（重置回第 1 轮，同时刷新 `updatedAt`）。
- **今日复习排序**：筛出 `nextReviewAt !== null && nextReviewAt <= endOfToday(tz)`，按 `nextReviewAt ASC, createdAt ASC` 排序（最早到期的排在最前）。

### 3.3 掌握度规则兜底估算（`review-engine.ts`）
优先采用 AI 评估值（`masterySource: 'ai'`）；若 AI 未返回或失败，使用确定性加权规则兜底（`masterySource: 'rule'`）：
- 按时间从旧到新遍历有效作答（`correct=1`, `wrong=0`），使用指数衰减权重（最近一次权重最高），再对样本数施加置信收缩（单次做对不直接给 100%，而是约 `56%`；先错后对约 `55%~65%`）。

### 3.4 相似度判重与默认难度分组（`dedup.ts`）
- **文本规范化**：转小写 → 去空白与常见标点 → 统一全角/半角数学符号（`−`/`-`、`×`/`*`、`÷`/`/`）。
- **相似度计算**：基于字符 2-gram Jaccard 相似度（或 Dice 系数），零外部依赖、中文数学题干稳定。
- **命中策略**：当最高相似度 `>= prefs.dedupThreshold`（默认 `0.90`）时返回候选 `shortId` 与对比摘要；用户确认合并后不新增卡片，而是写入一条 `source: 'dedup_reerror', result: 'wrong'` 的练习记录并重置复习轮次。判重只比较题干：若本次错误作答与原错题的 `wrongAnswer` 不同，则**不覆盖**原 `wrongAnswer`，而是把本次错答写入该练习记录的 `wrongAnswer` 字段，错题详情的「历史错误作答」与时间线会分别展示每次错答；仅当原错题没有错误作答时才用本次值补齐。
- **默认难度分组映射**：未显式指定 `paperTier` 时，`difficulty <= 3` 默认 `'基础'`，`difficulty >= 4` 默认 `'提高'`；旧数据中的 `A卷`/`B卷` 由 `migratePaperTierLabel()` 在读取错题与偏好时自动映射为 `基础`/`提高`（自定义标签原样保留），下次写回时落盘。
- **短 ID 生成**：使用 `crypto.randomBytes` 从 `23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz` 生成 6 位唯一 ID，冲突时重试。

### 3.5 A4 离线打印 HTML 渲染（`exam-builder.ts`）
- 纯服务端模板生成自包含 HTML（内嵌 `@media print` 与 A4 边距样式，不依赖外部 CDN）。
- 支持参数：`includeAnswerSheet`（默认 `false`）、`blankMode` (`'auto' | 'none' | 'sm' | 'md' | 'lg'`)。
- **自动留白高度**：`choice`/`judge` = `36px`、`fill` = `64px`、`essay` = `128px`；支持单题覆盖 `blankHeightPx`。
- 每题右上角强制渲染等宽灰字 `来源 ID: <shortId>`，与 `exams.json` 一一对应。
- **安全转义**：所有题干、答案、标题写入 HTML 前必须经过 HTML 实体转义，防止 XSS。

### 3.6 练习答案判定（`solve.ts` / `route.ts`）

- **原则**：参考答案只是辅助材料，**不**与练习作答做字面/字符串直接比对；判对错统一交给 AI（宿主 DSH 的 LLM 服务）。
- **入口**：`POST /kidpilot/api/grade-answer`，入参 `{ stem, studentAnswer, referenceAnswer? }`；服务端调用 `gradeAnswer()`，模型按 `correct | partial | incorrect` 返回结论与不超过 60 字的理由（`reason`）。
- **Prompt 约束**：明确告知模型“参考答案只作辅助参考，等价写法同样算对，参考答案本身也可能有误，应以题目本身为准独立判断”。
- **落库**：举一反三保存练习时，AI 判定写 `gradingSource: 'llm_inferred'`（界面标签「AI 判定」），`partial` 按 `wrong` 记录；AI 不可用或调用失败时，可由家长人工判定（`gradingSource: null`，备注「家长判定」）。
- **历史兼容**：旧数据中的 `gradingSource: 'deterministic'` 仅以「旧版直比」展示，不再产生新的直比记录；错题入库不再默认写入 `gradingSource`，详情页不再展示「判分来源」，参考答案卡标注「仅供参考」。
- **启发辅导**：辅导中由学生自评产生的练习记录不带 `gradingSource`（不再冒充 AI 判定）。

### 3.7 知识点、筛选标签与难度分组（`route.ts` / `domain.ts` / `client/index.cjs`）

- **三个互不混用的概念**：
  - `canonicalTopicIds`：课标知识点，必须来自课程数据（格式 `@author/project:raw_id`），由 `/curriculum/topics` 搜索与勾选，或由 AI 调 `mcp__kidpilot__search_topics` 匹配后写回。
  - `customKnowledgePoints`：不在课程数据里的自定义知识点（纯文本，≤30 条、每条 ≤80 字），允许与 `canonicalTopicIds` 同时存在。
  - `topicTags`：用户自建的 `#` 筛选标签（如「乘法应用题」），只用于错题本筛选与统计，不参与知识点判定。
- **难度分组 `paperTier`**：按难度自动推导的默认分组（1–3 星 → `基础`，4–5 星 → `提高`），界面统一称「难度分组」，标签文案可在设置里改（`paperTierLabels`）；仅用于错题本筛选与详情展示，不参与掌握度与判分。旧版本写入的 `A卷`/`B卷` 在读取错题与偏好时自动映射为 `基础`/`提高`（`dedup.ts` 的 `migratePaperTierLabel`），自定义标签不受影响。
- **`GET /kidpilot/api/curriculum/topics`**：代理 `mcp__kidpilot__search_topics`（`query / subject / grade / limit≤50 / offset`，`response_format: 'json'`），返回 `{ available, items[{id,name,subject,grade,semester,domain,chapter,type,description}], total, offset, returned }`；`subject` 用 `math/chinese/english/biology`，`grade` 用 `1-12` 或 `学前`。当长中文短语（如「乘法应用题」）精确匹配为空且长度 ≥3 时，按 2 字分片依次重试，命中后返回 `loosenedQuery` 供界面提示。
- **`GET /kidpilot/api/curriculum/resolve?ids=a,b`**：逐个调用 `mcp__kidpilot__get_topic` 解析名称（最多 30 个），未知 ID 返回空 `name` 由前端退回显示规范 ID 短名；课程服务未挂载时返回 `503 KIDPILOT_CURRICULUM_UNAVAILABLE`。
- **AI 判断**：详情页「AI 判断知识点」按钮把题干、科目、年级与现有知识点/先修知识点拼成提示语交给对话，要求 AI 先 `mcp__kidpilot__search_topics` 匹配知识点，再用 `mcp__kidpilot__get_topic` / `mcp__kidpilot__get_prerequisites`（`direction: prerequisites`、`depth: 1`）挑出 1–3 个直接先修知识点，最后调用 `kidpilot_set_mistake_topics` 同时写回 `canonicalTopicIds`、`prerequisiteIds` 与 `customKnowledgePoints`，不改动原题；没有可用先修时传空数组，不得编造 ID。
- **手动关联**：详情页「手动关联知识点」面板同时管理三类数据——搜索结果的勾选框设为本道题的 `canonicalTopicIds`，结果行右侧「设为先修」按钮设为 `prerequisiteIds`，面板底部输入框写入 `customKnowledgePoints`；勾选、设为先修与自定义输入都会实时反映到上方知识点卡片的「直接关联知识点 / 先修知识点 / 自定义知识点」三组里，面板内不再单独罗列已选清单，取消即丢弃本次修改，保存时一次性 PATCH 三个字段。知识点卡片中的标签不提供逐个 `×` 移除，只能通过「手动关联知识点」取消勾选（或由「AI 判断知识点」重新写回）来调整；节点名称优先用 `/curriculum/resolve` 解析出的中文名，解析不到时退回规范 ID 短名。界面不再出现「先修链 / 知识链」的说法，先修关系统一称为「先修知识点」。

---

## 4. 新增错误码与领域工具契约

### 4.1 新增错误码（`errors.ts`）
保留既有 6 个错误码，新增：
- `KIDPILOT_MISTAKE_NOT_FOUND`：指定 `mistakeId` 或 `shortId` 不存在。
- `KIDPILOT_EXAM_NOT_FOUND`：指定 `examId` 不存在。
- `KIDPILOT_DUPLICATE_DETECTED`：调用严格入库时命中相似题（返回候选 `shortId` 与相似度，供前端弹出确认卡）。
- `KIDPILOT_NOTEBOOK_NOT_FOUND`：指定 `notebookId` 不存在。
- `KIDPILOT_OCR_UNAVAILABLE` / `KIDPILOT_OCR_FAILED`：OCR MCP 未挂载或调用失败。
- `KIDPILOT_LLM_UNAVAILABLE` / `KIDPILOT_LLM_FAILED`：宿主未提供可用文本模型，或“重新生成解答”调用失败/超时。
- `KIDPILOT_CURRICULUM_UNAVAILABLE` / `KIDPILOT_CURRICULUM_FAILED`：课程数据 MCP（`mcp__kidpilot__*`）未挂载或调用/解析失败。

### 4.2 新增领域工具（`tools.ts`）

| 工具名 | 作用 | 关键输入 | 关键输出 |
| --- | --- | --- | --- |
| `kidpilot_upsert_mistake` | 写入新错题，或在命中判重且 `mergeIfDuplicate=true` 时合并为再错记录 | `notebookId?`, `stem`, `answer?`, `solution?`, `wrongAnswer?`, `mistakeType?`, `mistakeTypes?`, `subject?`, `difficulty?`, `paperTier?`, `gradeTerm?`, `topicTags?`, `canonicalTopicIds?`, `mergeIfDuplicate?` | `action` (`"created" \| "merged"`), `mistakeId`, `shortId`, `reviewState`, `similarity?` |
| `kidpilot_get_review_queue` | 获取今日到期复习队列（按最早到期优先） | `notebookId?`, `limit?` | `dueCount`, `items[]`（不含未解锁参考答案） |
| `kidpilot_record_practice` | 记录辅导/变式/手动/试卷练习结果并刷新掌握度与复习轮次 | `mistakeId`, `source`, `result`, `variantStem?`, `variantAnswer?`, `gradingSource?`, `examId?`, `note?` | `mistakeId`, `reviewState`, `masteryProb`, `reviewRound`, `nextReviewAt` |
| `kidpilot_create_exam` | 按错题 ID 列表生成可打印试卷 | `title?`, `mistakeIds[]` | `examId`, `status` (`"generated"`), `itemCount` |
| `kidpilot_submit_exam_results` | 批量回填试卷作答并同步至每道来源错题 | `examId`, `results[]` (`{ mistakeId, result }`) | `examId`, `status` (`"completed"`), `updatedMistakeIds[]` |
| `kidpilot_set_mistake_topics` | 替换一道错题的课标知识点 / 自定义知识点 / 先修知识点（三者至少传一个；未传的字段保持不变） | `mistakeId`, `canonicalTopicIds?`, `customKnowledgePoints?`, `prerequisiteIds?` | `mistakeId`, `shortId`, `canonicalTopicIds`, `customKnowledgePoints`, `prerequisiteIds` |

**与既有防剧透机制协同**：
- 当错题通过 `kidpilot_create_homework_session` 关联到单题启发辅导时，辅导阶段 `pending` / `hint_1`..`hint_3` 继续受 `kidpilot_get_tutor_context` 门控保护，绝不向模型或学生前端返回 `standardAnswer` 与 `fullSolution`。

---

## 5. 工作台 HTTP 路由规范（`route.ts`）

所有路由挂载在现有 DSH 插件路由前缀下（例如 `/api/kidpilot/...`），返回统一 JSON `{ ok: true, data }` 或 `{ ok: false, error: { code, message } }`：

| 方法与路径 | 用途 | 对应视图 |
| --- | --- | --- |
| `GET /api/kidpilot/overview` | 获取错题本数、累计错题、今日待复习角标数 | 顶栏 / `录入` |
| `GET /api/kidpilot/intake/config` | 返回上传上限、OCR 与宿主 LLM 可用状态 | `录入` 人工确认 |
| `POST /api/kidpilot/intake/recognize` | 调用 `ocr_parse_page`（固定 `lowContrastHandwriting: true` 以识别浅色铅笔手写）并把 OCR Markdown 规范化为 Markdown/LaTeX 草稿；`pages[].images` 中的插图裁剪保存为 `uploads/img_fig-<hash>.<ext>` 并内嵌为 Markdown 图片，缺失时退回 `[图]` 占位并提示；带 `作答：`/`我的答案：`/`学生作答：`/`错误作答：`/`答：`/`答案：` 标签的行会拆入 `wrongAnswer`（`参考答案：` 等参考类标签保留在题干） | `录入` 人工确认 |
| `POST /api/kidpilot/intake/recognize-region` | 接收确认弹窗“识别手写作答”裁剪出的 `dataUrl`（PNG/JPEG/WebP，受 `maxUploadImageBytes` 限制），写入 `ocrInputDir` 临时文件后调用 `ocr_recognize_region`（`mode: ocr\|formula\|table`，默认 `ocr`），返回 `{ text, confidence, mode }` 并清理临时文件；未挂载区域识别工具时返回 `KIDPILOT_OCR_UNAVAILABLE` | `录入` 人工确认“识别手写作答” |
| `POST /api/kidpilot/intake/solve` | 通过宿主 `ctx.llm` 生成参考答案与分步解析（`KIDPILOT_LLM_UNAVAILABLE` / `KIDPILOT_LLM_FAILED`） | `录入` 人工确认“重新生成解答” |
| `POST /api/kidpilot/mistakes/check-dup` | 预检新题干与现有错题库的相似度 | `录入` 人工确认 |
| `POST /api/kidpilot/mistakes` | 创建或合并错题（难度分组默认 `基础/提高` 推导） | `录入` / `错题本` |
| `GET /api/kidpilot/mistakes` | 支持 `q`、`gradeTerm`、`status`、`tag`、`paperTier` 筛选 | `错题本` |
| `GET /api/kidpilot/mistakes/:id` | 获取单题详情、先修知识点 ID、掌握度与练习时间线（家长与学生视角都可看到参考答案） | `错题详情` |
| `PATCH /api/kidpilot/mistakes/:id` | 编辑题干、错误作答、参考答案、错因多选、科目、年级学期、难度分组、筛选标签（`topicTags`）、课标知识点（`canonicalTopicIds`）与自定义知识点（`customKnowledgePoints`） | `错题详情` |
| `GET /api/kidpilot/curriculum/topics` | 搜索课程数据知识点（代理 `search_topics`，长短语无结果时按 2 字分片兜底并返回 `loosenedQuery`） | `错题详情` 知识点「手动关联」 |
| `GET /api/kidpilot/curriculum/resolve` | 解析 `canonicalTopicIds` 的中文名称（代理 `get_topic`，≤30 个） | `错题详情` 知识点卡 |
| `DELETE /api/kidpilot/mistakes/:id` | 删除错题及其关联练习记录 | `错题详情` |
| `POST /api/kidpilot/mistakes/:id/practices` | 记录一次练习/变式/启发结果 | `详情` / `复习` |
| `GET /api/kidpilot/review/today` | 获取到期复习队列 | `今日复习` |
| `GET /api/kidpilot/stats/errors` | 错题存量、三态进度、薄弱知识点 Top 10、趋势 | `统计`（错题） |
| `GET /api/kidpilot/stats/practices` | 练习次数、正确率、26 周热力图、反复错题 Top 10 | `统计`（练习） |
| `GET /api/kidpilot/exams` | 试卷列表（含 `generated` / `completed` 状态） | `试卷` |
| `POST /api/kidpilot/exams` | 创建试卷 | `错题本` / `试卷` |
| `GET /api/kidpilot/exams/:id` | 试卷详情与各题作答历史 | `试卷详情` |
| `POST /api/kidpilot/exams/:id/results` | 批量回填试卷作答并同步原错题 | `试卷详情` |
| `GET /api/kidpilot/exams/:id/print` | 返回自包含 A4 打印 HTML（`?answers=0\|1&blank=auto\|sm\|md\|lg`） | `A4 打印预览` |
| `GET /api/kidpilot/preferences` / `PUT` | 读取与保存偏好设置 | `设置` 弹窗 |
| `GET /api/kidpilot/backup/export` / `POST /import` | 完整 JSON 数据备份导出与校验导入 | `设置` 弹窗 |

**路由安全校验**：
- `:id` 参数校验格式，禁止路径穿越（`..`、`/`、`\`）。
- 导出/导入接口校验 schema 版本与最大字节上限，拒绝未知字段或超大负载。
- 参考答案对家长与学生视角均可见，不再由 `studentCollapseAnswers` 折叠；旧备份里的该字段会被忽略。防剧透只保留在启发辅导流程中。

---

## 6. 前端工作台实现指引（对齐 `docs/prd/prototype/index.html`）

1. **视觉 Token 统一**：
   - 背景 `#F4F6FA`、卡片 `#FFFFFF`（圆角 `12px~14px`，边框 `#E5E9F0`）、主色 `#3B5BDB`。
   - 语义色条：`status-mastered`（`#16A34A`）、`status-reviewing`（`#4F46E5`）、`status-new`（`#D97706`）、`wrong/delete`（`#E11D48`）。
   - 禁止在界面文案中出现内部英文状态码（如 `graded`、`hint_1`、`llm_inferred`）或规范 ID 前缀（`@xiaoyang111222/...`），统一转换为中文标签（如`第 1 步思路`、`AI 判定`、`家长判定`）。
2. **导航自适应**：
   - `>= 820px`：单层顶部横向导航栏（`录入`、`错题本`、`复习`+数字角标、`知识点`、`统计`、`试卷` + 右侧 `学生/家长视角` 切换与 `⚙` 设置）。
   - `< 820px`：固定底部 6 项导航栏，隐藏顶部 Tabs。
3. **关键交互组件清单**：
   - 录入页：3 段式入口切换（图片上传 / 手动输入 / 直接录入）；图片支持点击、拖拽、多选、粘贴与拍照，批量累积至 `maxIntakeImages`（默认 200 张）；添加后自动逐张上传并调用 `ocr_parse_page`，纯逻辑拆题生成草稿；录入视图切换页面时保持挂载，保留待处理图片、识别进度与未确认草稿；AI 识别结果必须经人工确认弹窗（可编辑、批量设置错题本、判重对比）后才写入错题本；确认弹窗“错误作答”旁提供“识别手写作答”（打开后按钮变为带 X 图标的“关闭识别”，面板顶部为“识别所选区域/清除框选”，原图按 100% 宽度显示），在原图上拖动框选学生手写区域后仅识别该裁剪块并填入“错误作答”（PaddleOCR-VL 整页解析会把印刷与手写混排为普通文本，无法自动区分）；录入表单不出现难度分组、判分来源、OCR 置信度、课标/先修知识点 ID 等非用户填写项；难度单独占行，年级/学期位于科目左侧，筛选标签（`#tag` 语法，按 `#` 切割）与“放入错题本”同行；放大浮窗默认 100%、可拖动且右下角可调整窗口长宽；手动输入与直接录入不调用 OCR。
   - 错题集：3 列响应式网格、左竖状态色条、短 ID 一键复制 Toast、多选浮动批量组卷条。顶部筛选卡分两行：第一行左侧为定宽 300px 的搜索框（仅按题干与短 ID 搜索，带清空按钮，不搜索知识点/标签），右侧显示「共 N 道错题 / 筛选出 N / M 道」；第二行为带标题的筛选字段「年级/学期」「科目」「状态」「错因」「知识点」「标签筛选」（筛 `topicTags`，默认项「全部」）与「难度分组」胶囊组；除「创建日期」外各筛选项均支持多选（同一字段内任一命中），有筛选条件时末尾出现「清空筛选」。
   - 详情页：双栏卡片布局。左栏自上而下为 **题目**、**知识点**（独立卡片，固定三组：直接关联知识点（`canonicalTopicIds`）→ 先修知识点（`prerequisiteIds`）→ 自定义知识点（`customKnowledgePoints`），标签只读、不带 `×` 移除；「手动关联知识点」打开搜索面板，勾选框加入直接关联、结果右侧「设为先修」加入先修、底部输入框写自定义，勾选结果实时预览在三组中，取消丢弃、保存后生效；「AI 判断知识点」把提示语交给对话让 AI 查库后把三类一起写回）、**试题信息**（错题集/科目/年级学期/难度分组/日期 + 用户 `#` 筛选标签的展示与增删）、**参考答案**（「仅供参考」）；右栏自上而下为 **已掌握概率**（规则兜底 `?` 说明、数字旁大号状态徽标、手动记录做对/做错）、**错误解答与错因**、**练习与变式历史**（默认收起，点击展开）。另有防剧透启发辅导弹窗、举一反三变式弹窗。
   - 试卷打印页：`@media print` 隐藏所有导航与工具栏，仅输出纯白 A4 纸面区域。

---

## 7. 测试与验收计划

1. **单元测试（`tests/`）**：
   - `review-engine.test.ts`：覆盖三态推导边界（0 条记录、49% vs 50%、无评估值兜底）、艾宾浩斯 `1/2/4/7/15/30` 轮次推进、做错重置回第 1 轮、连续 6 轮毕业。
   - `dedup.test.ts`：覆盖全角/半角数学符号规范化、90% 阈值边界命中/未命中、1~3 星→基础/4~5 星→提高默认映射与 A卷/B卷 旧值迁移、6 位短 ID 唯一性与去混淆字符集。
   - `exam-builder.test.ts`：覆盖 HTML 转义防 XSS、默认不含答案页、来源短 ID 必现、自动留白高度映射。
   - `store-v2.test.ts`：`JsonHomeworkStore` 与 `SqliteHomeworkStore` 的 CRUD、原子写入、重启恢复、重复导入合并追加记录与试卷回填一致性。
   - `intake.test.ts`：覆盖 OCR 多题拆分、章节标题过滤、学生作答提取、置信度推导，以及“识别失败不虚构草稿”。
2. **集成测试（`tests/index.test.ts`）**：
   - 覆盖 Cordis 插件挂载、新旧工具并存注册、新路由读写闭环、`KidPilotError` 稳定错误码返回、卸载与 HMR 重载无泄漏。
3. **构建与契约校验**：
   - 执行 `npm run check`（TypeScript 严格模式 + Vitest 全绿）。
   - 执行 `npm run build` 确认 `apps/dsh-plugin/lib/` 输出正常。
   - 执行 `dsh --profile web --dump-config` 验证补丁配置无硬编码路径与密钥。

---

## 8. 分阶段落地清单

- [x] **Phase 1：纯逻辑与存储层**（`types.ts`、`errors.ts`、`config.ts`、`review-engine.ts`、`dedup.ts`、`exam-builder.ts`、`stats.ts`、`store.ts` + 全部单元测试）
- [x] **Phase 2：领域工具与 HTTP 路由**（`tools.ts` 新增 5 个工具、`route.ts` 扩展 17 个工作台端点 + 集成测试；另含辅导、上传与错题本管理端点）
- [x] **Phase 3：前端工作台重构**（按 `docs/prd/prototype/index.html` 迁移 `client/index.cjs`，接通真实 API、LaTeX 排版与 A4 打印）
- [x] **Phase 4：端到端验收与文档同步**（跑通 `拍照/文字 → 人工确认/判重 → 错题本 → 启发辅导 → 今日复习 → 组卷打印 → 结果回填 → 统计更新`，同步更新根 `README.md` 与 JSDoc）
