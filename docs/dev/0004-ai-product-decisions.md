# ADR 0004: KidPilot AI 产品约定与 Agent 交互基线

- **状态**：Accepted / Implemented（v0.6.0 起；已接入 `exam-typeset`、`variant`、多轮 `tutor`、`topics`、`topic-explain`、`mastery` 与 `solution`）
- **日期**：2026-12-25
- **范围**：所有迁入 KidPilot（下称 KP）的 AI 功能及其 Agent 入口与交互。
- **关系**：运行时、存储、协议与安全边界见 [ADR 0003](0003-ai-workspace-runtime.md)，接口清单见 [插件 README](../../apps/dsh-plugin/README.md)。本文是**产品原则与交互基线**的唯一出处；实现细节与本文冲突时以本文的交互决定为准，并同步更新 ADR 0003。

给下一位 agent：在 KP 里新增或修改 AI 功能前，先读完本文和 ADR 0003。下面是已经讨论定下来的点，**不要在没有明确要求时退回旧交互**（居中弹窗、关闭即丢失进度、跳转 DSH 会话、把验收预览图算作交付文件等）。

## 1. 产品与架构原则

1. **KP 内闭环**：AI 功能的入口、进度、结果、历史都在 KP 内完成；正常流程不跳转 DSH 对话。DSH 只作为底层模型/Agent 运行时与审计底账。
2. **一次执行 = 一个 Run = 一个 DSH 会话**：每个 AI 功能有独立工作区（如 `KP · 试卷排版`）；运行记录、产物与上下文保存在 `<state>/ai/`，完整过程落在同名 DSH 会话 `kp-<runId>` 的日志里，需要审计时可在 DSH 回看，平时不引导过去。
3. **关键节点 yield，不做 token 流**：运行时阶段、工具动作、agent 显式上报的重要进展持久化为 `yields`；前端通过长轮询续看，关掉/收起/刷新/重开都不丢进度。流式只以关键节点为单位。
4. **有界交付**：每个功能必须声明输出契约，写入 `result.json` 并由服务端校验（字段白名单、产物存在且非空、魔数/类型、路径不得逃逸）；必要时允许 AI 修正一次，仍不通过则运行失败。最终交付文件放在 `artifacts/`，由 KP 登记、计数与下载。
5. **AI-first**：给 AI 完整上下文与自定义 Skill，由它做教学与编排判断；代码规则只负责安全边界、输出契约校验、持久化与展示。不要把教学判断重新硬编码成规则管线。
6. **模型策略**：新运行默认跟随 DSH `agentDefaultModel`（含 provider/model/推理强度）；允许在 KP 内单独指定（**设置 → 学习与视角 → AI 模型**），只写入 `<state>/ai/settings.json`。**不修改** DSH 默认、`cordis.patch.yml` 或其他插件。KP 现有 solve/grade 接口也使用同一有效模型。
7. **工具与隐私边界**：agent 只拿到 KP 自注册的作用域工具（`restrict({ allow: [] })` + `kidpilot_*`），文件读写限制在本次运行目录与只读技能目录；无 shell、无网络、无审批/提问面。不要把密钥、其他插件数据或无关隐私放进 prompt、日志与工具结果。读图需要图像模型与附件服务；不支持时明确告警并降级，不冒充已验收。
8. **渐进迁移**：`exam-typeset`、`variant`、多轮 `tutor`、`topics`（知识点/先修判断）、`topic-explain`（先修讲解）、`mastery`（掌握度 AI 评估）与 `solution`（重新生成解答）均已迁入同一运行时，旧的 `openConversation` 提示注入入口已下线。`举一反三·判定` 与录入草稿的同步解答生成 `/intake/solve` 仍是交互内同步微调用，不进运行时（见 §8）。
9. **渐进交付与可回退**：不修改 DSH 核心与 agent loop；只通过插件扩展点接入。所有产品可见改动必须有自动化测试（含客户端渲染与关键 CSS 回归），并保持 `npm run check` 与 `npm run build` 通过。

### 1.1 运行时速查（细节见 ADR 0003）

- 运行目录：`<state>/ai/workspaces/<feature>/runs/<runId>/`（含 `context.json`、`task.md`、`work/`、`artifacts/`、`result.json`）；元数据：`<state>/ai/runs/<runId>.json`。
- 状态机：one-shot 为 `queued → running → succeeded | failed | cancelled`，进程重启时未结束的 one-shot 运行标记为失败（`KIDPILOT_AI_INTERRUPTED`）；多轮 conversation 新增非忙碌非终态 `waiting_user`，进程重启时未结束的 conversation run 恢复为 `waiting_user` 并写 `lastTurnError.code = 'KIDPILOT_AI_TURN_INTERRUPTED'`（见 [ADR 0005](0005-multi-turn-ai-runtime.md)）。顶栏 loading 环与 Hub「进行中」只统计 `queued/running`。
- 审计会话：`sessionId = kp-<runId>`，`cwd` = 工作区；创建后用 `sessionTitle.rename` 写成运行标题（如 `错题排版 · 3 道题`），再 `attachSession` 到工作区。DSH 侧边栏会话列表只在重连时重读，所以 KP 客户端在拿到 `sessionId` 后（立即、1.2s、3.2s）及运行结束时调用 DSH `sessions.refresh()`，让会话即时可见。
- 新增功能：实现并注册 `AiFeatureDefinition`（`prepare` / `validateResult` / `buildRepairMessage` / 可选 `describeToolActivity` / 可选 `applyResult` / 可选 `successYield`）；需要写回业务数据的功能实现 `applyResult` 并保证按 `runId` 幂等；`validateResult` 成功可返回 `data` 并入 `run.result`；在客户端 `AI_FEATURE_UI` 登记文案与 `resultMode`；六个必须回答的问题与当前功能清单见 ADR 0003 §5。
- 当前入口：试卷排版为错题本多选 → `AI 排版试卷（N 道）`（选择模式下已有变式题的错题可额外「加入变式题」，计数 = 原错题 + 变式题）→ 运行详情抽屉；试卷页的 `AI 排版工作区` 保留为该功能的历史快捷入口（全局入口始终是顶栏 Agent）。举一反三为错题详情/复习卡片「举一反三」→ 右侧练习抽屉 `VariantDrawer` →「让 AI 出题」→ 运行详情抽屉。启发辅导为错题详情/复习卡片「启发辅导 / 开始复习」→ `POST /ai/tutor/runs`（有未结束同题 run 则复用，否则新建）→ 统一打开右上角 `AiRunDrawer` 的 conversation 模式（`resultMode: 'conversation'`），居中 `TutorModal` 与旧假辅导路由已删除。知识点/先修判断为错题详情「AI 判断知识点」→ `POST /ai/topics/runs`；先修讲解为错题详情「AI 讲解先修」或知识点页「AI 讲解先修知识点」→ `POST /ai/topic-explain/runs`；掌握度 AI 评估为错题详情「AI 评估掌握度」→ `POST /ai/mastery/runs`；重新生成解答为错题详情「重新生成解答」→ `POST /ai/solution/runs`（录入草稿仍使用同步 `/intake/solve`）。

## 2. Agent 入口：顶栏常驻图标

- KP 顶栏右侧、**家长/学生视角切换与设置之间**有一个常驻的 **Agent** 图标按钮（`kp-agent-top-btn`，固定 36×36，`aria-label="Agent"`）。它是所有 AI 功能统一的入口与「后台任务指示灯」。
- **形态恒定**：图标永远是 `agent` glyph，尺寸、颜色不随任务状态变化；不要给按钮加状态颜色类或可变宽度的文字标签。
- 运行中只在外围增加 5×5 像素积木 loading（`kp-agent-blocks`，外圈 16 个 `kp-agent-block` 方块顺时针逐格点亮，图标居中不动）；同时在屏幕阅读器实时区域与 `title` 中更新最新进展（`Agent 正在处理：<最新节点>`）。收起期间收到新 yield **不弹气泡**，只更新 tooltip/无障碍文本，避免打扰。
- 空闲/完成/失败的 `title` 分别提示查看交互记录、上次任务已完成、有任务未完成。
- **点击它始终打开 Agent 交互记录（Hub）**，而不是直接打开某一条运行详情；如果当前有展开的详情抽屉，会先将其收起（后台继续运行）。
- 整页刷新后，如果服务端还有运行中的任务（`GET /ai/runs?limit=10` 中找到第一条 `queued/running`），自动恢复为「已收起的后台任务」，顶栏图标出现积木 loading；**不自动弹出详情抽屉**。

## 3. Agent 交互记录（跨功能 Hub）

- 右侧滑出抽屉（`id="kp-agent-hub-drawer"`，`kp-agent-hub-drawer`，宽 `min(540px, 100vw)`），标题只保留一个放大的 `Agent` 标题（`kp-agent-hub-heading`），不要重复的 `h2.kp-ai-drawer-title`，不要「去发起」之类的引导卡。
- 数据来自 **不带 `feature` 过滤的** `GET /ai/runs?limit=50`：所有 AI 功能共用这一个记录入口。当前正在跟踪的 run 会合并进列表以即时反映最新进度；按 `createdAt` 倒序。
- 筛选 tab：`全部记录 N` / `进行中 N`；存在进行中任务时每 4s 自动刷新；提供 `刷新` 按钮（`title="刷新交互记录"`）；空态文案区分「当前没有正在进行的 Agent 任务。」与「还没有 Agent 交互记录。」。
- 每条记录（`button.kp-agent-record`）是一段可读的「你 ↔ Agent」交互摘要：
  - 顶部：功能标签（`featureTitle`，`exam-typeset` 用 `exam` 图标，`tutor` 用 `bulb` 图标，其余按 `AI_FEATURE_UI`）、状态徽标、创建时间；tutor 徽标为 `老师正在回复`（queued/running）/ `等你回复`（`waiting_user`，加 `kp-ai-badge-waiting`）/ `已结束`（succeeded/cancelled）；
  - 「你」行：`agentRunUserRequest(run)`；优先 `input.prompt`（tutor 为 `陪孩子把 <shortId> 这道题想明白`），试卷排版按 `input.mistakeIds.length + (input.variantMistakeIds?.length ?? 0)` 生成 `把 N 道错题排成 A4 试卷`（可带自定义标题），否则回退 `run.title` / 功能默认；
  - 「Agent」行：`agentRunAgentReply(run)`；失败取错误文案，取消取「本次任务已取消」，conversation `waiting_user` 优先取最近一轮 `result.reply`，成功取 `result.summary`，进行中取最新 yield 或「Agent 正在准备处理…」；进行中的回复用高亮样式；
  - 底部：普通功能显示交付文件数（只算交付文件，见 §4.4，为 0 时不显示数字）；conversation 显示 `${turnCount} 轮对话`；操作提示为 `查看实时进度`（busy）/ `继续对话`（`waiting_user`）/ `查看交互详情`。`waiting_user` 不计入「进行中 N」也不触发 Hub 轮询定时器。
- 点击记录打开该 run 的详情抽屉（同时关闭 Hub）。详情抽屉左上角有 `Agent` 返回按钮（`kp-ai-back-list`），点击回到 Hub。
- 底部提示「所有 AI 功能共用此 Agent 记录入口」+「收起」按钮；右上角收起按钮 `aria-label="收起 Agent 面板"`；支持 Esc 与点击遮罩关闭。
- **新功能无需改 Hub 代码**：只要通过 `AiRuntime` 创建 run、`featureTitle` 有值、`result.summary` 面向用户可读，它就会自动出现在 Hub 中。功能专属的请求摘要目前仅有 `exam-typeset` 分支，新功能必须通过 `input.prompt` 提供自然语言请求摘要，或在 `agentRunUserRequest` 中新增分支。

## 4. 运行详情抽屉

### 4.1 形态与布局

- 右侧滑出抽屉（`id="kp-ai-run-drawer"`，`kp-ai-drawer`，宽 `min(540px, 100vw)`，高 100%），**不是**居中 modal。使用 `DrawerPortal` 挂到 `document.body`；支持 Esc/点击遮罩收起。
- 顶栏：左侧 `Agent` 返回按钮 + 功能眉标（`featureTitle`）；标题 + 状态徽标；副标题随状态解释「AI 正在处理中 · 关键节点实时更新，收起后后台继续运行」/ 成功时取 `AI_FEATURE_UI[run.feature].doneSub`（试卷为「任务已完成 · 可直接下载交付文件，也可展开查看运行过程」；变式为「任务已完成 · 可开始做这道题，也可展开查看运行过程」；未登记用「任务已完成 · 可查看结果，也可展开查看运行过程」）/「本次任务已结束 · 查看原因后可重新发起」。右上角收起按钮使用**双箭头 `chevronsRight`**（不是横线或关闭 ×），`aria-label="收起到右上角"`、`title="收起到右上角（后台继续运行）"`。
- **只有抽屉主体 `kp-ai-drawer-body` 一个滚动容器**（`flex:1; min-height:0; overflow-y:auto`）；`.kp-ai-timeline` 自身**不再** `overflow-y`，`kp-ai-drawer-body > * { flex:none }`，避免旧版「时间线被 flex 压成一条滚动条 / 双层滚动」问题。完整关键节点都渲染在抽屉主体里，完成后折在「查看运行过程」中按需展开，**数据从不被清空**。
- 底部固定操作栏（`kp-ai-drawer-footer`）：
  - 进行中：左侧提示「收起后后台继续，完成时自动弹出提醒」；右侧 `停止本次运行`（危险文字按钮）+ 主按钮 `收起后台继续`（带 `chevronsRight` 图标）。
  - 成功/失败/取消：左侧提示交付文件已保存或可看交互记录；右侧 `收起` + 主按钮 `完成`（`完成` 仅清除当前任务跟踪，历史记录仍在 Hub 与工作区里）。
- 头部/底部收起动作**不是关闭**：抽屉保持挂载（`aria-hidden="true"`、滑出屏幕、隐藏遮罩），长轮询继续，顶栏 Agent 图标保持 loading 状态。

### 4.2 进行中：Live 视图

- 顶部 `kp-ai-live-hero`（蓝色渐变）：
  - 第一行：加载徽标 + 模型 chip（`provider / model · 来源`）+ 右侧完成百分比；加载徽标文案取 `AI_FEATURE_UI[run.feature].runningVerb`（试卷「正在排版」、变式「正在出题」、未登记「正在处理」）；
  - 「当前正在执行」+ 最新 yield 标题（大字）与详情；没有 yield 时显示「正在准备任务…」；
  - 进度条（至少 4% 宽以免看起来像没开始）与「已完成 x / y 个节点」+ 开始时间。
- 之后依次是：
  - `关键节点` 区块（`x/y 已完成`）+ `AiStageChecklist`：三列网格（窄屏两列），完成显示对勾、进行中显示 spinner、等待显示序号，失败/警告有对应色态；
  - `进展记录` 区块（`N 条`）+ `AiYieldTimeline`：纵向时间线，最新一条加重强调，状态图标区分 done/running/warning/error；
  - 待生成提示条：取 `AI_FEATURE_UI[run.feature].pendingNote`；试卷排版为「学生卷、含答案卷与核对说明生成后会出现在这里；可随时收起，任务在后台继续。」，变式为「变式题生成后会出现在这里；可随时收起，任务在后台继续。」，未登记用通用文案。
- 进行中不展示交付产物区；不要提前伪造产物。

### 4.3 已完成：按功能的结果模式（交付优先 / 结构化结果）

- 顶部绿色 `kp-ai-done-hero`：对勾图标 + 标题取 `AI_FEATURE_UI[run.feature].doneTitle`（试卷「试卷已排版完成」、变式「变式题已生成」、未登记「任务已完成」）+ `result.summary`（缺省用该 feature 的 `doneFallback`；未登记兜底为「结果已保存，可在工作区查看。」）+ 完成时间。
- **结果模式**取 `AI_FEATURE_UI[run.feature].resultMode`（`'artifacts'` | `'structured'`，未登记默认 `'artifacts'`）：

#### 4.3.1 `artifacts` 模式（交付优先，如试卷排版）

- **交付产物区块紧随其后**（`交付产物` + `${docs.length} 个文件已校验` 徽标）：列出 `deliverableArtifacts`；没有交付文件时显示「这次运行没有生成可下载的交付文件。」。
  - 每个交付文件是一张卡片：Word 文档给主按钮 `下载 Word`；Markdown 说明可内联 `查看 / 收起`（`kp-ai-md-panel`），也有下载按钮；其他交付类型按通用卡片显示。
  - **验收预览 PNG 不算交付物**：`deliverableArtifacts` 过滤 `kind === 'png'`；页面上不渲染预览图库，徽标、完成提醒、Hub 文件数与「AI 排版工作区」chips 都按交付文件数计。产物仍被服务端索引，可通过 artifact URL 访问，但当前 UI 不展示。

#### 4.3.2 `structured` 模式（结构化结果，无交付文件，如举一反三）

- **不渲染「交付产物」区块**，不显示文件徽标、`N 个文件已校验` 或任何「下载」字样；改为渲染 `AiFeatureResult`（`kp-ai-result-structured`），由 feature 提供结果卡（`variant` → `VariantResultCard`；`topics` → `TopicsResultCard`；`topic-explain` → `TopicExplainResultCard`；`mastery` → `MasteryResultCard`；`solution` → `SolutionResultCard`）。未登记的 structured 功能兜底展示 `result.summary` 与「查看结果详情」折叠 JSON（只读、截断）。
- `VariantResultCard`（`variant`）：标题「生成的变式题」；元信息行（难度星标 `★★★☆☆` + `aria-label="N 星难度"`、知识点胶囊——课标知识点 `kp-tag-canonical` 带图标与规范 ID 悬停，自定义知识点用紫色 `kp-tag-custom` 区分、「AI 生成」徽标）；题干用 `RichText` 渲染；答案与解析**默认折叠**（`kp-ai-variant-reveal`，`aria-expanded="false"`，折叠时不渲染答案/解析 DOM，展开显示「参考答案」与「分步解析」）；`rationale` 存在时显示一行「出题思路：…」；主操作「开始做这道题」（打开 `VariantDrawer` 作答态并预填题干/答案/解析/难度/知识点）与「重新生成」（同难度再次发起 run）；无 `variant` 时显示「这次运行没有返回变式题。」。
- `TopicsResultCard`（`topics`）：分组展示直接关联知识点（`canonicalTopicIds`）、先修知识点（`prerequisiteIds`）、自定义知识点（`customKnowledgePoints`），标出「判断理由」和「已写回这道错题的知识点分类」；课标 ID 可经 `/curriculum/resolve` 解析为中文名，未解析时显示规范 ID 短名。`TopicExplainResultCard`（`topic-explain`）：用 `RichText` 渲染 `markdown`，列出参考课标知识点与下一步建议 `followUps`。`MasteryResultCard`（`mastery`）：显示 AI 评估掌握度百分比、置信度与理由，注明已写回且间隔复习排期保持不变。`SolutionResultCard`（`solution`）：展示重新生成的参考答案与分步解析，注明已覆盖写入这道错题。
- **运行过程默认折叠**：成功完成后显示 `查看运行过程`（`kp-ai-fold-trigger`，`aria-expanded="false"`，右侧 meta `${done}/${total} 节点 · ${yields.length} 条记录`）。点击展开 `kp-ai-fold-body`：审计会话 ID、关键节点、完整进展记录。**这只是渐进披露，不是清除**；展开后应看到全部节点。
- 失败/取消：显示错误说明（`本次运行未完成` / `本次运行已取消` 及原因）、提示文案取 `failedHint` / `cancelledHint`（试卷为「已经写入工作区的文件会保留；你可以重新发起一次排版。」；变式为「变式题没有保存成功；你可以重新发起一次出题。」/「已取消本次出题，可以重新发起。」）；`artifacts` 模式下仍展示交付产物区块（若有已生成文件仍可下载；否则显示没有交付文件的提示）；`structured` 模式不展示交付产物区块；开始时间/模型、关键节点与完整进展记录不折叠。

#### 4.3.3 `conversation` 模式（多轮对话，如启发辅导）

- `AI_FEATURE_UI.tutor.resultMode = 'conversation'`：抽屉沿用顶栏骨架与双箭头收起，主体与底部按会话状态渲染 `AiTutorConversation` 与 `AiTutorFooter`（完整界面规格见 [PRD §6](../prd/ai-tutor-prd.md)，交互增量见 [ADR 0005 §7](0005-multi-turn-ai-runtime.md)），**不渲染** `kp-ai-live-hero` / `kp-ai-done-hero`。
- 主体依次为题干阶段卡（阶段胶囊与尝试次数、`结束辅导` 文字按钮）、答案锁/解锁块（`unlockedSolution !== true` 只渲染锁条、DOM 绝无答案与解析；解锁后展示参考答案/完整解析）、按需内联先修知识卡（不发对话请求切换）、纯 flex 列对话气泡流（不设 `overflow-y`，单滚动容器仍是 `kp-ai-drawer-body`）、`kp-ai-fold-trigger` 运行过程折叠区（默认收起，含审计会话与 `previousSessionIds`、模型 chip、`AiStageChecklist`、`AiYieldTimeline`）。
- 底部三态：`waiting_user` 显示快捷 chips（`再给点提示`、`看看前置知识点`、未解锁时 `我想直接看解析`、解锁或答对后 `去练举一反三`）与输入行（Enter 发送、Shift+Enter 换行/不提交，`phase === 'done'` 文案为 `继续提问` 与追问 placeholder）；`queued/running` 显示 `停止本轮思考`（`POST /ai/runs/:id/interrupt`，只停当前轮）与 `收起后台继续`；终态显示 `收起`、`完成`、`重新发起辅导`（有轮次时 `window.confirm` 确认后 `restart: true` 新开 run，旧 run 转 `succeeded`）。
- 本地乐观泡只在未出现对应 `activeTurn` 时显示，服务端 `/events` 返回新 `activeTurn` 或持久化 turn（或 `lastTurnError`）后清除；发送失败恢复输入文本并显示内联错误。`lastTurnError` 提供 `重试这一句`（重发原 action/text）。进入 `waiting_user` 自动聚焦输入框必须 `.focus({ preventScroll: true })`；运行中与 `waiting_user` 均不出现「关闭」字样。

### 4.4 「交付文件」的统一定义

- 客户端唯一判定：`deliverableArtifacts(artifacts)` = 所有 artifact 中 `kind !== 'png'` 的文件（Word / 说明文档 / PDF 等）。
- 以下位置**必须**使用同一数量：完成页徽标、底部提示、完成提醒标题与详情、Hub 记录与计数、「AI 排版工作区」chips。
- PNG 是排版过程中的验收/预览产物，不计入「N 份文件 / N 个文件已校验 / N 条交付文件」。注意：当前按 `kind` 一刀切；若未来某功能把 PNG 当正式交付物（例如可打印图卡），应先扩展 artifact/run 元数据（如 `deliverable` 标志）再改 `deliverableArtifacts`，不要直接删除过滤。
- `structured` 模式的功能不产生交付文件（`artifacts` 为空，文件数为 0 不显示数字），不参与「交付文件」计数与文案。

## 5. 收起、后台与完成提醒

- **收起不是关闭**：收起后任务在后台继续；`AiRunDrawer` 继续挂载并长轮询 `/ai/runs/:id/events`，顶栏 Agent 图标以 loading 环/圆点表示进行中；点击图标打开 Hub，再从记录进入详情。
- **完成提醒（`kp-ai-notice`）只在「后台收起时完成」自动弹出**：
  - 条件：当前跟踪的 run 进入终态（`succeeded/failed/cancelled`），且此时 `drawerOpen === false`（详情抽屉收起且 Hub 未打开），且该 `runId:status` 尚未被标记为已看过。
  - 呈现：绝对定位在顶栏 Agent 按钮下方（宽 304px，`z-index:80`）；标题行「Agent 任务已完成 / 任务已取消 / Agent 任务未完成」+ 节点计数；主标题：成功时取 `AI_FEATURE_UI[run.feature].noticeTitle`（试卷为 `排版完成，${fileCount} 份文件可下载`，变式为「变式题已生成」，未登记兜底「任务已完成」），其他状态取最新节点标题；详情：成功时取 `noticeDetail`（试卷为「Word 试卷与核对说明已保存到工作区（不含验收预览图），点击即可下载」，变式为「点击开始练习；变式题已保存在这道错题上」，未登记兜底「结果已保存在工作区，点击查看详情」），其他状态为错误信息或「点击查看本次运行的详细记录」；下方进度线与 `查看详情与操作`（展开当前 run 详情）。
  - 手动关闭：右上角 `aria-label="关闭完成提醒"` 立即隐藏提醒，不影响后台任务与顶栏入口；**8 秒后自动消失**。
  - 已查看结果后收起**不重复提醒**：只要详情抽屉或 Hub 打开过（`drawerOpen` 为真），就把当前 `runId:status` 标记为已看；之后收起不再弹。收起期间收到进行中的新 yield 不弹任何气泡。
  - **辅导回复提醒（`waiting_user`）**：tutor 从后台 `queued/running` 进入 `waiting_user`（或每次新的回复轮 `turnCount` 变化）且 `drawerOpen === false` 时也弹 `kp-ai-notice`（`kp-ai-notice-waiting`）：标签 `启发辅导 · 等你回复`、主标题 `AI 老师回复了`、详情取最近 `result.reply`（截断 80 字）、按钮 `查看并继续回复`（调 `expandAiTask()` 展开当前抽屉）。`waiting_user` 下顶栏 loading 环已停止。收起后处于 `waiting_user` 的抽屉暂停长轮询，展开时再拉取。
- 提醒消失只是隐藏气泡，不代表删除任务或历史；`完成` 按钮才清除当前任务跟踪（仍可在 Hub 找到历史记录）。
- 打开 Hub 时若有当前任务（无论进行中还是已完成）：`openAiHub()` 都会把它标记为 collapsed，Hub 关闭后任务保持后台状态，不自动重新展开详情。

### 5.1 客户端状态与动作（`workbenchStore`）

| 状态/动作 | 行为 |
| --- | --- |
| `aiTask: { runId, initialRun, conversation?, collapsed } \| null` | 当前跟踪的 run、是否收起及 conversation 会话载荷缓存（可选，one-shot 不带此键）；`updateAiTaskRun(run, conversation?)` 按 `updatedAt/status/sessionId/turnCount/yields/artifacts` 长度比较更新 |
| `aiHubOpen: boolean` | 跨功能交互记录抽屉是否打开 |
| `openAiTask(run)` | 打开某次运行详情：`aiTask` 设为未收起，同时 `aiHubOpen=false` |
| `openAiHub()` | 打开 Hub：`aiHubOpen=true`；若已有 `aiTask` 则同时置 `collapsed=true` |
| `closeAiHub()` | 仅关闭 Hub，不动后台任务 |
| `collapseAiTask()` / `expandAiTask()` | 收起/展开详情；收起时抽屉保持挂载继续轮询 |
| `dismissAiTask(run)` | 仅当 run 为终态时清除当前 `aiTask`；进行中不能清除（只能先停止） |
| 页面重新挂载 | 无 `aiTask` 时拉 `/ai/runs?limit=10`，把第一条进行中运行恢复为收起状态 |

顶栏 Agent 图标 `aria-expanded` 反映 `aiDrawerOpen = aiHubOpen || (aiTask && !aiTask.collapsed)`；抽屉 `id` 分别为 `kp-agent-hub-drawer` 与 `kp-ai-run-drawer`。

## 6. 视觉、主题与无障碍不变量

- **外部主题兼容**：用户环境可能同时启用 `dsh-claude-style` 等全局样式插件，它们对 `[role="dialog"]` 等选择器有宽泛规则（全屏、48px 底部间距等）。AI 抽屉的 backdrop 与面板使用作用域内的 `!important` 尺寸/边距/内边距/transform/z-index 守卫（遮罩 `inset:0!important; height:100%!important; padding:0!important`；抽屉 `max-height:none!important; margin-top:0!important; margin-bottom:0!important; overflow:hidden!important`；`z-index:1180`）；主按钮链接包含 `:visited` 颜色覆盖（`.kp-ai-drawer a.kp-btn-primary:visited`）。重构这些样式时保持守卫，`tests/client-v2.test.ts` 有对应断言。
- **固定形态顶栏入口**：见 §2；测试断言 `.kp-agent-top-btn { width:36px!important; min-width:36px; ... }`，且源码不出现 `kp-ai-top-task-succeeded`、`kp-ai-top-latest` 这类旧状态样式/宽度可变标签。
- **单一滚动**：见 §4.1；测试断言 `.kp-ai-drawer-body` 是滚动容器，`.kp-ai-timeline` 不含 `overflow-y`。
- **无障碍**：抽屉 `role="dialog"` + `aria-label`；收起时 `aria-hidden="true"`、无 `aria-modal`；遮罩可点击收起；Esc 收起；tab 使用 `role="tablist"`/`role="tab"`/`aria-selected`；折叠触发按钮 `aria-expanded`；进行中最新进展有 `aria-live="polite"` 与 `sr-only` 文本；图标按钮都有 `aria-label` 或可见文字。
- **文案**：短、直接、不堆解释；按钮动作用动词（`收起后台继续` / `完成` / `停止本次运行` / `查看运行过程` / `下载 Word` / `开始做这道题`）；不出现「关闭」作为运行中的退出方式。所有运行态文案通过 `AI_FEATURE_UI[run.feature]` 取，未登记 feature 走 `DEFAULT_AI_FEATURE_UI` 通用文案（`正在处理` / `任务已完成` / `结果已保存在工作区，点击查看详情`），不得出现试卷专项文案。`exam-typeset` 的现有文案保持不变。
- **响应式**：窄屏（≤560px）抽屉全宽直角、无左边框；阶段清单两列；底部提示隐藏、操作按钮可换行。≤760px 时工作区运行卡片纵向排列。

## 7. 新 AI 功能接入清单

### 7.1 必须做

- [ ] 实现并注册 `AiFeatureDefinition`：输入校验、完整上下文与 prompt、阶段 `stages`、`result.json` 契约与产物校验、修复消息；按 ADR 0003 §5 回答六个问题（one-shot/多轮、有界输出、上下文与 Skill、关键节点、产物、关键节点流式）。
- [ ] 需要写回业务数据时实现 `applyResult`（校验通过后、成功前调用；按 `runId` 幂等；抛错 → `KIDPILOT_AI_COMMIT_FAILED`）；校验成功可通过 `data` 把结构化结果并入 `run.result`；提供 `successYield` 让完成节点面向用户可读。
- [ ] 在客户端 `AI_FEATURE_UI` 登记该 feature 的文案（`runningVerb` / `doneTitle` / `doneFallback` / `doneSub` / `pendingNote` / `failedHint` / `cancelledHint` / `footerDone` / `noticeTitle` / `noticeDetail`）与 `resultMode`（有交付文件 `'artifacts'`，无交付文件结构化结果 `'structured'` 并提供结果卡，多轮会话 `'conversation'` 并遵循 §4.3.3）。
- [ ] 通过 `AiRuntime.createRun` 创建运行，让记录落在 `<state>/ai/runs/` 与对应功能工作区；提供可读 `title`（用作审计会话名）与 `featureTitle`（Hub 功能标签）。
- [ ] `prepare` 产出的 `input` **必须**提供 `prompt`（Hub「你」行的自然语言摘要）；`result.summary` 写成家长/孩子可读的一句话（用于完成 hero、Hub 回复、提醒）。若无法提供，至少在 `agentRunUserRequest` 中为新 feature 添加分支。
- [ ] `result.json` 只登记真实最终交付物；PNG/预览等 QA 产物按当前约定不计入交付数（见 §4.4；如 PNG 是正式交付物，先扩展元数据再改 `deliverableArtifacts`）。
- [ ] 运行阶段与关键节点用用户能看懂的措辞；`kidpilot_report_progress` 只报里程碑，不要每步都报。作用域工具按 `featureId` 收敛（不需要的通用工具不注册）。
- [ ] 为新功能补充运行时/路由/客户端测试；运行 `npm run check`、`npm run build`；更新 README 与 ADR/JSDoc（一事实一出处）。

### 7.2 不要做

- 不要在浏览器端拼 prompt 后调用 `uiWorkspace.startSession` / `openConversation`（已迁移功能）；不要为新的 AI 功能添加跳转 DSH 的按钮。
- 不要改 DSH 核心、agent loop、`cordis.patch.yml` 或其他插件配置来满足新功能；模型偏好只走 KP 设置与 `/ai/model`。
- 不要另起一套居中 modal / 独立进度条 / 第二条 Agent 入口；复用顶栏 Agent 图标、Hub、`AiRunDrawer` 和 `aiTask` 状态。
- 不要在 `AiRunDrawer` 里增加第二个纵向滚动容器或把时间线压成固定高度滚动框。
- 不要把运行中的「关闭 / 取消当前任务」当普通关闭：运行中只有 `停止本次运行`（取消 run）与 `收起后台继续`（保留后台任务）；只有终态才有 `完成` 清除当前跟踪。
- 不要弱化校验或绕过 `result.json`；不要让 agent 访问运行目录/只读技能目录之外的文件、shell 或网络。
- 不要把验收预览图算进「N 份文件 / N 个文件已校验 / 交付文件数」；不要恢复已移除的预览图库到交付区（除非产品明确要求并同步文档与测试）。
- 不要在顶栏 Agent 按钮上做状态换色/换图标/变宽；loading 只用外围环/点。

## 8. 已知限制与后续工作

- **全部已登记 AI 功能已迁入运行时**：`exam-typeset`、`variant`、多轮 `tutor`、`topics`（知识点/先修判断，写回 `canonicalTopicIds` / `customKnowledgePoints` / `prerequisiteIds`）、`topic-explain`（先修讲解）、`mastery`（写回 `masteryProb` / `masterySource='ai'` / `masteryNote`，不改复习排期）与 `solution`（写回 `answer` / `solution`）均走统一运行时与 Agent 记录；旧的 `openConversation` 提示注入入口已移除。
- **同步微调用与 Agent Run 的边界**：交互内的短调用（`POST /grade-answer` 判定、录入草稿的 `POST /intake/solve` 解答生成）走 KP 有效模型直连，不创建 Run、不进 Hub、不写工作区；只有需要过程可见、可收起、可审计或写回业务数据的任务才进运行时。`举一反三·判定` 首期保留同步 `/grade-answer`；已入库错题的重新生成解答使用运行时 `solution` 并写回。
- **结构化结果卡覆盖已登记 structured 功能**：`variant`、`topics`、`topic-explain`、`mastery`、`solution` 都有专属结果卡；未登记的结构化 feature 仍兜底展示 `result.summary` 与只读 JSON 折叠。
- **PNG 交付判定按 kind 硬编码**：见 §4.4；支持图片类正式交付物前需补 artifact/run 元数据。
- **AI 数据未纳入 JSON 备份**：`<state>/ai/` 下的运行记录与产物目前不在现有备份/恢复载荷内。
- **视觉验收依赖模型与附件**：读图需要图像模型且附件服务可用；否则 `kidpilot_view_image` 告警并跳过，家长需对照预览/原件复核。
- **运行恢复按模式区分**：进程重启时未结束的 one-shot run 标记失败（已写文件保留）；未结束的 conversation run 恢复为 `waiting_user` 并保留业务轮次，可继续发消息，由句柄池按 `agents.resume` 续接或降级新会话带前情 seed（不自动重跑中断轮）。
- **不做 token 流式**：只提供关键节点更新；`waitMs` 长轮询上限 30s，前端按退避/续看处理。

## 9. 验证与参考

- 全量检查：`npm run check`（类型检查 + Vitest，26 个测试文件）与 `npm run build`（产出 `apps/dsh-plugin/lib/`；`lib/` 不入库）。
- 相关测试：
  - `tests/ai-runtime.test.ts`：运行时生命周期、结果校验与修复、取消/并发、重启恢复、`applyResult` 写回与失败、真实 DSH runner 的会话命名/工作区归组/作用域工具/单轮执行（含 `variant` 的 skill 与提示分支）。
  - `tests/ai-variant.test.ts`：`variant` 的结果校验、`prepare`/`applyResult`、作用域工具、运行时端到端与带变式的试卷排版。
  - `tests/ai-study-features.test.ts`：`topics`、`topic-explain`、`mastery`、`solution` 的结果契约、`prepare`/`applyResult`、幂等写回、作用域工具、课标详情/先修图谱读取工具与候选项记录。
  - `tests/variant-exam.test.ts`：`buildPaperExamFromSources`、`createExam`/`submitExamResults` 的变式条目与 `order` 回填、备份往返与校验。
  - `tests/ai-route.test.ts`：模型设置、创建/轮询/产物下载、错误码、无 agents 服务时的降级、`POST /ai/variant/runs` 与变式加入试卷排版，以及 `topics` / `topic-explain` / `mastery` / `solution` 路由与写回。
  - `tests/ai-conversation.test.ts` 与 `tests/ai-tutor.test.ts`：多轮运行时（续轮复用、`waiting_user` 非忙碌、中断/超时、TTL/resume/seed、重启恢复、runner 增量切片）与 tutor 门控/防剧透/练习写回/4 工具。
  - `tests/exam-skill.test.ts`：`exam-paper-typesetter`、`variant-designer` 与 `socratic-tutor` 的内存注册与配置开关。
  - `tests/client-v2.test.ts`：AI 排版启动、实时/完成两套布局、折叠运行过程、收起→顶栏 Agent 图标 loading、完成后台提醒与关闭、跨功能 Agent Hub、交付物筛选、`VariantDrawer`、`VariantResultCard`、错题本「加入变式题」、试卷回填变式徽章、tutor 入口与防剧透锁/解锁、chips/输入/先修卡/失败重试、停止本轮与收起、举一反三联动、终态重开、后台 `waiting_user` 提醒与 Hub 展示、`topics`/`topic-explain`/`mastery`/`solution` 入口与结果卡及 CSS 守卫。
- 文档：[ADR 0003 运行时](0003-ai-workspace-runtime.md)；[PRD 举一反三](../prd/ai-variant-prd.md)；[插件 README](../../apps/dsh-plugin/README.md)（接口、配置、技能与本地运行）；[docs/dev 索引](README.md)。
- 本文变动时：同步更新 ADR 0003（若涉及运行时）、`apps/dsh-plugin/README.md` 与根 README 的 AI 描述；若推翻既定交互，先新增 ADR 或在本文追加明确决定，再改实现与测试。
