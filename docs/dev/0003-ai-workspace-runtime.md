# ADR 0003: KidPilot AI 工作区与 Run 运行时（AI 功能迁入 KP）

- **状态**：Accepted / Implemented（首个功能 `exam-typeset` 已落地）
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
| Feature | 一个 AI 能力（当前 `exam-typeset`） | `src/ai/features.ts` 注册的 `AiFeatureDefinition` |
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

`queued → running → succeeded | failed | cancelled`

- `createRun(featureId, rawInput)`：校验输入 → 解析有效模型 → 建工作区/运行目录 → 写上下文与任务提示 → 登记 DSH 工作区 → 落库并入队 → 启动执行。
- 执行：功能 runner 创建 DSH agent 会话（`cwd` = 工作区，`sessionId = kp-<runId>`），发送任务提示并等待本轮结束；依据最后一条 `turn/end.reason.kind === 'completed'` 判定成功，而不是仅信 `whenIdle()`。
- 校验：运行 `feature.validateResult(runDir, artifactsDir)`；若失败且会话支持 `repair`，把错误发回同一会话修正一次；再失败则 `failed` + `KIDPILOT_AI_RESULT_INVALID`。
- 并发与超时：`aiMaxConcurrentRuns`（默认 2）满则 `KIDPILOT_AI_BUSY`；`aiRunTimeoutMs`（默认 15 分钟）到点取消并以 `KIDPILOT_AI_TIMEOUT` 失败；取消/卸载时保留已写文件并记录 `cancelled`。

### 2.3 模型解析

优先级：**KP 设置偏好 → DSH `agentDefaultModel.currentSelection()` → 首个文本模型**。`AiModelService` 只读写 `<state>/ai/settings.json`；`/ai/model` 返回偏好、DSH 默认、有效路由与可选模型列表。`/intake/solve` 与 `/grade-answer` 也使用同一有效路由。读图类操作另行检查模型是否声明 `image` 输入，不支持时跳过看图并给出告警节点。

## 3. 与 DSH 的集成（0.3.0-rc.3 已验证）

- 插件保持 `inject = ['tools']`；`agents`、`llm`、`agentDefaultModel`、`workspaceRegistry`、`sessions`、`attachments` 一律通过 `ctx.get(name)` 可选获取，缺服务时返回 `KIDPILOT_AI_UNAVAILABLE`，不阻塞插件加载。
- `ctx.get('agents').create({ sessionId, meta: { cwd }, agentOptions, setup })` 创建 Run 会话；`cwd` 为工作区规范化绝对路径。
- `setup(agentCtx)` 中：`agentCtx.tools.restrict({ allow: [] })` 隐藏全部继承工具；`agentCtx.tools.register(...)` 注册 KP 专属工具（自注册工具不受 restriction 影响）；`agentCtx.systemPrompt.section({ name: 'kidpilot:task', interpolate: false, text })` 注入行动规则、工具说明与 Skill 正文；`agentCtx.on('session/event' | 'agent/error', ...)` 监听工具调用与轮次结果。
- 创建后用 `sessionTitle.rename(agent.session, title)` 给审计会话写上可读标题（如 `错题排版 · 3 道题`），再用 `workspaceRegistry.resolveByPath(cwd)` → `attachSession(sessionId)` 把会话归入工作区，使 DSH 侧可按工作区审计。DSH 客户端只在重连或显式刷新时重读会话列表，因此 KP 客户端在运行拿到 `sessionId` 后（立即、1.2s、3.2s）和运行结束时调用 `ctx.get('sessions').refresh()`，侧边栏无需手动刷新即可看到会话。会话结束即 `flush` 并 `dispose`；持久化日志仍在。
- 因为不挂载 preset、不放行任何继承工具，不存在 shell、审批或向用户提问的通道，无人值守也能跑完。
- 实现位于 `src/ai/dsh-agent-runner.ts` 与 `src/ai/agent-tools.ts`。

## 4. 首个功能：`exam-typeset`（AI 试卷排版）

- **输入**：错题 ID 列表（1–30 道）与可选标题；上下文包含题干、答案、解析、错答、科目、年级、错因、标签、规范知识点与可读原图绝对路径。
- **Agent 工具**（全部为 KP 自注册、作用域限定在本次运行目录）：
  `kidpilot_list_files`、`kidpilot_read_file`（运行目录 + 只读技能目录）、`kidpilot_write_file`（仅运行目录）、`kidpilot_build_exam`（以固定参数运行技能 `scripts/exam.mjs build <spec> -o artifacts --render --render-student`，设 `PYTHONDONTWRITEBYTECODE=1`，不安装任何环境）、`kidpilot_view_image`（需附件服务与图像模型，否则告警并给出降级指引）、`kidpilot_report_progress`。
- **Skill**：`skills/exam-paper-typesetter/SKILL.md` 正文随系统提示注入；references 由 agent 按需读取。
- **产出**：学生纯题目卷 `.docx`、含答案卷 `.docx`、`核对说明.md`、逐页预览 `.png`。
- **结果契约**：`result.json` 仅允许 `summary`、`artifacts[]`（`path` 必须以 `artifacts/` 开头、`kind` ∈ `docx|png|markdown` 且与扩展名一致、`title`、可选 `description`）、可选 `checks`；至少 1 份 docx 与 1 张 png；文件必须存在、非空、签名有效（docx 需 zip 且含 `word/document.xml`；png 需正确魔数）；拒绝 `..`、绝对路径、符号链接逃逸与未知字段。
- **关键节点**：`prepare`（整理题目）、`study`（研读题目与原图）、`compose`（编排试卷）、`build`（生成 Word）、`verify`（逐页验收）、`deliver`（交付产物）。节点来自运行时阶段、工具内部动作与 agent 显式上报。
- **UI**（交互基线见 [ADR 0004](0004-ai-product-decisions.md)）：错题本多选 → 「AI 排版试卷」→ 右侧运行详情抽屉（`kp-ai-run-drawer`）。顶栏常驻固定形态的 Agent 图标：运行中只加 loading 环，点击打开跨功能 Agent 交互记录 Hub（`GET /ai/runs?limit=50`）。运行中显示 live 视图与实时节点；收起后抽屉保持挂载、后台继续轮询，完成时若未在看详情则自动弹出可关闭的提醒（不计预览图，只计交付文件）；成功后默认「交付优先」——交付文件在上，运行过程折叠在「查看运行过程」中，展开仍保留全部节点。完成后可查看/下载 docx、内联查看核对说明；PNG 预览是内部验收产物，不在交付区展示或计数。`aiTask`/`aiHubOpen` 由工作台 store 持有，切换 KP 视图/收起/整页刷新（恢复后台任务）都不丢进度。试卷页保留「AI 排版工作区」作为该功能的历史快捷入口。设置「学习与视角 → AI 模型」可设 KP 专用模型。
- **已知限制**：视觉验收依赖图像模型与附件服务；不支持时会跳过看图并提醒家长对照预览页复核。AI 运行与产物目录当前不在 JSON 备份载荷内。单页多题高精度分页仍依赖 Skill 的渲染验收与 `page_break_before`。

## 5. 后续功能接入清单（六个问题）

| 功能 | 形态 | 结果契约 | 产物 |
| --- | --- | --- | --- |
| 启发辅导 | 多轮（按错题持久化会话） | 每轮 `{reply, assessment, nextPhase, revealRequested?}`，防剧透门控在服务端 | 无 |
| 举一反三·生成/判定 | one-shot | `{stem, answer, solution, difficulty, knowledgePoints[], rationale?}` / `{verdict, reason, feedback}` | 无（可选配图） |
| 知识点/先修判断 | 单次任务（可多步检索） | `{canonicalTopicIds[], customKnowledgePoints[], prerequisiteIds[], rationale}`，服务端校验 ID 后写回 | 无 |
| 知识点/先修讲解 | one-shot | `{markdown, citedTopicIds[], followUps[]}` | 无 |
| 重新生成解答 | one-shot | `{answer, solution}` | 无 |
| 掌握度 AI 评估 | one-shot | `{masteryProb, confidence, reason}`；排期仍由规则算法负责 | 无 |

新功能只需实现 `AiFeatureDefinition`（`prepare` / `validateResult` / `buildRepairMessage` / 可选 `describeToolActivity`）并注册到 `AI_FEATURES`；必要时扩展 `src/ai/agent-tools.ts` 的通用工具。

## 6. 验证

- 单元/路由/客户端测试：`tests/ai-runtime.test.ts`（含真实 runner 的标题命名、工作区归组、作用域工具与单轮执行）、`tests/ai-route.test.ts`，以及 `tests/client-v2.test.ts` 中的 AI 排版入口、实时/完成两套布局、折叠运行过程、顶栏 Agent 图标与后台提醒、跨功能 Agent Hub、交付物计数与主题兼容 CSS 守卫。
- 真实 DSH 探测（独立临时进程、脚本化假 LLM，不随仓库提交）：创建运行 → DSH agent 多步工具调用 → 真实 `exam.mjs` 构建与 LibreOffice 渲染 → `result.json` 校验 → 4 个产物索引 → 运行 `succeeded`；会话日志落盘于对应工作区编码目录。探测还确认 `whenIdle` 不抛错、`restrict({allow:[]})` 仅保留自注册工具、`attachSession` 归组等行为。真实模型下的提示词表现与真实附件/视觉链路仍需在运行中的 DSH 里试跑确认。
