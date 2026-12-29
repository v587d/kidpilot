# PRD：AI 启发辅导（多轮苏格拉底式引导，`tutor`）

- **状态**：已实现（M0–M3 已落地并通过自动化测试；进入 DSH 宿主试跑验收）
- **日期**：2026-12-26
- **关联决策**：
  - 多轮运行机制与状态门控唯一出处：[ADR 0005: 多轮 AI 会话运行时](../dev/0005-multi-turn-ai-runtime.md)（`Accepted / Implemented`）；
  - 运行时基础契约：[ADR 0003](../dev/0003-ai-workspace-runtime.md)；
  - Agent 产品交互基线：[ADR 0004](../dev/0004-ai-product-decisions.md)。
- **原型**：[prototype/ai-tutor.html](prototype/ai-tutor.html)（可点击；支持 `#demo=detail|opening|chat|partial|reveal|done|collapsed|hub|conversation-running|restart|guard|failed-turn` 直达对应状态）。

---

## 1. 背景与现状问题

迁移前的错题详情与今日复习里有「启发辅导」，但旧实现**只是固定模板播放器，不是 AI 辅导**（下表所列 `TutorModal`、`/tutor/start`、`/tutor/advance` 等旧路径现已全部删除，保留作背景记录）：

| 现状证据（代码位置） | 问题 |
| --- | --- |
| `src/hints.ts` `buildQuestionHints` | 提示内容只按错因（5 类）拼出 **3 句固定模板话术**，跟题目本身的数字、结构、孩子卡在哪一步完全无关 |
| `src/client/index.cjs` `TutorModal`（约 L3780） | 孩子在输入框写下想法点「发送并继续」，前端**硬编码 `advance('incorrect')`**——不管孩子说的是对的还是错的，一律按「答错」处理并推进提示模板 |
| `TutorModal`「我答对了」chip | 点击直接传 `outcome: 'correct'`，**没有任何 AI 或确定性验算**，孩子（或误触）点一下就记为独立做对并写练习记录 |
| `src/tools.ts` `kidpilot_advance_tutor_step` / `TutorTurnRecord` | `turns` 只记 `studentReplySummary` 与 `outcome`，**不保存老师每轮说了什么**；重开弹窗只能靠固定的 `promptHints` 拼气泡，孩子看不到自己刚才说过什么（`kp-tutor-chat` 里甚至没渲染 `studentReplySummary`） |
| 「看看前置知识点」→ `openPrereqConversation` | 拼 prompt 后调 `openConversation` 跳到 DSH 全局对话，脱离错题与辅导上下文（违反 ADR 0004「KP 内闭环」） |
| `TutorModal` 形态 | 使用居中 `Modal`，与已确立的右侧 Agent 窗口交互体系不一致 |

**结论**：底层的状态机（`TUTOR_PHASES`、`advanceQuestionPhase`、`isSolutionUnlocked`）、作业会话存储（`HomeworkSession` / `turns` / `writeSession`）与练习回写（`recordPractice(source:'tutor')`）都已经存在且可靠，缺的是**真正的多轮 AI 老师大脑**和**统一的 Agent 窗口对话载体**。

---

## 2. 产品决策（已与用户确认）

1. **为什么必须多轮**：启发式辅导的价值在于孩子每给出一步想法，AI 老师针对性地追问、纠偏、鼓励，双方逐步深入探讨，而不是一次性吐出三段提示。单轮 one-shot 或每次独立新会话都无法支撑深入探讨。
2. **采用完整多轮 DSH 会话运行时（ADR 0005）**：一段辅导会话对应一个 `mode: 'conversation'` 的 Run 和一个可续轮（`agents.resume`）的 DSH 会话 `kp-<runId>`；孩子每发一句话，作为同一 DSH 会话的下一轮 `followup` 执行。
3. **集中在右上角统一的 Agent 窗口**（本次用户明确补充）：
   - 辅导对话**直接运行在右上角的 Agent 详情抽屉 `AiRunDrawer` 中**，顶栏常驻 Agent 图标 → `AgentHubDrawer`（Hub）→ `AiRunDrawer` 的既有骨架不变。
   - **不新建独立 `TutorDrawer`，废弃居中 `TutorModal`**，不跳转 DSH 对话。
   - 一段辅导在 Hub 里**只占一条记录**（多轮探讨都在这条记录对应的 `AiRunDrawer` 里继续），不刷屏。

---

## 3. 目标与非目标

### 3.1 目标

- 孩子面对一道错题时，能在右上角 Agent 窗口里和 AI 老师进行多轮对话：说出自己的思路 → 老师针对这一步具体反馈 → 答对后老师确认并解锁解析 → 意犹未尽还能继续追问解析 → 一键去练举一反三巩固。
- **零剧透**：处于 `hint_1 / hint_2 / hint_3`（含 `pending`）时，界面 DOM、网络响应、agent 可读文件与工具返回值中都不出现参考答案与完整解析；模型偶尔失控把答案说出来时，服务端有拦截兜底。
- **真掌握才记功**：只有 AI 确认孩子独立给出了正确思路/结果（`assessment === 'correct'`），或解锁后孩子再次答对，才记 `source: 'tutor'` 的练习记录；按钮「再给点提示」、反问概念、闲聊都不再像旧版那样把「答错」强加给孩子或让孩子自报答对。
- **断点可恢复**：收起抽屉、刷新页面、甚至重启 DSH 进程后，历史对话、当前提示阶段、尝试次数都在；下次发消息能续接同一个 DSH 会话继续聊。
- **老数据不丢**：历史已产生的 `HomeworkSession` 和练习记录全部保留可读；JSON / SQLite 备份兼容。

### 3.2 非目标（本期不做）

- 不做拍照/语音实时辅导、不让孩子在对话里上传图片（输入为文本，K–9 题干 LaTeX 用 `RichText` 渲染；公式输入保持纯文本/Markdown）。
- 不做多题连续串讲的「批改总览页自动连播辅导」改造（入口仍是单道错题；批改 session 的通用工具不动）。
- 不做 token 级打字机流式输出：仍遵守 ADR 0004「关键节点/轮次为单位」——一轮老师回复作为一个完整气泡出现，思考中显示内联状态。
- 不改变间隔重复排期算法（`review-engine.ts` 规则不变）；掌握概率仍由 `recordPractice` 按规则兜底计算，AI 掌握度评估通过独立的 `mastery` run 写回 `masteryProb / masterySource / masteryNote`（不改变排期）。

---

## 4. 用户与典型场景

| 角色 | 场景 | 期望体验 |
| --- | --- | --- |
| 学生（小学高段 / 初中） | 看到错题想自己搞懂，不想直接看答案 | 点「启发辅导」→ 右上角滑出 Agent 窗口，老师用一两句口语提问引导 → 我写出一步 → 老师马上看出我哪步对、哪步漏了 → 一步步推出来 → 绿色「你独立答对了」 |
| 学生（卡住） | 提示看不懂 / 卡在前置概念 | 点「再给点提示」或「看看前置知识点」，或直接打字问「为什么要乘 6？」→ 老师用更浅的话解释，不直接报答案 |
| 学生（时间紧） | 真的想不出，想看解析 | 点「我想直接看解析」或在文字里说「直接告诉我答案吧」→ 解锁参考答案与分步解析，可继续追问「这一步怎么来的」 |
| 家长 | 孩子做题时自己忙别的事 | 收起窗口后台继续；回复好了顶栏下方弹「AI 老师回复了」提醒，点开直接回到 Agent 窗口的对话继续聊 |
| 家长（审计） | 想看看老师到底教了什么、有没有剧透 | 展开抽屉底部「查看运行过程」，看审计会话 ID、模型与关键节点；或在 DSH 审计工作区查看完整会话日志 |

---

## 5. 入口与闭环流程

### 5.1 入口（全部进入同一个 `AiRunDrawer`）

| 入口 | 现状 | 改造后行为 |
| --- | --- | --- |
| 错题详情主按钮「启发辅导」（`kp-btn-primary`）与侧栏卡片按钮「开始启发辅导」（约 L3468、L3662） | `ctx.openTutor(detail)` 打开居中 `TutorModal` | 调用 `startOrResumeTutor(ctx, item)`：`POST /ai/tutor/runs { mistakeId }` → 拿到 `{ run }` → `ctx.openAiTask(run)` 打开右上角 `AiRunDrawer`。已有进行中的辅导 run 时直接复用回到上次对话进度 |
| 今日复习卡片「开始复习」（约 L4048） | 同上 `openTutor` | 同上，直接打开（或恢复）这道错题的辅导对话 `AiRunDrawer` |
| 顶栏 Agent 图标 → Hub → `tutor` 记录 | Hub 已有通用记录卡 | 显示「启发辅导」标签与「等你回复 / 正在回复」状态；点击记录打开该 run 的 `AiRunDrawer` 对话视图，可直接继续输入 |
| 后台提醒 `kp-ai-notice`（`AI 老师回复了`） | 尚无 tutor 分支 | 点击「查看并继续回复」→ `expandAiTask()` 打开同一个 `AiRunDrawer` 对话视图 |

**重复打开与重新发起**：
- 同一错题同时最多一段非终态（`queued/running/waiting_user`）的 AI 辅导 run。
- `phase` 到 `done` 后 run 仍保持 `waiting_user`（孩子可以继续问「为什么这样变形」，答疑不推进阶段、不重复记练习）；只有孩子/家长点「结束辅导」（或触发 `cancel`）才进入终态。
- 「重新发起辅导」：位于上下文卡次级按钮与终态底部主按钮，二次确认（若当前已有轮次记录，`window.confirm('会保留这次对话记录，并新开一段从头辅导的对话，继续吗？')`）后传 `restart: true` 创建新业务 session 与新 run。

### 5.2 完整闭环

```
错题详情 / 今日复习「启发辅导」
        │ POST /ai/tutor/runs（复用或新建 conversation run，跑开场轮）
        ▼
右上角 AiRunDrawer（启发辅导对话视图）
  - 顶部：题干 + 我的错答 + 阶段胶囊进度 + 答案锁
  - 中部：多轮对话气泡流（AI 老师 ↔ 我）
  - 底部：快捷 chips + 输入框 + 发送
        │ 孩子发消息 / 点提示 / 点看解析
        ▼ POST /ai/tutor/runs/:id/turns → 同一 DSH session sendTurn
  AI 输出 result.json → 校验 turnToken → 服务端状态机转移 + 防剧透门控
  → applyTurnResult 写回 question.phase + turns（含 tutorReply）+ recordPractice（首次解锁）
  → run 回到 waiting_user，长轮询把新气泡与解锁后的答案推给 AiRunDrawer
        │
        ├─ 孩子独立答对（phase=done）/ 看解析后（phase=reveal）→ 快捷 chip「去练举一反三」
        │     → openVariant(item) 打开变式练习（复用已落地 variant 能力）
        └─ 点「结束辅导」→ run succeeded → 记录留在 Hub 与错题练习时间线
```

---

## 6. 界面规格（`AiRunDrawer` conversation 模式）

遵循 ADR 0004 与 ADR 0005 §7。核心 CSS 类名前缀 `kp-ai-tutor-*`，全部纳入外部主题 `!important` 守卫、单一滚动容器与焦点 `preventScroll` 规范。

### 6.1 抽屉顶栏（沿用通用骨架，仅按 feature 配置文案）

- `AI_FEATURE_UI['tutor']`：
  - `featureTitle`：`启发辅导`（图标 `bulb`）
  - `resultMode`：`'conversation'`
  - `runningVerb`：`正在想怎么引导你`
  - `doneTitle`：`本次辅导已结束`
  - `doneFallback`：`本次辅导对话与练习记录已保存，可随时在 Agent 记录里回看。`
  - `doneSub`：`辅导已结束 · 对话记录已保留，也可以重新发起一段辅导`
  - `pendingNote`：`老师每轮回复后会在这里更新对话；可随时收起，辅导记录不会丢。`
  - `failedHint`：`这次辅导运行未完成，已生成的对话记录已保留；你可以重新发起辅导。`
  - `cancelledHint`：`已结束本次辅导，之前的对话和练习记录仍然保留。`
  - `footerDone`：`对话与练习记录已保存在错题中`
  - `noticeTitle`：`'AI 老师回复了'`
  - `noticeDetail`：取最近一轮 `result.reply` 截断（兜底 `'点击回到 Agent 窗口继续和 AI 老师探讨'`）
- 标题：`启发辅导 · ${item.shortId}`（如 `启发辅导 · K-0007`）；`input.prompt` = `陪孩子把 ${item.shortId} 这道题想明白`（Hub「你」行）。
- 状态徽标（`kp-ai-status-badge`）：
  - `queued / running`：现有进行中徽标样式 + spinner，文案 `老师正在回复`；
  - `waiting_user`：新增 `kp-ai-badge-waiting`（蓝灰/琥珀柔和底，无 spinner），文案 `等你回复`；
  - `succeeded`：绿色 `已结束`；`cancelled`：灰色 `已结束`；`failed`：红色 `未完成`。

### 6.2 主体（`kp-ai-drawer-body`，唯一纵向滚动容器）

#### A. 紧凑题干与阶段卡 `.kp-ai-tutor-context`

- 第一行：左侧小标签 `这道题 · ${shortId}` + 右侧阶段/次级操作（进行中显示 `结束辅导` 文字按钮 `kp-btn-ghost kp-btn-sm`；终态不显示）。
- 题干 `RichText`（字号 14.5px，紧凑行高 1.8）。
- 孩子错误作答行：`当时的作答：${wrongAnswer || '（未作答）'}`（柔和红/灰底 `kp-ai-tutor-wrong`）。
- 阶段胶囊进度条 `.kp-ai-tutor-steps`（复用现有 `hint_1 → hint_2 → hint_3 → reveal` 阶梯语义）：
  - 胶囊：`第 1 步思路` / `第 2 步线索` / `第 3 步关键一步` / 最后一枚按状态显示 `查看解析` 或（`phase==='done'`）`已答对`；
  - 完成胶囊绿勾，当前胶囊主色高亮，未到胶囊灰色；右侧小字 `已尝试 ${attemptCount} / ${maxAttempts} 次`。
- 若阶段为 `pending`（兼容老数据）按 `hint_1` 展示但胶囊标签不变。

#### B. 答案锁 / 解锁块（安全红线）

- **未解锁**（`unlockedSolution !== true`，即 `phase ∈ pending / hint_1..hint_3`）：
  - 只渲染 `.kp-ai-tutor-lock` 锁定条：锁图标 + `答案与完整解析暂时收起，跟着提示再想一想。`
  - DOM 中**不出现** `standardAnswer` / `fullSolution` 字符串；服务端 `events` 接口也不下发这两个字段。
- **已解锁**（`unlockedSolution === true`，即 `reveal` 或 `done`）：
  - 绿色 `.kp-ai-tutor-unlocked` 区块：标题 `phase === 'done' ? '你独立答对了，解析已展开' : '解析已展开'`，下接 `参考答案`（`RichText`）与 `完整解析`（`RichText`，若有）。`phase === 'done'` 显示鼓励提示 `现在可以继续问老师没看懂的地方，或者去练一道举一反三。`

#### C. 先修知识内联卡 `.kp-ai-tutor-prereq`（按需展开）

- 点击底部「看看前置知识点」chip 切换展开/收起（不打断对话，不发请求）：
  - 若有 `prerequisiteIds` / `canonicalTopicIds`：展示规范 ID 短尾 + 课标名称（客户端可从详情上下文或 `/curriculum/resolve?ids=` 批量解析，打开抽屉时静默拉取缓存）；
  - 若无先修 ID：显示 `这道题暂未标注先修知识点，可以直接问老师哪一步需要补基础。`；
  - 底部按钮 `问老师：帮我讲讲先修概念`：以 `action: 'message'` 发送预设文本「我对这道题用到的前置概念还不太熟，能帮我讲讲最关键的那一个吗？」（走正常对话轮，由 AI 老师讲解，必要时模型用 `kidpilot_search_curriculum` 查课标）。

#### D. 对话流 `.kp-ai-tutor-thread`（纯 flex 列布局，不设 `overflow-y`）

- 每轮（`turns` 中元素）按顺序渲染：
  - 学生气泡 `.kp-ai-tutor-msg-user`（右对齐，浅主色底）：仅当 `turn.action !== 'start'` 且 `studentReplySummary` 非空时显示；`action === 'hint'` 显示文案「再给点提示」，其余显示孩子原话。旧数据无 `action` 时按 `studentReplySummary` 显示。
  - 老师气泡 `.kp-ai-tutor-msg-ai`（左对齐，白底边框，`AI 老师` 小头像 `KP`）：
    - 正文 `RichText`（`turn.tutorReply`；旧数据无 `tutorReply` 时回退按 `phaseAfter` 取 `promptHints` 拼接展示）；
    - 底部轻量 meta（10.5px 灰字）：当该轮首次解锁（`phaseBefore` 未解锁且 `phaseAfter` 为 `done`/`reveal`）显示绿色小标 `已解锁解析`；若 `turn.source === 'fallback'` 显示 `安全提示兜底` 小标（家长可理解，不刺眼）。
- 老师正在生成（`activeTurn` 非空或 `run.status === 'running'`）：
  - 若 `activeTurn.action !== 'start'`，先渲染一条乐观/确认的学生气泡；
  - 末尾渲染 `.kp-ai-tutor-thinking` 气泡：小 spinner + `AI 老师正在思考…` + 最新一条进行中 yield 的 `title`（如「正在分析这一步错因」）+ 内联小按钮 `停止思考`（等价于 footer 的 `停止本轮思考`）。
- 单轮失败（`lastTurnError` 非空且无 `activeTurn`）：
  - 末尾渲染 `.kp-ai-tutor-turn-error`（浅红条）：`这句回复没生成成功：${lastTurnError.message}` + 按钮 `重试这一句`（调用 `POST /ai/tutor/runs/:id/turns`，传 `{ action: lastTurnError.action, text: lastTurnError.text }`）。
- 终态回放（`succeeded / failed / cancelled`）：对话流完整只读展示；底部不再出现输入框。

#### E. 「查看运行过程」折叠区（ADR 0004 审计基线）

- `button.kp-ai-fold-trigger`（`aria-expanded` 默认 `false`）文案 `查看运行过程`，右侧 meta `${doneStages}/${totalStages} 节点 · ${yields.length} 条记录`。
- 展开 `.kp-ai-fold-body`：审计会话 ID（`run.sessionId`，有 `previousSessionIds` 时一并列出历史审计会话）、模型 chip（`provider / model`）、`AiStageChecklist`（tutor 阶段定义 `stages` 见 §7.1，三枚：`diagnose 诊断卡点` / `guide 启发引导` / `review 反馈与巩固`）与完整 `AiYieldTimeline`。

### 6.3 底部固定操作栏（`kp-ai-drawer-footer`）

| run 状态 | 内容 |
| --- | --- |
| `waiting_user` | **chips 行**（可横向换行）：`再给点提示`（`action:'hint'`）、`看看前置知识点`（展开 C 区）、`我想直接看解析`（`action:'reveal'`，`warning` 色，仅未解锁显示）；当 `phase === 'done'` 或已解锁时追加主色软按钮 `去练举一反三`。<br/>**输入行**：输入框 `placeholder` 为 `phase === 'done' ? '继续追问解析里的问题…' : '写下你的想法或这一步的结果…'` + 主按钮 `发送`（`done` 时 `继续提问`）。发送快捷键 Enter（Shift+Enter 不提交；输入框为单行 `input` 或自适应 1–3 行 `textarea`，首版用 `input` 保持紧凑）。 |
| `queued / running` | 左提示 `收起后后台继续思考，回复好了会提醒你`；右侧 `停止本轮思考`（danger-ghost，`POST /ai/runs/:id/interrupt`）+ `收起后台继续`（primary，`chevronsRight`，`collapseAiTask()`）。 |
| `succeeded / failed / cancelled` | 左提示取 `footerDone`；右侧 `收起` + `完成`（`dismissAiTask`）+ 主按钮 `重新发起辅导`。 |

**交互细节要求**：
- 打开抽屉且处于 `waiting_user` 时自动聚焦输入框，必须 `.focus({ preventScroll: true })`；卸载恢复焦点同样带 `preventScroll: true`（防遮罩横向滚动抵消滑出动画）。
- 点击遮罩 / 按 Esc / 点右上角双箭头：在 `queued/running` 与 `waiting_user` 下都等同于「收起后台继续」（抽屉滑出但保持挂载，`aria-hidden="true"`，不结束辅导）。**运行中不出现「关闭」字样**。
- 本地乐观气泡：点击发送后先把文本作为 pending 气泡显示并禁用发送按钮；服务端 `/events` 返回包含新 `activeTurn` 或持久化 turn 后清除乐观态；请求失败则移除乐观气泡、恢复输入框文本并弹 toast/inline error。
- 窄屏（≤560px）：抽屉全宽、阶段胶囊允许换行、chips 紧凑、底部左提示隐藏。

---

## 7. AI 功能契约与 Skill

### 7.1 Feature 元数据（`src/ai/tutor.ts`）

- `id: 'tutor'`（加入 `AI_FEATURE_IDS`），`mode: 'conversation'`，`title: '启发辅导'`，`workspaceTitle: 'KP · 启发辅导'`，`skillName: 'socratic-tutor'`。
- `stages`：`[{ key: 'diagnose', label: '诊断卡点' }, { key: 'guide', label: '启发引导' }, { key: 'review', label: '反馈与巩固' }]`（用于 `AiStageChecklist` 展示累计里程碑，不承担对话状态机职责；真正的辅导阶段以 `tutorPhase` 为准）。
- `TUTOR_PROMPT_VERSION = 'tutor/2026-12-26.2'`。

### 7.2 输入（`POST /ai/tutor/runs`）

```json
{ "mistakeId": "mis_xxx", "restart": false }
```

- `mistakeId` 必填非空字符串；错题不存在抛 `KIDPILOT_MISTAKE_NOT_FOUND`。
- 创建业务 `HomeworkSession`（复用并微调 `route.ts` 的 `findOrCreateTutorSession` 构造逻辑抽出的纯函数/共用 helper）：
  - `questionKey: 'mistake'`，`stem: item.stem`，`studentAnswer: item.wrongAnswer ?? '（未作答）'`；
  - `record_question_result` 写入 `isCorrect: false, needsReview: false, gradingSource, mistakeType, topicIds: item.canonicalTopicIds, prerequisiteIds: item.prerequisiteIds, standardAnswer: item.answer, fullSolution: item.solution`（**注意：答案与解析只存在 `HomeworkQuestionRecord` 供服务端门控读取**，question 初始 `tutorPhase` 由现有规则落为 `hint_1`）；
  - `session.sourceMeta = { kind: 'mistake_tutor', mistakeId: item.id, aiRunId: run.id }`。
- `context.json`（`runDir`）只写**脱敏上下文**：`mistakeId, shortId, stem, wrongAnswer, mistakeType, topicTags, canonicalTopicIds, customKnowledgePoints, prerequisiteIds, maxAttempts, gradeTerm, subject`；**不写 `answer` / `solution`**。
- `input` 持久化：`{ prompt, mistakeId, shortId, sessionId: tutorSessionId }`（`prompt` = `陪孩子把 ${shortId} 这道题想明白`）。

### 7.3 每轮输入与 `result.json`

轮类型 `action`：
- `start`（开场轮，`POST /ai/tutor/runs` 自动触发）：孩子还没发言，老师根据错因与错答给出第一句破冰引导（短、亲切、只问一个小问题，**不剧透答案**）。`attemptCount` 不变、`phase` 不变、不记练习。
- `message`：`text`（孩子输入，1–2000 字）。
- `hint`：孩子点「再给点提示」，无文字也可；服务端按「孩子表示还没懂，请换一个角度给当前阶段的一个小提示，不要直接给答案」下发给模型。
- `reveal`：孩子点「我想直接看解析」，prompt 明确告知「孩子选择直接看解析，请用一句话安抚并简要说明接下来看解析的重点（此时若工具已返回解锁后的答案也可概括，但具体答案块由界面展示）」。

`result.json` 结构与校验见 ADR 0005 §5.1。模型可用工具仅：
`kidpilot_get_tutor_state`、`kidpilot_search_curriculum`、`kidpilot_write_file`（仅允许写 `result.json`）、`kidpilot_report_progress`（可选）。

### 7.4 `socratic-tutor` Skill（`apps/dsh-plugin/skills/socratic-tutor/SKILL.md`）

通过 `exam-skill.ts` 现有的 bundled Skill provider 机制内存注册（rank 与现有 skill 并列，配置 `tutorSkillEnabled` 默认 `true` 控制；不复制文件到 `~/.dsh`）。核心教学内容规范：

1. **教学底线（忠于题目与课本）**：先读懂题干中的填空/横线/多道小题，按题目要求的方法与格式引导（如「先算/再算」退位减法按拆被减数的破十法，不擅自换成凑整十/平十法）；先验算再判断对错；孩子指出方法或题意问题时先复核，孩子对就明确承认并改正；不虚构孩子没写过的错答，只肯定真实做对的细节。
2. **角色与语气**：有耐心的小学/初中老师，口语化、鼓励具体行为（夸「你想到去分母了」而不是空洞的「你真棒」），每次 `reply` ≤ 200 字左右（硬上限 800 字），**一次只推进一个小台阶或问一个问题**，不一次性把整题讲完；孩子只报一个数时先追问它填在哪个空/怎么想。
3. **先听孩子说的**：逐轮对照孩子刚发的文字/算式找「做对了哪一点」与「具体哪一步有偏差」，针对那一点给反馈；不要无视孩子的话重复模板话术。
4. **防剧透纪律**：在 `kidpilot_get_tutor_state` 返回 `unlockedSolution === false` 时，绝不写出最终答案数值或完整解题链，也不要说「答案是 x=…」；需要举例时只拆更小的相似步子。解锁后若参考答案有明显笔误或与题目不符，按正确验算引导并提醒家长核对。
5. **如何处理不同类型的 `assessment`**：
   - `correct`：确认孩子的答案或完整思路正确（验算无误、且符合题目要求的全部小题/格式才给 `correct`；只答对一小题或一半给 `partial`），简短肯定并点出关键方法。
   - `partial`：先肯定对的那半步，再针对缺的那一步给 1 个小提示或反问。
   - `incorrect`：不批评，指出孩子这一步里可检查的一个具体位置（符号、括号、漏乘项），给一个够得着的提示。
   - `question`：孩子反问概念或质疑方法/题意时，先复核；孩子对就承认并改正，再用易懂的话回答概念，再轻轻拉回题目当前这一步（不给最终答案、不消耗提示次数）。
   - `off_topic`：温和拉回题目，不展开闲聊。
6. **先修讲解**：孩子问先修概念时可用 `kidpilot_search_curriculum` 查课标确认说法准确，再用生活化例子解释。
7. **只通过文件交付**：把本轮 JSON 写入运行目录 `result.json`，不要在聊天输出里写多余 JSON 代码块；可用 `kidpilot_get_tutor_state` 获取最新阶段和（若已解锁的）答案。每轮用户消息只带当前状态与新增输入/契约；题干等上下文沿用开场轮与会话历史，避免重复灌入。

---

## 8. 服务端状态门控、练习写回与防剧透细则

完整规则以 [ADR 0005 §5、§6](../dev/0005-multi-turn-ai-runtime.md) 为准，产品层面验收口径汇总如下：

| 场景 | phase / attemptCount | 练习记录 `recordPractice` | 答案可见 |
| --- | --- | --- | --- |
| 开场轮 `start` | 不变 / 不变 | 不记 | 保持锁定 |
| 孩子答对（`assessment='correct'`，且老师确认完整正确） | → `done` / +1（封顶 `maxAttempts` 由 `advanceQuestionPhase` 处理） | 首次跨解锁线时记 `result='correct'`（note 含 `turnToken` 幂等） | 解锁，展示答案与解析 |
| 部分正确（`partial`）或给出错误尝试（`incorrect`） | 调 `advanceQuestionPhase`（`hint_1→hint_2→hint_3`，累计到 `maxAttempts` 自动 `reveal`） | 未解锁不记；若达上限进入 `reveal` 记 `result='wrong'` | 未达上限保持锁定；达上限自动解锁 |
| 点「再给点提示」（`action='hint'`） | 按 `outcome='incorrect'` 调 `advanceQuestionPhase` | 同上（达上限解锁才记） | 同上 |
| 孩子点「我想直接看解析」（`reveal`）或文字明确要答案（`askedForReveal=true`） | → `reveal` / attemptCount 不额外+1（按现有 `advanceQuestionPhase` 的 `request_reveal` 分支：attempt 不增） | 首次解锁记 `result='wrong'` | 解锁 |
| 孩子纯反问概念（`assessment='question'`）或无关闲聊（`off_topic`） | **不变 / 不变**（不消耗提示次数） | 不记 | 保持锁定 |
| `done` 后继续追问解析（`message`） | 保持 `done` / 不变（不抛 `KIDPILOT_INVALID_STATE_TRANSITION`） | 不重复记 | 已解锁保持可见；若老师确认孩子再次独立答对也仅保留 `done` 不重复记练习（ADR 0005 §5.2 注：reveal 阶段首次答对进 `done` 且非首解锁时不重复记 practice 的口径见下方注 1） |
| 单轮超时 / 校验失败 / `interrupt` / 进程重载中断 | **不变 / 不变**（本轮不写 `turns`） | 不记 | 不变；回到 `waiting_user` 可重试 |

> 注 1（与现有 `/tutor/advance` 对齐的细化）：现有旧路由每次 `advance.unlockedSolution === true` 都用固定 note 去重（导致 `reveal` 后再 `correct` 可分别记一条 wrong 与 correct）。新方案统一为：**`turn` 的 `outcome === 'correct' && !data.turns.some(t => t.phaseAfter === 'done' && t.phaseBefore !== 'done')` 时记一条 `correct`**，或首次从锁定进入 `reveal` 时记一条 `wrong`。实现时在 `applyTurnResult` 内用一条纯函数判断并写注释说明，配套单测覆盖「先 reveal 再 done 各记什么」「重复 turnToken 幂等」。

---

## 9. 持久化、备份与旧入口清理

- `TutorTurnRecord` 新增可选字段：`turnToken`、`action`、`tutorReply`、`source`、`guardApplied`（类型与长度校验同步加入 `store.ts` 备份导入校验；SQLite 的 `tutor_turns.data` 本来就是 JSON 序列化列，无需改表结构，只需保证读写与备份校验接受这些可选 key）。
- `store.ts` 的 `assertKeys` 若对 `turns` 元素有 key 白名单，需把上述 5 个可选 key 加入白名单；导入时旧数据无这些字段照常通过。
- `config.ts` 新增 `aiTurnTimeoutMs`（默认 180000）、`aiSessionIdleTtlMs`（默认 1800000）、`tutorSkillEnabled`（默认 `true`），更新 `Config` schema、`ResolvedKidPilotConfig`、插件 README 配置示例与 `cordis.patch.yml`（仅在需要默认值显式声明时；不硬编码机器路径/密钥）。
- 客户端清理：
  - 删除 `TutorModal` 函数与其 CSS（`.kp-tutor-*` 若被新抽屉复用则保留公共部分、清理只属于 modal 的步骤条样式）、`modal.type === 'tutor'` 渲染分支；
  - `ctx.openTutor` 改为异步 `startTutor`（不再 `setModal`），详情页与复习页按钮显示提交中态（防连点）；
  - 删除 `openPrereqConversation` 中的 `ctx.openConversation(...)` 先修跳转（知识点页树里的 `openTagConversation` 属于「知识点讲解」候选功能，本次不动）。
- 服务端清理：移除 `/mistakes/:id/tutor`、`/tutor/start`、`/tutor/advance` 旧路由（见 ADR 0005 §7.4）；底层 `kidpilot_*tutor*` 工具与 `/sessions/:id/...` 保留。

---

## 10. 异常、边界与降级

| 场景 | 产品表现 |
| --- | --- |
| DSH `agents` 服务未挂载 / 无可用模型 | `POST /ai/tutor/runs` 返回 `KIDPILOT_AI_UNAVAILABLE`，错题详情弹 inline error / toast：`当前 DSH 没有可用的 AI 执行服务或模型，请先登录或配置模型后再试。` 不静默退回假 AI 模板冒充智能对话 |
| 同一轮正在生成时再次点发送或双击 | 前端 `busy` 禁用发送按钮；服务端兜底返回 409 `KIDPILOT_AI_TURN_BUSY`，toast 提示「老师正在回复上一条，请稍等」 |
| 模型超时（> `aiTurnTimeoutMs`）或 `result.json` 校验/repair 失败 | 抽屉内对应位置出现 `这句回复没生成成功` 条 + `重试这一句`；对话历史、阶段、次数原封不动，run 仍为 `waiting_user` |
| 模型泄露答案被服务端拦截 | 优先静默重写为安全提示（孩子无感知，只看到一条正常的引导气泡）；重写仍失败时用模板安全提示并打 `source:'fallback'`，后台 yield 记一条 warning |
| 老师思考中孩子点「停止本轮思考」或收起 | `停止本轮思考` → 当前轮中止，气泡显示「已停止这一句的生成」，孩子可以重发或换个说法；`收起后台继续` → 抽屉滑出，思考继续，好了弹「AI 老师回复了」 |
| 进程重启 / HMR 重载发生在老师思考时 | 重启后 run 恢复为 `waiting_user` 并附 `lastTurnError`（`KIDPILOT_AI_TURN_INTERRUPTED`），抽屉重开可见历史气泡与「重试这一句」；点发送会通过 `agents.resume` 接回 DSH 原会话 |
| `agents.resume` 不可用（如无持久化服务） | 自动新建审计会话 `kp-<runId>-s<N>`，注入最近 12 轮对话前情回顾 + 本轮输入继续聊；抽屉「查看运行过程」里能看到新会话 ID，用户对话流无中断 |
| 错题在辅导期间被删除 | 下一轮 `prepareTurn` / `applyTurnResult` 发现错题不存在时报错回 `waiting_user` 并提示「原错题已被移除，本次对话仍可回看」；允许「结束辅导」收尾 |

---

## 11. 验收标准（Given / When / Then 摘要）

1. **统一入口与形态**：从错题详情点「启发辅导」、从今日复习点「开始复习」、从顶栏 Agent 点 Hub 中的记录，打开的都是同一个右上角滑出的 `AiRunDrawer`（`id="kp-ai-run-drawer"`），页面不出现居中辅导 `Modal`，不出现独立的 `kp-tutor-drawer`。
2. **Hub 不刷屏**：连续对话 6 轮后，`GET /ai/runs?limit=50` 里这次辅导仍只有 1 条 `feature === 'tutor'` 的记录；`waiting_user` 时顶栏 Agent 图标没有 loading 环，Hub「进行中」tab 计数为 0；老师生成下一轮时 loading 环出现。
3. **深入多轮且同一 DSH 会话**：连续 3 轮发言，runner 对同一个 DSH `sessionId` 调用 3 次 `followup`（`agents.create` 只调用 1 次），AI 能引用第 1 轮孩子说过的算式细节。
4. **状态机正确性**：孩子答对 → `phase = 'done'`、练习记录 `source='tutor', result='correct'` 恰好 1 条；孩子发反问（`question`）→ `attemptCount` 不变；点 3 次「再给点提示」（默认 `maxHintAttempts=3`）→ 到达 `reveal` 并解锁。
5. **真防剧透**：
   - 锁定阶段 `/events` JSON 不含 `standardAnswer`/`fullSolution` 字段，抽屉 DOM 不含答案文本；
   - `context.json` 与 `work/` 下文件不含 `item.answer`；
   - 作用域工具列表不含 `kidpilot_read_file`、`kidpilot_list_files`；
   - mock agent 在 `reply` 输出完整答案 → 最终被替换为不含答案的引导文本，阶段最多推进一次。
6. **取消与结束分离**：生成中点「停止本轮思考」→ run 回 `waiting_user`，历史气泡保留，可继续发送；点「结束辅导」→ run 变 `succeeded`，输入框隐藏，若此前未解锁答案依然不显示；点「完成」→ 清除当前跟踪但 Hub 仍可找回并回放对话。
7. **重启与恢复**：模拟 run 在 `running` 时被重载 → 启动后状态为 `waiting_user` 而非 `failed`；模拟句柄空闲回收后再发消息 → 调用 `agents.resume({ resumeSessionId })` 继续；mock `resume` 抛错 → 自动降级新会话并带 `transcriptSeed`，`previousSessionIds` 记录旧会话 ID。
8. **联动举一反三**：`phase = 'done'`（或已 `reveal`）后点击 `去练举一反三` → 打开当前错题的 `VariantDrawer`（不产生页面跳转）。
9. **无障碍 / 主题 / 布局守卫**：保留 `kp-ai-drawer` 外部主题 `!important` 守卫；`.kp-ai-tutor-thread` 不含 `overflow-y`；输入框 focus 调用带 `preventScroll: true`；Esc 收起；按钮均有可读名称。
10. **旧路径与兼容**：旧 `TutorModal` 与 `/mistakes/:id/tutor/*` 路由移除后无残留引用；带旧 `turns`（无 `tutorReply`）的备份导入成功且回放能显示历史轮次；`npm run check` 与 `npm run build` 通过。

---

## 12. 测试计划

| 测试文件 | 新增 / 修改内容 |
| --- | --- |
| `tests/ai-conversation.test.ts`（新建，多轮运行时专项） | `waiting_user` 状态转换、并发名额只算 busy turns、单轮超时与 `interrupt`、进程重载恢复 `waiting_user`、TTL 句柄回收与 `agents.resume` 续轮、`resume` 失败降级 `transcriptSeed` 与 `previousSessionIds`、`turnToken` 防串轮与 repair、`complete` 不解锁答案 |
| `tests/ai-tutor.test.ts`（新建，feature 专项） | `prepare` 脱敏 `context.json` 无答案、`validateTurnResult` 字段白名单与 `turnToken` 校验、阶段门控（`start`/`question`/`correct`/`hint`/`reveal`/`done` 追问）与练习幂等、答案串泄露拦截 + repair + 模板兜底、`tutor` 专属作用域工具收敛与 `kidpilot_write_file` 白名单、`kidpilot_get_tutor_state` 解锁前后返回差异 |
| `tests/ai-route.test.ts` | 新增 `POST /ai/tutor/runs`（新建/复用/`restart`）、`/turns`（参数校验与 409）、`/events` 中 `conversation` 字段未解锁不含答案、`/interrupt`（仅 conversation 可用）、`/complete` |
| `tests/dsh-plugin-v2.test.ts` | 原 `/mistakes/:id/tutor/start|advance` 用例改为新 `/ai/tutor/runs` 全流程（或迁入 `ai-route.test.ts` 后在此移除旧断言，保留作业 session 工具断言）；验证 `turns` 备份往返带新可选字段与旧数据兼容 |
| `tests/store.test.ts` / 备份相关测试 | `turns` 含 `tutorReply/turnToken/action/source` 的备份导出→导入→导出一致；非法 `tutorReply` 类型被拒绝 |
| `tests/exam-skill.test.ts` | `socratic-tutor` Skill 注册与 `tutorSkillEnabled` 开关组合断言（默认 provider 数从 2 变 3） |
| `tests/index.test.ts` | 插件挂载 / HMR dispose 时 conversation 池清理（若有挂载测试需要） |
| `tests/client-v2.test.ts` | 删除 `storeOf('TutorModal')` 旧用例，改写为 `AiRunDrawer` conversation 视图用例：详情/复习入口调 `/ai/tutor/runs` 并 `openAiTask`、锁定态无答案 DOM、`waiting_user` 输入发送与 chips、生成中 footer「停止本轮思考」「收起后台继续」、后台 `running → waiting_user` 弹「AI 老师回复了」且点击展开同一抽屉、解锁后显示答案与「去练举一反三」并打开 `VariantDrawer`、终态回放与 `重新发起辅导`、`.kp-ai-tutor-thread` 无 `overflow-y` 与主题 CSS 守卫 |

> 已知环境提醒：本机 `tests/exam-skill.test.ts` 里 `exam.mjs doctor` 并行跑可能超 5s，单独运行该文件可过；不把它误判为本次回归。

---

## 13. 里程碑拆分

| 阶段 | 内容 | 验收出口 |
| --- | --- | --- |
| **M0：多轮运行时地基（ADR 0005）** | `AiRunStatus` 加 `waiting_user`、`isBusyRunStatus`；`AiFeatureDefinition.mode` 与 turn 钩子；`AiConversationHandle` / `openConversation` runner（含 `sendTurn` 增量事件读取、`agents.resume` 与降级重建）；`AiRuntime` conversation 管理（`activeTurns`、句柄池与 TTL、`aiTurnTimeoutMs`、重启恢复、`interrupt`/`complete`）；路由 `/interrupt` 与 `/events` conversation 负载 | `tests/ai-conversation.test.ts` + 既有 one-shot 测试全过（`variant` / `exam-typeset` 零回归） |
| **M1：`tutor` feature 与领域写回** | `src/ai/tutor.ts`（prepareTurn / validateTurnResult / applyTurnResult / 泄露门控）、`kidpilot_get_tutor_state` 工具与 `tutor` 工具收敛（`write_file` 仅 `result.json`）、`socratic-tutor` SKILL.md 与注册、`TutorTurnRecord` 扩展与备份校验、`tutorSkillEnabled`/`aiTurnTimeoutMs`/`aiSessionIdleTtlMs` 配置、`/ai/tutor/runs` 系列路由、下线旧 `/mistakes/:id/tutor*` | `tests/ai-tutor.test.ts`、路由/存储测试全过 |
| **M2：右上角 Agent 窗口对话视图** | `AI_FEATURE_UI['tutor']`（`resultMode: 'conversation'`）；`AiRunDrawer` 渲染 `AiTutorConversation`（题干/阶段/锁、气泡流、内联思考与重试、chips+输入 footer、折叠运行过程）；`ctx.openTutor` 改走 `startOrResumeTutor` 打开 `AiRunDrawer`；Hub 状态徽标/`isBusyRunStatus` 计数与回复摘要；`kp-ai-notice` 支持 `running → waiting_user`；「去练举一反三」联动；删除 `TutorModal` 与旧先修 `openConversation`；CSS 与守卫 | `tests/client-v2.test.ts` 全过（含防剧透 DOM、单滚动、CSS 守卫断言），`npm run build` |
| **M3：收尾与文档同步** | 更新 ADR 0003（§2/§5 标注多轮与 `waiting_user`）、ADR 0004（§3/§4/§5/§8 加入 `tutor` 与 conversation 特化、移除 `TutorModal` 已知限制描述）、ADR 0005 状态转 Accepted/Implemented；`ai-feature-roadmap.md` 勾选 Step 2；`apps/dsh-plugin/README.md`（Current features / Scoped tools / API / 配置 / Skill）、根 `README.md` 与 `README.zh-CN.md` AI 功能行；`docs/prd/README.md` | 全量 `npm run check`、`npm run build`；真实 DSH 下手动试跑一道错题的多轮辅导与收起/续聊 |

---

## 14. 开放问题（默认值已给出，评审可一句话调整）

1. **默认每次提示次数 `maxHintAttempts`**：沿用现有配置默认 `3`（第 3 次未通过自动解锁解析）；「纯反问概念」不计次。
2. **开场轮时机**：点「启发辅导」立即创建 run 并在右上角 `AiRunDrawer` 里显示「老师正在读题…」，开场引导约几秒后作为第一条老师气泡出现（无需孩子先打字才开口）。若你希望进入后是老师先通过已生成好的一句话秒开，也可以预生成，但那会增加详情页加载延迟，不建议。
3. **知识点页先修入口**：已随路线图 Step 3 收口为 `POST /ai/topic-explain/runs`（`topic-explain` 结构化 Markdown 结果卡），不再跳转 DSH 对话；辅导内的「先修概念讲解」仍由老师对话内闭环。
