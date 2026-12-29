# ADR 0004 审阅结论与 AI 功能下一步规划

- **状态**：Step 0–4 已执行（`variant` 随 v0.7.0 发布；`tutor` 启发辅导与 ADR 0005 多轮会话运行时、`topics`/`topic-explain` 知识点与先修功能、`mastery` 掌握度评估、`solution` 重新生成解答均已实现并通过测试；客户端 `openConversation` 提示注入已下线）
- **日期**：2026-12-25（2026-12-26 更新 Step 2–4 收尾）
- **审阅对象**：[ADR 0004: AI 产品约定与 Agent 交互基线](../dev/0004-ai-product-decisions.md)、[ADR 0003: AI 工作区与 Run 运行时](../dev/0003-ai-workspace-runtime.md)，以及 `apps/dsh-plugin/src/` 当前实现（v0.6.0，`exam-typeset` 已落地）。
- **结论摘要**：ADR 0004 的交互基线可直接沿用，**不需要推翻**。但它是围绕「有文件交付的试卷排版」写成的，接入第二个功能前必须先补齐三块通用化能力（结构化结果、文案与完成态泛化、结果写回业务数据）。**下一个迁移功能建议选「举一反三（变式生成）」**，详见 [PRD](ai-variant-prd.md) 与[交互原型](prototype/ai-variant.html)。

---

## 1. ADR 0004 审阅结论

### 1.1 仍然成立、应继续遵守的部分

- 顶栏常驻固定形态的 Agent 图标 + 跨功能 Hub + 右侧运行详情抽屉 + 收起后台继续 + 完成后台提醒的交互骨架，已经覆盖「一次执行 = 一个 Run」的所有功能，不需要为第二个功能另起入口。
- 「交付优先、运行过程默认折叠、PNG 验收图不计交付物、完成提醒 8 秒自动消失、单滚动容器、外部主题 CSS 守卫」等约定在实现与测试里都有对应，继续作为硬约束。
- §7 的接入清单方向正确；§8 已主动列出「文案仍是试卷专项」「其余 AI 功能尚未迁移」等已知限制。

### 1.2 接入第二个功能前必须解决的缺口

| # | 缺口 | 现状证据 | 影响 |
| --- | --- | --- | --- |
| G1 | **完成态只有「交付文件」一种范式** | `client/index.cjs` 完成页固定渲染「交付产物」区块；无文件时显示「这次运行没有生成可下载的交付文件」。而 ADR 0003 §5 里除试卷排版外的 6 个功能产物都是「无」 | 第二个功能成功后会出现「0 个交付文件 / 没有可下载文件」的错误观感 |
| G2 | **试卷专项文案写死在通用抽屉与提醒里** | `正在排版`（L4562）、`试卷已排版完成`（L4583）、`交付文件已生成并通过校验，可直接下载打印。`（L4584）、`你可以重新发起一次排版。`（L4590）、`N 份交付文件已保存在工作区，可随时下载`（L4618）、完成提醒 `排版完成，N 份文件可下载` / `Word 试卷与核对说明已保存到工作区…`（L4679–4681） | 任何非试卷功能都会显示排版文案；ADR 0004 §8 已承认，必须在第二个功能一并解决 |
| G3 | **运行时没有「校验通过后写回业务数据」的钩子** | `AiFeatureDefinition` 只有 `prepare / validateResult / buildRepairMessage / describeToolActivity`；校验后的 `result` 只留在 run 记录里。而变式题要写入 `mistake.cachedVariant`、知识点判断要写 `canonicalTopicIds`、掌握度评估要写 `masteryProb` | 这些功能若只产出 `result.json`，用户还得手动抄回，等于没闭环 |
| G4 | **Hub 的「你」行依赖 `input.prompt`，但清单未强制** | `agentRunUserRequest` 优先读 `input.prompt`，只有 `exam-typeset` 有专属分支（L4687–4696）；§7.1 只说「尽量提供」 | 新功能容易在 Hub 里退化成只显示 `run.title` |
| G5 | **同步微调用与 Agent Run 的边界没有写明** | `/intake/solve`、`/grade-answer` 走 `solve.ts` 直连模型（已使用 KP 有效模型），不产生 run、不进 Hub；ADR 0003 §5 却把「举一反三·生成/判定」并列为 one-shot | 容易误以为判定也必须进运行时，或反之把慢任务留在同步接口里 |
| G6 | **运行时只支持 one-shot** | `AiRuntime` 每次 `createRun` 一个会话、一轮执行；没有跨轮持久会话 | 「启发辅导」按 ADR 0003 是多轮会话，不能直接套现有运行时，需要单独 ADR |
| G7 | **`deliverableArtifacts` 只按 `kind !== 'png'` 判定** | 无文件功能的 `docs.length === 0`，会触发完成页与提醒里的文件数文案（见 G1/G2） | 结构化结果功能不能复用「交付文件数」语义，需要 feature 级结果模式 |

### 1.3 建议的 ADR 0004 增补（随第二个功能一起改）

1. 在 §4.3 增加「结构化结果（无交付文件）」完成态：不渲染「交付产物」区块、不显示文件徽标与文件数，改渲染功能自带的结果卡（如变式题卡），主操作是「开始做这道题」这类业务下一步，而不是下载。
2. 在 §5 把完成提醒文案改为按 feature 元数据取，并给出通用兜底（`任务已完成` / `结果已保存，点击查看详情`）。
3. 在 §7.1 把「`prepare` 必须输出 `input.prompt`」从「尽量」升级为必须；把「需要写回数据的功能在 `AiFeatureDefinition` 增加 `applyResult`」写进清单。
4. 在 §8 明确边界：交互内的同步短调用（判定、解答生成）不算 Agent Run，不保证出现在 Hub；超过数秒、需要过程可见或写回的任务才进运行时。
5. 在 ADR 0003 §5 把「举一反三·生成」与「举一反三·判定」拆开标注：生成进运行时，判定首期保留同步 `/grade-answer`。

---

## 2. 候选功能评估

依据 ADR 0003 §5 的六个待迁移功能，对照当前代码现状：

| 功能 | 当前实现现状 | 用户价值 | 需要的运行时/产品改动 | 复杂度 | 建议顺位 |
| --- | --- | --- | --- | --- | --- |
| **举一反三（生成变式）** | 点「在对话中生成变式题」由浏览器拼 prompt → `openConversation` 跳到 DSH 对话，再把题目手动复制回输入框；判定已可用（同步 `/grade-answer`） | **高**：核心学习闭环「独立再做」，现在断在跳转与复制粘贴 | 结构化结果（G1）、文案泛化（G2）、结果写回 `cachedVariant`（G3）、`input.prompt`（G4） | 中 | **第 1** |
| **启发辅导** | 目前是 `hints.ts` 的确定性模板提示（按错因给 3 条固定话术），不是 LLM；ADR 目标为多轮防剧透对话 | **最高**：KidPilot 的核心差异化 | 多轮运行时（G6）、服务端防剧透门控、练习记录写回、专注视图交互 | 高 | 第 2（需先出 ADR 0005） |
| **知识点 / 先修判断** | 详情页「AI 判断知识点」→ `openConversation` 跳 DSH，靠模型自己调 curriculum MCP 与 `kidpilot_set_mistake_topics` 写回 | 中高：把「AI 重识别标签」变成一键完成 | 结构化结果 + 写回（G3）、把 curriculum 检索封装为作用域只读工具、规范 ID 校验 | 中 | 第 3 |
| **知识点 / 先修讲解** | 先修提示里的「在对话中查看先修知识点」、知识树里的「在对话中展开」→ `openConversation` | 中：可与第 3 项共用课程检索能力 | 同第 3 项的只读课程工具 + 结构化 Markdown 结果卡 | 小–中 | 第 3（与判断一起做） |
| **重新生成解答** | 已可在 KP 内完成：同步 `POST /intake/solve`，覆盖前确认，不跳 DSH | 中低：能用，但过程不可见、无审计 | 迁入运行时后改为结构化结果 + 写回 `answer/solution` | 小 | 第 4（与掌握度评估打包） |
| **掌握度 AI 评估** | 目前只有规则兜底（`review-engine.ts` 的 `estimateMasteryFallback`），详情页可显示「AI 评估」徽章但没有真正的 AI 触发入口 | 中：让掌握概率更可信，但属于后台增强 | 结构化结果 + 写回 `masteryProb / masterySource / masteryNote`；需要触发时机（练习保存后或手动） | 小–中 | 第 4（与重新生成解答打包） |

### 启发辅导的推进顺序（2026-12-26 更新）

上一版路线图因多轮成本把启发辅导排在变式之后。变式（Step 1）落地后已经打好了「结构化结果、`applyResult` 写回、文案与结果模式泛化、`kidpilot_search_curriculum` 课标检索工具、右滑抽屉交互」等地基，产品评审正式确认下一项推进 **启发辅导 AI 化**，并作出两项明确决策：

1. **多轮形态**：启发辅导需要用户和 AI 深入探讨，因此采用**完整多轮 DSH 会话运行时**（先写 ADR 0005 扩展运行时支持向同一 session 续轮、跨进程/空闲后 `resume`、单轮取消与 `waiting_user` 状态），而不是每轮一次性的无状态直连调用。
2. **交互位置**：集中在右上角现有的 Agent 窗口（顶栏 Agent 图标 → `AgentHubDrawer` → `AiRunDrawer`），对话直接在 `AiRunDrawer` 中展开；不另建独立辅导抽屉，也不用原来的居中 `TutorModal`。一段辅导对应 Hub 里一条记录，深入多轮探讨不刷记录。

详见 [ADR 0005](../dev/0005-multi-turn-ai-runtime.md)、[AI 启发辅导 PRD](ai-tutor-prd.md) 与[交互原型](prototype/ai-tutor.html)。

### 为什么是举一反三

1. **修的是用户每天都会撞上的断点**：现在生成变式题必须离开 KP、跳进 DSH 对话、再把题粘回来；迁移后全程留在错题详情与 Agent 抽屉里。
2. **形态与现有运行时同构**：one-shot、有界 JSON、无文件产物，`prepare / validateResult / repair` 直接复用，不需要改 agent loop 或 DSH 核心。
3. **逼着基线补齐三块地基**：无交付文件完成态、按功能取文案、校验后写回 store。这三块不做，后面每个功能都要重复踩。
4. **为后续功能探路**：`cachedVariant` 写回与「结果 → 业务数据」的钩子，正是知识点判断与掌握度评估需要的同一套模式；判定结果（做对/部分/做错）也为将来启发辅导的评估协议提供参考。
5. **规模可控**：服务端一个 feature 定义 + 一个 skill + 一条路由 + 一个写回钩子；客户端一个结果卡 + 一个练习抽屉 + 文案泛化，可以带完整测试一次交付。

---

## 3. 路线图

| 阶段 | 内容 | 产出 |
| --- | --- | --- |
| **Step 0（与第 1 个功能一起）** | 运行时与基线通用化：feature 文案/结果模式元数据、通用兜底文案、`applyResult` 写回钩子、`input.prompt` 强制；同步更新 ADR 0003/0004 | 运行时改动 + 测试（已完成） |
| **Step 1（本次 PRD）** | 举一反三：AI 生成变式题进运行时（结构化结果、写回 `cachedVariant`），练习与判定留在右侧练习抽屉，移除 `openConversation` 跳转；**追加：变式题可加入 AI 试卷排版**（`exam-typeset` 接受 `variantMistakeIds`，错题本「加入变式题」，试卷回填按条目索引并记录变式练习，见 PRD §14） | [PRD](ai-variant-prd.md)、[原型](prototype/ai-variant.html)、实现与测试（已完成） |
| **Step 2（已完成）** | **AI 启发辅导**：孩子与 AI 深入多轮探讨，采用**完整多轮 DSH 会话运行时**（ADR 0005：`mode: 'conversation'`、同一 DSH session 续轮、`agents.resume` 恢复、非忙碌非终态 `waiting_user`、单轮中断 `interrupt`、服务端状态机与防剧透门控）；**交互集中在右上角统一 Agent 窗口**（`AiRunDrawer` 内直接承载多轮对话流与输入框，已移除居中 `TutorModal` 与旧 `/mistakes/:id/tutor/*` 假交互路由，一段辅导在 Hub 只占一条记录） | [ADR 0005](../dev/0005-multi-turn-ai-runtime.md)、[PRD](ai-tutor-prd.md)、[原型](prototype/ai-tutor.html)、实现与测试（已完成） |
| **Step 3（已完成）** | 知识点 / 先修判断与讲解：`topics` 写回 `canonicalTopicIds / prerequisiteIds / customKnowledgePoints`，`topic-explain` 输出 Markdown 结果卡；只读作用域工具含 `kidpilot_search_curriculum`、`kidpilot_get_curriculum_topic`、`kidpilot_get_curriculum_prerequisites`，规范 ID 由服务端按本次候选校验 | `src/ai/topics.ts`、`src/ai/topic-explain.ts`、`src/ai/agent-tools.ts`、路由/客户端与测试（已完成） |
| **Step 4（已完成）** | 轻量 one-shot 收尾：`mastery` 掌握度 AI 评估写回 `masteryProb/masterySource/masteryNote`（不改排期）、`solution` 重新生成解答写回 `answer/solution`；下线客户端 `openConversation` 提示注入与旧入口（录入草稿仍保留同步 `/intake/solve`） | `src/ai/mastery.ts`、`src/ai/solution.ts`、客户端入口/结果卡与清理（已完成） |
| **持续** | AI 数据纳入 JSON 备份；PNG 等正式交付物元数据；真实模型下逐功能试跑验收 | 迭代（未完成） |

---

## 4. 本次交付物

### Step 1（已完成）
- 需求文档：[ai-variant-prd.md](ai-variant-prd.md) —— 举一反三（AI 变式生成）完整需求；§14 为评审追加的「变式题加入试卷排版」规格。
- 交互原型：[prototype/ai-variant.html](prototype/ai-variant.html) —— 可点击演示生成、练习、判定、保存写回与变式进试卷。

### Step 2（已完成实现）
- 架构决策：[ADR 0005: 多轮 AI 会话运行时](../dev/0005-multi-turn-ai-runtime.md)（Accepted / Implemented）—— `mode: 'conversation'`、`waiting_user` 状态、续轮与 `agents.resume`、句柄池 TTL、单轮超时与中断、防剧透工具与文件边界、状态机与练习幂等写回、右上角 `AiRunDrawer` 对话形态。
- 需求文档：[ai-tutor-prd.md](ai-tutor-prd.md) —— AI 启发辅导完整需求与 M0–M3 落地规格。
- 交互原型：[prototype/ai-tutor.html](prototype/ai-tutor.html) —— 右上角统一 Agent 窗口多轮对话原型。
- 实现落点：`src/ai/runtime.ts`（会话句柄池、续轮、`waiting_user`、中断/完成/超时与重启恢复）、`src/ai/tutor.ts`（阶段门控、练习写回、防剧透与结果契约）、`skills/socratic-tutor/`、`src/client/index.cjs`（`AiRunDrawer` conversation 分支、`AiTutorConversation`/`AiTutorFooter`、Hub 与顶栏提醒联动，移除 `TutorModal` 与旧假辅导路由）；测试 `tests/ai-conversation.test.ts`、`tests/ai-tutor.test.ts`、`tests/ai-route.test.ts`、`tests/client-v2.test.ts`。

### Step 3–4（已完成实现）
- 新增 `src/ai/topics.ts`（知识点/先修判断）、`src/ai/topic-explain.ts`（先修讲解）、`src/ai/mastery.ts`（掌握度 AI 评估）、`src/ai/solution.ts`（重新生成解答）；共享 `src/ai/structured-result.ts`、`src/ai/curriculum-ids.ts`、`src/ai/mistake-context.ts`；
- `src/ai/agent-tools.ts` 按 `featureId` 收敛工具，新增 `kidpilot_get_curriculum_topic` 与 `kidpilot_get_curriculum_prerequisites` 只读包装；`src/route.ts` 新增 `/ai/topics/runs`、`/ai/topic-explain/runs`、`/ai/mastery/runs`、`/ai/solution/runs`；
- `src/client/index.cjs` 新增详情页/知识点页入口与 `TopicsResultCard`、`TopicExplainResultCard`、`MasteryResultCard`、`SolutionResultCard`，删除 `openConversation` 注入与旧提示语复制兜底；
- 文档同步：ADR 0003 §4.3–4.6 与 ADR 0004 §8；测试见 `tests/ai-study-features.test.ts`、`tests/ai-route.test.ts`、`tests/client-v2.test.ts`。
