# ADR 0001: 核心模块采用混合编排架构（状态门控领域工具 + 轻量会话状态机）

- **状态**：Accepted（已审核，MVP 默认采用 `json` 存储）
- **日期**：2026-12-21
- **范围**：`@v587d/kidpilot-dsh` 核心编排与状态层（不修改两个独立 MCP server）

## 1. 背景与约束

KidPilot 目前已完成两个独立的 stdio MCP server：

- **`@v587d/kidpilot-curriculum-mcp`**：提供 8 个只读课标/题库工具（上海五四制），使用规范 ID `@<author>/<project>:<raw_id>`（避免 `@xiaoyang111222/cn-math-taxonomy` 与 `@momoheal/studyhard` 间 315 个重名 `cnm_###` ID 冲突），`check_answer` 仅对题库内客观题做确定性判分，主观题返回 `needs_self_check`。
- **`@v587d/kidpilot-ocr-mcp`**：提供 3 个只读识别工具（`ocr_health`、`ocr_parse_page`、`ocr_recognize_region`），只返回文本、LaTeX、Markdown 与版面块，明确不做判题或红叉/红勾识别，且低置信度区域需下游决定是否局部重识别。

`apps/dsh-plugin/` 目前仅为最小骨架（`kid_pilot_ping` + `cordis.patch.yml`）。MVP 目标是打通**“拍作业 → OCR → 判题 → 错题归因 → 启发式讲解”**的单次批改辅导流，状态持久化采用**本地 JSON / SQLite**。

根据 `AGENTS.md` 与 `apps/dsh-plugin/package.json`，核心设计必须遵守以下硬约束：

1. 不修改 DeepSeek Harness（dsh）Agent loop，只通过 `ctx.tools.register()`、`ctx.on()`、`ctx.effect()` 扩展。
2. 两个 MCP server 互不依赖、也不依赖 dsh；插件不直接拉起或侵入它们的内部实现。
3. 所有工具使用 `defineTool()`，返回规范 JSON，预期错误抛出带稳定 `code` 的 `HarnessError`。
4. 不硬编码路径或可调参数，配置项通过 `Config = Schema.object({...})` 传入。
5. 隐私保护：会话记录中不保存密钥、令牌、未脱敏个人信息或 OCR 原始 Base64 图片字节。

## 2. 决策

核心模块采用 **混合编排架构（Hybrid Orchestration）**：**状态门控的高阶领域工具 + 插件内轻量级会话状态机**。

### 职责边界

- **大模型（dsh Agent 循环）负责模糊与交互性工作**：
  - 调度 `ocr_parse_page`，并视置信度决定是否调用 `ocr_recognize_region(mode: "formula" | "table" | "ocr")`。
  - 将 OCR Markdown/LaTeX 切分为结构化题目列表，尝试匹配知识点并调用 `check_answer`（或对主观题/题库外新题进行语义判分）。
  - 依据当前辅导阶段与学生回复，生成自然、自适应的启发式追问或讲解。
- **插件代码负责确定性与守卫性工作**：
  - 维护批改会话状态机与题级辅导进度（`tutorPhase`）。
  - 校验规范 ID 格式（`@<author>/<project>:<raw_id>`）、`gradingSource` 枚举及状态迁移合法性。
  - 实施**防剧透数据门控**：在进入 `reveal` 阶段前，工具返回给模型上下文的视图中屏蔽 `standardAnswer` 与 `fullSolution`。
  - 通过本地存储接口持久化会话、题目判分、错因归因与尝试记录，确保幂等写入与可恢复性。

## 3. 核心状态机设计

### 3.1 会话级状态（Session）

```text
created → graded → tutoring → completed
```

- `created`：已建立批改会话并记录拆题列表。
- `graded`：至少完成一题判分结果写入，或全部题目已判分完毕。
- `tutoring`：正在对错题或待辅导题进行启发式讲解。
- `completed`：本次作业所有需辅导题目已完成，已生成汇总。

### 3.2 题级辅导状态（Question Tutor Phase）

```text
pending → hint_1 → hint_2 → hint_3 → reveal → done
                       └──────────────┘ (学生答对时可直接流转至 done)
```

- **门控规则**：
  - `hint_1` / `hint_2` / `hint_3`：`kidpilot_get_tutor_context` **不返回** `standardAnswer` 和 `fullSolution`，仅返回题干、学生作答、错因标签、关联先修知识点 ID 及当前提示等级。
  - `reveal` / `done`：仅当学生主动放弃、达到最大尝试次数（默认 `3`，可配置），或学生作答通过时进入 `reveal` / `done`，此时才返回完整参考答案与解析。

## 4. MVP 领域工具契约

所有工具由 `@v587d/kidpilot-dsh` 注册，返回规范 JSON；状态异常或参数非法时抛出 `HarnessError`。

| 工具名 | 作用 | 关键输入 | 关键输出 |
| --- | --- | --- | --- |
| `kidpilot_create_homework_session` | 创建单次作业批改会话并登记拆题列表 | `title?`, `grade?`, `sourceMeta?`（仅文件名/页数等元信息，禁 Base64）, `questions[]`（题号、题干摘要、学生答案、原始 OCR 置信度） | `sessionId`, `status`, `questionCount`, `createdAt` |
| `kidpilot_record_question_result` | 写入单题判分结果与错因归因 | `sessionId`, `questionKey`, `isCorrect`（或 `needsReview`）, `gradingSource` (`"deterministic"` \| `"llm_inferred"`), `mistakeType?` (`"careless"` \| `"calculation"` \| `"concept"` \| `"prerequisite_gap"` \| `"reading"`), `topicIds?`（强校验规范 ID）, `standardAnswer?`, `fullSolution?`, `prerequisiteIds?` | `sessionId`, `questionKey`, `recorded`, `tutorPhase`, `sessionStatus` |
| `kidpilot_get_tutor_context` | 获取当前题的启发式辅导上下文（带防剧透门控） | `sessionId`, `questionKey` | `tutorPhase`, `attemptCount`, `maxAttempts`, `promptHints`, `prerequisiteIds`, `standardAnswer?`（仅 `reveal`/`done` 返回）, `fullSolution?`（仅 `reveal`/`done` 返回） |
| `kidpilot_advance_tutor_step` | 记录学生本轮尝试并推进辅导状态 | `sessionId`, `questionKey`, `outcome` (`"correct"` \| `"partial"` \| `"incorrect"` \| `"request_reveal"`), `studentReplySummary?` | `questionKey`, `previousPhase`, `tutorPhase`, `attemptCount`, `unlockedSolution` |
| `kidpilot_get_session_summary` | 生成本次作业批改与错因汇总 | `sessionId` | `status`, `stats`（总题数/对/错/待复核）, `mistakeBreakdown`, `weakTopics`, `nextFocus` |

### 错误码约定（`HarnessError.code`）

- `KIDPILOT_SESSION_NOT_FOUND`：指定的 `sessionId` 不存在。
- `KIDPILOT_QUESTION_NOT_FOUND`：指定会话内不存在该 `questionKey`。
- `KIDPILOT_INVALID_CANONICAL_ID`：`topicIds` 或 `prerequisiteIds` 不符合 `@<author>/<project>:<raw_id>` 格式。
- `KIDPILOT_INVALID_STATE_TRANSITION`：当前状态不允许请求的迁移操作。
- `KIDPILOT_STORAGE_ERROR`：本地持久化读写失败。

## 5. 本地存储方案

抽象一个轻量的 `HomeworkStore` 接口，将编排逻辑与底层存储解耦：

- **默认配置项（通过 `Config` 注入）**：
  - `storageBackend`: `"json" | "sqlite"`（**MVP 已定为 `"json"`**，零额外依赖、调试透明；`"sqlite"` 接口预留，供后续多维度跨会话查询演进）。
  - `storageDir`: 本地数据目录（默认解析 `<DSH_HOME or ~/.dsh>/storages/kidpilot-state`，不在代码或 patch 中硬编码个人路径）。
  - `maxHintAttempts`: 单题自动解锁完整解答前的最大尝试次数（默认 `3`）。
- **核心实体**：
  - `homework_sessions`：会话元数据与状态。
  - `homework_questions`：题干摘要、学生答案、判分来源、对错状态、错因标签、规范知识点 ID、答案/解析（私有落盘，按门控读取）、辅导阶段、尝试次数。
  - `tutor_turns`：每次 `advance_tutor_step` 的轻量事件记录（不存大段原始图片或隐私信息）。

> **为什么先保留 `HomeworkStore` 抽象？** 单机 MVP 用 JSON 文件即可快速验证状态机与工具契约；后续上线“跨天错题本”“掌握度统计与多维查询”时，可无缝切换到单文件 SQLite 而不改动上层工具与状态机。

## 6. 备选方案与取舍

| 方案 | 优点 | 放弃原因 |
| --- | --- | --- |
| **A. 纯 Prompt + 原子 MCP 工具** | 实现最快，灵活度高 | 缺少确定性状态与规范 ID 校验；易出现 315 个重名 ID 混淆；纯靠 Prompt 约束“不剧透”在多轮追问下极易失效；无可靠错题落库。 |
| **B. 硬编码全自动流水线** | 流程完全可控 | 与 dsh 插件约束冲突（需自建 LLM 调用与 MCP 通信，易重复挂载）；难以处理 OCR 低置信度补识别、题库外新题判分及学生在启发式讲解中的中断/跳题。 |

## 7. 影响与验证计划

### 正面影响
- 保持两个 MCP server 零改动、零耦合。
- 判题、错因归因、规范 ID 和防剧透逻辑可独立做纯 TypeScript 单元测试。
- 后续演进跨会话错题本与复习推荐只需在同一 `HomeworkStore` 上新增只读查询工具。

### 成本与风险
- Agent 需要学会按“OCR → 建会话/录判分 → 取上下文 → 推状态”调用新增领域工具（通过工具描述与简短 system 引导配合缓解）。
- 模型在调用 `kidpilot_record_question_result` 时可能把答案写入对话历史本身，因此工具侧门控需配合“录完判分后不直接向用户复述未解锁答案”的引导提示。

### 验证计划
1. **单元测试**：覆盖状态机所有合法/非法迁移、规范 ID 正则校验、`get_tutor_context` 的防剧透字段剥离、以及 JSON/SQLite 存储读写与幂等性。
2. **集成测试（`tests/index.test.ts`）**：验证 Cordis 挂载、工具注册、典型单次批改辅导全流程、`HarnessError` 错误码、插件卸载与 HMR 重载。
3. **契约校验**：运行 `npm run check`、`npm run build` 及 `dsh --profile web --dump-config` 确认插件配置加载无误。
