# ADR 0003: KidPilot AI 工作区与 Run 运行时（AI 功能迁入 KP）

- **状态**：Accepted / Implemented（`exam-typeset`、`variant`、多轮 `tutor`、`topics`、`topic-explain`、`mastery` 与 `solution` 已落地）
- **日期**：2026-12-25
- **范围**：`@v587d/kidpilot-dsh`（`src/ai/`、`src/route.ts`、`src/index.ts`、`src/client/index.cjs`）；两个独立 MCP server 不变。
- **配套文档**：产品原则、Agent 交互（顶栏入口、交互记录 Hub、详情抽屉、后台提醒）见 [ADR 0004](0004-ai-product-decisions.md)；UI 以那边为准。

## 1. 背景与决议

旧版 AI 功能把提示语拼在浏览器端，通过 `uiWorkspace.startSession(..., { prompt })` 注入 DSH 会话；用户被迫在 KidPilot 与 DSH 对话之间来回跳转，结果写回依赖模型自觉调用写工具，过程与产物也不在 KP 内沉淀。

本次重做确定的原则：

1. **AI 任务的交互、记录、进度与产物全部留在 KidPilot**；审计材料（模型请求、工具调用、文件读写）落到对应 DSH 会话日志，平时不引导过去。
2. **每个 AI 功能一个 workspace**，语义对应 DSH 工作区（项目目录），保存全部运行记录与产物；一次 AI 执行 = 一个 Run。
3. 教学决策尽量交给 AI/LLM（完整上下文 + 自定义 Skill），规则只负责安全边界、输出契约校验、持久化与展示。
4. 每个 AI 功能必须回答六个问题：是否 one-shot / 多轮；是否有界（输出 schema + 校验）；用哪些上下文与 Skill；产出哪些关键节点（yield）；有哪些文件产物（artifact）；流式不以 token 为单位，而以关键节点为单位。
5. 模型默认跟随 DSH `agentDefaultModel`；可在 KP 设置中单独指定，只影响 KidPilot，不改 DSH 默认，不写 `cordis.patch.yml`。
6. 按单一 AI 功能起步，运行时通用化，后续功能逐个接入。

## 2. 运行时模型

| 概念 | 含义 | 落点 |
| --- | --- | --- |
| Feature | 一个 AI 能力（当前 `exam-typeset`、`variant`、`tutor`、`topics`、`topic-explain`、`mastery`、`solution`；`mode: 'one-shot' \| 'conversation'`） | `src/ai/features.ts` 注册的 `AiFeatureDefinition` |
| Workspace | 功能级工作目录 = DSH 工作区 | `<state>/ai/workspaces/<feature>/`，DSH 标题如 `KP · 试卷排版` |
| Run | 一次执行 = 一个 DSH 会话 + 一条运行记录 | 目录 `<workspace>/runs/<runId>/`；元数据 `<state>/ai/runs/<runId>.json` |
| Yield | 关键节点（持久化、可续看） | `run.yields[]`；`GET /ai/runs/:id/events` 长轮询 |
| Result | 有界的结果清单 | `<runDir>/result.json`，由功能校验器验证 |
| Artifact | 文件类产物 | `<runDir>/artifacts/`，签名/类型校验后索引并登记 |
| Audit | 完整过程底账 | 同名 DSH 会话 `kp-<runId>` 的 session log |

### 2.1 运行目录

```text
<state>/ai/
├── settings.json                    # KP 专用 AI 模型偏好（null = 跟随 DSH 默认）
├── runs/<runId>.json                # 运行记录：状态、模型、yields、artifacts、校验后的 result、error
└── workspaces/<feature>/
    ├── runs/<runId>/
    │   ├── context.json             # 结构化上下文包（题目、答案、原图路径、交付约定）
    │   ├── task.md                  # 完整模型可见任务提示（与 DSH 会话审计对应）
    │   ├── result.json              # 代理写入，运行时校验
    │   ├── work/                    # 过程文件（如 exam_spec.json）
    │   └── artifacts/               # 最终产物（docx / png / md …）
    └── runs/<other-run>/...
```

`context.json`、`task.md` 与运行目录之外的元数据不依赖对话历史重建；收起面板或重启后，历史记录与产物仍可读取。

### 2.2 Run 生命周期

- one-shot：`queued → running → succeeded | failed | cancelled`（本节下述规则）。
- conversation（多轮会话）：`queued/running ↔ waiting_user → succeeded | cancelled`，增加非忙碌非终态 `waiting_user`（不占并发、不转顶栏 loading、不算 Hub「进行中」），单轮中断/超时/失败回到 `waiting_user` 而不写业务 turns；重启时未结束的 conversation run 恢复为 `waiting_user`。完整契约见 [ADR 0005](0005-multi-turn-ai-runtime.md)。

- `createRun(featureId, rawInput)`：校验输入 → 解析有效模型 → 建工作区/运行目录 → 写上下文与任务提示 → 登记 DSH 工作区 → 落库并入队 → 启动执行。
- 执行：功能 runner 创建 DSH agent 会话（`cwd` = 工作区，`sessionId = kp-<runId>`），发送任务提示并等待本轮结束；依据最后一条 `turn/end.reason.kind === 'completed'` 判定成功，而不是仅信 `whenIdle()`。
- 校验：运行 `feature.validateResult(runDir, artifactsDir)`；若失败且会话支持 `repair`，把错误发回同一会话修正一次；再失败则 `failed` + `KIDPILOT_AI_RESULT_INVALID`。
- 写回：校验通过后、状态置为 `succeeded` 之前调用可选的 `feature.applyResult({ runId, featureId, input, result, artifacts, deps })`，把结果持久化到业务数据（如 `cachedVariant`）。`applyResult` 必须对同一 `runId` 幂等；抛错则 run 置为 `failed`，错误码 `KIDPILOT_AI_COMMIT_FAILED`，不覆盖旧数据；返回 `{ warning }` 时成功但在 `deliver` 阶段追加一条 warning yield。校验器可在成功返回中带 `data`，运行时把它并入 `run.result`（`result = { summary, checks, artifactCount, ...data }`）。成功后 `appendYield` 优先使用 `feature.successYield`，其次有产物用「排版完成，产物已就绪」，否则「任务完成，结果已就绪」。
- 并发与超时：`aiMaxConcurrentRuns`（默认 2）满则 `KIDPILOT_AI_BUSY`；`aiRunTimeoutMs` 默认 1 小时（`3600000`，0 表示不自动超时），可在右上角「设置 → AI 运行」中按分钟调整（偏好覆盖部署配置，仅对之后开始的运行生效）；到点取消并以 `KIDPILOT_AI_TIMEOUT` 失败；取消/卸载时保留已写文件并记录 `cancelled`。

### 2.3 模型解析

优先级：**KP 设置偏好 → DSH `agentDefaultModel.currentSelection()` → 首个文本模型**。`AiModelService` 只读写 `<state>/ai/settings.json`；`/ai/model` 返回偏好、DSH 默认、有效路由与可选模型列表。`/intake/solve` 与 `/grade-answer` 也使用同一有效路由。读图类操作另行检查模型是否声明 `image` 输入，不支持时跳过看图并给出告警节点。

## 3. 与 DSH 的集成（0.4.0-rc.2 已验证）

- 插件保持 `inject = ['tools']`；`agents`、`llm`、`agentDefaultModel`、`workspaceRegistry`、`sessions`、`attachments` 一律通过 `ctx.get(name)` 可选获取，缺服务时返回 `KIDPILOT_AI_UNAVAILABLE`，不阻塞插件加载。
- `ctx.get('agents').create({ sessionId, meta: { cwd, agentPreset: 'kidpilot' }, agentOptions, setup })` 创建 Run 会话；`cwd` 为工作区规范化绝对路径。
- `setup(agentCtx)` 中：`agentCtx.tools.restrict({ allow: [] })` 隐藏全部继承工具；`agentCtx.tools.register(...)` 注册 KP 专属工具（自注册工具不受 restriction 影响）；`agentCtx.systemPrompt.section({ name: 'kidpilot:task', interpolate: false, text })` 注入行动规则、工具说明与 Skill 正文；`agentCtx.on('session/event' | 'agent/error', ...)` 监听工具调用与轮次结果。
- 创建后用 `sessionTitle.rename(agent.session, title)` 给审计会话写上可读标题（如 `错题排版 · 3 道题`），再用 `workspaceRegistry.resolveByPath(cwd)` → `attachSession(sessionId)` 把会话归入工作区，使 DSH 侧可按工作区审计。DSH 客户端只在重连或显式刷新时重读会话列表，因此 KP 客户端在运行拿到 `sessionId` 后（立即、1.2s、3.2s）和运行结束时调用 `ctx.get('sessions').refresh()`，侧边栏无需手动刷新即可看到会话。会话结束即 `flush` 并 `dispose`；持久化日志仍在。
- 运行使用插件随 bundle patch 注册的独立空 preset `kidpilot`（不继承用户默认 preset 的 persona/提示词/工具），并在 setup 中继续 `restrict({ allow: [] })`（失败即中止创建，不降级放行）后只注册 KP 作用域工具；不存在 shell、审批或向用户提问的通道，无人值守也能跑完。
- 实现位于 `src/ai/dsh-agent-runner.ts` 与 `src/ai/agent-tools.ts`。

## 4. 首个功能：`exam-typeset`（AI 试卷排版）

- **输入**：错题 ID 列表（1–100 道）与可选标题；上下文包含题干、答案、解析、错答、科目、年级、错因、标签、规范知识点与可读原图绝对路径。
- **Agent 工具**（全部为 KP 自注册、作用域限定在本次运行目录）：
  `kidpilot_list_files`、`kidpilot_read_file`（运行目录 + 只读技能目录；相对路径按运行目录解析，技能目录用绝对路径）、`kidpilot_write_file`（仅运行目录）、`kidpilot_build_exam`（以固定参数运行技能 `scripts/exam.mjs build <spec> -o artifacts --render --render-student`，设 `PYTHONDONTWRITEBYTECODE=1`，不安装任何环境）、`kidpilot_view_image`（需附件服务与图像模型，否则告警并给出降级指引）、`kidpilot_report_progress`。
- **Skill**：`skills/exam-paper-typesetter/SKILL.md` 正文随系统提示注入；references 由 agent 按需读取。
- **产出**：学生纯题目卷 `.docx`、含答案卷 `.docx`、`核对说明.md`、逐页预览 `.png`。
- **结果契约**：`result.json` 仅允许 `summary`、`artifacts[]`（`path` 必须以 `artifacts/` 开头、`kind` ∈ `docx|png|markdown` 且与扩展名一致、`title`、可选 `description`）、可选 `checks`；至少 1 份 docx 与 1 张 png；文件必须存在、非空、签名有效（docx 需 zip 且含 `word/document.xml`；png 需正确魔数）；拒绝 `..`、绝对路径、符号链接逃逸与未知字段。
- **关键节点**：`prepare`（整理题目）、`study`（研读题目与原图）、`compose`（编排试卷）、`build`（生成 Word）、`verify`（逐页验收）、`deliver`（交付产物）。节点来自运行时阶段、工具内部动作与 agent 显式上报。
- **UI**（交互基线见 [ADR 0004](0004-ai-product-decisions.md)）：错题本多选 → 「AI 排版试卷」→ 右侧运行详情抽屉（`kp-ai-run-drawer`）。顶栏常驻固定形态的 Agent 图标：运行中只加 loading 环，点击打开跨功能 Agent 交互记录 Hub（`GET /ai/runs?limit=50`）。运行中显示 live 视图与实时节点；收起后抽屉保持挂载、后台继续轮询，完成时若未在看详情则自动弹出可关闭的提醒（不计预览图，只计交付文件）；成功后默认「交付优先」——交付文件在上，运行过程折叠在「查看运行过程」中，展开仍保留全部节点。完成后可查看/下载 docx、内联查看核对说明；PNG 预览是内部验收产物，不在交付区展示或计数。`aiTask`/`aiHubOpen` 由工作台 store 持有，切换 KP 视图/收起/整页刷新（恢复后台任务）都不丢进度。试卷页保留「AI 排版工作区」作为该功能的历史快捷入口。设置「学习与视角 → AI 模型」可设 KP 专用模型。
- **已知限制**：视觉验收依赖图像模型与附件服务；不支持时会跳过看图并提醒家长对照预览页复核。AI 运行与产物目录当前不在 JSON 备份载荷内。单页多题高精度分页仍依赖 Skill 的渲染验收与 `page_break_before`。
- **变式题支持**：`exam-typeset` 输入新增可选 `variantMistakeIds`（可只给变式题；合计上限仍为 100）。变式题追加在原错题之后，`context.json` 增加 `variants[]`（`order` 从 `mistakes.length` 起、`kind: 'variant'`）与 `summary.mistakeCount / variantCount`，prompt 增加变式题规则与「本批变式题」段落；纯错题排版的输入、提示与文案不变。详见 [PRD §14](../prd/ai-variant-prd.md)。

## 4.1 第二个功能：`variant`（AI 举一反三 · 生成）

- **输入**：`{ mistakeId, difficulty? }`；`difficulty` 缺省取原题难度（夹在 1–5），必须为 1–5 整数。`prepare` 输出 `input = { mistakeId, shortId, difficulty, prompt: '给「<题干摘要 ≤18 字>」出 1 道 N 星变式题' }`、`title = '举一反三 · <摘要>'`；`context.json` 含 `mistake`、`requestedDifficulty`、`recentPractices`（最近 5 条）与 `constraints`。
- **Skill**：`skills/variant-designer/SKILL.md`，经 `exam-skill.ts` 的通用注册器在内存注册（provider `kidpilot-bundled-variant`，rank 600），由 `variantSkillEnabled`（默认 `true`）控制；不复制到 `~/.dsh`。
- **作用域工具**：按 `featureId` 收敛（`AgentToolScope.featureId`）：`variant` 注册 `kidpilot_list_files`、`kidpilot_read_file`、`kidpilot_write_file`、`kidpilot_report_progress` 以及只读课标检索工具 `kidpilot_search_curriculum`（内部调用 `mcp__kidpilot__search_topics`，返回规范 ID 与名称并把候选 ID 记入 `work/curriculum-topics.json`；MCP 不可用时返回 `available: false` 而不抛错），不提供 `kidpilot_build_exam` 与 `kidpilot_view_image`；系统提示改走「把结果写到运行目录下的 `result.json`」分支。阶段清单 `prepare / analyze / compose / verify / deliver`。
- **结果契约**：`result.json` 顶层只允许 `summary`（≤120 字）、`variant`（`stem` 4–2000、`answer` 1–2000、`solution` 1–4000、`difficulty` 等于 `requestedDifficulty`、`knowledgePoints` 1–6 项 `{ name, canonicalId? }` 对象、`rationale` ≤300）与 `checks`（`sameKnowledgePoint / answerVerified / notCopied / withinGradeScope`）；`answerVerified: false` 判失败。无文件产物（`artifacts` 为空）。`knowledgePoints` 优先使用课标知识点：`canonicalId` 必须是 `@<author>/<project>:<raw_id>` 且出现在本次运行 `kidpilot_search_curriculum` 记录的候选清单或原错题已有 `canonicalTopicIds` 中；课标中找不到合适知识点时才省略 `canonicalId`（自定义知识点）。旧版字符串条目按自定义知识点兼容接受并归一化为 `{ name }`。
- **写回**：`applyResult` 把 `variant` 写入 `mistake.cachedVariant`（最新）并追加到 `mistake.variants[]`（最新在前，按 `runId` 幂等）；错题已删除时抛 `KIDPILOT_MISTAKE_NOT_FOUND` → run `failed`（`KIDPILOT_AI_COMMIT_FAILED`）。`successYield` 为「变式题已生成」。
- **判定不迁入运行时**：`POST /grade-answer` 仍是交互内同步微调用（不产生 run、不进 Hub），见 PRD §6.6。
- **UI**：`AI_FEATURE_UI` 按 feature 取文案；`resultMode: 'structured'` 不渲染「交付产物」，改渲染 `VariantResultCard`（答案默认折叠）；练习抽屉 `VariantDrawer` 取代旧 `VariantModal`。错题本卡片右下角显示 `N 道变式题`（不出现徽章/「做变式题」按钮）；错题详情「变式题（N）」卡片（副标题「举一反三AI生成」）列出全部关联变式并可逐道练习（`selectedVariant`）；知识点胶囊区分课标知识点（`kp-tag-canonical` + `layers` 图标 + 规范 ID 悬停）与自定义知识点（`kp-tag-custom` 紫色胶囊 + 说明悬停），`VariantResultCard` 与 `VariantDrawer` 一致。错题本选择模式可把已有变式题的错题加入试卷排版（`variantMistakeIds`，取最新变式）；`PaperExamItem` 增加 `kind / sourceRunId`，试卷回填按 `order` 定位并记录变式练习（不覆盖 `cachedVariant`）。

## 4.2 第三个功能：`tutor`（AI 启发辅导，首个多轮会话功能）

- **运行形态**：`mode: 'conversation'`，实现 `openConversation` + `prepareTurn` / `validateTurnResult` / `applyTurnResult` / `checkTurnSafety` 等多轮钩子；一段辅导 = 1 条 conversation Run + 1 个 DSH 会话（`agents.resume` 优先，失败降级 `agents.create` 并在首轮拼 `transcriptSeed`），句柄池 TTL 由 `aiSessionIdleTtlMs`（默认 30 分钟）控制，单轮超时 `aiTurnTimeoutMs`（默认 180s）。多轮运行时细节唯一出处为 [ADR 0005](0005-multi-turn-ai-runtime.md)。
- **Skill**：`skills/socratic-tutor/SKILL.md`，内存注册（`registerTutorSkill`），由 `tutorSkillEnabled`（默认 `true`）控制。
- **作用域工具**（恰好 4 个）：`kidpilot_get_tutor_state`（只读当前非剧透状态）、`kidpilot_search_curriculum`（只读课标检索）、`kidpilot_write_file`（仅允许写 `result.json`）、`kidpilot_report_progress`（仅 `diagnose / guide / review` 三个阶段）。未解锁阶段 `context.json`、工具返回与 `conversationView` 均不含 `standardAnswer / fullSolution`。
- **结果契约**：每轮写 `result.json` `{ turnToken, summary, reply, assessment: 'correct'|'partial'|'incorrect'|'question'|'off_topic', askedForReveal }`；先严格校验 `turnToken`（不符 repair 一次），再过防剧透 `checkTurnSafety`（泄露 repair 一次，仍泄露以安全兜底话术提交，`source:'fallback'`、`guardApplied:true`）。
- **阶段门控与写回**：`planTutorTurnTransition` 纯函数门控阶段推进（`start`/`question`/`off_topic` 不耗次数，`hint` 按 `incorrect`，`reveal` 直接进 `reveal` 且次数不增，`done` 后答疑不推进）；业务真相源为 `StoredHomeworkSession`（`turns[]` 持久化 `tutorReply/action/source/guardApplied/turnToken` 等），练习按 `source:'tutor'` 与 `turnToken` note 幂等写回（首次独立做对记 `correct`、首次解锁记 `wrong`、`done` 后答疑不记）。

## 4.3 知识点/先修判断：`topics`

- **输入**：`{ mistakeId }`；`prepare` 输出 `input = { mistakeId, shortId, prompt }`、`title = '知识点判断 · <摘要>'`。
- **作用域工具**：`kidpilot_write_file`（仅 `result.json`）、`kidpilot_report_progress`（`prepare / search / judge / deliver`）、`kidpilot_search_curriculum`、`kidpilot_get_curriculum_topic`、`kidpilot_get_curriculum_prerequisites`（后两者为只读 MCP 包装，并把返回的知识点/先修候选项记录到 `work/curriculum-topics.json`）。
- **结果契约**：顶层只允许 `summary`（≤120）、`canonicalTopicIds`（0–8）、`customKnowledgePoints`（0–30，每项 ≤80 字）、`prerequisiteIds`（0–5）、`rationale`（1–300）；至少一个课标/自定义知识点；课标 ID 必须是规范 ID 且出现在本次工具候选或原错题已有 ID 中。无文件产物。
- **写回**：`applyResult` 把三类知识点写回 `mistake.canonicalTopicIds / customKnowledgePoints / prerequisiteIds`（按字段值幂等，错题不存在 → `KIDPILOT_MISTAKE_NOT_FOUND` → `KIDPILOT_AI_COMMIT_FAILED`）；`successYield` 为「知识点已更新」。

## 4.4 知识点/先修讲解：`topic-explain`

- **输入**：`{ mistakeId }` 或 `{ topic, canonicalTopicIds?, prerequisiteIds?, subject?, gradeTerm? }`；支持错题详情与知识点页两种入口。
- **作用域工具**：同 `topics` 的课标工具集合与 `kidpilot_write_file`（仅 `result.json`）、`kidpilot_report_progress`（`prepare / research / explain / deliver`）。
- **结果契约**：顶层只允许 `summary`（≤120）、`markdown`（1–4000）、`citedTopicIds`（0–8，须为规范 ID 且来自本次工具候选或输入已有 ID）、`followUps`（0–3，每项 ≤80 字）；无文件产物、无写回；`successYield` 为「先修讲解已生成」。

## 4.5 掌握度 AI 评估：`mastery`

- **输入**：`{ mistakeId }`；`context.json` 包含错题摘要、最近 30 条练习（含来源/结果/评分来源/备注/变式题干）、当前掌握度与判定阈值。
- **作用域工具**：`kidpilot_write_file`（仅 `result.json`）与 `kidpilot_report_progress`（`prepare / analyze / evaluate / deliver`）。
- **结果契约**：顶层只允许 `summary`（≤120）、`masteryProb`（0–100 数字）、`confidence`（0–1 数字）、`reason`（1–300）；无文件产物。
- **写回**：`applyResult` 写 `masteryProb / masterySource='ai' / masteryNote=reason`，**不改** `reviewRound` 与 `nextReviewAt`（排期仍由规则引擎负责）；按字段值幂等。`successYield` 为「掌握度评估已更新」。

## 4.6 重新生成解答：`solution`

- **输入**：`{ mistakeId }`；用于已入库错题。录入确认弹窗里尚未入库的草稿仍使用同步 `POST /intake/solve`（见 ADR 0004 §8）。
- **作用域工具**：`kidpilot_write_file`（仅 `result.json`）与 `kidpilot_report_progress`（`prepare / solve / verify / deliver`）。
- **结果契约**：顶层只允许 `summary`（≤120）、`answer`（1–2000）、`solution`（1–4000）、可选 `checks`（只允许布尔字段 `answerVerified`、`matchesQuestion`；`answerVerified === false` 判失败）；无文件产物。
- **写回**：`applyResult` 覆盖写回 `mistake.answer / solution`（按字段值幂等）；`successYield` 为「参考答案与解析已更新」。

## 5. 后续功能接入清单（六个问题）

| 功能 | 形态 | 结果契约 | 产物 |
| --- | --- | --- | --- |
| 启发辅导（`tutor`，已落地） | 多轮 conversation（同一 DSH 会话 + 业务会话持久化） | 每轮 `{turnToken, summary, reply, assessment, askedForReveal}`，代码门控阶段与防剧透 | 无 |
| 举一反三·生成（`variant`，已落地） | one-shot | `{summary, variant:{stem, answer, solution, difficulty, knowledgePoints[], rationale?}, checks}`，写回 `cachedVariant` | 无 |
| 举一反三·判定 | 同步微调用（`POST /grade-answer`，不进运行时） | `{verdict, reason}` | 无 |
| 知识点/先修判断（`topics`，已落地） | one-shot（可多步课标检索） | `{summary, canonicalTopicIds[], customKnowledgePoints[], prerequisiteIds[], rationale}`，服务端校验 ID 后写回 | 无 |
| 知识点/先修讲解（`topic-explain`，已落地） | one-shot | `{summary, markdown, citedTopicIds[], followUps[]}` | 无 |
| 重新生成解答（`solution`，已落地；录入草稿仍走 `/intake/solve`） | one-shot | `{summary, answer, solution, checks?}`，写回 `answer/solution` | 无 |
| 掌握度 AI 评估（`mastery`，已落地） | one-shot | `{summary, masteryProb, confidence, reason}`，写回掌握度；排期仍由规则算法负责 | 无 |

新功能 one-shot 实现 `AiFeatureDefinition`（`prepare` / `validateResult` / `buildRepairMessage` / 可选 `describeToolActivity` / 可选 `applyResult` / 可选 `successYield`），多轮 conversation 声明 `mode: 'conversation'` 并实现多轮钩子（见 ADR 0005），注册到 `AI_FEATURES`；需要写回业务数据的功能实现 `applyResult` 并保证按 `runId` 幂等；`validateResult` 成功时可返回 `data` 并入 `run.result`。必要时扩展 `src/ai/agent-tools.ts` 的通用工具（按 `featureId` 收敛）。

## 6. 验证

- 单元/路由/客户端测试：`tests/ai-runtime.test.ts`（含真实 runner 的标题命名、工作区归组、作用域工具与单轮执行）、`tests/ai-variant.test.ts`（变式校验、prepare/applyResult、作用域工具、运行时、带变式的试卷排版）、`tests/ai-study-features.test.ts`（`topics`/`topic-explain`/`mastery`/`solution` 契约、写回幂等、作用域工具与课标详情/先修图谱包装）、`tests/variant-exam.test.ts`（试卷条目与回填、备份往返）、`tests/ai-conversation.test.ts`（多轮会话复用、并发门控、token/防剧透修复与兜底、中断/超时、TTL 与 resume/seed、重启恢复与真实 runner 增量切片）、`tests/ai-tutor.test.ts`（tutor 契约、门控、幂等写回、防剧透与作用域工具）、`tests/ai-route.test.ts`、`tests/exam-skill.test.ts`，以及 `tests/client-v2.test.ts` 中的 AI 排版入口、实时/完成两套布局、折叠运行过程、顶栏 Agent 图标与后台提醒、跨功能 Agent Hub、交付物计数、变式结果卡与练习抽屉、启发辅导 conversation 视图与提醒/Hub 联动、新增结构化结果卡与入口、主题兼容 CSS 守卫。
- 真实 DSH 探测（独立临时进程、脚本化假 LLM，不随仓库提交）：创建运行 → DSH agent 多步工具调用 → 真实 `exam.mjs` 构建与 LibreOffice 渲染 → `result.json` 校验 → 4 个产物索引 → 运行 `succeeded`；会话日志落盘于对应工作区编码目录。探测还确认 `whenIdle` 不抛错、`restrict({allow:[]})` 仅保留自注册工具、`attachSession` 归组等行为。真实模型下的提示词表现与真实附件/视觉链路仍需在运行中的 DSH 里试跑确认。
