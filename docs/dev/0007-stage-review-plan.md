# ADR 0007: 学习阶段复习计划（计划调度 × 材料上下文 × AI 排期）

- **状态**：Accepted / Implemented（后端领域模型与路由已实现；2026-12-29 前端扁平化交互已迁移落地到 `apps/dsh-plugin/src/client/index.cjs`，见 [PRD](../prd/stage-review-prd.md) 与 [prototype/stage-review/README.md](../prd/prototype/stage-review/README.md) §4.1）；本文后端模型、路由与排期约束不变。
- **日期**：2026-12-27（2026-12-29 扁平化交互修订）
- **关系**：取代已删除的旧 ADR 0006（错题今日计划，已清理）；复用 [ADR 0003](0003-ai-workspace-runtime.md) 的统一 AI 运行时与 `applyResult`、[ADR 0004](0004-ai-product-decisions.md) 的 Hub / Agent 抽屉 / 文案与回退基线、[ADR 0005](0005-multi-turn-ai-runtime.md) 的多轮 `tutor`；不新增对话运行时，不改 Agent loop。

## 1. 背景

复习的真实形态是**计划调度**：从今天到期中/期末，把要复习的内容切成每天的小 sprint（chunk），避免期末临时抱佛脚。可用的原料有两类：家长/孩子手动设定的**学期进度**（学科、学期、开始/期中/结束日期、单元范围；界面称「复习周期」，旧称开学/期中/期末）和**用户上传的材料**（教辅材料（如针对性练习、讲义、试卷、作业、笔记））与错题、练习记录；平台另有课程 MCP 的教材目录、知识点、先修与题库。

已实现的 ADR 0006 是**错题中心的每日计划**：候选 = 到期错题，计划项带 `mistakeId`，记忆排期逐题算到期，每天进页面现生成。它没有「计划」对象、不接材料、不接教学进度、把错题当主料。需求方已拍板：**彻底替换并删除旧计划**；复习计划由 AI 结合上传材料与学情统一生成，默认提供期中/期末模板并支持自定义专项计划，AI 直接生效、家长可改，材料作为计划的统一上下文固化，错题为辅助材料。以下记录关键取舍。

## 2. 决策

### 2.1 领域模型：学期进度 → 学习阶段 → 复习计划 → 逐日 sprint

- **`TermProgress`（学期进度，手动）**：`subject`、`gradeTerm`（如「三年级上」）、`grade`/`term`（对齐课程 MCP 的 `grade` 与 `term: 1|2`）、`dates { start, midterm|null, end }`、教材引用（`get_study_outline` 的 dataset/book/textbook_id 与版本信息）、`units[]`（`chapterId`、标题、顺序、页数/题量/数据提示、`stage: 1|2|null`、快照的 `topics[] { id, name, hasDiagnostic?, questionCount?, caveat? }`）、`status: 'active' | 'archived'`。每个学科同一时间至多一条 `active`。
- **学习阶段**不单独存储，由纯函数 `deriveStages(progress, today)` 派生：有期中 → 阶段Ⅰ（start—midterm）、阶段Ⅱ（midterm—end）；无期中 → 单一阶段；含阶段状态（未开始/进行中/已结束）与距节点天数。阶段日期到点自动推进；旧阶段归档不删证据。
- **`ReviewPlan`（复习计划，一等对象）**：`id`、`title`、`kind: 'midterm' | 'final' | 'custom'`、`subject`、`gradeTerm`、`range { unitIds[], topicIds[] }`、`startDate`、`endDate`、`dailyMinutes`、`dailyTasks`、`skipWeekdays[]`、`status: 'generating' | 'active' | 'completed' | 'archived'`、`source: 'ai' | 'rule'`（生成来源；`generating` 时为空）、`context`（见 2.3）、`phases[]?`、`sprints[]`、`revision`（每次快照变更 +1）、`aiRunId?`、`generatedAt`、`replannedAt?`、`replanCount`、`autoReplanDate?`（自动重排限次用）、`createdAt`、`updatedAt`。
- **`ReviewSprint`**：`{ date: 'YYYY-MM-DD', items: PlanItem[] }`。计划把**整个时间跨度**的 sprint 一次性排好（AI 生成 + 服务端校验；规则可兜底），不是每天现算。
- **`PlanItem`**：`id`、`topicId`、`topicName`、`taskKind: 'diagnose' | 'practice' | 'mistake-fix' | 'check'`、`questions: QuestionRef[]`（1–2 道，见下）、`tier: 'focus' | 'core' | 'bonus'`、`mode: 'together' | 'solo'`、`reason`（≤24 字）、`reasonCodes[]`、`estMinutes`、`state: 'pending' | 'done' | 'skipped'`、`result: 'correct' | 'partial' | 'wrong' | null`、`attemptId?`。**已完成/过期任务不随重排改动**。
- **`QuestionRef`**：`refKind: 'material' | 'bank' | 'mistake'`，以及 `materialId? / materialQuestionId?`、`questionId?`（课程 MCP 题库）、`mistakeId?`；另含**服务端题目快照**（题干、选项、答案、解析、材料类别标签、是否必做），计划快照自带题面，离线与课程 MCP 不可用时仍可作答与判定；**答案/解析永不下发到作答提交前的客户端**。不区分材料来源。
- **证据（状态唯一来源）**：`ReviewAttempt`：`{ id, planId, planItemId, topicId, refKind, questionId?/mistakeId?/materialId?, result, wrongAnswer?, source: 'material' | 'bank' | 'mistake' | 'manual', practiceId?, ts }`；另有 `TopicOverride`（家长手动标「已掌握」，记录来源与时间）。知识点状态由纯函数 `deriveTopicState(topicId, attempts, overrides)` 派生（未开始 / 学习中 / 巩固中 / 已掌握，连续 2 次正确且跨自然日 → 已掌握；答错回退）。
- **`ReviewMaterial`（材料）**：见 2.3。
- **今日计划**不做独立持久化：由纯函数 `resolveTodayPlan(plans, attempts, prefs, today)` 合并所有 `active` 计划当日 sprint、套用全局上限、派生徽标与每项的状态/结果；徽标 = 合并后 `focus`+`core` 的 `pending` 数。

### 2.2 计划即排期：整份计划一次生成，今日只是切片

- **创建**：前端交互为扁平化入口（首次「开始复习卡」1 屏提交、之后「新增学科安排 / 新建专项安排」单屏弹窗），**每个学科**先 `POST /review/progress`（必含 `gradeTerm`、`dates`、`units[]`）再 `POST /review/plans`（带 `progressId`）；前端串行扇出，不拆向导。模板（期中复习 / 期末复习只决定默认单元/知识点范围与标题，不再要求或推算任何期中/期末日期：期中默认选前半部分单元，期末选全部单元；日常巩固/自定义专项训练：学科 + 范围（单元/知识点 `range.unitIds/topicIds` 或已解析材料主题）+ 起止或天数）→ 参数 →（可选）材料上下文 → 生成。**`custom` 至少要有范围或已解析材料，不能只传 `subject`**；`midterm/final` 仍需先有对应学科 progress。`TermProgress.dates.midterm` 仅保留给旧数据的阶段展示，不参与新计划创建/默认截止日。
- **生成**：AI one-shot `review-plan` 产出 `phases?` 与逐日 `sprints`（日期、每项知识点/任务类型/题目白名单引用/分层/模式/分钟/理由与理由码）。服务端 `validatePlanDraft(draft, input)` 做**硬约束**校验：计划跨度 ≤ 60 天（含首尾）；日期在 `[max(今天, 起始日), 截止日]` 且避开 `skipWeekdays`；每日分钟 ≤ `dailyMinutes`、任务数 ≤ `dailyTasks`、每天至少 1 个必做；知识点 ∈ 范围、题目 ∈ 该计划白名单（不得编题）；范围内每个有可用题的知识点至少覆盖 1 次；标记必做的教辅材料题全部至少出现 1 次；同一道题同一天不重复、同一知识点同一天 ≤1 项；`已掌握` 知识点只能排 `check`（不再限制在末尾 7 天）；不把范围靠后的知识点排在靠前的之前；**每个可排日期都必须有任务，不能留空**——题量/知识点很少的重复练习计划可以在不同日期重复使用同一题。校验失败 → repair 一次 → 仍失败则 `buildRuleSchedule(input)` 规则排程（同一批约束、确定性铺开），`source: 'rule'`。AI 不可用同样规则兜底。
- **直接生效**：校验通过（`source: 'ai'`）或规则排程（`source: 'rule'`）即写入计划并置 `active`；当天若有今日 sprint 立即成为今日任务。`applyResult` 用 `revision` 做乐观并发：仅当计划在生成期间未被编辑/重排时才写入，否则丢弃本次结果并保留用户改动。
- **今日合并**：`resolveTodayPlan` 合并所有 `active` 计划今天的 sprint，并按全局上限（100 项 / 120 分钟，与单计划每日节奏上限一致）以「先全部 `focus/core`、再用剩余额度放 `bonus`；计划间按主计划（midterm/final）> custom、先创建优先」截取；被截取的任务在计划总览提示家长调整。每项带所属计划标签。
- **变更与保护**：任何编辑（日期/范围/预算/材料/暂停）、新材料、新错题**不改当天**；重排只作用于**明天起**。手动「重排剩余」每日最多 3 次（`replanCount`），保留已完成项；自动重排见下。
- **未完成与落后**：过期未完成的 `pending` 任务标记为「过期」且**不累积、不顺延**（`resolveTodayPlan` 只取当天 sprint）。进入新一天时调用 `needsReplan(plan, today)`：若剩余可用日无法在截止前覆盖剩余内容（按剩余知识点 × 剩余题量 × 每日预算估算），自动重排明天起的剩余 sprint（AI 优先、失败规则；每日最多 1 次，记 `autoReplanDate`；保留已完成项与今日 sprint；今日页给温和提示）。截止日到后计划置 `completed`，未覆盖项进计划报告。
- **为什么不每日现算**：用户要的是「先有计划，再有今天」；每日现算看不到节奏、无法避免期末抱佛脚，也会让 AI 调用每天抖动（旧 ADR 0006 的「按日快照」被整份计划快照取代）。

### 2.3 材料上下文：上传、解析与固化

- **材料种类**：`kind: 'supplement' | 'handout' | 'exam' | 'worksheet' | 'notes' | 'other'`，界面统一用中文类别；材料**不区分来源**（不记录/不区分老师发布或其他来源），只保留是否标为必做（`required: boolean`，可带 `note` 如「周五前做完」）。入口：拍照/图片、PDF、文本粘贴、真实文件；也可从错题集/试卷/课标题库引用（仅引用 ID，作为上下文条目）。
- **处理链**：图片/PDF 先走既有 **OCR MCP** 得文本（隐私提示沿用：内容会发送到已配置端点）；文本再由新的 one-shot AI feature **`material-parse`** 结构化提取：`{ title, kind, summary, knowledgePoints[{ name, canonicalId? }], questions[{ id, stem, choices?, answer?, solution?, knowledgePoints[], required }] }`。`validateResult` 校验字段、长度与 canonical ID 格式；`applyResult` 写回材料解析结果并生成新 `parsed.version`（幂等：同 run 只写一次）；失败可重试、跳过该材料或手动粘贴/修正文本（手动修正也生成新版本）。OCR 失败不阻塞其余流程。
- **解析版本与固化**：材料每次解析/手改产生 `parsed.version`（含文本、题目、知识点、摘要、`parseRunId`、`status`）。创建/编辑计划时选定材料 → 计划 `context` **内联固化**所选版本的题目白名单、知识点映射、摘要与必做题 ID（`context.materials[].snapshot`），不只是一串引用；因此之后在材料库里修改/删除材料**不会**改变已生成计划。家长点「同步上下文」时才用最新版本替换快照并（可选）触发重排明天起的剩余 sprint。
- **内容优先级**：`material`（标为必做的材料题全部入计划；不区分材料来源）→ `mistake`（未消除错题，`mistake-fix`，每 sprint 不过半、不作 focus）→ `bank`（课程 MCP `get_questions` / `diagnostic_question`；带 `pending_spot_check` / 未复核提示的默认不启用，家长显式确认后可用）→ 都没有则该知识点不排任务，计划总览标「暂无可用题目」。错题按 `canonicalTopicIds` 归属知识点，缺失时按 `topicTags`/学科/年级学期尽力匹配；匹配不上不进计划。
- **题面与答案**：题目快照存在服务端计划/材料里；接口对客户端只下发题面与选项，答案/解析仅在判定后（或家长视角）返回。材料里没有答案的题走 AI 语义判定或家长判定并标注来源；家长视角提示「答案来自上传材料，请核对」。
- **答错回收**：材料题/题库题答错 → 自动 `createMistake`（来源标注「阶段复习」+ 所属计划/材料，带题干、答案、错答、知识点、年级学期），并写 `ReviewAttempt`；错题回炉仍写既有 `PracticeRecord` + `ReviewAttempt`。
- **隐私**：材料原图/PDF/解析文本只保存在本地存储；外部调用限于已配置的 OCR 端点与模型；日志脱敏，不把材料原文写入无关提示词；备份导出包含材料元数据与解析文本，原文件可选（部署偏好）。

### 2.4 学期进度：手动设定，不自动推断

- 只有手动设定（家长/孩子）的日期与单元范围；不做校历/节假日/课表推断、不自动识别学校进度。创建/修改校验（开始复习卡、周期抽屉与 `PATCH /review/progress/:id` 同规则）：`start < end`；`midterm` 若填写须满足 `start < midterm < end`（期中模板必须填写）；至少 1 个单元进入某阶段（若进度带单元）。单元默认按目录顺序与页数（无页数按单元数）比例分配到两阶段；家长可逐单元改「阶段Ⅰ / 阶段Ⅱ / 不复习」。接口 `skipWeekdays` 约定 `0=周日…6=周六`。
- 修改进度只影响之后生成的计划与阶段状态；当前 `active` 计划的已排 sprint 与今日 sprint 不变（家长可显式「重排剩余」）。
- 启用班级范围外的学科支持：以课程 MCP 能返回目录（`get_study_outline`）的学科为准；无目录不可设期中/期末模板（仍可建「专项」但只能引用材料/错题，不依赖目录题库）。

### 2.5 纯函数与状态边界（便于单测与复用）

- 新增/改造的纯函数（服务端）：`deriveStages`、`deriveTopicState`、`derivePlanCoverage`、`buildRuleSchedule`、`validatePlanDraft`、`resolveTodayPlan`、`needsReplan`、`materialPriority`；对应单测覆盖。
- 旧的错题排期不再驱动复习：`recordPractice` 写回练习后**不再**更新 `nextReviewAt` / `memory`；`scheduleNextReview*`、`getDueReviewQueue` 及其测试从复习写回链路移除（旧字段只读保留，见 2.6）。`deriveReviewState`（错题掌握度三态）保留服务错题集展示与掌握度，不参与计划。

### 2.6 清理旧实现与迁移

- **整体删除现有复习模块**：不做并行入口、兼容保留或运行时开关。删除旧错题版 `ReviewPlanRecord` 与持久化（JSON `review-plan.json` / SQLite `review_plan` 表）、`/review/plan*` 与 `/review/today` 旧语义、旧 `review-plan` AI feature 的错题白名单编排、偏好 `reviewScheduler` 与「排期方式（记忆模型 / 固定间隔）」设置、`fixed` 回退分支、旧 `scheduleNextReview*` / `getDueReviewQueue` 排期链路、旧客户端 `ReviewView` 及仅服务旧计划的样式/测试；只保留导入旧备份所需的最小只读兼容（忽略旧 `reviewPlan`，旧错题 `reviewRound` / `nextReviewAt` / `memory` 只读不打分）。
- **新增持久化**（JSON 与 SQLite 对等，入备份）：`termProgresses`、`reviewPlans`（含 sprints 与上下文快照）、`reviewMaterials`、`reviewAttempts`、`topicOverrides`。`KidPilotBackup` 增加对应可选字段，`schemaVersion` 保持 2（向后兼容）；导入旧备份时忽略旧 `reviewPlan` 字段与未知旧偏好。
- **偏好**：`reviewPlanSize`（每日任务数，全局默认/新计划默认，1–100 默认 3）、`reviewPlanMinutes`（每日时长，5–120 默认 10）、`reviewAutonomy`（沿用）保留并复用；删除 `reviewScheduler`；新增可选 `reviewPausedSubjects: string[]`（暂停参与今日计划的学科）；`reviewGradeTerm`（开始卡上次选择的年级学期，空串为未选）随偏好保存供下次预填。
- **路由（语义）**：进度 `GET/POST /review/progress`（含阶段归档）；计划 `GET/POST /review/plans`、`GET/PATCH /review/plans/:id`、`POST /review/plans/:id/replan|pause|resume|archive`、`DELETE /review/plans/:id`；今日 `GET /review/today`（新语义：合并后的今日 sprint，含计划条与徽标口径）与 `POST /review/items/:id/answer|skip|alternate`；材料 `GET/POST /review/materials`、`POST /review/materials/:id/parse`、`PATCH/DELETE /review/materials/:id`；`POST /review/plans/:id/sync-context`。具体命名实现阶段定，语义与上述等价。`overview.reviewBadgeCount` 改为今日 sprint `focus`+`core` 的 `pending` 数；`overview.dueCount` 移除。
- **AI 功能**：改写 `review-plan`（整份计划生成/重排）；新增 `material-parse`；两者都有 `input.prompt`、结构化结果校验、`applyResult`、Hub 文案与结果卡；`AI_FEATURE_UI` 增加对应元数据。`tutor` / `variant` / `topics` / `topic-explain` / `mastery` / `solution` 不变。
- **旧字段**：错题 `reviewRound` / `nextReviewAt` / `memory` 保留读取（导入旧备份不报错），不再写入、不再展示、不驱动计划。
- **文档/测试**：README（根与插件）、JSDoc、`docs/dev/README.md`、旧 PRD/ADR 标注被取代；新增纯函数、AI 校验/applyResult、路由集成、`resolveTodayPlan`/自动重排、旧备份迁移、客户端渲染与「无旧排期残留」守卫测试。

## 3. 备选方案（未采用）

| 方案 | 放弃原因 |
| --- | --- |
| 保留错题每日计划，另加阶段计划并行 | 用户明确「现有复习模块直接删掉」；两套复习概念与入口冲突 |
| 只排今天，每天现算（沿用 ADR 0006 的按日快照） | 看不到节奏、无法避免期末突击；AI 调用每天抖动；与「计划调度」定位不符 |
| 长计划由规则均匀铺开，AI 只排今天/次日 | 用户要 AI 统一生成完整计划；规则只作兜底与约束校验 |
| 材料只当学情证据，题目全部用课标题库 | 用户要材料作为计划统一上下文固化并优先使用上下文内容 |
| 不固化上下文，每次重排读最新材料 | 计划会静默变化、不可追溯；家长无法预期「同步上下文」的影响 |
| AI 根据材料改写/生成新题 | 本期非目标；题源白名单限定材料题/错题/题库题，避免幻觉与超纲 |
| 未完成任务顺延到次日补做 | 累积成期末抱佛脚；采用「不累积 + 覆盖不足时自动重排剩余」 |
| 保留 `reviewScheduler: 'fixed'` 等运行时回退 | 用户要求删除；回退手段 = git revert + 规则排程兜底（AI 不可用仍可用） |
| 材料解析用正则/规则 | 教辅材料版式多样、识别不可靠；使用 OCR + AI 结构化 + 人工可修正 |

## 4. 影响

- **范围与依赖**：新增对 OCR MCP（已有，图片/PDF）与课程 MCP（`get_study_outline` / `get_questions` / `check_answer` / `get_topic` / `get_prerequisites`）的只读调用；课程 MCP/OCR 不可用时降级（无题不排、材料解析可重试/手改），不阻塞今日会话。
- **成本**：AI 调用从「每天一次」变为「生成/重排/解析材料时各一次」，单次输出更大（≤60 天计划；每个可排日至少一项）；受计划创建与重排限次约束；材料解析按材料计次。同步判定与辅导维持既有边界。
- **回退**：运行期无旧错题计划模式；AI 失败 → 规则排程；计划与材料全在本地存储与备份里，删除旧字段不影响旧数据读取。
- **后续**：交互原型与高保真需在新会话按 PRD 重新走 `/proto` 与 `/hifi`；实现阶段同步清理旧原型/评审中的过时说明。
