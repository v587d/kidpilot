# ADR 0005: 多轮 AI 会话运行时（Conversation Run）

- **状态**：Accepted / Implemented（M0–M3 已随首个功能 `tutor` 落地并通过测试验证）
- **日期**：2026-12-26
- **前置决策**（产品层已拍板）：
  1. 启发辅导需要用户与 AI 进行深入多轮探讨，因此采用**完整多轮 DSH 会话运行时**（续轮发到同一个 DSH session），不采用「每轮一次直连 LLM、不进运行时」或「每轮新建一个 one-shot Run」方案。
  2. **交互集中在右上角统一的 Agent 窗口**：启发辅导的对话界面直接承载在全局 Agent 体系里（顶栏 Agent 图标 → `AgentHubDrawer` → `AiRunDrawer`），**不另建独立辅导抽屉、不使用居中辅导弹窗**。孩子发消息、看提示、解锁答案、继续追问都在右上角 `AiRunDrawer` 中完成；所有其他 AI 功能与启发辅导共用同一入口、同一 Hub、同一详情抽屉。
- **关系**：本 ADR 扩展 [ADR 0003](0003-ai-workspace-runtime.md) 的运行时契约；产品原则、顶栏 Agent、Hub、运行详情抽屉、主题与无障碍基线继续遵守 [ADR 0004](0004-ai-product-decisions.md)。与 ADR 0003/0004 冲突之处以本 ADR 明确写出的增量条款为准，实现落地时同步回写 ADR 0003/0004 正文。首个使用方需求见 [PRD: AI 启发辅导](../prd/ai-tutor-prd.md)。

## 1. 背景与问题

ADR 0003 的运行时是 **one-shot**：一次 `createRun` → 新建 DSH 会话 `kp-<runId>` → 跑一轮（必要时 `repair` 一次）→ 写 `result.json` → `applyResult` → 终态（`succeeded / failed / cancelled`）→ `dispose()` agent。这非常适合试卷排版与举一反三，但无法直接承载「启发辅导」这类跨多轮对话的功能：

1. **对话需要同一个 DSH 会话连续追问**：每句话新建会话会丢失模型上下文、制造大量审计会话，也会把 Hub 刷满（一道题 10–20 条记录）。
2. **`waiting_user` 不是运行中，也不是结束**：AI 回复完一轮后是在等孩子输入，可能等几分钟甚至隔天。此时它不应占用 `aiMaxConcurrentRuns` 并发名额、不应让顶栏 Agent 图标一直转 loading、不应出现在 Hub「进行中」筛选里，也不应在进程重启后被当成「中断失败」。
3. **取消一轮 ≠ 取消整段对话**：孩子嫌 AI 想得慢点「停止本轮」，应该只中止当前这一次生成、保留之前所有轮次，而不是取消整个会话。
4. **多轮结果不能靠一份静态 `result.json`**：第 N 轮必须校验自己这一轮的产物，不能误读第 N−1 轮残留的 `result.json`。
5. **防剧透在多轮 agent 下更难**：agent 有文件工具、会话日志跨轮累积。只要 `context.json` 或工具返回里在锁定阶段放了参考答案，模型就可能读出来或从会话历史里带出来。因此答案与解析**在解锁前绝不能进入 agent 可触及的任何文件与工具返回值**。

## 2. 核心决策

### 2.1 一段持久对话 = 一个 Conversation Run = 一个 DSH 会话身份

- `AiFeatureDefinition` 增加 `mode?: 'one-shot' | 'conversation'`（缺省 `'one-shot'`，现有 `exam-typeset` / `variant` 行为完全不变）。`tutor` 声明 `mode: 'conversation'`。
- 一段对话对应 **1 条 `AiRunRecord`（`mode: 'conversation'`）+ 1 个初始 DSH 会话（`sessionId = kp-<runId>`）**。所有续轮消息都发到这个会话里，Hub 里自始至终只有这一条记录。
- 业务对话正文（谁说了什么、阶段怎么变）的**唯一真相源**是 KP store 里的 `StoredHomeworkSession`（`HomeworkQuestionRecord.tutorPhase` + `turns[]`），不依赖解析 DSH 会话日志重建业务状态。`AiRunRecord` 负责运行状态、节点 `yields`、当前轮执行信息、最近一轮结果摘要与审计 `sessionId`。
- `AiRunRecord` 增量可选字段（老记录缺省即可读）：
  ```ts
  mode?: 'one-shot' | 'conversation'   // 缺省视为 one-shot
  turnCount?: number                   // 已成功落盘的轮次数（含开场轮）
  activeTurn?: {
    turnToken: string                  // 本轮幂等令牌，服务端生成
    turnIndex: number                  // 第几轮（从 1 开始；含开场轮）
    action: 'start' | 'message' | 'hint' | 'reveal'
    text: string                       // 本轮学生输入或动作文案（截断到 500 字）
    startedAt: string
  } | null
  lastTurnError?: {
    turnToken: string
    code: string
    message: string
    action?: 'start' | 'message' | 'hint' | 'reveal'
    text?: string                       // 失败那一轮的学生输入，供「重试这一句」原样重发
  } | null
  previousSessionIds?: string[]        // resume 不可用降级新建会话时的历史审计 sessionId
  ```
  - `run.result`：记录**最近一次成功轮**的校验结果（`summary`、`reply`、`assessment`、`phaseAfter`、`unlockedSolution`、`turnToken` 等），供 Hub / 完成态展示。

### 2.2 状态机：新增 `waiting_user`

- `AiRunStatus` 扩展为 `'queued' | 'running' | 'waiting_user' | 'succeeded' | 'failed' | 'cancelled'`。
- 新增并导出 `isBusyRunStatus(status)`：`status === 'queued' || status === 'running'`。
- `isTerminalRunStatus(status)` 保持 `succeeded | failed | cancelled` 不变；`waiting_user` 是**非终态、非忙碌**状态。

| 位置 | 规则 |
| --- | --- |
| 并发上限 `aiMaxConcurrentRuns` | 只统计当前正在执行轮次的 run（`activeTurns` map 的 size），`waiting_user` 不占并发名额 |
| 顶栏 Agent 图标 loading 环 / 积木 loading | 只由 `isBusyRunStatus` 驱动；`waiting_user` 不转圈、不改按钮颜色/图标 |
| Hub「进行中 N」与「进行中」tab、自动刷新 | 按 `isBusyRunStatus` 计数与过滤；`waiting_user` 显示蓝灰徽标「等你回复」，只出现在「全部记录」 |
| 后台完成提醒 `kp-ai-notice` | 只在「从忙碌态变为非忙碌态」且抽屉收起未看过时触发（one-shot 为终态；conversation 为 `running → waiting_user` 或终态），文案按 feature 取（tutor 为「AI 老师回复了」） |
| 进程重启恢复 `recoverInterruptedRuns` | one-shot 非终态照旧标 `failed(KIDPILOT_AI_INTERRUPTED)`；conversation 若落盘为 `queued/running`，改为恢复为 **`waiting_user`**，清掉 `activeTurn`，把未完成轮记到 `lastTurnError`（code `KIDPILOT_AI_TURN_INTERRUPTED`），追加 warning yield「上次回复在 KidPilot 重载时中断，对话记录已保留，可重发或继续提问」；落盘为 `waiting_user` 的原样保留 |
| 失败处理 | conversation 单轮模型超时、turn 校验失败且 repair 失败、写回失败（除不可恢复的存储损坏外）**不直接把整段 run 打成 `failed`**：回到 `waiting_user`，写 `lastTurnError` 与 error yield。失败轮**不写 `tutor_turns`、不推进阶段、不记练习**，因此前端可直接「重试这一句」。只有创建会话失败、用户取消整段或主动结束才进终态 |

状态流转：

```
createRun(tutor) → queued → running(开场轮) → waiting_user
waiting_user --sendTurn--> running --成功写回--> waiting_user（或业务 phase 到 done，run 仍 waiting_user 可答疑）
waiting_user --complete--> succeeded（终态，不再接受新 turn）
running --interrupt--> waiting_user（仅取消当前轮，会话与历史保留）
非终态 --cancel--> cancelled（终态，保留已落盘业务数据，不回滚练习记录）
```

## 3. 运行时与 Runner 扩展（不改 DSH 核心 / agent loop）

### 3.1 接口分层：one-shot 不动，新增多轮接口

为把已验收的 `exam-typeset` / `variant` 回归风险降到零，**保留 `AiAgentRunner.start` 与 `AiRuntime.createRun` 的 one-shot 路径不变**，在运行时中增加 conversation 分支（内部复用 paths、`AiStateStore`、`pushYield`、`notify`、`waitForRunChange` 等基础设施）：

- `AiRuntime`（或拆出的 `ConversationRunManager`，由 `AiRuntime` 持有并对外暴露统一入口）新增：
  - `createConversationRun(featureId: string, rawInput: unknown): Promise<AiRunView>`
  - `sendConversationTurn(runId: string, rawTurn: unknown): Promise<{ run: AiRunView; turnToken: string }>`（校验功能、阶段、参数后**立即返回**或在该轮后台执行由路由决定；API 默认启动后台轮并立即返回 `202` 语义，客户端靠长轮询看结果）
  - `interruptConversationTurn(runId: string): Promise<AiRunView>`（取消当前轮；空闲时幂等返回当前 view）
  - `completeConversationRun(runId: string): Promise<AiRunView>`（停止当前轮并把 run 推进 `succeeded`）
- `AiFeatureDefinition` 增量可选成员（仅 `mode: 'conversation'` 功能实现）：
  ```ts
  prepareTurn?(
    turnInput: unknown,
    context: AiTurnPrepareContext, // { runId, turnToken, turnIndex, action, text, businessSessionId, phaseBefore, runDir }
    deps: AiPrepareDeps,
  ): AiPreparedTurn                  // { prompt, contextUpdate? }；context.json 按需更新但永远不含未解锁答案
  validateTurnResult?(runDir: string, expected: { turnToken: string; turnIndex: number }): AiTurnValidation
  applyTurnResult?(ctx: AiApplyTurnContext): AiApplyTurnOutcome | Promise<AiApplyTurnOutcome>
  // AiApplyTurnOutcome: { phaseAfter, attemptCount, unlockedSolution, phase, resultSummary, reply, warning? }
  buildTurnRepairMessage?(message: string, turnToken: string): string
  ```
  - `validateTurnResult` 成功返回 `{ ok: true, summary, data, checks }`（`artifacts` 恒为空）；`applyTurnResult` 返回本轮归一化结果供运行时写回 `run.result` / `run.turnCount`。
- `AiAgentRunner` 增加可选方法（未实现时 conversation 功能在 `createRun` 即报 `KIDPILOT_AI_UNAVAILABLE`）：
  ```ts
  openConversation?(request: AiConversationRequest): Promise<AiConversationHandle>
  ```
  - `AiConversationRequest`：`runId`、`featureId`、`title`、`skillName`、`workspaceDir`、`runDir`、`artifactsDir`、`model`、`initialPrompt`（首次创建后的首轮提示；`null` 表示只建会话不发首轮）、`resumeSessionId`（续接已有 DSH 会话时传；与 `initialPrompt` 互斥，resume 时传 `null`）、`transcriptSeed`（resume 失败兜底重建时注入的历史摘要文本）、`onYield`、`onToolActivity`、`createSessionId`（默认 `kp-<runId>`，降级重建时 `kp-<runId>-s<N>`）。
  - `AiConversationHandle`：
    - `readonly sessionId: string | null`（当前实际 DSH 会话 id；降级重建后为新 id）
    - `sendTurn(text: string, options: { signal: AbortSignal }): Promise<{ finalText: string }>`
    - `cancelTurn(): void | Promise<void>`（只 `agent.cancel` 当前轮，不 dispose）
    - `dispose(): Promise<void>`（`flush()` + `live.dispose()`，幂等）

### 3.2 `dsh-agent-runner` 多轮实现要点

1. **会话创建与 setup 复用**：首次 `agents.create({ sessionId, meta: { cwd }, agentOptions, setup })`。`setup(agentCtx)` 做且只做一次：
   - `scoped.tools.restrict({ allow: [] })` + 按 `featureId` 注册作用域工具（`tutor` 工具收敛见 §4）；
   - `scoped.systemPrompt.section` 注入多轮辅导系统提示与内联 Skill 正文（tutor 不再要求「不要向用户提问」——改为「只通过 `result.json` 的 `reply` 向孩子提问或反馈，不要在 `reply` 之外输出对话正文」）；
   - 绑定 `session/event` 与 `agent/error` 监听，闭包读写 `currentTurnTracker`（引用对象，每轮替换内部字段，不在每轮重复挂 listener）。
2. **续轮 `sendTurn`**：
   - 发消息前记录 `startSeq`：当前 `session.readEvents()` 中最后一个事件的 `seq`（或数组长度作为索引下界，两者都记录以 `seq` 优先）；
   - `agent.followup({ id: randomUUID(), role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } })` → `await agent.whenIdle()` → `flush()`；
   - 读取事件后**只检查本次新增事件**（`seq > startSeq` 或索引下界之后）：取最后一个 `turn/end` 的 `reason` 与 `agent/error` 判失败；取最后一个 `assistant/message` 提取 `finalText`。这修复了直接沿用 one-shot「全局倒序找 `turn/end`」在多轮下可能误读上一轮结束事件的问题。
   - `signal` 只绑定**当前这一轮**：`signal` abort 时调用 `agent.cancel({ kind: 'hook', reason: 'kidpilot: turn interrupted' })`，本轮结束后解绑 listener，避免旧轮 signal 残留影响后续轮。
3. **会话续接 `agents.resume`**（句柄被空闲回收或进程重启后）：
   - 优先调用 `agents.resume({ resumeSessionId, agentOptions, signal, setup })`。DSH `AgentRegistry` 原生提供 `resume`，持久化日志恢复完整模型上下文，且 `setup` 在新的 `agentCtx` 里重新执行，工具与监听器天然全新、无重复挂载。
   - 若 `agents.resume` 不存在、或抛错（例如当前组合未挂载 `sessionPersistence`）：记录 warning，执行兜底重建——`agents.create({ sessionId: createSessionId（`kp-<runId>-s<generation>`）, ... })`，首轮 `sendTurn` 的文本 = `transcriptSeed`（由服务端从 `tutor_turns` 拼出的「前情回顾」摘要 + 最近 12 轮对话原文，均不含答案 unless 当前已解锁）+ 本轮孩子的新消息。更新 `run.sessionId` 为新会话 id，把旧 id 追加到 `run.previousSessionIds`（Hub/审计链不断，前序会话日志仍在 DSH 工作区里）。
   - 并发保护：同一 `runId` 的「取出 pooled handle（含 resume）→ `sendTurn`」必须在同一把 per-run promise 锁里串行执行，避免双击或网络重试触发两个并发 `resume` / `followup`。

### 3.3 句柄池、单轮超时与取消

- **活跃轮表 `activeTurns: Map<runId, ActiveTurn>`**：只在某一轮正在 `running` 时存在，记录该轮 `AbortController`、timer 与 cancel 标记。`activeTurns.size` 用于 `aiMaxConcurrentRuns` 判定。
- **句柄池 `conversationPool: Map<runId, { handle, lastUsedAt }>`**：`waiting_user` 时 handle 留在池里以便下一轮直接 `sendTurn`（零冷启动延迟）。
- **空闲回收**：配置 `aiSessionIdleTtlMs`（默认 `1_800_000`，允许范围 60_000–7_200_000）控制 `waiting_user` 句柄最长驻留时间；每分钟 sweep 一次，超时的 `waiting_user` 句柄从池中移除并 `dispose()`。下一轮再来时走 §3.2 的 `resume`。
- **单轮超时**：新增配置 `aiTurnTimeoutMs`（默认 `180_000`，允许范围 10_000–900_000），只约束一轮 `sendTurn`（含 repair），不再用 one-shot 的 15 分钟整运行超时。超时触发当前轮 `AbortController` + `cancelTurn()`，按本轮失败处理回到 `waiting_user`。
- **三种「停」的语义严格区分**：
  | 用户动作 | 接口 | 结果 |
  | --- | --- | --- |
  | 停止本轮思考（对话中） | `POST /ai/runs/:id/interrupt` | 只取消当前 turn，run 回 `waiting_user`，历史轮与阶段不变 |
  | 结束本次辅导（孩子/家长按钮） | `POST /ai/tutor/runs/:id/complete` | 取消进行中的 turn（若有），run 置 `succeeded`，**不自动解锁答案** |
  | 通用取消接口（保留兼容） | `POST /ai/runs/:id/cancel` | 对 conversation 同样只结束运行生命周期（`cancelled`），**不回滚已落盘的 turn / practice / 阶段**，不解锁答案 |

## 4. `tutor` 作用域工具与防剧透边界

`tutor` 对话需要的是「读懂孩子、出题外功夫地引导、必要时查课标」，**不需要读运行目录文件**。因此 `featureId === 'tutor'` 只注册：

| 工具 | 说明 |
| --- | --- |
| `kidpilot_get_tutor_state` | 只读。由服务端实时读取 KP store 当前 `tutorPhase / attemptCount / maxAttempts` 与错题信息。返回 `{ phase, attemptCount, maxAttempts, unlockedSolution, stem, wrongAnswer, mistakeType, topicTags, canonicalTopicIds, customKnowledgePoints, prerequisiteIds, promptHints }`；**只有 `unlockedSolution === true`（`reveal` / `done`）才附加 `standardAnswer` 与 `fullSolution`**。绝不把未解锁答案写进返回 |
| `kidpilot_search_curriculum` | 复用 `variant` 已实现的课标只读检索，用于讲解先修概念；候选 ID 照旧写入 `work/curriculum-topics.json` 供校验（讲知识点不强制填 canonicalId，若 `reply` 之外返回引用 ID 才校验，首期为免过度约束只作参考） |
| `kidpilot_write_file` | 复用现有安全写入，但对 `tutor` 增加**文件名白名单**：只允许写相对路径 `result.json`（防止 agent 往运行目录写夹带答案的草稿文件） |
| `kidpilot_report_progress` | 复用；tutor 提示词约束「一轮最多报 0–1 个节点，常规对话不用报」，避免聊天刷节点 |

**明确不注册**：`kidpilot_list_files`、`kidpilot_read_file`、`kidpilot_build_exam`、`kidpilot_view_image`。

由此形成文件与工具层面的硬边界：
- `runDir/context.json` **从不写入 `standardAnswer` / `fullSolution`**（只在创建时写一次脱敏题干、错答、错因、知识点与阶段初值；每轮 `prepareTurn` 只更新非敏感的 `turnToken / phase / attemptCount` 到 `work/turn.json`——为彻底杜绝歧义，`work/turn.json` 也不含答案，答案只走 `kidpilot_get_tutor_state`）。
- 锁定阶段即使模型执行 `whenIdle` 前的任何工具，也拿不到答案；DSH 会话历史中也不会出现未解锁答案。

## 5. 单轮结果契约、状态门控与防剧透门控

### 5.1 `result.json` 每轮契约

每轮开始前服务端删除 `<runDir>/result.json`；agent 写新文件，必须包含本轮下发的 `turnToken`：

```json
{
  "turnToken": "ttok_xxxxxxxx",
  "summary": "肯定孩子思路，追问常数项去分母",
  "reply": "你已经想到 3x 要乘 6 了，很厉害！那等式左边的 +12 呢，它要不要也乘 6？",
  "assessment": "partial",
  "askedForReveal": false,
  "reason": "学生写出了 3x，尚未处理常数项（仅供家长/审计参考）"
}
```

校验规则：
- 顶层只允许 `turnToken, summary, reply, assessment, askedForReveal, reason`。
- `turnToken` 必须严格等于本轮 `turnToken`（防读旧轮结果）；`summary` 1–60 字；`reply` 1–800 字（非空、无控制字符）；`assessment` ∈ `'correct' | 'partial' | 'incorrect' | 'question' | 'off_topic'`；`askedForReveal` 布尔；`reason` 可选 ≤200 字。
- 失败 → `repair` 一次（`buildTurnRepairMessage` 带 `turnToken` 与错误原因）→ 仍失败按 §2.2 单轮失败回 `waiting_user`（不写业务库）。

### 5.2 阶段推进由代码决定，不由模型决定

模型只做理解（assessment），**阶段转移与计数全部由服务端状态机执行**：

- 开场轮（`action === 'start'`）：不调用 `advanceQuestionPhase`，`phaseBefore === phaseAfter`（初始为 `hint_1` 或当前恢复阶段），`attemptCount` 不变，不记 practice；`reply` 作为第一条老师引导语落盘（`turns` 里记一条 `outcome: 'partial'` 但 phase 不变的记录，或约定 `action: 'start'` 记录用于回放）。`assessment` 在开场轮忽略。
- 已解锁 `done` 后的继续追问（`phaseBefore === 'done'`）：进入「答疑模式」——不调用 `advanceQuestionPhase`（避免抛 `KIDPILOT_INVALID_STATE_TRANSITION`），`phase` 保持 `done`、`attemptCount` 不变、不重复记 practice，只把问答追加到 `turns`；此阶段 `unlockedSolution` 为 `true`，允许模型引用答案与解析讲透。
- 显式解锁：`action === 'reveal'`（孩子点「我想直接看解析」）或 `askedForReveal === true`（模型识别出孩子文字里明确要答案）→ `outcome = 'request_reveal'`。
- 其余输入：
  - `action === 'hint'`（点「还是没懂，再给点提示」）→ `outcome = 'incorrect'`；
  - `assessment === 'correct'` → `'correct'`（直达 `done` 并解锁）；
  - `assessment === 'partial'` → `'partial'`（推进提示层级、累计 `attemptCount`）；
  - `assessment` 为 `incorrect / question / off_topic` → `incorrect` 的计次规则需要细分：**纯反问或无关闲聊不应白白消耗孩子的提示次数**。决策：`question` / `off_topic` 时**不调用 `advanceQuestionPhase`**（phase 与 attemptCount 不变，`reply` 回答疑问后拉回当前步骤），仅记一条 `turns`（`phaseBefore === phaseAfter`）；只有孩子真正给出了解题尝试（`partial / incorrect`）才调 `advanceQuestionPhase` 计次推进。这与「保护孩子探索欲」的产品目标一致。
- 首次跨过解锁线（`!isSolutionUnlocked(phaseBefore) && isSolutionUnlocked(phaseAfter)`）时，在 `applyTurnResult` 内调用 `recordPractice`（`source: 'tutor'`，`result = outcome === 'correct' ? 'correct' : 'wrong'`，`note = '辅导会话 <sessionId> · <turnToken>'`），并按 `note` 查重保证幂等。之后 `reveal → done`（孩子在解析展开后又自己答对）也允许记一条 `correct` 练习（与现有路由行为一致，但 note 用 turnToken 区分不同轮）。

### 5.3 输出端防剧透门控（锁定阶段强制）

当本轮转移后仍未解锁（`!unlockedSolution`）时，服务端在写回前检查 `parsed.reply`：

1. **答案串匹配**：取 `item.answer`（归一化：去空白、去 `$`、统一全半角与常见 LaTeX 命令如 `\frac`/`dfrac`、去末尾标点）长度 ≥ 3 时，若归一化后的 `reply` 包含该答案子串 → 判泄露。（例：答案 `x=6` 归一化长度 3，能拦住「所以 x=6」；答案 `5` 这种单字符过短的数值只靠第 2 条句式规则与模型约束，避免误伤「乘 5」这类正常提示。）
2. **直报答案句式**：命中保守正则（如 `/答案\s*(是|为|就是|：|:)/`、`/所以\s*x\s*=\s*[-+]?\d/`、`/最终答案/`）→ 判疑似泄露。
3. **命中后的处理**：先走一次同会话 `repair` 要求重写为不含最终结果的引导语 → 重新校验与泄露检测；若仍命中，**本轮不判死、也不展示泄露文本**，将 `reply` 替换为服务端安全兜底提示（复用 `hints.ts` 的 `buildQuestionHints` 当前层级提示 +「你先只试这一小步，写完发给我看看。」），`turns` 记录 `source: 'fallback'` 并标记 `guardApplied: true`（字段可选），同时追加一条 warning yield「已拦截一次过早剧透，已换成安全提示」。注意：**替换 reply 不额外增加 attempt 计数**，阶段与次数仍按本次状态转移只算一次。

## 6. 持久化模型与 API

### 6.1 存储与备份

- `HomeworkSessionRecord.sourceMeta` 已有自由 JSON 字段，tutor 会话记录 `{ kind: 'mistake_tutor', mistakeId, aiRunId, runTokens? }`（新增 `aiRunId` 用于双向查找 run ↔ 业务 session）。
- `TutorTurnRecord` 新增可选字段（全部 optional，旧记录与旧备份无需迁移）：
  ```ts
  turnToken?: string
  action?: 'start' | 'message' | 'hint' | 'reveal'
  tutorReply?: string | null
  source?: 'ai' | 'fallback'
  guardApplied?: boolean
  ```
  - 旧记录只有 `studentReplySummary`，`AiRunDrawer` 的辅导对话视图渲染时若无 `tutorReply` 且 `phaseAfter` 有对应 `promptHints` 则回退展示提示（保证老会话重开也能看）。
  - 备份导入校验（`store.ts`）对上述新增字段做类型检查（存在时必须是规定类型与长度），未知额外 key 按现有 `assertKeys` 规则处理（需同步把可选 key 加进 turn 白名单）。
  - 业务 `HomeworkSession` 的写入统一走 `store.writeSession(data)`（JSON 与 SQLite 实现均已支持整会话原子覆盖写），不绕过 `store` 直接改文件。

### 6.2 HTTP 路由（`/kidpilot/api`）

| 方法 / 路径 | 请求 | 响应与行为 |
| --- | --- | --- |
| `POST /ai/tutor/runs` | `{ mistakeId, restart?: boolean }` | 校验错题存在。在 `listRunViews('tutor')` 非终态 run 中找 `input.mistakeId === mistakeId` 的最新一条：找到且 `restart !== true` 时直接复用（`waiting_user` 或 `running` 都直接返回当前进度，不重复开场，保证一道错题同时只有一段进行中的 AI 辅导）；否则新建业务 `HomeworkSession`（`sourceMeta: { kind: 'mistake_tutor', mistakeId, aiRunId }`，题干/错答/错因/知识点/答案/解析写入 question 供服务端门控使用，**run 目录文件不写答案**），创建并启动 `tutor` run（首轮为开场引导）。`restart: true` 时若旧 run 非终态先将其置 `succeeded` 结束，再新建业务 session 与新 run。返回 `201`（复用时 `200`）`{ run, tutorSessionId, questionKey: 'mistake', reused }` |
| `POST /ai/tutor/runs/:runId/turns` | `{ action?: 'message'\|'hint'\|'reveal', text?: string }`（默认 `'message'`） | `message` 要求 `text` 1–2000 字；`hint`/`reveal` 的 `text` 可省略（服务端填默认文案「还是没懂，再给点提示」/「我想直接看解析」）。仅 `waiting_user` 可发起；`running` 返回 409 `KIDPILOT_AI_TURN_BUSY`；终态返回 409 `KIDPILOT_INVALID_STATE_TRANSITION`。`phase === 'reveal'` 时再发 `reveal` 幂等返回（不重复推进）。返回 `202 { run, turnToken }` |
| `POST /ai/runs/:runId/interrupt` | `{}` | 调用 `interruptConversationTurn`，返回 `{ run }`（回到 `waiting_user`） |
| `POST /ai/tutor/runs/:runId/complete` | `{}` | 结束本次辅导（run → `succeeded`），返回 `{ run }` |
| `GET /ai/runs/:runId` | — | 原有接口，`run` 内含 `mode / activeTurn / turnCount / lastTurnError` |
| `GET /ai/runs/:runId/events?after=<seq>&waitMs=` | — | 原有长轮询响应上**追加** `conversation` 字段（仅 `mode === 'conversation'` 返回）：`{ tutorSessionId, questionKey: 'mistake', phase, attemptCount, maxAttempts, unlockedSolution, promptHints, standardAnswer?, fullSolution?, turns, activeTurn, lastTurnError, completedRun: boolean }`。`standardAnswer` / `fullSolution` **只在 `unlockedSolution === true` 时由服务端放入响应**，`AiRunDrawer` 的辅导对话视图凭这一条接口同时拿到新回复、阶段变化、解锁内容与运行节点 |

- 非 `tutor` 的 run 调 `POST /ai/runs/:id/interrupt` 返回 400 `KIDPILOT_INVALID_INPUT`（提示用 `/cancel`）。
- 创建 conversation run 时模型解析复用 `deps.ai.models.resolve()`（KP 有效模型，与 ADR 0003 一致），模型不可用返回 `KIDPILOT_AI_UNAVAILABLE`（HTTP 503 语义同现有 AI 路由）。`variantSkillEnabled` 之外新增可选配置 `tutorSkillEnabled`（默认 `true`），控制 `socratic-tutor` Skill 是否内联加载（**不通过 `ctx.skills.registerProvider` 暴露给全局对话**，或注册 bundled provider 二选一——决策：与 `variant` 一致注册 bundled provider 并支持 `tutorSkillEnabled` 开关，保持三个 Skill 管理一致）。

## 7. 统一右上角 Agent 窗口的交互约定（对 ADR 0004 的增量）

> 产品已明确：**启发辅导的多轮对话集中在右上角 Agent 窗口**，不新增 `TutorDrawer`，旧 `TutorModal` 在 `tutor` 迁移完成后删除。错题详情「启发辅导」与今日复习「开始复习」改为调用 `POST /ai/tutor/runs` 后执行 `openAiTask(run)` 直接打开该 run 的 `AiRunDrawer`；顶栏 Agent 图标点击行为保持 ADR 0004 §2 原样（打开 `AgentHubDrawer`），从 Hub 点记录也打开同一个 `AiRunDrawer`。

1. **Hub 结构不动**：仍是同一个 `Agent` Hub、`input.prompt` 的「你」行与 `result` 的「Agent」行。一段辅导对话只有一条 Hub 记录（不会因多轮深入探讨刷屏）：
   - 功能标签「启发辅导」（图标 `bulb`）；`agentRunUserRequest` 取 `input.prompt`（如「陪孩子把 K-0007 这道题想明白」）。
   - 状态徽标：`queued/running` → 现有进行中样式；`waiting_user` → 「等你回复」（蓝灰 `kp-badge-blue` 或专用 `kp-ai-status-waiting`，不转圈）；`succeeded` → 「已结束」；`cancelled/failed` → 现有样式。
   - `agentRunAgentReply`：`waiting_user` 时取最近一轮 `result.reply`（面向孩子的话，家长/孩子回看都自然）并显示「等你接着回复」；`running` 取最新 yield（如「老师正在看孩子这一步…」）。
   - 「进行中 N」tab 与计数只算 `isBusyRunStatus`（`queued/running`）；`waiting_user` 只在「全部记录」中展示，有 `waiting_user` 记录不触发 Hub 每 4s 自动刷新（节省请求；用户手动刷新或打开详情即可）。
2. **`AiRunDrawer` 的 conversation 形态**（`AI_FEATURE_UI['tutor'].resultMode = 'conversation'`，按 `run.mode === 'conversation'` 判定）：
   - **顶栏与外壳 100% 沿用 ADR 0004 §4.1**：左上角 `Agent` 返回按钮回 Hub、功能眉标 `启发辅导`、标题 `启发辅导 · <shortId>` + 状态徽标、右上角双箭头 `chevronsRight` 收起（`aria-label="收起到右上角"`），抽屉保持挂载后台续跑，backdrop 与面板保留 `!important` 外部主题守卫与单滚动容器 `kp-ai-drawer-body`。
   - **`kp-ai-drawer-body` 内从上到下依次为**（子元素 `flex: none`，自身不再 `overflow-y`）：
     1. **紧凑题干与阶段卡 `kp-ai-tutor-context`**：题干 `RichText`、孩子当时的作答（`wrongAnswer` 摘要）、阶段胶囊进度条（`第 1 步思路 → 第 2 步线索 → 第 3 步关键一步 → 查看解析`，`done` 时末胶囊显示「已独立答对」）、右侧「尝试 x / max 次」与次级按钮 `结束辅导`（终态时隐藏，换成 `重新发起辅导`）。
     2. **答案锁 / 解锁区**：未解锁（`phase` 为 `hint_1..hint_3`）时只渲染锁定提示条（`答案与完整解析暂时收起，跟着提示再想一想`）；解锁（`reveal` / `done`）后才在 DOM 渲染参考答案与完整解析块（**不是 CSS 隐藏，而是条件渲染**，DOM 断言可测）。孩子在锁定时点「看看前置知识点」展开内联先修卡（列出 `prerequisiteIds` / `canonicalTopicIds` 对应名称 + 按钮「问老师：帮我讲讲先修概念」，点击作为一条普通 `message` 发给老师）。
     3. **对话流 `kp-ai-tutor-thread`**（纯布局容器，无自身滚动）：按持久化 `turns` 顺序渲染气泡——`action !== 'start'` 的轮次先渲染学生气泡（右对齐，`我` + `studentReplySummary`），再渲染老师气泡（左对齐，`AI 老师` + `tutorReply`；旧数据无 `tutorReply` 时回退 `promptHints` 文本）。当 `activeTurn` 存在（`run.status` 为 `queued/running`）时，末尾渲染一条**内联思考气泡**（`AI 老师正在思考…` + 最新一条 yield 标题 + 模型 chip），不渲染 ADR 0004 §4.2 的大块蓝色 `live-hero`（避免每次追问都跳一个全宽大 hero 打断对话节奏；此条为 conversation 模式对 §4.2 的正式特化）。当 `lastTurnError` 存在且无 `activeTurn` 时，在末尾渲染 inline error 条 + `重试这一句` 按钮（用 `lastTurnError.action` / `lastTurnError.text` 重新发一轮，生成新 `turnToken`）。
     4. **「查看运行过程」折叠区**（`kp-ai-fold-trigger`，默认折叠 `aria-expanded="false"`）：展开 `kp-ai-fold-body` 后展示审计 `sessionId`（及 `previousSessionIds`）、模型与来源、`AiStageChecklist` 与 `AiYieldTimeline`（全量节点记录保留，渐进披露不是清空）。
   - **底部固定操作栏 `kp-ai-drawer-footer` 按状态切换**：
     - `waiting_user`：上方一行快捷 chips（`再给点提示` → `action:'hint'`；`看看前置知识点` → 展开内联先修卡；`我想直接看解析` → `action:'reveal'`，已解锁后隐藏；`phase === 'done'` 或已解锁时额外给主色软按钮 `去练举一反三` → 直接打开该错题的 `VariantDrawer`，实现「想明白 → 独立练变式」闭环），下方一行输入框 + 主按钮 `发送`（`phase === 'done'` 时按钮文案为 `继续提问`）。输入框 Enter 发送；自动聚焦必须 `.focus({ preventScroll: true })`（防止把遮罩横向滚动破坏抽屉动画，见既有经验）。发送后立即清空输入框并乐观显示本地 pending 气泡（服务端确认 `activeTurn` 后无缝替换，失败回滚草稿并提示原因）。
     - `queued / running`（老师正在回复）：左侧提示 `收起后后台继续思考，回复好了会提醒你`；右侧 `停止本轮思考`（调 `POST /ai/runs/:id/interrupt`，不是取消整个会话）+ 主按钮 `收起后台继续`（带 `chevronsRight`，调 `collapseAiTask()`）——沿用 ADR 0004 §4.1 按钮词汇。
     - `succeeded / failed / cancelled`（已结束）：左侧提示对话与练习记录已保存，右侧 `收起` + `完成`（`dismissAiTask` 清除当前跟踪，Hub 记录保留）+ 主按钮 `重新发起辅导`（`restart: true` 创建新 run）。
3. **长轮询、顶栏 loading 与后台提醒（复用 `workbenchStore.aiTask` 机制）**：
   - 当前跟踪的 `tutor` run 非终态时，`AiRunDrawer`（挂载中，含收起态）通过 `/ai/runs/:id/events` 长轮询；区别是 `tutor` 收到增量不仅更新 `yields`，还更新 `run` 与 `conversation` 负载（`workbenchStore` 的 `aiTask.conversation` 或客户端按 `run.updatedAt`/`turnCount` 比较触发刷新拉取最新 run + conversation 快照）。`waiting_user` 且抽屉收起时没有后台生成在跑，暂停长轮询（节省连接），下次展开时立即重新拉取。
   - 顶栏 Agent 图标 loading 环由 `aiTask` 是否处于 `isBusyRunStatus` 驱动：老师思考时转圈，`waiting_user` 时停止转圈；点顶栏 Agent 图标仍是打开 Hub。
   - **后台回复提醒**：`tutor` run 从 `queued/running` 变为 `waiting_user`（或终态）时，若此时详情抽屉与 Hub 都未打开（`drawerOpen === false`）且该 `runId:turnToken`（终态用 `runId:status`）未标记已看 → 弹出 `kp-ai-notice`（标题 `AI 老师回复了`，详情为 `result.reply` 摘要，主按钮 `查看并继续回复`）。点击后直接展开当前 `aiTask`（`expandAiTask()`）回到这个 `AiRunDrawer` 对话视图。手动关闭或 8 秒自动消失，语义与 ADR 0004 §5 完全一致；只要抽屉或 Hub 打开过就标记该 key 已看，不重复弹。
4. **退役旧路径**：`tutor` 落地后移除客户端 `TutorModal`、`modal.type === 'tutor'` 分支与 `openConversation` 的 `openPrereqConversation` 跳转；HTTP 旧接口 `GET/POST /mistakes/:id/tutor`、`POST /mistakes/:id/tutor/start`、`POST /mistakes/:id/tutor/advance` 同步下线（因为旧 `/tutor/advance` 存在 `outcome='incorrect'` 硬编码推进的假交互，留着会被误用）。底层通用作业会话工具 `kidpilot_create_homework_session`、`kidpilot_record_question_result`、`kidpilot_get_tutor_context`、`kidpilot_advance_tutor_step` 与 `/sessions/:id/...` 旧作业接口**保留不动**（领域存储与状态机继续复用），历史已落盘的 `HomeworkSession` 与 `tutor_turns` 数据保留可读。受影响测试同步改写：`tests/client-v2.test.ts` 中 `storeOf('TutorModal')` 改为测 `AiRunDrawer` 的 conversation 视图，`tests/dsh-plugin-v2.test.ts` 中旧 `/tutor/start|advance` 用例改为新 `/ai/tutor/runs` 端到端用例。

## 8. 配置项与错误码

### 8.1 新增配置（`Config` schema + `ResolvedKidPilotConfig`，不设代码魔法数）

| 配置 | 默认 | 范围 | 说明 |
| --- | --- | --- | --- |
| `aiTurnTimeoutMs` | `180000` | 10000–900000 | conversation 单轮（含一次 repair）超时 |
| `aiSessionIdleTtlMs` | `1800000` | 60000–7200000 | `waiting_user` 对话句柄在内存池中的空闲驻留上限 |
| `tutorSkillEnabled` | `true` | boolean | 是否注册 `socratic-tutor` Skill provider 并在运行时加载 |

既有 `maxHintAttempts`、`aiMaxConcurrentRuns` 继续沿用（后者只约束正在执行的轮次）。

### 8.2 错误码（沿用 `KidPilotError` + `HarnessError` 稳定码）

- `KIDPILOT_AI_TURN_BUSY`：当前对话已有一轮在生成（HTTP 409）。
- `KIDPILOT_AI_TURN_FAILED`：单轮生成或校验失败（已回 `waiting_user`，`lastTurnError.code` 携带具体原因）。
- `KIDPILOT_AI_TURN_INTERRUPTED`：进程重载打断了一轮（记录于 `lastTurnError`，run 仍为 `waiting_user`）。
- `KIDPILOT_AI_RESUME_UNAVAILABLE`：内部诊断日志码；`resume` 失败自动降级重建会话，不直接抛给前端。
- 其余复用 `KIDPILOT_INVALID_INPUT`、`KIDPILOT_MISTAKE_NOT_FOUND`、`KIDPILOT_AI_UNAVAILABLE`、`KIDPILOT_AI_BUSY`、`KIDPILOT_AI_RUN_NOT_FOUND`。

## 9. 安全、隐私与验证要求

- **隐私**：辅导会把题干、孩子的错误作答、对话文本、错因标签与知识点名称发送给当前配置的模型服务（与 `/grade-answer`、`variant` 相同）。prompt 与工具结果不放密钥、不放其他错题或家庭个人信息；错题原图默认不进辅导上下文（首期为纯文本，`wrongAnswer` 已含 OCR 作答文本）。
- **防剧透测试必须覆盖**：
  1. 锁定阶段 `kidpilot_get_tutor_state` 不含 `standardAnswer`/`fullSolution`，`context.json`/`work/` 文件中 grep 不到答案串，且未注册 `kidpilot_read_file` / `kidpilot_list_files`；
  2. `events` 接口在未解锁时不返回 `standardAnswer`/`fullSolution` 字段，解锁后返回；
  3. 模型故意在 `reply` 里写出答案时，被检测并重写或替换为安全兜底提示，且业务只推进一次、只记一次状态；
  4. `done` 阶段继续追问不抛状态机异常、不重复记 practice。
- **多轮生命周期测试必须覆盖**：同 handle 连续 3 轮 `sendTurn` 只创建 1 个 DSH session；`result.json` 串轮（旧 `turnToken`）被拒并触发 repair；`waiting_user` 不占 `aiMaxConcurrentRuns`、不触发顶栏 busy、不计入 Hub 进行中；句柄 TTL 回收后通过 `agents.resume` 续聊成功；`agents.resume` 抛错时降级重建会话并注入 `transcriptSeed` 且保留历史 `previousSessionIds`；进程重启时 `running` conversation 恢复为 `waiting_user` 而非 `failed`；`interrupt` 只停当前轮且保留历史；`complete` 后 run 终态但不错误解锁答案。
- 全部产品可见改动补齐客户端渲染测试（`tests/client-v2.test.ts`）与 CSS 守卫断言，并运行 `npm run check` 与 `npm run build`。
