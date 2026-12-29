# KidPilot 核心模块产品设计文档（MVP：单次作业批改与启发式辅导）

- **状态**：Draft（依据已审核的 [ADR 0001](../dev/0001-core-orchestration-hybrid.md) 编制）
- **日期**：2026-12-21
- **覆盖范围**：上海五四制 K–9（当前内置课标范围）单次作业「拍作业 → OCR → 判题 → 错题归因 → 启发式讲解」完整闭环
- **宿主挂载**：作为 DeepSeek Harness（dsh）插件，在 **DSH 左侧导航栏新增 `KidPilot` 入口**，点击后在主内容区渲染 KidPilot 工作台
- **交互原型**：见 `docs/prd/prototype/index.html`（所有交互页面设计统一放在 `docs/prd/prototype/` 目录）
- **技术底座**：`@v587d/kidpilot-dsh`（混合编排架构 + 本地 `json` 存储）+ `@v587d/kidpilot-curriculum-mcp` + `@v587d/kidpilot-ocr-mcp`

## 1. 产品目标与用户价值

### 1.1 目标用户
- **学生（小学 1–5 年级 / 初中 6–9 年级）**：拍下纸质作业，快速知道哪道题做错了、卡在哪里，并通过一步步提示自己想明白，而不是直接抄答案。
- **家长（辅助视角）**：在单次批改完成后一眼看到对错统计、薄弱知识点和错因类型，知道下一步该补什么。

### 1.2 MVP 成功指标
- **闭环完整率**：从上传作业图到完成错题汇总，无需手动重复输入题干。
- **零剧透率**：辅导阶段处于 `hint_1`～`hint_3` 时，界面与工具返回上下文中不提前暴露参考答案与完整解析。
- **归因可追溯**：所有匹配到内置课标的错题均记录规范 ID（`@<author>/<project>:<raw_id>`），明确区分 `deterministic`（确定性判题）与 `llm_inferred`（语义判分）。
- **低心理负担**：一次只聚焦一道错题，单条提示简短、口语化、鼓励性，适配孩子阅读注意力。

### 1.3 非目标（MVP 暂不做）
- 不做跨天错题本聚合查询、间隔重复复习排期与 SQLite 迁移。
- 不做账号体系、云端同步与多设备漫游（全部状态落本地 JSON）。
- 不承诺自动识别红叉/红勾批改痕迹（`ocr-mcp` 明确不包含该能力）。

## 2. 核心用户流程与状态流转

```mermaid
flowchart LR
    A["1. 拍作业/上传图片"] --> B["2. OCR 解析与局部补识别"]
    B --> C["3. 拆题确认与自动判题"]
    C --> D["4. 批改总览与错因归因"]
    D -->|"有错题/待辅导题"| E["5. 启发式单题辅导 (hint_1→hint_2→hint_3)"]
    E -->|"答对"| F["本题完成 (done)"]
    E -->|"达最大尝试/主动放弃"| G["解锁解析 (reveal)"]
    G --> F
    F -->|"下一题"| E
    F -->|"全部完成"| H["6. 本次学习小结与薄弱点"]
    D -->|"全部正确"| H
```

| 会话状态 | 触发时机 | 对应工具 | 界面核心动作 |
| --- | --- | --- | --- |
| `created` | 上传并完成 OCR 拆题 | `kidpilot_create_homework_session` | 展示识别出的题号与作答，允许学生修正 OCR 误差 |
| `graded` | 判分与错因归因写入 | `kidpilot_record_question_result` | 展示对/错/待复核统计卡片与错题列表 |
| `tutoring` | 点击任一错题开始讲解 | `kidpilot_get_tutor_context` / `kidpilot_advance_tutor_step` | 进入防剧透分步启发对话，动态推进 `hint_1→hint_2→hint_3→reveal→done` |
| `completed` | 所有需辅导题完成或主动结束 | `kidpilot_get_session_summary` | 输出本页小结、错因分布、先修薄弱点与下一步建议 |

## 3. 页面原型图与界面规格

MVP 共包含 **4 个核心视图**（既可映射为 dsh Web 端侧边/主面板卡片，也可直接作为独立 Web 视图设计基准）。

### 3.1 页面一：拍作业与 OCR 解析页（上传与确认）

**页面目标**：降低上传门槛，让用户在判题前快速发现并确认 OCR 低置信度区域，同时明确告知隐私边界。

```mermaid
flowchart TB
    subgraph UploadPage["页面一：拍作业与 OCR 解析"]
        H1["顶部栏：KidPilot 作业批改 ｜ 隐私提示：图片仅上传至所配置 OCR 服务"]
        U1["上传/拍照区域：支持 JPG / PNG / WebP / PDF（≤50MB，白名单目录）"]
        P1["左侧：作业原图预览（高亮低置信度区域框）"]
        P2["右侧：OCR 拆题草稿卡片列表<br/>第 1 题：题干 + 识别作答 + 置信度标签 + [重识别公式/文字]<br/>第 2 题：..."]
        F1["底部主操作：[修改识别结果]　[开始批改 →]"]
        H1 --> U1 --> P1
        U1 --> P2
        P1 --> F1
        P2 --> F1
    end
```

**关键交互与约束**：
- **隐私告知**：上传区下方常驻一行轻量提示，说明图片会发送至配置的 OCR 服务端点，请勿拍摄身份证、姓名学号等敏感信息。
- **低置信度兜底**：单题置信度偏低时显示琥珀色标签「识别可能不准」，提供「局部重识别」按钮（对应 `ocr_recognize_region(mode: "formula" | "table" | "ocr")`）。
- **容错**：若 `ocr_health` 返回异常（如缺少 Token 或白名单目录），在上传页直接给出可操作错误提示，不进入批改。

### 3.2 页面二：批改总览与错因归因页

**页面目标**：3 秒内看懂“做对几道、错几道、主要错在什么原因”，并一键切入第一道错题辅导。

```mermaid
flowchart TB
    subgraph GradePage["页面二：批改总览与错因归因"]
        H2["顶部栏：七年级数学·作业 #01 ｜ 状态：graded"]
        S2["统计概览条：共 6 题 ｜ ✅ 对 3 ｜ ❌ 错 2 ｜ 🟡 待复核 1"]
        subgraph List["题目结果列表（按题号排序，默认筛选错题与待复核）"]
            Q1["第 2 题 ❌ ｜ 错因：计算失误 ｜ 判分：确定性 (check_answer)<br/>知识点：一元一次方程去分母 ｜ [开始启发辅导]"]
            Q2["第 4 题 ❌ ｜ 错因：先修缺失 ｜ 判分：语义判分 (llm_inferred)<br/>知识点：移项变号 ｜ 前置：有理数加减 ｜ [开始启发辅导]"]
            Q3["第 6 题 🟡 ｜ 主观解答题 ｜ 需自查或点击复核 ｜ [查看引导]"]
        end
        F2["底部主操作：[按顺序辅导错题 →]　[查看本页小结]"]
        H2 --> S2 --> List --> F2
    end
```

**关键设计规则**：
- **判分来源透明化**：每题徽章明确标注 `确定性`（调用 `check_answer`）或 `AI 判分`（`llm_inferred`，主观题/题库外新题），防止家长和学生对语义判分产生误判。
- **错因五分类统一标签**：`粗心`（`careless`）、`计算`（`calculation`）、`概念`（`concept`）、`先修缺失`（`prerequisite_gap`）、`审题`（`reading`）。
- **答案默认折叠**：总览页默认**不直接展示**错题参考答案，避免孩子扫一眼就抄完跳过思考。

### 3.3 页面三：启发式单题辅导页（核心防剧透视图）

**页面目标**：用苏格拉底式多轮对话陪孩子一步步想出解法；未解锁前界面与工具返回值严格不露答案。

```mermaid
flowchart TB
    subgraph TutorPage["页面三：启发式单题辅导（第 2 题 / 共 3 道待辅导）"]
        H3["顶部进度：hint_1 → hint_2 → [hint_3] → reveal → done ｜ 尝试 2/3"]
        C3["固定题干卡：原题题干 + 我的作答（高亮错误行）<br/>答案与解析区：🔒 解答已锁定（再尝试或完成引导后解锁）"]
        D3["对话区：<br/>🤖 老师：看看等式左边乘 6 的时候，常数项 2 有没有跟着乘？<br/>🧒 我：啊，好像漏乘了……左边是 3x + 12 吗？<br/>🤖 老师：太棒了！那接下来把常数项移到右边试试？"]
        A3["快捷芯片：[还是没懂，再给提示]　[看看先修知识点]　[我想直接看解析]"]
        I3["输入框：写下你的想法或这一步的结果... [发送]"]
        H3 --> C3 --> D3 --> A3 --> I3
    end
```

**防剧透与状态门控规格**：
- **答案锁状态（`hint_1` / `hint_2` / `hint_3`）**：固定题干卡中只展示锁定提示条；此时调用 `kidpilot_get_tutor_context` 不包含 `standardAnswer` 和 `fullSolution`。
- **解锁触发（`reveal`）**：学生点击「我想直接看解析」（`outcome: "request_reveal"`），或达到 `maxHintAttempts`（默认 `3` 次），状态推进为 `reveal`，卡片展开参考答案与分步解析。
- **答对直达（`done`）**：学生独立答出正确思路/结果（`outcome: "correct"`），给出正向鼓励，跳过剩余提示直接进入 `done`，并展示「下一道错题 →」。
- **先修知识抽屉**：点击「看看先修知识点」时，按需调用 `curriculum` 的 `get_topic` / `get_prerequisites` 在侧边弹出精简知识卡，不打断主对话。

### 3.4 页面四：本次学习小结页

**页面目标**：给学生正向收尾，给家长清晰的薄弱点结论与下一步可执行动作。

```mermaid
flowchart TB
    subgraph SummaryPage["页面四：本次学习小结"]
        H4["顶部成就卡：本次共批改 6 题，已攻克 2/2 道错题 🎉"]
        G4["统计两栏：<br/>• 错因分布：计算失误 1 / 先修缺失 1<br/>• 判分方式：确定性 4 / AI 语义 2"]
        W4["薄弱知识点与先修链：<br/>• 一元一次方程去分母（@xiaoyang111222/...）<br/>• 建议复习前置：等式基本性质、有理数乘除"]
        B4["底部动作：[针对薄弱点练 3 题]　[拍下一页作业]"]
        H4 --> G4 --> W4 --> B4
    end
```

## 4. 数据字段与工具映射

| 界面信息 | 对应核心工具 | 本地 JSON 存储字段 |
| --- | --- | --- |
| 上传元信息与拆题列表 | `kidpilot_create_homework_session` | `sessionId`, `title`, `grade`, `sourceMeta`, `questions[]`（不含 Base64） |
| 判分徽章、错因标签、知识点 | `kidpilot_record_question_result` | `isCorrect`, `needsReview`, `gradingSource`, `mistakeType`, `topicIds[]`, `prerequisiteIds[]` |
| 题干卡、提示等级、答案锁 | `kidpilot_get_tutor_context` | `tutorPhase`, `attemptCount`, `maxAttempts`, `standardAnswer?`, `fullSolution?` |
| 对话推进与尝试记录 | `kidpilot_advance_tutor_step` | `tutor_turns[]`: `{ questionKey, outcome, studentReplySummary, phaseAfter, ts }` |
| 学习小结统计 | `kidpilot_get_session_summary` | 由 `homework_questions` 与 `tutor_turns` 实时聚合 |

## 5. 异常与边界状态

- **OCR 完全失败或超时**：留在页面一，保留原图预览并展示稳定错误码说明（如 `OCR_TIMEOUT`），支持一键重试。
- **题目无法匹配内置题库**：正常进入批改流程，标为 `gradingSource: "llm_inferred"`，不强行伪造规范知识点 ID（`topicIds` 允许为空数组）。
- **规范 ID 非法**：工具层抛出 `KIDPILOT_INVALID_CANONICAL_ID`，提示修正为 `@<author>/<project>:<raw_id>` 后重试写入。
- **中途关闭/刷新**：因为每次建会话、判题和推进辅导都已落盘到本地 JSON，重新打开可从当前 `tutorPhase` 无缝恢复。

## 6. 实现优先级（MVP 拆分）

1. **阶段 1（核心契约与存储）**：在 `apps/dsh-plugin/src/` 实现类型定义、规范 ID 校验、双层状态机、`JsonHomeworkStore`。
2. **阶段 2（领域工具注册）**：注册 5 个 `kidpilot_*` 工具并统一 `HarnessError` 错误码；编写 Vitest 单测与 `tests/index.test.ts` 集成测试。
3. **阶段 3（界面与交互联调）**：按第 3 节的 4 个页面原型接入 dsh 展示与交互，端到端跑通 Mock OCR + 真实 Curriculum MCP 闭环。
