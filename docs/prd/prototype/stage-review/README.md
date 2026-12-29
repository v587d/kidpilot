# 复习模块扁平化重设计 — 交互原型

本原型为 KidPilot「复习」模块 **扁平化重设计交互原型**，已在原目录**就地替换**旧版「三步学期进度向导 + 六步计划向导」交互原型。2026-12-29 完成落地性补审：补齐年级学期/教材 catalog 契约、期中日期校验、多学科/新增学科安排、`custom` 范围要求与 API 星期编号约定，并把接口映射修到与 `route.ts` 一致（详见 §8）。

> **当前状态**：**已完成真实产品代码迁移（2026-12-29）**。`apps/dsh-plugin/src/client/index.cjs` 已按本目录设计与 §4 接口契约落地扁平化交互（`StartReviewCard`、`CycleDrawer`、`ReviewSettingsDrawer`、`PlanAddModal`、`PlanNewModal`、`ReviewView`），后端接口未改；本目录保留设计定稿与交互原型作为对照。

- **唯一设计规范**：[`design-system.md`](./design-system.md)（设计令牌、WCAG 对比度配对、防卡片套卡片、单浮层与内联放弃确认规则）
- **对应 PRD**：[`docs/prd/stage-review-prd.md`](../../stage-review-prd.md)
- **对应技术方案**：[`docs/dev/0007-stage-review-plan.md`](../../../dev/0007-stage-review-plan.md)
- **品牌基准**：[`DESIGN.md`](../../../../DESIGN.md) 与 `apps/dsh-plugin/src/client/index.cjs` 中的 `--kp-*` 令牌与 `Topbar`
- **入口**：[`index.html`](./index.html) —— 零构建、纯本地文件、无外部 CDN/字体/图片依赖；**直接双击 `index.html`（`file://`）即可运行**（普通脚本 `app.js` + `defer`，非 `type="module"`，无跨域限制）。

## 1. 文件清单

| 文件 | 内容 |
| --- | --- |
| `index.html` | 页面骨架、跳到主内容链接、`--kp-*` 线性 SVG `<symbol>` 图标精灵、真实 KidPilot 顶栏挂载点（`#topbar`）、主区 `#main`、独立浮层挂载根 `#overlay-root`（与 `#app-root` 平级）、Toast 与 Tooltip 容器 |
| `styles.css` | 逐字对齐 `design-system.md` 的 `--kp-*` 令牌（含 `--kp-primary-hover: #2F4BC0` 修正）、顶栏/分段/周期条/开始复习卡/任务卡/时间轴/日历/抽屉/弹窗样式；抽屉 `.36s cubic-bezier(.22,.61,.36,1)`；≤820px 顶栏两行、周期条两行精简，≤560px 右侧抽屉全屏、居中弹窗转底部抽层 |
| `app.js` | IIFE 包裹的原生 JS 单页状态驱动渲染；17 个 `#demo=` 预设与 `hashchange` 监听；单浮层管理器（1 遮罩 + 1 dialog、背景 `inert`、400ms 关闭卸载定时器、`focus({preventScroll:true})`、Tab 焦点陷阱、Esc 分层）；复习设置内 `root ↔ cycle` 同容器面板切换；开始卡（含年级学期/期中日期）、多学科生成、新增学科安排弹窗、专项安排弹窗、`skipWeekdays` 接口编号（0=周日）与本地模拟排期/做题判定/材料解析。原型内教材/单元为 mock 数据，生产必须来自课程 MCP catalog / `study-outline`（见 §4.1）。 |
| `design-system.md` | 设计系统与信息架构规范（2026-12-29 同步修订） |
| `README.md` | 本使用说明、开发落地契约与补审记录 |
| `dist/review-flat-standalone.html` | 全内联独立单文件交付版（由 `index.html + styles.css + app.js` 生成） |

## 2. 17 个 `#demo=` 状态直达表

所有键均支持直接通过地址栏 `index.html#demo=<key>` 打开（也可通过左下角「原型演示」胶囊面板切换；面板默认折叠为胶囊、点击展开，浮层打开时位于遮罩之下）。无 hash 时默认进入 `today`。

| # | key | 场景 | 演示重点 |
| --- | --- | --- | --- |
| 1 | `first` | 首次完全空白（家长） | 无周期条；内嵌「开始复习」白卡（宽度拉满与其它页面一致，无可见「开始复习」头，顶部为无标签计划名称输入，默认 20261229复习计划 001），全部字段展开无「更多选项」：第一行复习类型 3 选 1（日常巩固最左且默认选中；日常不自动选单元、期中自动选各科上半部分单元、期末全选全部单元；按单元而非日期划分）；第二行同款三列网格：日期范围（标题含「共N天」，默认开始=系统当天、截止=6月30日或次年1月31日，起止 date input 直改，控件宽度不超过日常巩固，输入焦点样式同全站 .kp-input）+ 每天节奏 stepper（题量/时长）+ 跳过周几下拉多选（统一 .kp-dd 样式）；第三行同网格：学科（单选必选：数学/语文/英语 + 更多科目单选下拉，同款 .kp-dd 样式，各控件统一 38px 高）+ 年级学期（对齐第二列，自定义下拉，默认不选、必选、选中后记入偏好下次预填）；复习单元标题显示（X/Y）且框内不重复「数学单元」字样；教材按学科列举并分学科勾选/上传教辅；右下主按钮「AI生成复习计划」，每次只提交当前所选单一学科的一份计划（不同学科分别建计划） |
| 2 | `legacy-progress` | 老数据：有学期进度无计划 | 预填周期条 + 琥珀「待生成」标签 + 预填开始复习卡（带原 `gradeTerm`/examDate）；家长有主按钮「AI生成复习计划」+「修改周期」；切到学生视角变为「先做 3 道错题热身」主按钮直达做题，无死胡同 |
| 3 | `today` | 今日有任务（**默认**） | 常驻周期条 + 今日概览 `<h2>` + 今日主攻（4px 琥珀左条）/ 必做 / 加餐任务卡（点卡内「去做」进入做题）+ 底部「开始今天的复习」（桌面吸底 sticky 行动栏、移动端普通流式）保证 1280×900 首屏完整可见；顶栏徽标 = 3（加餐不计）；「为什么这样排」仅家长折叠可见 |
| 4 | `partial` | 部分完成 | 2 个必做已完成折叠为紧凑绿勾行，剩 1 个必做 + 1 个加餐；主按钮动态为「继续第 3 个任务」，顶栏徽标 = 1 |
| 5 | `done` | 今日已收工 | 周期条（默认学生视角只读）、「今天收工！」小结卡、可数指标（无百分比）、明日预告灰底块、「看整份安排」与「做一组加餐」；顶栏徽标隐藏；页内可预览「今天休息」变体 |
| 6 | `rest` | 今天休息（命中周日不做） | 周期条显示「周日休息」；浅蓝圆图标 + 「今天休息」+「明天再继续」+ 明日预告；主按钮「看整份安排」+ 次按钮「今天想练一组」；徽标为 0 隐藏 |
| 7 | `plans` | 计划与周期首页 | 周期条 +「复习周期」时间轴卡（按当前周期 `开始 / 期中（仅期中复习且日期有效时） / 结束` 动态绘制，不再写死学期日期，修改统一走上方周期条）+ 当前计划卡（进度条、日期节奏、家长掌握数/学生知识点数，点卡内「查看详情」进入详情）+「新增学科安排」+「新建专项安排」+ 可原地展开「已结束 / 已归档」 |
| 8 | `plan-detail` | 计划详情 L2 | 「← 返回计划与周期」+ `<h2>` 标题（全页仍唯一 `<h1>复习</h1>`）+ 紧凑周期条 + 收敛为 3 个的操作（修改安排 / 从明天起重排含剩余次数与页内内联确认 / 「更多」chevron 图标菜单含暂停、报告、归档、删除）+ 两栏日历与知识点/材料/依据；日历「休」按接口星期编号（周日=0） |
| 9 | `plan-new` | 新建专项单屏弹窗 | 背景为完整 `plans` 页且 `inert`；单屏弹窗（≤560px 底部抽层），无分步无「下一步」；学科下拉只列**已有复习周期**的学科，单元范围至少选 1 个（真实接口还可用已解析材料补足范围）；校验失败行内报错；提交 1s 后新增专项计划卡并 toast |
| 10 | `materials` | 材料库（默认学生视角） | 无周期条；筛选 pill（全部 / 教辅材料 / 讲义试卷 / 笔记）+ 学生也可用的「上传教辅材料」；材料卡网格 → 页内 L2 详情（识别摘要、题目、知识点、家长答案与重新解析）；上传弹窗模拟文件选择 → 「解析中」卡 1.5s 自动变「已解析」 |
| 11 | `cycle-edit` | 修改周期抽屉直达 | 背景为完整 `today` 页；右侧抽屉 `min(560px,100vw)`（hash 直达为终态打开，手动点击打开才播放滑入）；4 个平铺分区、年级学期 + 开始/结束/期中日期（期中复习必须 `开始 < 期中日期 < 结束`，否则行内报错且保存禁用）、「同时设为以后默认」默认不勾选、共 N 天实时计算、周几不做使用接口星期编号（0=周日，界面按周一…周日呈现）、未保存修改内联琥珀条保护 |
| 12 | `settings-module` | 模块内复习设置抽屉 root | 标题「复习设置」，无顶部分段；当前周期摘要 + 以后默认题量/时长 stepper + 参与方式（自动安排 / 一起商量 / 孩子自己安排，无英文枚举）+ 暂停复习学科开关；底部「保存复习设置」写 prefs |
| 13 | `settings-cycle` | 复习设置抽屉内 `cycle` 子面板直达 | 同一 `<div role="dialog">` 与遮罩不动，标题变「修改周期」、左侧「← 返回复习设置」；DOM 中始终只有 1 个 `[role="dialog"]`；保存子面板回到 root 且若勾选默认同步刷新 root 默认题量/时长（防覆盖） |
| 14 | `settings-global` | 右上角全局设置抽屉对照 | 标题「设置」，只有「学习偏好 / 错题集 / 判重规则 / 数据备份」4 区导航与内容，**彻底无复习分区**；学习偏好底部家长可见链接「复习模块的每日题量与自主模式 → 去复习设置」点击先关全局（400ms）再开模块复习设置 |
| 15 | `session` | 做题会话专注流程 | 隐藏周期条与分段导航；保留 `<h1 class="sr-only">复习</h1>` + 题目区 `<h2>`；「← 回到今天」+ 3 段进度 + 「第 1 / 3 题」；输入作答 0.8s 判定或快捷演示判定（correct / partial / wrong 三态反馈）；「让 AI 讲讲」用单浮层替换打开 Agent 抽屉不叠层；最后一题「看看今天的成果」进入收工小结且徽标清零 |
| 16 | `fallback` | AI 失败规则兜底 | 常驻周期条 + 琥珀兜底提示条「AI 暂时没连上，先按基础规则排好了今天的任务」+ 规则生成的今日任务（正常做题、徽标正常）+ 家长「重试 AI」按钮 loading 后变「AI 已结合材料排好」 |
| 17 | `today-student` | 学生视角今日 | 与 `today` 同结构但 `isParent=false`：DOM 中不渲染「复习设置」「修改」「为什么这样排」与依据文字，周期条只读，保留做题主按钮与加餐入口，徽标计数正常 |

**顶栏角色切换 pill（家长 / 学生）**：在任何非浮层场景点击可即时切换 `state.isParent` 并重渲染当前视图，保留当前 Tab、二级详情与开始卡草稿；顶栏「复习」红色徽标严格等于今日 `focus + core` 中 `state === 'pending'` 的数量（点「今天先跳过」或做完后实时递减、归零隐藏）。

**「新增学科安排」入口**（非独立 demo 键，在 `plans` 页 / 首次生成后的计划页可见）：当还有学科未加入当前复习周期时，按钮「新增学科安排」打开单屏弹窗，选类型（期中/期末/日常）、学科、年级学期，期中类型补填期中日期；新学科沿用当前周期的日期与节奏，提交后追加该学科计划卡并把学科加入当前周期。三个学科都已加入时按钮 disabled。这是解决「已有数学主计划后无法再建语文期中/期末计划」的入口。

## 3. 新旧流程对比

| 维度 | 旧版原型 / 现状 | 本版扁平化重设计 |
| --- | --- | --- |
| 首次生成路径 | **9 步以上**：三步学期进度向导 → 保存后无计划死胡同 → 六步计划向导（还要处理材料解析门槛） | **1 屏内嵌「开始复习卡」+ 1 次点击**：卡片与其它页面同宽，顶部无标签计划名称输入替代大标题（默认 YYYYMMDD复习计划 001 递增），全部字段默认展开（类型/日期范围/节奏/跳过周几/学科/年级学期/单元/教材+分学科教辅）；第二三行与类型共用等宽三列网格，所有下拉统一 .kp-dd 样式；学科单选必选：平铺 数学/语文/英语 + 更多科目单选下拉，年级学期自定义下拉默认不选必选并存入偏好下次预填；复习类型按单元划分（日常不选、期中上半部分、期末全选），日期范围默认今天→6月30日/次年1月31日；每次为当前单选学科建 progress + plan |
| 老数据（有进度无计划） | 落到「今天没有安排」空态，无可执行主操作 | 预填周期条（「待生成」标签）+ 预填开始卡直接生成；学生视角给「先做 3 道错题热身」可执行入口 |
| 修改周期 | **0 常驻入口 / 仅在家长详情里的小按钮**，改了找不到反馈 | **常驻周期条「修改」**（今天/计划/详情可见；学生只读），抽屉改完周期条、时间轴、计划卡副标题同步更新 |
| 重排与删除确认 | 抽屉内弹二层确认窗，层级叠层风险高 | 详情页内**内联确认条**；抽屉内未保存放弃走抽屉顶部**内联琥珀提示条**，绝不弹二层 modal |
| 设置位置 | 全局齿轮 `SettingsDrawer` 混入「复习计划」分区，保存/恢复默认易隐式覆盖复习偏好 | 模块头右上「复习设置」（仅家长 DOM 可见）抽屉读写复习偏好；全局齿轮只剩学习偏好/错题集/判重规则/数据备份 4 区，学习偏好底部留一行迁移链接 |
| 一级导航 | 无常驻统一 Tab，今天/计划/材料角色分裂 | 常驻一级分段「今天 / 计划与周期 / 材料库」（`role="tablist"` + 方向键 roving tabindex）；详情与会话为 L2（最多 2 层深度） |
| 视觉密度与装饰 | 多卡片嵌套、光球 orb、蓝紫渐变按钮、chip 堆叠 | 白卡 + 1px 边框 + 分隔线分区；纯色主色 `#3B5BDB`；周期条 `·` 分隔纯文本最多 1 个状态标签；soft 底文字全用深色可达标变量（≥4.5:1） |

## 4. 真实代码落点对照表（供后续开发落地）

> 行号会随源码演进变化，以组件名为准；下表基于 2026-12-29 迁移后的 `apps/dsh-plugin/src/client/index.cjs`（已无 `ProgressWizard` / `PlanWizard`）。

| 原型模块 / 交互 | `index.cjs` 现有落点（行号） | 落地改造要点 |
| --- | --- | --- |
| 常驻模块头 + 一级分段 Tab（今天 / 计划与周期 / 材料库） | `ReviewView`（约 **5675** 行起） | 将分散的 tab 状态收敛为 `tab: 'today' \| 'plans' \| 'materials'` + 二级态 `planDetailId` / `materialDetailId`；不显示可见「复习」大标题（`<h1 class="kp-sr-only">复习</h1>` 仅保留语义），分段导航上移到页头左侧与右侧「复习设置」同行（`.kp-segmented`，`role="tablist"`，未选中文字 `#475569`），学生端仅条件渲染家长按钮而非 disabled |
| 废弃独立前置 3 步向导，字段并入开始卡与修改抽屉 | `StartReviewCard`（约 **4334** 行起）+ `CycleDrawer`（约 **5039** 行起） | 不再作为前置阻断弹窗；卡片宽度与其它页面统一（不限 880px），顶部以按学科的计划名称输入替代「开始复习」标题头；拆解其 **年级学期（`gradeTerm`，必填）**、开始/结束日期、单元、教材字段到「开始复习卡」与「修改周期抽屉」；**保留课程 MCP `study-outline` 的教材 catalog 与单元拉取**（按学科+年级学期加载，加载中/失败可重试与「暂不指定教材」降级）；保存走每科一条 `POST /review/progress`（已有 `id` 走 upsert）；开始卡不再使用期中日期，所有类型 `midterm=null`，期中/期末/日常均显式提交 `range.unitIds` |
| 6 步计划向导 → 1 屏开始卡 & 1 屏新建专项弹窗 | `StartReviewCard` + `PlanNewModal`（约 **5420** 行起） | 首次生成用内嵌卡一次提交（不开串联弹窗，每个所选学科各建一条 plan）；「新建专项安排」改为单屏 `custom` 弹窗：学科只列已有周期的学科，**必须带至少一个单元范围（`range.unitIds`）或已解析材料**；「新增学科安排」为新学科按当前周期建 progress + plan（期中补填期中日期） |
| 新增学科主计划入口 | `PlanAddModal`（约 **5327** 行起，`plans` 页操作区紧邻「新建专项安排」） | 已有一个学科主计划后，仍可给其他学科建期中/期末/日常主计划：选类型/学科/年级学期（期中补期中日期），沿用当前周期日期与节奏，串行 `POST /review/progress` → `POST /review/plans`；受每科 1 份主计划上限约束 |
| 合并老数据空态死胡同 | `ReviewView` 的 `renderTodayContent` 空态分支 | `progressCount > 0 && activePlanCount === 0` 时渲染 `StartReviewCard` legacy 变体（预填周期并带「待生成」标签）；无纯展示无动作死胡同；暂停态保留「恢复安排」入口；学生视角给「先做 3 道错题热身」入口 |
| 周期条常驻与「修改周期」抽屉 | `ReviewView` 内联周期条 + `CycleDrawer` / `CycleFields` | 按 `tab`、`planDetailId`、首次/材料页控制显隐（首次 / 材料库 / 会话不显示，其余显示；legacy 多 1 个「待生成」标签）；「修改周期」「修改安排」与「复习设置 → 修改周期」复用同一 `CycleFields` |
| 复习设置抽屉与单 dialog 面板切换 | `ReviewSettingsDrawer`（约 **5107** 行起） | `panel = 'root' \| 'cycle'` 控制同一 dialog 内面板切换；`rootDraft` 提升到抽屉顶层 state；`cycle` 子面板保存并勾选「同时设为以后默认」时同步更新 `rootDraft` 对应字段避免回写覆盖；抽屉/弹层关闭定时器统一 `400ms` 并在 cleanup `clearTimeout`，焦点使用 `preventScroll: true` 并带焦点陷阱 |
| 全局设置抽屉移除复习分区 | `SETTINGS_SECTIONS`（约 **8806** 行，已删除 `review` 项）；`SettingsDrawer`（约 **8902** 行）；`dirtyFlags`；`resetDefaults`；`KidPilotApp`（约 **9316** 行） | ① 移除 `review` 分区卡与顶部导航按钮；② 已清理 `dirtyFlags` 里的 4 个 review 字段比较；③ 已清理 `resetDefaults` 里的 4 个 review 字段重置，且保存全局设置时剔除 review 字段；④ 学习偏好分区底部渲染「去复习设置」链接（仅家长），先关全局抽屉再通过 `reviewSettingsSignal` 打开模块复习设置抽屉 |

### 4.1 接口调用映射（2026-12-29 对照 `route.ts` 修正）

> 以下映射均已核对现有路由实现（`apps/dsh-plugin/src/route.ts` 与 `review-plan.ts`）。**结论：现有后端接口足够支持本设计，不需要改后端；但前端必须按下面的字段与规则发送，不能照旧原型/旧文档的错误假设写。**

| 用户动作 | 前端请求顺序 | 关键 body 与注意点 |
| --- | --- | --- |
| 开始复习「AI生成复习计划」（首次，期中 / 期末 / 日常） | 对**每个所选学科**串行：① `POST /review/progress`（已有 `id` 则带 `id`；或 `PATCH /review/progress/:id`）→ ② `POST /review/plans`（带 `progressId`） | 一次点击完成，不拆向导。① progress body：`subject`、`gradeTerm`（必填，如「三年级上」）、`dates: { start, midterm: null, end }`、`textbook?`、`units[]`；② plan body：`progressId`、`kind`、`range: { unitIds }`、`title`（计划名称输入值）、`startDate`、`endDate`、`dailyMinutes`、`dailyTasks`、`skipWeekdays`、`materialIds?`（仅该学科下勾选的已解析教辅）；期中/期末/日常都显式传所选单元；家长确认待复核知识点后带 `allowUnreviewedQuestions: true`。**部分科目失败时**保留已成功的 `progressId`，重试只补失败科目（幂等 upsert，避免重复建主计划触发上限错误）。 |
| ↳ 删除周期 / 清空复习进度 | 家长在遗留「待生成」周期条点「删除周期」或周期抽屉底部「删除当前周期」 | 先循环 `DELETE /review/plans/:id` 删进行中/生成中的 plan，再循环 `DELETE /review/progress/:id` 删 active progress；完成后回到首次空白开始卡（已做答题记录保留）。只删计划不会删 progress，会停在 `progressCount>0 && activePlanCount===0` 的预填「待生成」态。 |
| ↳ 待复核知识点的题库题 | 同上（开始卡 / 新建专项 / 新增学科安排） | `study-outline` 中 `alignment.review_status !== 'curated'` 的知识点在 progress 里写入 `caveat`；后端 `fetchBankQuestionsForContext` **默认排除带 `caveat` 的知识点**（`route.ts:1144-1146`），`allowUnreviewedQuestions` 未传/为 false 时这些知识点没有可用题库题，只能靠材料/错题。三处建计划入口对家长渲染 `RevUnreviewedConsent` 确认勾选（默认不勾，显示不勾/勾选后的可用题量估计），勾选后 POST `/review/plans` 才带 `allowUnreviewedQuestions: true`；学生不显示勾选框。 |
| ↳ 期中模板按复习单元划分 | 同上 | 开始卡把期中定义为“各科复习单元的前一半”：切换到期中自动选前 `ceil(n/2)` 个单元，期末全选，日常不自动选；开始卡不填期中日期，`dates = { start, midterm: null, end }`，通过 `range.unitIds` 明确范围。后端允许 `kind: 'midterm'` 且 `dates.midterm` 为空，不再强制要求期中日期；日期范围默认开始=系统当天、截止=6月30日（1–6月）或次年1月31日（7–12月），用户可改。 |
| ↳ 期末模板 | 同上 | `dates = { start, midterm: null, end: 结束日期 }`；`kind: 'final'`；切换期末自动选中全部单元并传 `range.unitIds`。 |
| ↳ 日常巩固 / 自定义专项 | 同上（**仍需 progress**）+ `POST /review/plans` | `kind: 'custom'`；body 必须带 `range: { unitIds: [...chapterId] }`（或 `topicIds`）**或**已解析材料；**只传 `subject` 会 400**（`route.ts:1346-1348`）。日常巩固不自动选单元，用当前手动勾选单元的 `chapterId` 作为 `range.unitIds`；计划名可自定义（默认 `YYYYMMDD复习计划 001` 等）；专项默认「专项训练 · <subject>」。 |
| 新增学科安排（`plans` 页） | `POST /review/progress`（新学科，无 `id`）→ `POST /review/plans`（带新 `progressId`） | 沿用当前周期 `startDate/endDate` 与每日节奏/周几；期中类型需在弹窗填 `examDate`（`start < examDate < end`），写入该学科 progress 的 `dates.midterm`；同一学科已存在主计划会被后端拒绝（每科同时仅 1 份期中/期末主计划，`route.ts:1417-1424`）。 |
| 新建专项安排（`plans` 页） | `POST /review/plans` | `kind: 'custom'`；学科只列当前 `cycle.subjects`（已有进度的学科）；`range.unitIds` 至少 1 个单元；要带材料则从 `GET /review/materials` 选 `status === 'parsed'` 的材料传 `materialIds`；同科 `custom` 同时最多 2 份（`route.ts:1417-1424`），超出显示后端错误。**无对应学科进度时先用「新增学科安排」。** |
| 修改周期 / 修改安排保存 | ① 每科 `POST /review/progress`（带 `id` upsert）或 `PATCH /review/progress/:id`（含 `gradeTerm`、`dates`、`textbook`、`units`）→ ② 有进行中 plan 时 `PATCH /review/plans/:id` → ③ 需要应用明日变化时 `POST /review/plans/:id/replan` | `PATCH /review/plans/:id` 支持 `title / startDate / endDate / dailyMinutes / dailyTasks / skipWeekdays / range`；**不带 `replanRemaining`**（该字段会绕过每日 3 次上限直接 `ruleReplan`；客户端已移除该写法）再调 `POST /review/plans/:id/replan`（`mode: 'rule'` 或 AI 失败自动降级规则），守每日 3 次上限，只改明天起、今天不变。 |
| 「同时设为以后默认」勾选保存 / 保存复习设置抽屉 | 额外 `PUT /preferences` | 仅提交变化的复习字段：`reviewPlanSize`(1–6)、`reviewPlanMinutes`(5–30)、`reviewAutonomy`(`auto`/`together`/`solo` 内部枚举值)、`reviewPausedSubjects`；未勾选绝不写 prefs；`PUT /preferences` 本身按部分字段合并，其余偏好不会被重置。 |
| 开始卡选择年级学期 | `PUT /preferences` | 仅提交 `{ reviewGradeTerm: '<年级学期>' }`；成功后 `reloadPrefs`，下次进入开始卡从前述偏好默认带出上次结果；全局设置抽屉保存时剔除该字段。 |
| `skipWeekdays` 编号 | 所有写 plan 的请求 | **接口约定 `0=周日, 1=周一, …, 6=周六`**（`review-plan.ts:85-88`；现有客户端 `SR_WEEKDAYS = ['日','一',…]` 已如此）。原型内部已统一为该编号；界面按周一…周日展示只是视觉顺序。默认跳过周日 = `[0]`，**不是 `[6]`**。 |
| AI 排期状态轮询与结果展示 | 复用 `GET /review/today` 与 `GET /review/plans/:id` | 提交后 loading → 轮询今日任务就绪即渲染（`POST /review/plans` 返回 `plan.status='generating'` 与 `aiStatus`）；AI 同步失败或后台失败时后端走规则兜底，前端展示琥珀提示条与「重试 AI」，不阻断学生做题。 |

#### 4.1.1 数据前置与字段契约（落地必读）

1. **`gradeTerm` 不可省**：`normalizeProgressInput` 要求 `gradeTerm` 非空（`route.ts:824-825`），它还决定 `deriveReviewMode` 默认自主模式与教材 catalog 查询。开始卡（第三行右侧，不再绑定学科名，默认不选、必选、记住上次选择）与周期抽屉都提供年级学期；生产环境修改 `gradeTerm`/学科后需按 `GET /curriculum/study-outline?subject=&grade=&term=` 重新拉教材/单元（且重置本卡已加载单元/已选单元/教材），加载中禁用提交，失败可重试或选「暂不指定教材」并允许空单元（生成可能缺题，需 UI 提示可上传材料）。
2. **日期字段分工**：开始卡 UI 只有 `开始日期 / 结束日期`（默认开始=系统当天、截止=6月30日或次年1月31日），映射进 `TermProgress.dates` 且 `midterm=null`；复习类型按单元而非日期划分。周期抽屉/旧数据仍兼容 `midterm` 字段；`ReviewPlan.startDate/endDate` 显式传入。开始卡输入框复用全站 `.kp-input`（含焦点浅蓝边 + 柔和阴影），与错题集一致。
3. **多学科扇出**：后端 `TermProgress` 与 `ReviewPlan` 均按学科存储（每科同一时间至多 1 条 active progress；每科同时最多 1 份期中/期末主计划 + 2 份专项）。原型界面用一条「复习周期」展示共享节奏，落地时要为每个学科维护各自的 `progressId`/`planId`；周期条修改必须逐科 PATCH，部分失败时保留成功项并标出失败学科供重试。
4. **原型 mock 与真实数据边界**：`app.js` 的 `UNIT_PRESETS`、`textbookOptions()`、任务/材料内容都是演示数据；生产环境单元标题/章节 ID/知识点必须来自课程 MCP `study-outline` 快照并写入 progress `units[]`（`chapterId/title/order/pageCount/questionCount/stage/topics`），进入计划时传 `range.unitIds`（不是显示名称）。
5. **`custom` 规则**：没有「只传 subject 就能建」这回事；至少传 `range`（单元/知识点）或已解析材料之一。没有该学科 progress 时 `range.unitIds` 无法映射成已有单元知识点，所以专项弹窗只允许选已有周期的学科；需要新学科先「新增学科安排」。

### 4.2 后端可选小改进（非阻塞；当前设计不依赖）

1. **放宽 `createReviewPlan` 对 `midterm` / `final` 必须先存在 progress 的硬校验**：允许前端直接携带 `examDate` / `endDate` 建 plan，减少首次生成链路中的串行请求；当前映射已按「先 progress 再 plan」实现，无需等待此改动。
2. **`PATCH /review/plans/:id` 的 `replanRemaining` 参数纳入统一配额校验**：目前该字段仍可跳过每日 3 次上限直接走 `ruleReplan`；客户端已不再传该字段，建议后端后续统一收敛到 `/replan` 配额逻辑。

## 5. 旧报告与历史产物

旧版「三步学期进度向导」的验收报告与旧截图已按仓库 AGENTS「Clean as you replace」删除，不再保留会误导的旧页面截图；当前设计评审见 [`docs/design-review/review-flat-critique.md`](../../../design-review/review-flat-critique.md)（含 2026-12-29 落地性补审补记）。

## 6. 本原型自检方式

- `node --check docs/prd/prototype/stage-review/app.js` 语法检查。
- 无需安装 Playwright：本机 Chrome（`--headless=new --remote-debugging-port=...`）配合 Node 22 内置 `fetch` + `WebSocket` 即可通过 CDP 完成 17 个 `#demo=` 键遍历、`pageerror`/`console.error` 收集、桌面/移动端横向溢出断言与点击闭环验证（测试脚本放系统临时目录，不进仓库）。
- 2026-12-29 补审额外自检点：`first` 默认 `daily` 且 `跳过周日=[0]`；切期中默认 `exam=2026-11-04`、`end=2026-11-06`，把 exam 改成 `end` 时行内报错且不提交；首次多选数学+语文生成 2 张计划卡；`plans` 页「新增学科安排」可添加第三个学科；`cycle-edit` 含年级学期字段与期中日期校验；`plan-new` 空单元校验且行内报错；`plan-detail` 日历周日显示「休」。

## 7. 导出交付：独立单文件（`dist/`）

| 文件 | 说明 |
| --- | --- |
| `dist/review-flat-standalone.html` | **全内联独立单文件交付版**（约 242 KB / 247,303 字节）。把 `styles.css` 全文内联为 `<style>`、`app.js` 全文内联为 `<script>`（放在原 `./app.js` 标签所在位置，即 `</body>` 前，与 `defer` 等效：DOM 已解析完毕才执行），并移除 `<link rel="stylesheet" href="./styles.css">` 与 `<script src="./app.js" defer>` 两个外链标签。除 `<use href="#...">` 引用的页内 SVG 精灵外**零外部请求**（无 CDN、无外链字体、无外链图片、无 `url(...)`、无 `@import`），可直接双击打开，也可单独发给他人（对方不需要目录里的其它文件、不需要起服务）。 |
| `dist/README.txt` | 随包附带的纯文本说明（打开方式 + 17 个 `#demo=` 键直达写法 + 与源三件套的关系，3 行）。 |

- **内容一致性**：`dist/` 只是导出产物，**不是新的源**。独立文件内联的 CSS / JS 与 `styles.css` / `app.js` **逐字节一致**（2026-12-29 补审后 sha256 前 16 位：CSS `824aff14fcd3afd6`、JS `028efe479364d27f`）；HTML 骨架（`meta` / `title` / `lang="zh-CN"` / 无障碍属性 / 原注释 / SVG `<symbol>` 精灵 / 各挂载点）与 `index.html` 完全一致（唯一 `<h1>复习</h1>` 由脚本在 `#main` 内渲染，导出未改动）。**改动了 `index.html` / `styles.css` / `app.js` 后必须重新导出**，否则 `dist/` 会过期。
- **导出方法（零依赖、不引入任何构建工具或依赖）**：规则就是「把 `styles.css` 与 `app.js` 内联进 `index.html`」——读三件套 → 用 `<style>` 块替换 `<link rel="stylesheet" href="./styles.css" />`、用 `<script>` 块替换 `<script src="./app.js" defer></script>` → 断言内联后不再残留 `<link rel="stylesheet">` / `<script src=` / `@import` / `url(...)` / 非 `data:` 的 `<img src` → 写回 `dist/review-flat-standalone.html`。项目内没有既有导出脚本，本次未新增打包器或 npm 依赖。当前 `styles.css` 不含 `</style>`、`app.js` 不含 `</script>`，故无需转义；若将来新增，须先分别转义为 `<\/style`、`<\/script` 再内联，否则会被提前截断。
- **状态直达同样适用**：源原型支持的 **17 个 `#demo=` 键**（`first`、`legacy-progress`、`today`、`partial`、`done`、`rest`、`plans`、`plan-detail`、`plan-new`、`materials`、`cycle-edit`、`settings-module`、`settings-cycle`、`settings-global`、`session`、`fallback`、`today-student`）与**无 hash 默认 `today`** 在独立文件中同样生效，用法不变，例如 `review-flat-standalone.html#demo=cycle-edit`；左下角「原型演示」浮条里的 17 个预设切换也完全可用。
- **交付前实测结论**（本机 Chrome headless + Node 22 内置 `fetch` / `WebSocket` 走 CDP，脚本、临时 profile 与截图只落系统临时目录，未进仓库）：桌面 1280×900 与移动 390×844 两个视口各遍历 17 键 = 34 次加载，全部通过（`h1` 数量恒为 1 且文本为「复习」、`document.styleSheets.length ≥ 1`、`scrollWidth ≤ innerWidth` 无横向溢出、`#demo=` 键解析正确）；`pageerror` / `console.error` / `Log` 报错数**均为 0**。2026-12-29 补审在本地 CDP 复测上述 17 键 × 双视口并额外跑通：`first` 默认 `daily` / `跳过周日=[0]`、期中日期非法拦截与合法生成、数学+语文多学科生成 2 张计划卡、`plans` 页新增学科安排生成第 3 张计划卡、`cycle-edit` 年级字段与期中日期校验、`settings-cycle` 单 dialog 面板切换。旧版独立文件上的交互冒烟结论（周期条修改、首次生成、设置分区）在补审后仍由源三件套测试覆盖；分发 `dist/` 前请按 §7 重新导出并复跑一遍。
- **已知无害差异**：演示浮条内一句提示文案沿用 `app.js` 原文「支持地址栏直达：index.html#demo=today」。在独立文件中地址栏应写作 `review-flat-standalone.html#demo=today`，行为无差别（未改该字符串以保证内联内容逐字节可核对）。

## 8. 2026-12-29 落地性补审修订记录

针对「设计原型内部自洽、但与真实后端契约/边界不一致」的复审结论，本次同步修订了原型、README、`design-system.md`、PRD、ADR 0007 与评审报告：

1. **年级学期与 catalog**：开始卡与周期抽屉补 `gradeTerm` 选择（开始卡默认不选必选，选择写入 `reviewGradeTerm` 偏好）；教材/单元明确由课程 MCP `study-outline` 按学科+年级学期拉取，原型 mock 仅演示；README §4.1.1 写明加载/失败/降级与 `units[]` 结构。
2. **期中日期校验**：默认改为 `期中日期 2026-11-04 < 结束 2026-11-06`（开始/结束默认保持不变）；开始卡与周期抽屉都校验 `开始 < 期中日期 < 结束`，非法时行内报错且禁用保存/提交；映射文档写明 `TermProgress.dates.midterm` 与 `ReviewPlan.endDate` 的关系。
3. **多学科与多计划**：首次多选学科时原型按学科生成多张计划卡；新增「新增学科安排」单屏弹窗补足首次后给其他学科建主计划的入口；接口映射补齐逐科 `progressId/planId` 扇出与部分失败重试约定；周期条修改同步作用于所有主计划。
4. **`custom` 创建条件**：改正「只传 `subject` 即可」的错误说法；专项弹窗学科只列已有周期学科、单元范围至少选 1 个（真实接口还可用已解析材料）；README §4.1.1 给出 `range.unitIds`/`materials` 约束与配额提示。
5. **星期编号**：原型 `skipWeekdays` 统一为接口约定 `0=周日…6=周六`，默认 `[0]` 表示周日休息；界面仍按周一…周日展示；日历/明日预告/周期条均使用同一约定，并在文档醒目标注。
6. **时间轴去硬编码**：`plans` 页时间轴节点改为按当前周期动态计算 `开始 / 期中(仅期中且有效) / 结束`，不再写死 `2026-09-01` 与 `2027-01-16`。
7. **文档去混淆**：PRD/ADR/README 中旧「3 步向导」「6 步计划向导」作为现行流程的描述已替换或标明仅历史；删除旧版验收报告与旧截图，避免后来者按旧页面实现。
8. **原型交互真实 bug 修复**：`handleFieldChange` 之前因 `data-field` 为空提前 return，导致开始卡/专项弹窗的单元与材料勾选实际不更新状态；现已放行 `start-unit / start-mat / plan-new-unit`，专项空单元校验与材料勾选生效（已用 CDP 复测）。
9. **真实代码落地（2026-12-29 后续）**：`apps/dsh-plugin/src/client/index.cjs` 已按本契约完成迁移：`ReviewView` + `StartReviewCard` + `CycleDrawer` + `ReviewSettingsDrawer` + `PlanAddModal` + `PlanNewModal` + `RevTextbookSource`；全局 `SettingsDrawer` 已移除复习分区并剥离保存请求中的 review 字段；`ReviewView` 已移除旧向导。客户端集成测试 `tests/client-v2.test.ts` 覆盖多学科扇出、`gradeTerm`/期中日期校验、新增学科安排、专项 `range.unitIds` 校验、模块内复习设置单 dialog、全局设置 4 区与 `replanRemaining` 不再发送；`npm run check` 全部通过。
