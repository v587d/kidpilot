# PRD：AI 举一反三（变式生成与练习）接入 Agent 运行时

- **状态**：已评审 / 已实现（M0–M3 完成；含评审追加需求「变式题加入试卷排版」，见 §14）
- **日期**：2026-12-25
- **所属规划**：[AI 功能下一步规划](ai-feature-roadmap.md)（第 2 个迁入 AI 工作区运行时的功能）
- **交互原型**：[prototype/ai-variant.html](prototype/ai-variant.html)
- **必须遵守的基线**：[ADR 0004 产品与 Agent 交互基线](../dev/0004-ai-product-decisions.md)、[ADR 0003 运行时](../dev/0003-ai-workspace-runtime.md)
- **Feature ID**：`variant`；工作区标题 `KP · 举一反三`；功能标签 `举一反三`

---

## 1. 背景与问题

「举一反三」是 KidPilot 学习闭环里「独立再做」的一环：从一道错题出发，生成同知识点、不同数字/情境的变式题，学生做完后判定对错，结果写回练习时间线并更新掌握度与复习计划。

当前实现（v0.6.0）的断点：

| 环节 | 现状 | 问题 |
| --- | --- | --- |
| 生成变式题 | 错题详情/复习卡片点「举一反三」→ 居中弹窗 `VariantModal` → 点「在对话中生成变式题」由浏览器拼 prompt 调 `openConversation` 跳到 DSH 对话 | 离开 KidPilot；生成过程不可见；模型回复要手动复制回弹窗文本框；无运行记录、无审计 |
| 难度选择 | 弹窗内 1–5 星下拉，默认固定 3 星 | 与错题本身难度无关；选择与生成动作挤在同一个旧式弹窗里 |
| 判定 | 弹窗内调同步 `POST /grade-answer`（已走 KP 有效模型），或家长人工判定 | 可用，保留 |
| 保存 | `POST /mistakes/:id/practices`（`source: variant`）写回 `cachedVariant`、掌握度、复习轮次 | 可用，保留 |
| 交互形态 | 居中 Modal，与 ADR 0004「右侧滑出抽屉、收起后台继续、统一 Agent 入口」不一致 | 关闭弹窗即丢过程；生成中无法收起后台 |

同时，现有 AI 运行时（ADR 0003）只服务过有文件交付的 `exam-typeset`：完成页只认「交付产物」，抽屉与完成提醒文案写死试卷，运行时没有「校验通过后写回业务数据」的钩子。这些是任何非文件类 AI 功能都会遇到的缺口，本功能一并补齐。

## 2. 目标与非目标

### 2.1 目标

1. 在错题详情页/复习队列点「举一反三」后，**生成变式题全程留在 KidPilot**：选难度 → 发起 AI 运行 → 右侧 Agent 抽屉实时显示关键节点 → 完成后展示变式题结果卡（答案默认折叠）→ 一键「开始做这道题」。
2. 生成结果**自动写回**这道错题的 `cachedVariant`（题干、答案、解析、难度、知识点、出题思路、来源 runId），并追加到 `variants[]` 列表（最新在前，旧变式保留）；刷新或重开页面后仍可继续练习。
3. 练习作答、AI 判定/家长判定、保存写回仍在 KP 内完成，交互改为**右侧练习抽屉**，不再使用居中弹窗。
4. 补齐运行时的通用化：按功能取文案、结构化结果完成态（无交付文件）、`applyResult` 写回钩子、Hub 请求摘要；第三、第四个功能接入时不需要再改通用抽屉。
5. 保持零安装、不修改 DSH 核心/agent loop/`cordis.patch.yml`；模型跟随 KP 有效模型。
6. **变式题可加入试卷排版**（评审追加，详见 §14）：错题本选择模式下，已有变式题的错题可单独勾选「加入变式题」；`exam-typeset` 接受 `variantMistakeIds` 并把变式题排进同一份试卷（题号接在原错题之后）；试卷条目与回填能区分变式题并正确记入练习时间线。

### 2.2 非目标（本期不做）

- **不做多轮变式**（一次生成 1 道；不基于学生作答再追问）。生成多道/整卷变式留待后续。
- **判定不迁入运行时**：判定仍是交互内同步调用 `POST /grade-answer`，不产生 Run、不进 Hub（见 §6.6 决策说明）。
- **不做图片类变式**（不生成配图、不要求 `kidpilot_view_image`）；题干用文本 + LaTeX。
- **不迁移**启发辅导、知识点判断、重新生成解答、掌握度评估（各自按路线图推进）。
- **不改**试卷排版（`exam-typeset`）既有的错题排版行为与文案：仅新增变式题输入与展示（§14），原有纯错题排版的契约、提示与测试保持不变。
- **不做** JSON 备份包含 AI 数据、PNG 正式交付物元数据。

## 3. 用户故事与入口

| 角色 | 故事 |
| --- | --- |
| 学生 | 我在错题详情页点「举一反三」，选好难度后不用离开 KidPilot，等一会儿就能看到一道新题；我可以收起面板让它在后台继续，完成后直接开始做。 |
| 学生 | 我做完变式题后输入答案，点「AI 判定」马上知道对不对、哪里有问题；保存后这道题的掌握度和复习计划会更新。 |
| 家长 | 我可以在顶栏 Agent 图标里看到「出题」的运行记录；AI 不可用时，我可以自己输入变式题，并手动判定对错。 |

**入口**（两处，共用同一个 `VariantDrawer`）：

1. 错题详情页操作栏「举一反三」（主操作之一，现有入口位置不变，替换为打开抽屉）。
2. 今日复习队列卡片「举一反三」按钮（现有入口位置不变）。

入口行为：

- 若该错题已有 `cachedVariant`：打开右侧练习抽屉，直接展示上次生成的变式题与作答区，顶部提供「换一道」。
- 若没有：打开右侧练习抽屉的「出题设置」态（难度选择 + 让 AI 出题 + 自己输入）。
- 不再调用 `openConversation`；旧 `VariantModal` 及 `readVariantDraft/writeVariantDraft` 的本地草稿逻辑在练习抽屉内保留（草稿仍只存浏览器本地，不把未提交作答写回服务端）。

## 4. 端到端流程

```mermaid
flowchart TD
    A["错题详情 / 复习卡片：点「举一反三」"] --> B{"已有 cachedVariant？"}
    B -- 有 --> P["右侧练习抽屉：展示变式题 + 作答区"]
    B -- 无 --> S["右侧练习抽屉：出题设置（难度 1–5 星，默认原题难度）"]
    S -- "让 AI 出题" --> R["POST /ai/variant/runs → 打开 Agent 运行详情抽屉"]
    S -- "自己输入变式题" --> P
    P -- "换一道" --> S
    R --> L["进行中：关键节点实时更新，可收起后台继续"]
    L -->|成功且校验通过 + 写回 cachedVariant| D["完成：变式题已生成（结果卡，答案默认折叠）"]
    L -->|失败 / 取消| F["失败态：原因 + 重新发起"]
    D -- "开始做这道题" --> P
    P --> J["输入答案 → AI 判定（同步 /grade-answer）或家长判定"]
    J --> V["显示判定结果与理由"]
    V -- "保存这次练习" --> W["POST /mistakes/:id/practices（source: variant）→ 写回掌握度 / 复习计划 / 时间线"]
    W --> X["关闭抽屉，详情页刷新：时间线新增一条、掌握度卡片更新"]
    D -- "重新生成" --> R
```

## 5. 交互规格

所有抽屉沿用 ADR 0004 的右侧滑出形态：宽 `min(540px, 100vw)`、高 100%、`DrawerPortal` 挂 `body`、Esc/点遮罩收起、遮罩与面板沿用外部主题兼容守卫。**不新增居中 Modal**。

### 5.1 入口与出题设置（练习抽屉 `VariantDrawer` · setup 态）

- 抽屉 `id="kp-variant-drawer"`，`role="dialog"`，标题「举一反三」，副标题 `{shortId} · 换个数、换个情境，看看是不是真的会了`。
- 顶部展示原题摘要卡（1–2 行截断 + 「查看原题」链接到错题详情）。
- 出题设置区：
  - 「变式难度」：1–5 星选择（复用现有星级控件样式，`aria-label="变式题难度"`），**默认值 = 原题 `difficulty`**（夹在 1–5）；下方一行说明「与原题同一知识点，难度越接近越稳」。
  - 主按钮：「让 AI 出题」（`kp-btn-primary`，带 sparkles 图标）。点击后调用 `POST /ai/variant/runs { mistakeId, difficulty }`；成功则收起练习抽屉并打开 `AiRunDrawer` 跟踪该 run；失败（如 `KIDPILOT_AI_UNAVAILABLE`）在抽屉内显示可操作错误，并保留「自己输入变式题」。
  - 次按钮：「自己输入变式题」→ 切到练习抽屉的作答态（题干为空、可编辑）。
- 若已有 `cachedVariant`，不展示设置区，直接进入作答态；「换一道」展开设置区（难度默认取 `cachedVariant.difficulty`，缺省用原题难度）。

### 5.2 Agent 运行抽屉（复用 `AiRunDrawer`，新增结构化结果模式）

通用化后，抽屉按 feature 元数据取文案与结果区（见 §7.2）。`variant` 的映射：

| 位置 | 现有（试卷） | `variant` |
| --- | --- | --- |
| 进行中徽标 | 正在排版 | **正在出题** |
| 进行中待生成提示 | 学生卷、含答案卷与核对说明生成后会出现在这里… | **变式题生成后会出现在这里；可随时收起，任务在后台继续。** |
| 完成 hero 标题 | 试卷已排版完成 | **变式题已生成** |
| 完成 hero 正文 | `result.summary` | `result.summary`（缺省兜底：`变式题已生成并通过校验，可以开始练习了。`） |
| 完成副标题 | 任务已完成 · 可直接下载交付文件，也可展开查看运行过程 | **任务已完成 · 可开始做这道题，也可展开查看运行过程** |
| 结果区 | 「交付产物」+ 文件卡片 | **「生成的变式题」+ 变式题结果卡（见 §5.3），不显示文件徽标与「交付产物」** |
| 失败/取消提示 | 已经写入工作区的文件会保留；你可以重新发起一次排版。 | **变式题没有保存成功；你可以重新发起一次出题。**（取消时为「已取消本次出题，可以重新发起。」） |
| 底部完成提示 | `${docs.length} 份交付文件已保存在工作区，可随时下载` | **变式题已保存在这道错题上，可随时开始练习** |
| 后台完成提醒标题 | `排版完成，${fileCount} 份文件可下载` | **变式题已生成** |
| 后台完成提醒详情 | Word 试卷与核对说明已保存到工作区… | **点击开始练习；变式题已保存在这道错题上** |
| Hub 功能标签 | AI 试卷排版（`exam` 图标） | **举一反三**（`agent` 图标） |
| Hub「你」行 | `把 N 道错题排成 A4 试卷` | `input.prompt`：**给「{题干摘要 ≤ 18 字}」出 1 道 {N} 星变式题** |
| Hub「Agent」行 | 失败/取消/`result.summary`/最新节点 | 同通用逻辑；成功时为 `result.summary`；交付文件数为 0 时按现有规则不显示数字 |

进行中其余部分（`kp-ai-live-hero` 蓝色渐变、模型 chip、百分比、当前节点、进度条、`关键节点` 三列清单、`进展记录` 时间线）与试卷完全一致，不新增第二种进度 UI。收起/展开、停止本次运行、完成按钮、长轮询与顶栏 Agent 图标 loading 环行为不变。

### 5.3 完成态：变式题结果卡（`VariantResultCard`）

紧随 `kp-ai-done-hero` 之后，标题「生成的变式题」：

1. **元信息行**：难度星标（`★★★☆☆`，`aria-label="3 星难度"`）、知识点胶囊（来自 `result.variant.knowledgePoints`，课标知识点带 `kp-tag-canonical` + 图标与规范 ID 悬停提示，自定义知识点用紫色 `kp-tag-custom` 区分）、来源「AI 生成」徽标。
2. **题干**：`RichText` 渲染（支持 `$...$` / `$$...$$` LaTeX 与 Markdown），字号 15px、行高 1.7。
3. **答案与解析（默认折叠）**：按钮 `查看答案与解析`（`aria-expanded="false"`，带锁图标）→ 展开显示「参考答案」`answer` 与「分步解析」`solution`。**默认不展开，避免学生没做就先看答案**；折叠状态不写入 DOM 隐藏文本（仅展开时渲染）。
4. **出题思路**（`rationale` 存在时）：浅灰底一行小字，如「换了分母与常数项，仍考查去分母时每一项都乘最小公倍数」。
5. **主操作行**：
   - 主按钮：`开始做这道题`（`kp-btn-primary`）→ 关闭运行抽屉，打开 `VariantDrawer` 作答态并预填本题干、参考答案、解析、难度、知识点。
   - 次按钮：`重新生成` → 以相同难度再次调用 `POST /ai/variant/runs`（创建新 run，完成后覆盖 `cachedVariant`；旧 run 仍保留在 Hub 与工作区）。
6. 之后是「查看运行过程」折叠区（节点清单 + 进展记录 + 审计会话 ID），行为与现有成功态一致。
7. 不渲染「交付产物」区块、不显示「N 个文件已校验」、不出现「下载」字样。

### 5.4 练习抽屉（`VariantDrawer` · 作答态）

- 头部：返回按钮（若有 `cachedVariant` 且来自运行抽屉，左上角显示「返回 Agent」回到运行详情；从详情页直接进入则显示「举一反三」标题）、标题「做这道变式题」、副标题 `来源：{shortId} · 第 N 次练习`（N = 该错题已有练习数 + 1）。
- 题干卡：只读展示变式题干（`RichText`）；有 `knowledgePoints` 时显示胶囊。
- 作答区：
  - 「我的答案」`textarea`（必填，`aria-label="我的答案"`，placeholder「写下你的答案或关键步骤…」）。
  - 「参考答案（选填，只交给 AI 作辅助参考）」`input`：已有 `cachedVariant.answer` 时预填；手动输入模式下为空可填。
  - 手动模式额外提供可折叠的「编辑题目 / 参考答案 / 解析」区域（保留现有手动输入能力；AI 生成模式下题干只读，避免误改）。
- 判定按钮行：
  - 主按钮 `AI 判定`（提交中显示「AI 判定中…」，禁用重复点击）。
  - 家长兜底：一行小字「AI 不可用时，可由家长人工判定：」+ 三个小按钮 `做对` / `部分正确` / `做错`（`部分正确` 按做错记录，与现状一致）。
- 判定结果条（判定后出现）：
  - 做对：绿色条「AI 判定：答案正确」/ 做错：粉红条「AI 判定：答案有误」/ 部分正确：琥珀条「AI 判定：部分正确，按做错记录」；附判定理由（`reason`）与来源徽章（`AI 判定` 蓝 / `家长判定` 琥珀）。
  - 家长判定不展示理由行，只显示徽章与「由家长人工判定，请留意复核」。
- 底部操作栏：
  - 未判定：主按钮禁用态 `保存这次练习`（提示先完成判定）。
  - 已判定：主按钮 `保存这次练习`（提交中「保存中…」）。
  - 次按钮 `取消` / 已保存后 `完成`。
- 保存成功：`POST /mistakes/:id/practices`（`source: 'variant'`，`result`，`variantStem`，`variantAnswer`，`variantSolution`，`gradingSource`：AI 判定为 `llm_inferred`、家长判定为 `null`，`note` 区分「举一反三变式练习（AI 判定）/（家长判定）」）→ 清除本地草稿 → toast「变式练习已保存，掌握度与复习计划已更新。」→ 关闭抽屉 → 刷新详情页（掌握度卡片、复习状态、练习时间线、错题列表/复习队列）。
- 若判定正确后掌握度跨过阈值，按现有规则由 `recordPractice` 推导为 `已掌握`；不在前端另算。
- 草稿：沿用 `localStorage` 的 `variantDraft:<mistakeId>`（`{ difficulty, variantStem, variantAnswer, variantSolution, myAnswer? }`）；提交成功清除；`cachedVariant` 变化时以服务端为准覆盖草稿中的题干与答案（仅保留未提交的 `myAnswer`）。

### 5.5 Hub、后台与提醒

- Hub 记录（`GET /ai/runs?limit=50` 自动包含）：功能标签「举一反三」；「你」行取 `input.prompt`；「Agent」行成功取 `result.summary`；交付文件数 0 不显示；点击进入运行详情，左上角「Agent」返回 Hub。
- 生成中收起抽屉或从 Hub 离开：任务后台继续，顶栏 Agent 图标显示 loading 环/圆点；完成后若未在看详情且 Hub 未打开，弹出完成提醒（`kp-ai-notice`）：标题「变式题已生成」，详情「点击开始练习；变式题已保存在这道错题上」，8 秒自动消失，可手动关闭；已查看过结果后收起不重复提醒（沿用现有 `runId:status` 已看标记）。
- 页面整页刷新：若存在进行中的 `variant` run，按现有逻辑恢复为「已收起的后台任务」，不自动弹抽屉；完成后 `cachedVariant` 已在服务端写入，刷新详情页即可看到「继续练习」。

### 5.6 视觉与无障碍

- 沿用现有设计令牌（浅灰白底、白色卡片、主色 `#3b5bdb`、圆角 12–14px）与 `kp-*` 组件类；不引入新的图标库或外部字体。
- 抽屉 `role="dialog"` + `aria-label`；收起时 `aria-hidden="true"` 且无 `aria-modal`；结果卡答案折叠按钮 `aria-expanded`；判定结果条 `role="status"`；所有图标按钮有 `aria-label` 或可见文字；窄屏（≤560px）抽屉全宽直角。
- 文案短、直接、动词开头；不出现「关闭」作为运行中的退出方式；不出现英文枚举值。

## 6. 功能定义（`AiFeatureDefinition`）

### 6.1 元信息

| 字段 | 值 |
| --- | --- |
| `id` | `variant`（加入 `AI_FEATURE_IDS`） |
| `title` | `举一反三` |
| `workspaceTitle` | `KP · 举一反三` |
| `skillName` | `variant-designer`（内置 Skill，注册方式同 `exam-paper-typesetter`，内存注册、不复制到 `~/.dsh`） |
| 结果模式 | `structured`（无交付文件） |
| `promptVersion` | `variant/2026-12-25.1` |

### 6.2 输入

`POST /ai/variant/runs` 请求体只允许 `mistakeId`、`difficulty` 两个字段：

```json
{ "mistakeId": "mist_xxx", "difficulty": 3 }
```

- `mistakeId`：非空字符串，必须存在于 store（否则 `KIDPILOT_MISTAKE_NOT_FOUND`）。
- `difficulty`：整数 1–5（缺省时取原题 `difficulty`，夹在 1–5；非整数或越界 → `KIDPILOT_INVALID_INPUT`）。
- 持久化到 run 的 `input`（非敏感）：

```json
{
  "mistakeId": "mist_xxx",
  "shortId": "jiyU4B",
  "difficulty": 3,
  "prompt": "给「解一元一次方程去分母」出 1 道 3 星变式题"
}
```

`prompt` 由 `prepare` 生成，题干摘要取 `stem` 去掉 Markdown/LaTeX 标记后的前 18 个字符，用于 Hub「你」行。

### 6.3 上下文（`context.json`）与任务提示（`task.md`）

`context.json` 包含：

- `mistake`：`id / shortId / stem / answer / solution / wrongAnswer / mistakeTypes / subject / gradeTerm / difficulty / paperTier / topicTags / canonicalTopicIds / prerequisiteIds`。
- `requestedDifficulty`：本次请求难度。
- `recentPractices`：最近 5 条练习记录（`result / source / ts / note`），用于避免出到学生刚做过的同款，并让难度贴合当前掌握情况。
- `constraints`：面向模型的交付约定摘要（结果文件路径、schema、必须写 `result.json`）。

`task.md` / 系统提示包含：

1. 角色与目标：为这道错题生成 **1 道**同知识点的变式题，不改变考查的核心知识点，只更换数字、条件顺序或生活情境；难度匹配 `requestedDifficulty`（1–5 星）。
2. 质量要求：题干自洽、条件充分、答案唯一；不使用超纲方法（上海五四制，按 `gradeTerm` 控制）；不照抄原题；题干里不出现答案或提示；低年级题干尽量短。
3. 输出格式：题干/答案/解析可用 Markdown 与 `$...$` LaTeX（与 KidPilot `RichText` 渲染一致）；解析分步骤写清关键检查点。
4. 交付契约：把结果写到 `<runDir>/result.json`（完整 schema 见 §6.4）；不需要写任何其他文件、不需要生成图片；完成后可调用一次 `kidpilot_report_progress` 报告「变式题已生成」里程碑。
5. 可用工具说明：`kidpilot_read_file` / `kidpilot_write_file`（仅运行目录）/ `kidpilot_report_progress`。不提供 `kidpilot_build_exam` 与 `kidpilot_view_image`。

### 6.4 结果契约（`result.json`）

```json
{
  "summary": "已为「一元一次方程去分母」生成 1 道 3 星变式题",
  "variant": {
    "stem": "解方程：$\\frac{x+1}{2} - \\frac{x-2}{3} = 2$",
    "answer": "x = 5",
    "solution": "方程两边同乘 6：3(x+1) - 2(x-2) = 12；去括号得 3x + 3 - 2x + 4 = 12；合并得 x + 7 = 12；所以 x = 5。",
    "difficulty": 3,
    "knowledgePoints": [
      { "canonicalId": "@xiaoyang111222/cn-math-taxonomy:eq-elimination", "name": "一元一次方程去分母" }
    ],
    "rationale": "换了分母与常数项，仍考查去分母时每一项都乘最小公倍数。"
  },
  "checks": {
    "sameKnowledgePoint": true,
    "answerVerified": true,
    "notCopied": true,
    "withinGradeScope": true
  }
}
```

校验规则（服务端 `validateResult`，失败时把错误消息发回同一会话修正一次；仍失败则 run `failed` + `KIDPILOT_AI_RESULT_INVALID`）：

- 顶层只允许 `summary`、`variant`、`checks`；拒绝未知字段、`..` 路径、任何 `artifacts` 声明（本功能不产生文件产物，运行目录 `artifacts/` 为空）。
- `summary`：非空字符串，≤ 120 字。
- `variant`：对象，只允许 `stem`、`answer`、`solution`、`difficulty`、`knowledgePoints`、`rationale`。
  - `stem`：字符串，去空白后 4–2000 字符；必须非空；不得包含 `result.json` 或文件路径类内容。
  - `answer`：字符串，1–2000 字符。
  - `solution`：字符串，1–4000 字符（必填，保证有可讲解的分步解析）。
  - `difficulty`：整数 1–5，**且等于请求难度**（`requestedDifficulty`）；不等则校验失败，让 AI 修正。
  - `knowledgePoints`：1–6 项知识点对象数组，每项只允许 `name`（必填，1–40 字）和 `canonicalId`（可选，课标规范 ID，格式 `@<author>/<project>:<raw_id>`），按 `canonicalId`（无 ID 时按名称）去重、非空。旧版纯字符串条目仍被接受，视为自定义知识点。
    - 课标知识点：必须带 `canonicalId`，且该 ID 必须来自本次运行 `kidpilot_search_curriculum` 返回的候选清单（`work/curriculum-topics.json`）或 `context.json` 中原错题已有的 `canonicalTopicIds`；校验不通过则发回 AI 修正。
    - 自定义知识点：课标中检索不到合适匹配（或课程 MCP 不可用）时只写 `{ name }`、省略 `canonicalId`；UI 用「自定义」样式与课标知识点区分展示。
  - `rationale`：可选字符串，≤ 300 字符。
- `checks`：可选对象，只允许布尔值字段（`sameKnowledgePoint`、`answerVerified`、`notCopied`、`withinGradeScope`）；为 `false` 不直接判失败，但记录到 `result.checks` 供审计；`answerVerified` 为 `false` 时校验失败并要求修正（答案必须自验通过）。
- 结果通过校验后，运行时的 `applyResult` 钩子写回（见 §7.1）；写回失败则 run `failed`，错误码 `KIDPILOT_AI_COMMIT_FAILED`，不覆盖旧 `cachedVariant`。

**课标知识点检索（`kidpilot_search_curriculum`）**：`variant` 运行通过 `AgentToolScope` 额外注册只读作用域工具 `kidpilot_search_curriculum`（`exam-typeset` 不注册），内部调用课程 MCP `mcp__kidpilot__search_topics`（`response_format: 'json'`），支持 `query`、`subject`（自动把「数学/语文/英语/生物」等映射为 `math/chinese/english/biology`）、`grade`（自动把「七年级上学期/初一」等映射为年级数字）、`limit`（1–20，默认 8）、`offset`。工具返回紧凑 JSON（`available`、`items[{id,name,subject,grade,semester,domain,chapter,type,description}]`、`total`、`offset`、`next_offset`），并把候选 `{id, name, subject, grade}` 追加写入 `work/curriculum-topics.json` 供结果校验核对；MCP 未挂载或调用失败时返回 `{ available: false, items: [], reason, hint }` 而不抛错，提示 AI 改用自定义知识点。提示词、Skill、运行结果契约（`variant/2026-12-25.2`）要求先检索、优先返回课标知识点、找不到时才写自定义知识点。

### 6.5 关键节点（`stages` 与 `yields`）

固定阶段（清单展示顺序）：

| key | label | 来源 |
| --- | --- | --- |
| `prepare` | 准备题目 | 创建时初始 yield：「已整理原题与错因」 |
| `analyze` | 分析知识点与难度 | 运行时进入阶段时自动 yield |
| `compose` | 设计变式题 | 运行时进入阶段时自动 yield |
| `verify` | 核对答案与难度 | 运行时进入阶段时自动 yield |
| `deliver` | 生成变式题 | 校验与写回成功后 yield：「变式题已生成」 |

- 运行时阶段切换 + `kidpilot_report_progress` 里程碑 + 工具动作（`describeToolActivity`：`kidpilot_write_file` 写 `result.json` → 「提交变式题结果」；其他工具返回 `null`，不刷屏）。
- 不把 token 流或每次读文件都作为节点；一个 run 的 yield 数量控制在 5–10 条。

### 6.6 判定（保留同步调用）

- `POST /grade-answer` 保持现状：输入 `{ stem, studentAnswer, referenceAnswer? }`，输出 `{ verdict: 'correct' | 'partial' | 'wrong', reason, provider, model }`，走 KP 有效模型（`oneShotModelOptions`）。
- 判定是交互内短调用（目标 ≤ 15 秒），不创建 Run、不进 Hub、不写工作区；判定结果与理由在练习抽屉内即时展示。
- 理由：生成需要过程可见、可收起、可审计并写回 `cachedVariant`，适合 Run；判定是阻塞式微交互，塞进 Run 会让用户为一次「对/错」等两次抽屉。若未来需要判定审计，再单独把判定迁入运行时并更新 ADR 0003 §5。
- 判定不可用（`KIDPILOT_LLM_UNAVAILABLE` / `KIDPILOT_LLM_FAILED`）：抽屉内显示错误，并保留家长人工判定；不阻塞保存。

### 6.7 Skill：`variant-designer`

- 位置：`apps/dsh-plugin/skills/variant-designer/SKILL.md`，与 `exam-paper-typesetter` 同级；通过 `src/exam-skill.ts` 同类机制在内存注册（新增 `variantSkill.ts` 或把注册器泛化），由配置 `variantSkillEnabled`（默认 `true`）控制；不复制到 `~/.dsh`。
- 内容：出题原则（同知识点、换数字/情境、答案唯一、难度 1–5 星口径）、上海五四制年级范围提示、常见错误设计（让变式仍落在原错因上，例如仍考「去分母漏乘」）、`result.json` 字段说明与自检清单（答案回代验算、不照抄、不超纲）。
- 教学判断留给 AI 与 Skill；代码只做输入校验、契约校验、写回与展示。

## 7. 运行时与基线通用化（本功能的前置改造）

### 7.1 结果写回钩子 `applyResult`

在 `AiFeatureDefinition` 增加可选方法：

```ts
/**
 * Persist a validated result into KidPilot domain data.
 * Called once after `validateResult` succeeds, before the run is marked succeeded.
 * Must be idempotent for the same `runId`.
 */
applyResult?(ctx: {
  runId: string
  input: Record<string, unknown>
  result: { summary: string; artifacts: ...; checks: ...; [key: string]: unknown }
  deps: AiPrepareDeps
}): void | { warning?: string }
```

- 运行时在 `validateResult` 成功、状态置为 `succeeded` 之前调用；抛错则 run 置 `failed`，`error.code = KIDPILOT_AI_COMMIT_FAILED`，不写入 `result` 到 run（或保留但标记失败），不覆盖旧数据。
- 幂等：`variant` 的写回按 `runId` 判断，`cachedVariant.runId === runId` 时跳过；同一 run 的修复/重试不会重复写。
- `variant` 写回内容：`store.updateMistake(mistakeId, { cachedVariant: variant, variants: [variant, ...existing], updatedAt })`；`variants` 为该错题关联的全部变式（最新在前），`cachedVariant` 镜像最新一条；同一 `runId` 已存在时跳过（幂等）。旧数据没有 `variants` 时以 `[cachedVariant]` 作为初始列表。
- 保存变式练习（`POST /mistakes/:id/practices`，`source: 'variant'`）：若题干与已有变式一致，保留原有元数据（不覆盖 `cachedVariant` 的难度/知识点/runId）；若是手动输入的新变式，则追加到 `variants` 并更新 `cachedVariant`。
- `CachedVariant` 向后兼容扩展（`src/types.ts`，store 校验同步放宽）：

```ts
export interface VariantKnowledgePoint {
  name: string
  canonicalId?: string // 课标规范 ID；省略表示自定义知识点
}
export type VariantKnowledgePointEntry = VariantKnowledgePoint | string // 旧数据字符串视为自定义知识点

export interface CachedVariant {
  stem: string
  answer: string
  solution?: string
  difficulty?: DifficultyLevel
  knowledgePoints?: VariantKnowledgePointEntry[]
  rationale?: string
  runId?: string
  createdAt?: string
}
```

- 错题在运行期间被删除：`applyResult` 抛 `KIDPILOT_MISTAKE_NOT_FOUND` → run `failed`（`KIDPILOT_AI_COMMIT_FAILED`），抽屉提示「原错题可能已被删除，变式题没有保存成功」。
- 重复生成：新 run 成功后追加到 `variants` 并成为最新 `cachedVariant`（旧变式保留在列表与各自 run 目录中，可回看）；同一时间同一错题不限制并发（由全局并发上限约束）。

### 7.2 客户端按 feature 取文案与结果模式

- 在 `client/index.cjs` 增加 `AI_FEATURE_UI` 映射（key 为 feature id），字段：

```js
{
  icon: 'agent',                    // 试卷为 'exam'
  runningVerb: '正在出题',
  doneTitle: '变式题已生成',
  doneFallback: '变式题已生成并通过校验，可以开始练习了。',
  doneSub: '任务已完成 · 可开始做这道题，也可展开查看运行过程',
  pendingNote: '变式题生成后会出现在这里；可随时收起，任务在后台继续。',
  failedHint: '变式题没有保存成功；你可以重新发起一次出题。',
  cancelledHint: '已取消本次出题，可以重新发起。',
  footerDone: '变式题已保存在这道错题上，可随时开始练习',
  noticeTitle: '变式题已生成',
  noticeDetail: '点击开始练习；变式题已保存在这道错题上',
  resultMode: 'structured',         // 'artifacts' | 'structured'
  resultTitle: '生成的变式题',
  doneFallbackSub: '任务已完成 · 可查看结果，也可展开查看运行过程',
}
```

- `AiRunDrawer`、`AgentTopbarEntry` 完成提醒、Hub 功能标签全部改为 `AI_FEATURE_UI[run.feature] || DEFAULT_AI_FEATURE_UI`；**兜底文案必须通用**（`正在处理` / `任务已完成` / `结果已保存在工作区，点击查看详情`），保证第三个功能未登记时也不会出现试卷文案。
- `resultMode === 'structured'`：不渲染「交付产物」区块与文件徽标，改渲染 `<FeatureResult run={run} />`；`variant` 返回 `VariantResultCard`；未登记的 structured 功能兜底展示 `result.summary` 与「查看结果详情」折叠 JSON（只读、截断），不显示下载。
- `deliverableArtifacts` 语义不变（`kind !== 'png'`）；`variant` 的 run `artifacts` 为空，文件数显示规则不变（为 0 不显示）。
- 试卷 `exam-typeset` 的所有现有文案保持不变（由 `AI_FEATURE_UI['exam-typeset']` 提供，逐字对齐现有测试断言）。

### 7.3 其它客户端改动

- 入口 `openVariant(item)` 从「打开 Modal」改为「打开 `VariantDrawer`」；`VariantModal` 与旧「在对话中生成变式题」按钮、`askAiVariant` 的 `openConversation` 调用移除。
- 错题本选择模式新增变式题勾选（`variantSelected`，见 §14.4），`startAiTypeset` 在选中变式题时追加 `variantMistakeIds`；选择计数为 `selected.length + chosenVariantIds.length`。
- `startAiVariant(item, difficulty)`：`POST /ai/variant/runs` → `workbenchStore.openAiTask(run)`（打开运行抽屉）；与 `startAiTypeset` 相同的 `aiStarting` 防重复与 toast 习惯。
- 详情页在 `cachedVariant` 存在时，按钮文案可保持「举一反三」，不新增第二按钮。
- 练习抽屉的「开始做这道题」由 `AiRunDrawer` 通过 `ctx.openVariant({ ...item, cachedVariant: run.result.variant })` 打开；运行结果里的 `variant` 直接作为本地预填，同时服务端 `cachedVariant` 已写入。
- 顶栏 Agent 图标、Hub、`aiTask/aiHubOpen` 状态不改结构；仅文案取 feature 元数据。

## 8. 接口清单

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `POST` | `/kidpilot/api/ai/variant/runs` | 创建生成 run；body `{ mistakeId, difficulty }`；201 `{ run }`；错误 `KIDPILOT_INVALID_INPUT / KIDPILOT_MISTAKE_NOT_FOUND / KIDPILOT_AI_UNAVAILABLE / KIDPILOT_AI_BUSY` |
| `GET` | `/kidpilot/api/ai/runs?limit=50` | 复用；`variant` 记录自动出现（`feature: 'variant'`，`featureTitle: '举一反三'`） |
| `GET` | `/kidpilot/api/ai/runs/:id`、`/events`、`/cancel` | 复用，无改动 |
| `POST` | `/kidpilot/api/grade-answer` | 复用（同步 AI 判定），无改动 |
| `POST` | `/kidpilot/api/mistakes/:id/practices` | 复用（保存变式练习），`variantSolution` 字段确认已支持（现有实现已传） |
| `GET` | `/kidpilot/api/mistakes/:id` | 复用；返回扩展后的 `cachedVariant` |
| `GET/PUT` | `/kidpilot/api/ai/model` | 复用 |
| `POST` | `/kidpilot/api/ai/exam-typeset/runs` | 扩展：body 新增可选 `variantMistakeIds`（变式题追加在原错题之后，见 §14） |
| `POST` | `/kidpilot/api/exams` | 扩展：body 新增可选 `variantMistakeIds`；`items[]` 可带 `kind: 'variant'` 与 `sourceRunId` |
| `PATCH` | `/kidpilot/api/exams/:id` | 扩展：`results[]` 支持可选 `order`（按试卷条目索引回填，见 §14.3） |
| `PATCH` | `/kidpilot/api/mistakes/:id` | 复用；`cachedVariant` 校验扩展（见 §7.1） |

## 9. 错误与边界

| 场景 | 处理 |
| --- | --- |
| DSH 无可用模型 / `agents` 服务缺失 | `POST /ai/variant/runs` 返回 `KIDPILOT_AI_UNAVAILABLE`；练习抽屉内显示 `humanError` 文案，保留「自己输入变式题」与家长判定 |
| 并发已满（默认 2） | `KIDPILOT_AI_BUSY`；toast/内联提示「同时运行的 AI 任务已达上限，请等待其中一个完成后再试」 |
| 模型输出不合契约 | 运行时把校验错误发回同一会话修正一次；仍失败 → `failed` + `KIDPILOT_AI_RESULT_INVALID`；旧 `cachedVariant` 不被覆盖 |
| 模型输出难度与请求不一致 | 视为校验失败，触发修正；修正后仍不一致则失败 |
| 生成超时（默认 15 分钟） | `KIDPILOT_AI_TIMEOUT`，run 失败，可重新发起；已写文件保留在运行目录 |
| 用户取消 / 收起 | 取消 → `cancelled`，不写回；收起 → 后台继续，完成时按提醒规则弹 `kp-ai-notice` |
| 生成过程中错题被删除 | 写回失败 → run `failed`（`KIDPILOT_AI_COMMIT_FAILED`），抽屉提示原错题可能已删除 |
| 重复生成 | 允许；新 run 成功覆盖 `cachedVariant`，旧 run 记录保留；同一时间同一错题不限制并发（由全局并发上限约束） |
| 原题没有 `answer` / `solution` | 仍可生成：prompt 标注缺失，要求 AI 自行推导并回代验算；`result` 必须含 `answer` 与 `solution` |
| 题目含原图 | 变式只基于文本；`context` 不提供图片路径，不调用看图工具；题干中的 `[图]` 占位不复制进变式题（prompt 要求变式为纯文本可读题） |
| 判定返回 `partial` | 按 `wrong` 记录（沿用现状），提示条显示「部分正确，按做错记录」 |
| 判定接口失败 | 内联错误 + 家长人工判定兜底；已输入内容不丢 |
| 刷新/重开页面 | 运行中：顶栏恢复后台任务；已完成：`cachedVariant` 已落库，重新打开练习抽屉可继续 |
| 草稿与服务端不一致 | 以服务端 `cachedVariant` 为准覆盖题干/答案/解析，仅保留未提交的 `myAnswer` |
| 极长题干/答案 | 输入与结果都有长度上限（§6.4）；超限提示精简题目或重试 |

## 10. 验收标准

1. 错题详情页与复习队列点「举一反三」打开右侧 `VariantDrawer`，不再出现居中 Modal，不再跳转 DSH 对话。
2. 无 `cachedVariant` 时显示出题设置：难度默认等于原题难度，可改 1–5 星；点「让 AI 出题」后 `POST /ai/variant/runs` 创建 run 并打开 `AiRunDrawer`，练习抽屉收起。
3. 进行中抽屉显示「正在出题」、模型 chip、当前节点、进度条、`关键节点` 5 项清单、`进展记录` 时间线与变式题待生成提示；收起后抽屉保持挂载、顶栏 Agent 图标出现 loading 环；完成后台弹出提醒「变式题已生成」，8 秒自动消失，可手动关闭。
4. 成功完成后抽屉显示 hero「变式题已生成」+ `summary`，紧随「生成的变式题」结果卡：难度、知识点、题干、默认折叠的答案与解析、出题思路、「开始做这道题」「重新生成」；**不出现**「交付产物」「N 个文件已校验」「下载」等文案；运行过程默认折叠可展开看到全部节点。
5. 点「开始做这道题」关闭运行抽屉并打开练习抽屉，题干/参考答案/解析已预填；输入答案点「AI 判定」显示判定结果、理由与「AI 判定」徽章；点「保存这次练习」后 toast 提示、抽屉关闭、详情页练习时间线新增一条、掌握度卡片与复习状态刷新（`cachedVariant` 已持久化，刷新页面后仍在）。
6. 家长人工判定（做对/部分正确/做错）可用，保存记录 `gradingSource: null`，note 为「举一反三变式练习（家长判定）」。
7. 判定不可用或 AI 不可用时，错误文案可读，手动输入变式题 + 家长判定仍能完成保存闭环。
8. 生成的变式题结果写入 `mistake.cachedVariant`（含 `difficulty / knowledgePoints / rationale / runId`）；同一 run 重试不重复写；写回失败时 run 失败且旧 `cachedVariant` 不变。
9. Hub 中出现该记录：功能标签「举一反三」、「你」行为 `给「…」出 1 道 N 星变式题`、「Agent」行为 `result.summary`、不显示文件数；点击可进详情并返回。
10. 试卷排版功能的所有既有行为与文案不变（`正在排版`、`试卷已排版完成`、`N 份交付文件…` 等），现有客户端与运行时测试全部通过。
11. 未登记 feature 的 run 使用通用兜底文案（`正在处理` / `任务已完成`），不出现任何试卷专项文案。
12. `npm run check`（类型检查 + Vitest）与 `npm run build` 通过；新增测试覆盖 §11 列出的用例。

## 11. 测试计划

- **单元（`tests/ai-runtime.test.ts` 或新增 `tests/ai-variant.test.ts`）**
  - `prepare`：输入校验（缺字段、非法 difficulty、未知字段、错题不存在）；`input.prompt` 生成；`context.json` 内容；初始 yield。
  - `validateResult`：合法结果通过；缺 `summary` / `stem` / `answer` / `solution`、`difficulty` 与请求不一致、`knowledgePoints` 为空或超长、未知字段、`checks.answerVerified === false` 均失败并给出可读消息。
  - `applyResult`：写入 `cachedVariant`（含扩展字段）；幂等（同 runId 二次调用不重复写/不覆盖）；错题已删除时报错；`CachedVariant` 旧数据（无新字段）读取正常。
- **路由（`tests/ai-route.test.ts`）**
  - `POST /ai/variant/runs` 201、无效输入 400、错题不存在、无 AI 运行时 `KIDPILOT_AI_UNAVAILABLE`、并发满 `KIDPILOT_AI_BUSY`；`GET /ai/runs` 返回 `featureTitle: 举一反三` 与 `result`。
- **客户端（`tests/client-v2.test.ts`）**
  - 点「举一反三」打开 `kp-variant-drawer`（无 Modal）；设置态默认难度 = 原题难度；点「让 AI 出题」调用接口并打开运行抽屉。
  - 运行中：徽标「正在出题」、待生成提示、收起后台、顶栏 loading 环。
  - 成功：hero「变式题已生成」、`VariantResultCard` 渲染题干/难度/知识点，答案默认折叠（`aria-expanded="false"`，展开后才出现答案），不渲染「交付产物」；点「开始做这道题」打开练习抽屉并预填。
  - 练习：AI 判定调用 `/grade-answer` 并展示结果与徽章；保存调用 `/mistakes/:id/practices` 且 `source: variant`；家长判定分支；判定失败保留家长兜底。
  - 完成提醒：后台完成弹「变式题已生成」；Hub 记录文案与无文件数。
  - 回归：试卷排版的全部文案与行为断言不变；未登记 feature 的兜底文案不出现「排版」。
- **手工验证**：在运行中的 DSH 里用真实模型走一遍生成 → 写回 → 练习 → 判定 → 保存，检查 `result.json`、`cachedVariant` 与 DSH 审计会话 `kp-<runId>`。

## 12. 里程碑与拆分

| 里程碑 | 内容 | 规模 |
| --- | --- | --- |
| M0 运行时通用化 | `applyResult` 钩子；`CachedVariant` 扩展与校验；`AI_FEATURE_UI` 与通用兜底文案；structured 结果模式；`input.prompt` 校验（缺失时告警不失败） | 中 |
| M1 服务端 feature | `src/ai/variant.ts`（prepare / validateResult / buildRepairMessage / describeToolActivity / applyResult）；`AI_FEATURES` 注册；`POST /ai/variant/runs`；`variant-designer` Skill 注册与配置 | 中 |
| M2 客户端 | `VariantDrawer`（setup / practice 两态）；`VariantResultCard`；入口切换与旧 `VariantModal` 移除；运行抽屉/提醒/Hub 文案泛化 | 中 |
| M3 验证与文档 | 单测/路由/客户端测试；`npm run check` + `npm run build`；更新 ADR 0003 §5（拆分生成/判定）、ADR 0004 §4.3/§5/§7/§8、插件 README 与根 README；真实模型试跑 | 小–中 |
| M3+ 评审追加：变式进试卷 | `PaperExamItem.kind/sourceRunId`；`buildPaperExamFromSources`；`createExam` / `submitExamResults` 支持 `variantMistakeIds` 与 `order`；`exam-typeset` 接受变式题并排进 prompt；错题本「加入变式题」选择；回填 UI 变式徽章（见 §14） | 中 |

## 13. 文档同步清单

- [x] [ADR 0003 §5](../dev/0003-ai-workspace-runtime.md)：`举一反三·生成` 迁入运行时（`variant`，结构化结果，无产物，写回 `cachedVariant`）；`举一反三·判定` 明确为交互内同步调用；补充 `applyResult` 钩子说明。
- [x] [ADR 0004 §4.3/§4.4](../dev/0004-ai-product-decisions.md)：新增「结构化结果（无交付文件）」完成态；`VariantResultCard` 与主操作「开始做这道题」。
- [x] [ADR 0004 §5](../dev/0004-ai-product-decisions.md)：完成提醒按 feature 元数据取文案 + 通用兜底。
- [x] [ADR 0004 §7.1](../dev/0004-ai-product-decisions.md)：`input.prompt` 必须提供；需要写回的功能实现 `applyResult`。
- [x] [ADR 0004 §8](../dev/0004-ai-product-decisions.md)：同步边界说明与剩余未迁移功能列表。
- [x] `apps/dsh-plugin/README.md` 与根 README（中英文）：AI 功能列表加入「举一反三」；`variantSkillEnabled` 配置说明。
- [x] [路线图](ai-feature-roadmap.md) 与 [交互原型](prototype/ai-variant.html)：标注变式题可加入试卷排版。

## 14. 变式题加入试卷排版（评审追加需求）

> 评审结论：举一反三生成的结果要能进入 AI 试卷排版，与错题一起排成一份 A4 Word 试卷；回填时正确记录为变式练习。本节为评审后追加的完整规格，与 §1–§13 冲突处以本节为准。

### 14.1 目标

1. 错题本选择模式下，**已有 `cachedVariant` 的错题**可额外勾选「加入变式题」；可只选变式题，也可与原错题混合选择。
2. `exam-typeset` 接受 `variantMistakeIds`，把变式题追加在原错题之后排进同一份试卷，并在任务上下文与提示里明确标注「变式题」。
3. 试卷快照条目记录 `kind` 与 `sourceRunId`，回填时按条目索引定位；变式题回填为一次变式练习（带 `variantStem / variantAnswer`），不覆盖 `cachedVariant` 的元数据。
4. 纯错题排版（不传 `variantMistakeIds`）的所有既有行为、文案与测试保持不变。

### 14.2 数据模型

- `PaperExamItem` 新增可选字段：
  - `kind?: 'mistake' | 'variant'`（缺省等价于 `'mistake'`，旧试卷与旧备份兼容）。
  - `sourceRunId?: string`（变式条目来自哪次 `variant` run，便于审计；与 `CachedVariant.runId` 一致）。
- `CachedVariant` 扩展字段沿用 §7.1；变式条目要求 `cachedVariant.stem` 与 `cachedVariant.answer` 均非空。
- `MistakeItemRecord` 新增可选 `variants?: CachedVariant[]`（最新在前，`cachedVariant` 镜像 `variants[0]`）；旧记录缺省时读取回退为 `[cachedVariant]`。试卷排版仍取最新 `cachedVariant`。
- JSON 备份：`backup.exams` 保留 `kind / sourceRunId`，`backup.mistakes` 保留扩展 `cachedVariant`；恢复时校验 `cachedVariant.difficulty` 为 1–5 整数、`kind` 只能为 `'mistake' | 'variant'`，非法备份被拒绝。

### 14.3 领域模型与回填

- **`buildPaperExamFromSources(sources, options)`**（`src/exam-builder.ts` 新增；`buildPaperExam` 委托它，保持原签名与行为）：
  - 入参 `PaperExamSource = { mistake, kind: 'mistake' | 'variant', variant? }`。
  - 变式条目：题干取 `variant.stem`、答案取 `variant.answer`、解析取 `variant.solution`；写入 `kind: 'variant'` 与 `sourceRunId: variant.runId`（若有）。
  - 原错题条目：`kind` 不写（保持旧快照形状）；`questionType` 规则不变。
- **`createExam`**（`src/domain.ts`）：
  - 入参新增可选 `variantMistakeIds: string[]`；变式条目**追加在原错题之后**，同一错题可同时作为原题与变式（各占一个条目）。
  - 校验：`mistakeIds` 与 `variantMistakeIds` 均须为字符串数组；两者都为空 → `KIDPILOT_INVALID_INPUT`（`at least one`）；各自内部重复 → `Duplicate mistakeId`；变式错题必须存在且 `cachedVariant.stem/answer` 非空，否则 `KIDPILOT_INVALID_INPUT`（`has no generated variant`）。
  - 既有纯错题调用（不传 `variantMistakeIds`）行为完全不变。
- **`submitExamResults`**：
  - 结果项新增可选 `order`（条目索引）：提供时按索引定位并校验 `item.mistakeId` 匹配（不匹配 → `does not match`）；未提供时沿用按 `mistakeId` 找未使用索引的逻辑。`PATCH /exams/:id` 的 `results[]` 原样透传 `order`。
  - 原题条目：`recordPractice` 传 `note: '试卷回填：<title>'`、`variantStem: null`。
  - 变式条目：`recordPractice` 传 `note: '试卷回填（变式）：<title>'`，并带 `variantStem`（变式题干）与 `variantAnswer`（变式答案）；`source` 仍按现有试卷回填语义。**不覆盖** `cachedVariant`（`recordPractice` 仅在 `source === 'variant'` 时更新 `cachedVariant`，试卷回填不是该来源）。
  - 按索引定位使同一错题同时作为原题与变式时结果不会错位；逆序提交也能正确映射。

### 14.4 AI 试卷排版（`exam-typeset`）

- **输入**：`{ mistakeIds: string[], variantMistakeIds?: string[], title?: string }`；未知字段仍报错。
  - `mistakeIds` 必须是数组，可为空数组（仅当同时提供变式题）；两者皆空 → `KIDPILOT_INVALID_INPUT`「请至少选择一道错题。」。
  - `mistakeIds.length + variantMistakeIds.length ≤ 30`（`EXAM_TYPESET_MAX_MISTAKES`，超出提示「一次最多排版 30 道错题。」）。
  - 每个变式错题必须存在且 `cachedVariant.stem / answer` 非空，否则 `KIDPILOT_INVALID_INPUT`「错题「<shortId>」还没有可用的变式题，请先生成变式题再加入试卷。」；错题不存在 → `KIDPILOT_MISTAKE_NOT_FOUND`。
  - 持久化 `input` 仅在 `variantMistakeIds.length > 0` 时带该字段，纯错题排版的 `input` 形状不变。
  - 默认标题：`错题排版 · ${mistakeCount + variantCount} 道题`。
- **`context.json`**：
  - `mistakes` 仍为原错题数组；新增 `variants: ExamTypesetVariant[]`，每项 `{ order, kind: 'variant', id, shortId, stem, answer, solution, difficulty, knowledgePoints, rationale, sourceRunId, subject, gradeTerm, topicTags }`，其中 `order` 从 `mistakes.length` 起连续编号（即变式题接在原错题之后）。
  - `summary: { count, mistakeCount, variantCount, gradeTerms, subjects }`。
- **`task.md` / prompt**：
  - 含变式题时，任务概述第 3 条改为「本批共 N 道题（原错题 X 道，举一反三变式题 Y 道）…」。
  - 新增第 9 条变式题规则：清单中标注为「变式题」的题目来自 KidPilot「举一反三」，作为独立题目正常排版（题号接在原错题之后连续编号、学生卷只给题干）；题干与参考答案保持原样，不替换回来源错题、不改动数字或条件；来源短 ID 仍标注为来源错题短 ID；解析/出题思路仅供核对与答案卷参考，不得进入学生卷。
  - 末尾追加「## 本批变式题（共 Y 道，题号接在原错题之后）」及 `### 第 order 题（变式题 · 来源短 ID：<shortId>）` 段落。
  - 无变式题时 prompt 与既有完全一致。
- **初始 yield**：有变式题时为 `已整理 X 道错题与 Y 道变式题`（detail：`任务、题目、变式题与交付要求已准备就绪`）；纯错题仍为 `已整理 N 道错题与完整上下文`。
- **结果契约与产物**：不变（仍要求至少 1 份 docx 与 1 张 png）。

### 14.5 客户端

- **错题本普通视图**（评审修订）：卡片**不显示**「变式题」徽章，也**不提供**「做变式题」按钮（首页没有这个场景）；有变式题时只在卡片右下角「N 次练习」左侧显示 `N 道变式题`（`kp-variant-count`，数量来自 `variants.length`，旧数据回退 `[cachedVariant]`），无变式题时不显示。点击卡片进入错题详情查看与练习。
- **错题详情关联变式题列表**（评审修订）：右侧栏顶部新增「变式题（N）」卡片（位于「已掌握概率」之前），卡片副标题为「举一反三AI生成」。列表按最新在前展示该错题关联的全部变式：每项自上而下为难度星标 + 生成日期、带「知识点」标签的知识点胶囊（优先 `canonicalId` 课标知识点：蓝色胶囊 + `layers` 图标，悬停显示规范 ID；找不到课标匹配时为自定义知识点：紫色 `kp-tag-custom` 胶囊，悬停说明「自定义知识点（课标数据中未找到匹配）」；最多展示 3 个；`VariantResultCard` 与 `VariantDrawer` 的知识点胶囊同样区分课标/自定义）、题干（`RichText`）、题干下方右对齐的「做这道题」按钮；不显示「最新」徽章。点击「做这道题」以该变式打开 `VariantDrawer` 作答态（`selectedVariant` 传入并优先于 `cachedVariant` 与本地草稿）。N = 0 时显示「还没有变式题，点右上角「举一反三」生成一道。」。
- **错题本选择模式**（`NotebookView`）：
  - 新增 `variantSelected` 状态（组件状态索引 8）；仅 `selectMode && item.cachedVariant` 的错题卡显示 `kp-variant-add-btn`（`aria-pressed`，文案「加入变式题」/「已加入变式题」）。
  - `chosenVariantIds` 只取当前仍选中、且仍有 `cachedVariant` 的条目。
  - 主按钮计数 `selected.length + chosenVariantIds.length`，文案 `AI 排版试卷（N 道）`。
  - `startAiTypeset` 请求体：`{ mistakeIds }`，`chosenVariantIds.length > 0` 时追加 `variantMistakeIds: chosenVariantIds`。
  - 取消选择 / 退出选择模式 / 启动排版后清空 `variantSelected`。
- **运行抽屉与 Hub**：`agentRunUserRequest` 对 `exam-typeset` 的计数为 `mistakeIds.length + (variantMistakeIds?.length ?? 0)`，文案仍为 `把 N 道错题排成 A4 试卷`（可带自定义标题）。
- **试卷回填（`ExamsView`）**：
  - 结果按条目索引提交：`results: [{ mistakeId, order: index, result }]`，避免原题与变式同错题错位。
  - 条目 `kind === 'variant'` 时显示蓝色「变式题」徽章，来源按钮显示 `变式来源 <shortId>`（原题为 `来源 <shortId>`）。
  - 回填成功后练习时间线按 §14.3 写入变式记录。

### 14.6 验收与测试

1. 错题本普通视图：有变式题的卡片只在右下角「N 次练习」左侧显示 `N 道变式题`，不出现「变式题」徽章与「做变式题」按钮；错题详情显示「变式题（N）」列表，可对任意一道点击「做这道题」打开练习抽屉并预填该题。
2. 错题本选择模式下只有带变式题的错题出现「加入变式题」；可混合选择并启动排版，请求体包含 `variantMistakeIds`；启动后选择状态清空。
2. `exam-typeset` 纯错题行为与文案不变；带变式题时 `title`、`input`、`context.summary/variants`、`task.md` 与初始 yield 符合 §14.4；仅变式题（`mistakeIds: []`）可正常创建；无变式题或空选择报可读错误。
3. `createExam` / `submitExamResults`：混合条目顺序为原题在前变式在后；同错题同时作原题与变式；按 `order` 回填（含逆序提交）正确映射；变式回填带 `variantStem/variantAnswer` 且不覆盖 `cachedVariant`；错位 `order` 报错；备份往返保留 `kind/sourceRunId` 与扩展 `cachedVariant`，非法值被拒绝。
4. 路由：`POST /ai/exam-typeset/runs` 与 `POST /exams` 接受 `variantMistakeIds`；`PATCH /exams/:id` 透传 `order`。
5. 自动化测试：`tests/ai-variant.test.ts`、`tests/variant-exam.test.ts`、`tests/ai-route.test.ts`、`tests/client-v2.test.ts`、`tests/ai-runtime.test.ts`、`tests/exam-skill.test.ts`；`npm run check` 与 `npm run build` 通过。
