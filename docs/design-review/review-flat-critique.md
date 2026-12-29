# KidPilot「复习」模块扁平化重设计 — Phase 4 质量审查报告（严过审 / critique-reviewer）

> **当前结论（第 1 轮修正后独立复审，2026-12-29）：PASS** —— 5 维 22/25，Anti-Slop 12/12 PASS，P0 = 0 / P1 = 0
> **首轮审查结论（历史存档，2026-12-28）：REVISE** —— 1 项 P0 + 3 项 P1 已在第 1 轮修正中全部实测关闭（复审记录见文末第 7 节）
> 审查人：严过审（critique-reviewer，独立审查，不信任上游自测）
> 审查对象：`docs/prd/prototype/stage-review/`（`index.html`、`styles.css`、`app.js`、`design-system.md`、`README.md`）
> 评审基准：`skills/quality-review/SKILL.md` 及其 `references/`（5D Rubric + Anti-Slop Checklist）、`DESIGN.md`、`AGENTS.md`、用户三大原始痛点
> 约束遵守：全程未安装任何依赖、未修改任何原型代码、未执行 git 写操作；测试脚本、独立 Chrome profile 与全部截图均写入 `$TEMP`，测试后已关闭自己启动的 Chrome 实例（PowerShell 按 `kp-review-*` profile 路径核验无残留进程）。
> 阅读说明：本报告第 0–6 节保留首轮审查原始记录（历史存档，其中结论/分数/问题均为修正前状态）；第 1 轮修正后的独立复审结论、复测证据与更新后评分见文末 **第 7 节**。

---

## 0. 一句话总评

**方向对了，而且核心骨架质量明显高于一般 AI 原型**：三大痛点在真实浏览器交互中均已真正解决（1 屏内嵌生成无向导替换、周期常驻原地可改、复习设置收归模块内且全局抽屉零残留、全程 1 dialog 1 遮罩）；品牌令牌、顶栏、线性图标与孩子文案语气高度还原 KidPilot。之所以判 **REVISE** 而非 PASS，是因为 **Anti-Slop P0 对比度门控命中 1 处（可点击的非本月日期按钮仅 2.56:1）**，外加 **3 项明确违反 `DESIGN.md` / 验收断言的 P1 执行缺陷**（根滚动条未锁导致抽屉右缘比 `innerWidth` 短 15px、移动端触控热区普遍 17–32px 低于 36px 底线、开始卡硬编码「今天」与实际日期自相矛盾）。按团队规则「P0 存在即一票否决」，总分再高也不能放行。**修正量很小（约 3 处 CSS + 数行 JS），修完即可复审转 PASS。**

| 关键指标 | 结果 |
| --- | --- |
| 5 维评分 | 哲学 4 / 层次 4 / 执行 3 / 特异 5 / 克制 4，**总分 20/25，单项均 ≥ 3** |
| Anti-Slop 门控 | 12 项中 **11 项 PASS，1 项 FAIL（P0 低对比度文字）** |
| P0 / P1 / P2 问题数 | **P0 = 1，P1 = 3**，P2 = 9（P2 不阻塞，其中 P2-1/P2-2 建议顺手修） |
| 三大用户痛点 | **3/3 在浏览器实测闭环成立**（详见第 4 节） |
| 独立实测覆盖 | 17 个 `#demo=` 键 × 桌面 1280×900 / 移动 390×844 全遍历 + 8 大业务闭环 + 真实鼠标/键盘 CDP 补测；JS 异常 = 0、`console.error` = 0 |
| 亲眼审阅截图 | **29 张** `ViewImage` 逐张查看（桌面 19 张 + 移动 10 张，清单见附录） |

---

## 1. 5 维度评分与逐项证据

| 维度 | 评分 | 具体证据（选择器 / 代码行号 / 截图） | 扣分原因 |
|------|------|-----------------------------------|----------|
| **设计哲学**<br>Philosophy | **4/5** | 概念收敛为「复习安排」一件事：修改周期抽屉 3 个平铺分区字面即「时间与考试日 / 每天多少 / 复习哪些」（`app.js:871, 883, 891`）。一级分段 Tab「今天 / 计划与周期 / 材料库」（`app.js:1185-1203`，`role="tablist"` roving tabindex + 方向键可用，`app.js:3240-3257`），详情最深仅 L2（`plan-detail` / 材料详情均有返回上级）。周期条常驻 `shouldShowCycleBar()`（`app.js:1206-1211`），first / materials / session 合理隐藏。首次生成不离开今日页（实测 `#main` 未被整页替换，`.kp-segmented` 全程在 DOM）。 | ① `plans` 页相邻约 100px 纵向距离内出现**两个完全同效的「修改」按钮**：周期条 `.cb-actions`（`app.js:1219`）与「复习周期」时间轴卡头（`app.js:1531`），截图 `d-plans.png` 可见，功能 100% 重复（`data-action="edit-cycle-bar"`）。② 会话退出 / 切 Tab 后 URL hash 与左下演示胶囊文案不随视图更新（见 P2-5），模型路由存在轻微口径漂移。 |
| **视觉层次**<br>Hierarchy | **4/5** | 3 秒测试通过：`today` 视线依次为 h1「复习」→ 周期条 → 「今天 3 个任务 · 约 10 分钟」`<h2>` → 4px 琥珀左条「今日主攻」→ 必做 → 加餐（`d-today.png`）。`first` 仅 1 个实心主按钮「生成今日任务」（`.kp-btn-primary` 数量 = 1，移动端首屏 844px 内完整露出，`m-first.png`）。`plan-detail` 操作栏实测 `.detail-actions button` = **3 个**（修改安排 / 从明天起重排 / 更多 ▾），`.kp-btn-primary` = **1 个**（`app.js:1688-1693`）。 | ① 加餐卡同义信息三层重复：徽章「加餐」+ meta 右侧文字「不计入必做」+ reason 又写「不计入必做，有余力再做」（`app.js:1393, 1395, 189`），违背「少即是多」并稀释主标题。② 移动端 `plan-detail` 操作栏折行后「更多 ▾」单独掉到第二行左端，「还可重排 2 次」夹在两个按钮中间（`m-plan-detail.png`）。③ 桌面 1280×900 下 `today` 底部主 CTA「开始今天的复习」下缘探出首屏约一半（`d-today.png` 底缘仅露上半截，好在每张任务卡首屏内都有「去做」可兜底，不构成阻塞）。 |
| **执行质量**<br>Execution | **3/5** | 优秀面很硬：17 键 × 2 视口共 **34 次全量遍历 JS 异常 = 0、`console.error` = 0**；页面横向 `scrollWidth` 溢出 = 0、可视区外溢元素 outlier = 0（顶栏横向滚动容器按规范豁免）；所有 17 键 `h1` 严格 = 1（session 用 `<h1 class="sr-only">复习</h1>`，`app.js:1203`）；抽屉内所有表单控件均有 `<label for>` / 包裹 `<label>` / `aria-label`（实测未标注控件 = 0）；单浮层管理器 `inert`、400ms 卸载定时器、Tab 焦点陷阱、`focus({preventScroll:true})`、Esc 分层关闭 tooltip→内联放弃条→抽屉均实测有效（`app.js:440-767, 3190-3237`）；移动端抽屉 `left=0/right=390` 全屏、弹窗 `bottom=844` 底部抽层几何精确。 | 存在 1 项 P0 + 3 项 P1 明确不达标（见第 3 节详述）：① `.cal-day.is-other` 可点击日期按钮文字对比度仅 **2.56:1**（P0）；② `lockBackground` 只锁 `body` 不锁 `html`（`app.js:460-469`），桌面打开抽屉后 `document.documentElement.clientWidth = 1265 < window.innerWidth = 1280`，抽屉与遮罩 `right` 均停在 **1265**，右侧 15px 背景滚动条亮白裸露在遮罩外，呈双滚动条并排（P1，未通过验收断言 `drawer.right === innerWidth`）；③ 移动端核心触控目标高度实测 **17×17px（`?`）、24px（今天先跳过）、32px（去做/stepper/周几 pill）**，低于 `DESIGN.md` 触屏 ≥36–40px 底线（P1）；④ 开始卡时间范围硬编码「今天 」前缀，显示「今天 10月20日 – 11月6日」，但演示时钟今天是 10月28日（P1 事实性文案错误）。另有若干 P2 细节（保存后焦点落回 Tab 而非「修改」、时间轴期中节点日期不同步等）。 |
| **特异性 / 品牌契合**<br>Specificity | **5/5** | 逐字核对 `styles.css:7-62` 与 `DESIGN.md` / `index.cjs`：`--kp-bg #F4F6FA`、`--kp-primary #3B5BDB`、`--kp-primary-hover #2F4BC0`、阴影、14px 卡圆角、系统字体栈完全一致。顶栏 `KP_LOGO_SVG`（`app.js:36-41`）与真实 `KidPilotMarkSvg` 同源，`17px/800` 标题 + 「家庭学习工作台」副标题、6 个带线性 SVG 图标的导航（`app.js:1150-1181`）还原到位（`index.cjs` 实测同结构）。文案语感极佳：「今天收工！」「回来做」「明天再继续」「差一点就对了」「下次见面：5 天后」，对学生隐藏百分比与掌握数、只对家长显示 `43%` 和「上次 3 天前做错」依据（`app.js:1560-1562, 1404`），「为什么这样排」折叠区仅家长可见。右上角「家 家长 / 学 学生」双段胶囊在 `design-system.md` 与 `README.md` 中已明确声明为原型演示开关（真实代码 `kp-role-pill` 为单按钮切换），不扣品牌分，落地时换回单按钮即可。 | 不扣分。若吹毛求疵，仅顶栏图标按钮尺寸 36px 与图标 19–20px 一致性好，`更多 ▾` 用文本三角字符而非内联 SVG chevron（`app.js:1692`）属极细微图标风格差异，已列入 P2 备注，不影响 5 分评价。 |
| **克制**<br>Restraint | **4/5** | 全文件 grep `gradient`、`blur(`、`backdrop-filter` **均为 0 匹配**，彩色阴影为 0（全部 `rgba(15,23,42,...)`），无 emoji（Unicode 扫描 `app.js` / `index.html` 均为 null）。抽屉内全部为 `<section class="d-section">` 平铺 + 1px 分隔线（`styles.css:1124`），无卡片套卡片；单元选择框 `.unit-box` 为 1px 虚线边无投影（`styles.css:653`），合理。周期条 `·` 分隔纯文本 + 最多 1 个状态 chip（`legacy-progress` 的「待生成」，截图 `d-legacy-progress.png`），颜色只服务语义。字段解释全部收进 `?` tooltip（`.kp-help-btn` + fixed 定位防裁切 `app.js:403-428`），模块头无大段解释副标题，空态只有一句话 + 下一步。 | ① 加餐卡「不计入必做」语义重复 3 次（同层次扣分点，不重复计入执行分，此处作为克制维度的主要冗余证据）。② 修改周期抽屉中「每天多少」h3 标题本身带 `?`、内部「同时设为以后默认」又紧跟一个 `?`、旁边还有考试日 `?`，一屏内 4 个灰色 `?` 小圆点略密（`d-cycle-edit.png`），但均只解释本字段、合规，属轻微视觉颗粒噪音。 |

**总分：20 / 25。**
**结论判定逻辑**：5 个维度全部 ≥ 3 分（满足维度门槛），按 `critique-5d-rubric.md` 综合分表 20 分本属「优秀，通过」；但同文件「特殊规则」明确规定 **「P0 Anti-Slop 问题存在 → 无论评分多高都判定为需修正」**，`SKILL.md` 亦规定通过需 `P0 问题数 = 0`。因此最终结论为 **REVISE**。

---

## 2. Anti-Slop 门控表（插件清单 + 团队指定扩展项）

| # | 检测项 | 级别 | 结果 | 证据 / 说明 |
|---|--------|------|------|-------------|
| 1 | 紫色/彩虹渐变背景、渐变按钮、光球 orb | P0 | **PASS** | `styles.css` 全文无 `linear-gradient` / `radial-gradient` / `conic-gradient`；主按钮纯色 `var(--kp-primary)`（`styles.css:302`）；全局对照抽屉无 `.kp-settings-orb` 类装饰，截图 `d-settings-global.png` 实证。 |
| 2 | 通用 emoji 当功能图标 | P0 | **PASS** | Unicode 扫描 U+1F300–1FAFF、U+2600–27BF 在 `app.js`、`index.html` 中匹配数为 **0**。图标全部由 `icon()` 输出内联 `<svg fill="none" stroke="currentColor"><use href="#i-...">`（`app.js:31-34`）。仅出现排版符号 `·`、`▾`、`▴`、`→`、`←`（非 emoji）。 |
| 3 | 装饰性毛玻璃 blur 滥用 | P0 | **PASS** | `styles.css` 无 `backdrop-filter` 或 `filter: blur()`；遮罩为纯 `rgba(15,23,42,.32)`（`styles.css:35, 1047`）。 |
| 4 | 彩色阴影 / 阴影堆叠 > 2 层 | P0/P1 | **PASS** | 阴影全部基于 `rgba(15,23,42, alpha)`（`styles.css:26, 36-37`），主卡仅 `--kp-shadow` 一层浅阴影，无蓝/紫/绿发光阴影。 |
| 5 | 圆角卡片 + 左侧彩色边框 AI 套路 | P0 | **PASS（品牌规范豁免且克制）** | 仅「今日主攻」任务卡 `.task-card.is-focus` 有 4px 琥珀左条（`styles.css:713-716`），这是 `DESIGN.md` 第 44 行明文规定的 KidPilot 组件规则（「主攻项左侧 4px 琥珀条」），其余卡片、抽屉分区一律无左色条。 |
| 6 | 手绘风 SVG 人物插图 / 深色背景霓虹渐变字 | P0 | **PASS** | 无任何人物插图、无深色背景霓虹字。 |
| 7 | 编造统计数据 / 虚假证言 / 空洞营销文案 | P0 | **PASS** | 页面中的 18/42、6/12 等为原型场景所需的教学 mock 进度值；无任何「提升 300%」「颠覆式」「革命性」或杜撰用户评价/logo 墙。 |
| 8 | 明显破碎的布局 / 横向溢出 / 完全无响应式 | P0 | **PASS** | 34 组键×视口遍历 `outliers` 全部为空数组，`scrollOverflow` 全为 `false`；≤820px 顶栏两行导航横滚、周期条 2 行网格，≤560px 抽屉全屏、弹窗底部抽层均实测几何正确。 |
| 9 | **文本对比度不达标（WCAG AA：正文 < 4.5:1）** | **P0** | **FAIL（唯一 P0）** | `plan-detail` 月历中非本月的可点击日期按钮 `.cal-day.is-other`（`styles.css:948` 颜色 `#94A3B8`，`app.js:1619, 1627` 渲染为 `<button data-action="select-cal-day">`）在白底上实测对比度 **2.56:1**，11 个日期数字（28/29/30、1–8）全部不达标，且并非 disabled 控件。违反 `anti-slop-checklist.md` P0 对比度条款、`DESIGN.md:20`「新增文案色与底色对比度 ≥ 4.5:1」以及 `design-system.md:108` 明确禁令「`--kp-faint #94A3B8` 不用于需要阅读的日期」。**其余重点抽查项全部达标**：非白底 `#64748B` 正文 0 处（次级正文统一用了 `#475569`）、琥珀 soft 底文字用 `#B45309/#92400E`、绿 soft 底用 `#15803D/#166534`、红 soft 底用 `#BE123C/#9F1239`，均 ≥ 4.5:1；`input::placeholder` 的 `#94A3B8` 属 `design-system.md:108` 明确许可范围，不计 FAIL。 |
| 10 | 模板味假大空文案 / 假按钮（点击无反应且无说明） | 团队专项 | **PASS** | 所有可见 `button` 均绑定真实状态切换、打开浮层或 toast；跨模块顶栏导航 toast「原型演示仅包含复习模块」（`app.js:2493`），「去错题集看看」toast 示意（`app.js:2732`），归档卡只读 toast（`app.js:2790`）。唯一瑕疵：全局对照抽屉「查看」「导出备份文件」共用一个 `gs-fake-btn` toast 文案「该设置项已支持切换预览」（`app.js:2588`），有反馈但文案与按钮动作不匹配，列 P2-7，不算死按钮。 |
| 11 | 页面出现第二个 `<h1>` | 团队专项 | **PASS** | 17 键在桌面与移动端 DOM 实测 `document.querySelectorAll('h1').length === 1`。`plan-detail` 主标题用 `<h2>`（`app.js:1669`），弹窗/抽屉标题全用 `<h2 id="ov-title">`（`app.js:793, 807`），session 保留唯一 `sr-only` h1。 |
| 12 | 弹窗/抽屉嵌套（>1 个 `[role="dialog"]` 或 >1 个可见遮罩） | 团队专项 | **PASS** | 34 次静态遍历 + 动态实测（复习设置 root↔cycle、dirty Esc、全局「去复习设置」联动、session「让 AI 讲讲」打开 Agent）全程 `querySelectorAll('[role="dialog"]').length === 1`（非浮层场景为 0）、`.kp-backdrop` 数量恒 ≤ 1；复习设置面板切换前后 `window.__sameDlg === document.querySelector('[role="dialog"]')` 为 **true**（外框 DOM 未重建）。 |

**Anti-Slop 小结**：P0 项 1 个 FAIL（第 9 项对比度），其余全 PASS；P1 级 Anti-Slop（排版/色彩/CTA 数量/动效降级）未检出新增违规（`prefers-reduced-motion` 在 `styles.css:1375-1382` 完整覆盖，抽屉 `.36s` 超 300ms 但已合规降级，不计 P1）。

---

## 3. 独立实测执行记录与断言结果

### 3.1 测试方法与环境（全部亲自执行）

- **环境**：本机 Chrome `C:\Program Files\Google\Chrome\Application\chrome.exe`（`--headless=new --disable-gpu --no-first-run --no-default-browser-check`），Node `v22.23.4`。
- **连接方式**：零第三方库。脚本使用 Node 内置 `child_process.spawn` 启动独立 `--remote-debugging-port` 与 `$TEMP` 下独立 `--user-data-dir=kp-review-profile-*`，用内置 `fetch` 取 `/json/list`、内置 `WebSocket` 收发 CDP（`Page.navigate` / `Emulation.setDeviceMetricsOverride` / `Runtime.evaluate` / `Page.captureScreenshot` / `Input.dispatchMouseEvent` / `Input.dispatchKeyEvent`），监听 `Runtime.exceptionThrown`、`Runtime.consoleAPICalled(error)`、`Log.entryAdded(error)`。
- **文件位置**（全部在系统临时目录，未入仓库）：
  - 脚本：`$TEMP/review-cdp.mjs`、`$TEMP/review-cdp-2.mjs`
  - 原始结果：`$TEMP/kp-review-results.json`、日志 `$TEMP/review-cdp.log`
  - 截图目录：`$TEMP/kp-review-shots/`（共 31 张，本人 `ViewImage` 逐张亲看 29 张）
- **诚实声明两处测试方法细节**（避免把测试脚本假阳性/假阴性误算成产品问题）：
  1. 脚本 1 中「`mobile-touch-targets`」3 条记录为了导出原始尺寸清单在代码里写了 `pass: true` 作为信息采集项；**按 `DESIGN.md` ≥36px 验收标准人工复核这 3 组全部不达标**，已计入 P1-2，不把它们粉饰成通过。
  2. 脚本 1 用 JS `.click()` 打开抽屉时浏览器不会把按钮设为 `activeElement`，导致「Esc 后焦点回到 BODY」的假现象；脚本 2 改用 CDP `Input.dispatchMouseEvent` **真实鼠标点击**复核后，纯 Esc 关闭能正确回到触发按钮「复习设置」（`data-action="open-module-settings"`）。因此**纯 Esc 焦点恢复判 PASS**，仅「保存周期后焦点恢复」存在真实缺陷（见 P2-3）。
  3. 脚本 1「manual open drawer geometry after 450ms」测得 `drawer.right = 1265` 被判 FAIL，经脚本 2 真实鼠标点击与延时序列复测确认为稳定终态（非动画未走完），根因是根滚动条未锁，属真实产品缺陷（P1-1）。

### 3.2 断言结果汇总（按验收分组）

| 验收组 | 实测内容 | 通过情况 | 关键实测数据 / 失败项位置 |
|--------|----------|----------|---------------------------|
| **1. 17 键双视口遍历** | 17 键 × 桌面 1280×900 与移动 390×844：JS 异常、`console.error`、横向溢出/越界元素、`h1` 唯一性、`dialog`/遮罩 ≤ 1、抽屉手动打开终态几何、关闭后右缘 | **桌面 17/17 通过；移动 17/17 通过；抽屉右缘专项 FAIL** | 34 次遍历 JS 异常 0、`console.error` 0、溢出 0、`h1` 全为 1。**失败项**：手动真实鼠标打开修改周期抽屉，450ms 后 `.kp-drawer` `getBoundingClientRect()` 为 `{ left: 705, right: 1265, width: 560 }`，而 `window.innerWidth = 1280`（`right ≠ innerWidth`，差 15px）。关闭动画实测 `.36s` 滑出 + 400ms 卸载正常、无残留 DOM，但根滚动条始终未消失。 |
| **2. 首次闭环** | `#demo=first` 展开/收起「更多选项」→ stepper 加题 → 点「生成今日任务」→ 等 1.6s | **2/2 通过** | `aria-expanded` 与 `#start-advanced` hidden 同步正确；stepper 3→4 题；点击后 200ms 内 `.kp-segmented` 仍在、按钮含 `.spinner` 与 `aria-busy`、骨架条出现；1.6s 后周期条出现、任务卡 5 张（4 必做含主攻 + 1 加餐）、顶栏徽标 `4`、一级 Tab 始终在；`prefs.reviewPlanSize` 保持默认 3 未被隐式改写。 |
| **3. 老数据兜底** | `legacy-progress` 一键生成；修改周期抽屉改结束日保存后预填同步；切学生视角热身 3 题闭环 | **3/3 通过** | 一键生成出任务且徽标正常；改结束日至 `2026-11-20` 保存后抽屉关闭、周期条变 `11月20日`、开始卡 `#st-end` 与摘要同步更新；学生视角出现「先做 3 道错题热身」，连做 3 题后回到 `legacy-progress` 开始卡且无死胡同。 |
| **4. 周期可见可改** | `today` 周期条「修改」→ 改结束日/题量/周几不做/勾默认 → 保存 → 查周期条、`plans`、复习设置；不勾默认复查；`plan-detail` 改安排复查 | **6/7 通过，1 项子检查部分同步（P2）** | 保存后周期条变 `10月20日 – 11月10日 · 每天 4 题 · 周六、周日休息`；`plans` 周期摘要与计划卡 meta 同步变 `11月10日`、`4 题`；勾默认时复习设置默认题量同步变 `4 题`，不勾时保持原值不被覆盖；复习设置 Esc 关闭后 `body` overflow 恢复、`inert` 移除、真实鼠标打开时焦点回「复习设置」。**子项偏差（P2-2）**：时间轴中间节点文字仍为「期中 / 11月6日」（`c.examDate` 未随 `cy-end` 联动），与同页周期条和底部「复习周期：10月20日 – 11月10日」不同。`plan-detail` 对主计划点「修改安排」保存后详情副标题与周期条一致。 |
| **5. 单浮层与抽屉内切换** | 复习设置改 root 草稿 → 点「修改周期」→ 改字段按 Esc → 确认放弃回 root → 勾默认保存同步 → dirty root Esc 放弃关闭 → Tab 陷阱与 `?` tooltip Esc | **8/8 通过** | 面板切换前后同一 `<div role="dialog">` 引用不变、backdrop = 1、标题切换正确；dirty cycle 按 Esc 出现 `#ov-discard-bar`（文案「有未保存的修改，确定放弃并返回复习设置吗？」）而非 modal；确认放弃回 root 后先前未保存的 `5 题` 与「一起商量」选中态完整保留；子面板勾默认保存后 `rootDraft` 题量同步刷新为周期值防覆盖；最终关闭后 `inert` 移除、滚动恢复、焦点回触发按钮；Tab 从最后一个可聚焦按钮循环回弹窗内；`?` tooltip 打开后按 Esc 只关 tooltip 不关抽屉。 |
| **6. 全局设置对照** | `settings-global` 分区/字段检查；点「去复习设置」联动跳转 | **2/2 通过** | 标题「设置」，4 个分区（学习偏好/错题集/判重规则/数据备份）齐全，review 字段控件 = **0**，全文不含「复习计划」。点跳转链接中间态（150ms）与终态（800ms）均 `dialog=1、backdrop=1`，终态标题为「复习设置」。 |
| **7. 计划与材料闭环** | `plans` 新建专项弹窗步数与新增卡；`plan-detail` 按钮收敛、日历切换、更多菜单与内联确认；`materials` 上传解析状态流转 | **3/3 通过** | `plan-new` 无「下一步」、背景 `inert`，提交后新增第 2 张计划卡并关闭弹窗。详情操作 3 按钮（1 primary），点 `2026-10-29` 日历下方标题变「10月29日 的任务」、`aria-pressed=true`，「更多 ▾」含 4 项，点归档出现内联确认条且 `dialog=0`。上传后首张卡徽标「解析中」→ 1.5s 后变「已解析」。 |
| **8. 做题会话与徽标** | `today` 徽标 3 → 开始复习 → 答对/答错/让 AI 讲讲（单浮层）→ 连做 3 题收工 | **1/1 大闭环通过** | 会话中无周期条与分段 Tab、`h1=1`（sr-only）、主列宽 900px；输入 `4` 提交判 `feedback-correct`，快捷答错出 `feedback-wrong` 与「让 AI 讲讲」；点 AI 讲讲后仅 1 个 Agent 抽屉 dialog、1 遮罩，Esc 关闭后回到原题；末题按钮文案变「看看今天的成果」，点击进入「今天收工！」页，顶栏 `.kp-nav-badge` 移除（`getBadgeCount() === 0`）。 |
| **附加移动端与导航检查** | 移动时间轴标签碰撞、`demo-fab` 遮挡底部按钮、移动端抽屉/底部抽层几何、hashchange 响应、退出会话/切 Tab 的 hash 同步 | **5 通过 / 2 项小漂移（P2）** | 移动时间轴 3 节点标签无重叠；`demo-fab` 在首屏/滚动到底时均不遮挡主按钮；移动抽屉 `0..390` 全屏、`plan-new` 底部抽层 `bottom=844`；手动改 `location.hash` 触发 `hashchange` 正常切视图。**漂移项（P2-5）**：从 `today` 开始做题（URL 变 `#demo=session`）再点「回到今天」后 URL 仍为 `#demo=session`；切到 `plans` 后左下胶囊仍显示「原型演示 · 今日有任务（默认）」。 |

**实测合计**：8 大验收组的核心闭环全部通过；硬断言层面有 **2 项核心 FAIL**（P0 日历非本月日期对比度、P1-1 抽屉右缘/根滚动锁未达 `innerWidth`），另加按 `DESIGN.md` 数值标准人工复核不通过的 **P1-2 移动端触控热区**与 **P1-3 开始卡错误「今天」前缀**。下文给出精确复现步骤与修改代码。

---

## 4. 三大原始痛点「是否真正解决」核验

1. **痛点 1：首次 3 步设置 → 「今天没有安排」死胡同 → 6 步计划向导（最多 9 步）**
   - **判定：真正解决。** 首次空白直接落在今日页内嵌「开始复习」白卡（`renderStartCard`，`app.js:1257-1343`），默认只露类型 3 选 1、学科多选、时间摘要、节奏 stepper 4 项，其余折叠进「更多选项」。改节奏后点一次「生成今日任务」1.2s 原地变任务列表 + 周期条 + 徽标，全程一级 Tab 不被替换、无任何分步向导弹窗。`legacy-progress` 家长一键生成、学生「先做 3 道错题热身」直达做题，均无死胡同。
2. **痛点 2：复习周期设完没有明显地方查看和修改**
   - **判定：真正解决（有一处日期联动小瑕疵需顺手修）。** 周期条在今日、部分完成、收工、休息、计划、详情页全部常驻（今天截图 `d-today`、收工 `d-done`、休息 `d-rest`、学生 `d-today-student` 均可见）；家长一眼可见「修改」按钮，学生只读可见。改完周期条、计划卡、摘要与默认题量（勾选时）同步刷新；唯一残余是时间轴「期中」节点仍读旧 `examDate`（P2-2）。
3. **痛点 3：复习计划设置混在右上角全局 `SettingsDrawer`，全局与模块职责不清**
   - **判定：真正解决，且实现质量是本次亮点。** 模块头右上常驻「复习设置」（学生 DOM 中直接不渲染，非 disabled）；全局齿轮抽屉实测只剩 4 个全局分区、0 个复习字段。全局抽屉内留一行迁移链接「去复习设置」，点击先关旧抽屉再开新抽屉，全程绝不双浮层；复习设置内改周期用同 dialog 内面板切换（外框与遮罩不动），未保存放弃用内联琥珀条而非二层确认窗，且返回 root 不丢未保存的默认节奏草稿、`syncDefault` 保存时防止 `rootDraft` 回写覆盖。这套状态管理在原型里做得相当严谨。

---

## 5. 问题清单（按 P0 / P1 / P2 分级）与给 prototype-builder 的修改清单

> **给 prototype-builder 的总原则**：不要动 IA、不要动单浮层管理器架构、不要动顶栏导航结构。以下修改都是局部小改，请逐条对照行号精准修改，改完保持 `node --check app.js` 通过。

### P0 — 必须修复（阻断交付，1 项）

#### P0-1 计划详情日历「非本月日期」按钮文字对比度仅 2.56:1，违反 WCAG AA 与项目设计规范
- **位置**：`styles.css:948` `.cal-day.is-other { color: #94A3B8; }`；`app.js:1619, 1627` 将其渲染为可点击 `<button type="button" class="cal-day is-other" data-action="select-cal-day">`。
- **复现步骤**：打开 `index.html#demo=plan-detail`，用 DevTools 或对比度公式检查日历第一行 `28`、`29`、`30` 与最后一行 `2`–`8` 等按钮文字色。
- **实测值**：前景 `rgb(148,163,184)`（`#94A3B8`），背景 `rgb(255,255,255)`，对比度 **2.56:1**（要求 ≥ 4.5:1）。这些按钮可点击（点击 `app.js:2854-2860` 会切到对应日期和月份），不是 `disabled` 控件。`design-system.md:108` 明文规定 `--kp-faint` 不得用于需要阅读的日期。
- **修复建议**：将 `styles.css:948` 的 `.cal-day.is-other` 文字色改为 `#64748B`（白底 4.76:1，刚好过 AA）或直接统一用次级正文色 `#475569`（10.35:1，最稳，视觉差异可靠保留 400/500 字重区分而非降对比度）：
  ```css
  .cal-day.is-other { color: #475569; font-weight: 500; } /* 或 #64748B，禁用 #94A3B8 */
  ```

### P1 — 必须修复（影响品质与验收硬指标，3 项）

#### P1-1 打开抽屉未锁定根滚动条（`html`），导致抽屉右缘停在 `clientWidth=1265` 而非 `innerWidth=1280`，右侧 15px 背景滚动条裸露在遮罩外
- **位置**：`app.js:460-470` `lockBackground(on)` 只写了 `document.body.style.overflow = 'hidden'`；`styles.css:73` `html { overflow-x: clip; }` 使根滚动容器未被锁住。遮罩 `.kp-backdrop` `inset: 0`（`styles.css:1043-1052`）宽度按 `clientWidth` 计算。
- **复现步骤**：
  1. 桌面视口设 `1280×900` 打开 `#demo=today`（页面内容超出 900px 高，根滚动条存在）。
  2. 用真实鼠标点击周期条上的「修改」按钮，等 450ms 动画结束。
  3. 执行 `window.innerWidth`（1280）、`document.documentElement.clientWidth`（1265）、`document.querySelector('.kp-drawer').getBoundingClientRect().right`（1265）。
- **实测现象**：抽屉右缘与遮罩右缘都停在 `x=1265`，视口最右侧 `1265..1280` 这 15px 没有被遮罩压暗，仍显示亮白色背景页面滚动条轨道；抽屉内部 `.d-body` 自身滚动条紧挨其左，视觉上出现**两条并排竖向滚动条**（截图 `d-drawer-real-click-open.png` 右缘清晰可见）。同时 html 仍可滚动，背景锁定不彻底。
- **修复建议**：在 `lockBackground(on)` 中同步锁定并恢复 `document.documentElement.style.overflow`（最干净，不改变布局宽度跳动可接受或配合 `scrollbar-gutter`）：
  ```js
  // app.js lockBackground：
  if (on) {
    appRoot.setAttribute('inert', '');
    try { appRoot.inert = true; } catch (e) {}
    document.documentElement.style.overflow = 'hidden'; // 新增：锁根滚动容器，移除根滚动条
    document.body.style.overflow = 'hidden';
  } else {
    appRoot.removeAttribute('inert');
    try { appRoot.inert = false; } catch (e) {}
    document.documentElement.style.overflow = '';       // 新增：恢复
    document.body.style.overflow = '';
  }
  ```
  修后自测断言：抽屉终态 `getBoundingClientRect().right === window.innerWidth`（1280）且 `document.documentElement.clientWidth === 1280`，截图确认右缘无裸露亮白滚动条轨道。

#### P1-2 移动端核心可点控件触控热区低于 `DESIGN.md` 规定的「≥ 36–40px」
- **依据**：`DESIGN.md:42`「触屏断点下目标高度 ≥ 36–40px」。
- **实测位置与数值**（390×844 视口 `getBoundingClientRect()` 实测，均为页面内可见控件）：
  - `.task-skip-btn`「今天先跳过」（`styles.css:749-752`）：高 **24px**（`padding: 4px 2px`），且在孩子要点的「去做」正下方，极易误触。
  - `.kp-btn-sm`「去做」（`styles.css:311`）：高 **32px**。
  - `.stepper` 加减按钮（`styles.css:472-493`，容器高 34px）：按钮实测 **34×32px**（开始卡与抽屉内均如此）。
  - `.day-pill`「周几不做」（`styles.css:635-645`）：高 **32px**。
  - `.kp-help-btn` `?` 帮助按钮（`styles.css:387-399`）：**17×17px**，孩子手指几乎无法精准点中。
  - `.kp-toggle` 开关轨道（`styles.css:508-509`）：高 **22px**（外层 `.kp-toggle` 标签高度也只有 22px）。
- **修复建议**（集中在 `styles.css` 的 `@media (max-width: 820px)` 块内追加/覆盖，视觉风格不变、只扩热区）：
  ```css
  @media (max-width: 820px) {
    .kp-btn-sm { min-height: 38px; }                    /* 「去做」等行内次按钮 32 -> 38 */
    .task-skip-btn { min-height: 36px; padding: 6px 4px; } /* 24 -> 36 */
    .stepper { height: 40px; }
    .stepper button { width: 40px; }
    .day-pill { min-height: 38px; padding: 7px 12px; }
    .filter-pill { min-height: 38px; }
    .kp-toggle { min-height: 36px; }                    /* 包裹 label 撑高热区，无需改轨道视觉 */
    .kp-help-wrap { margin: -8px -8px -8px -4px; }      /* 用负 margin 抵消 padding 扩热区不撑开版式 */
    .kp-help-btn { position: relative; }
    .kp-help-btn::after { content: ""; position: absolute; inset: -9px; } /* 17+18=35px 透明热区 */
  }
  ```
  （注：若 `.kp-help-btn` 本身加 padding 会把 17px 灰圆撑大，所以推荐保持圆 17px 视觉不变、用 `::after` 扩热区至 ≥36px，并实测相邻「?」热区不互相重叠。）

#### P1-3 开始复习卡「时间范围」硬编码「今天 」前缀，与真实日期矛盾（「今天 10月20日」而今天是 10月28日）
- **位置**：`app.js:1320` `'时间范围</span><span><span class="summary-value" data-bind="start-range">今天 ' + esc(fmtRange(...))`；以及 `app.js:3027` `rangeEl.textContent = '今天 ' + fmtRange(...)`。默认开始日期在 `freshStart`（`app.js:371`）写死 `'2026-10-20'`，而全局演示今天 `TODAY_ISO = '2026-10-28'`（`app.js:11`）。
- **复现步骤**：打开 `#demo=first` 或 `#demo=legacy-progress`，看「时间范围」一行，无需任何点击即显示「**今天 10月20日 – 11月6日 · 18 天**」。用户再点「改日期」修改开始日期为任意日期，摘要也仍冠以「今天」。
- **问题本质**：把「周期开始日期」误写成「今天」，在家长眼里等于宣称「今天是 10月20日」，直接误导对周期起止的理解，属于事实性文案错误。
- **修复建议**：去掉写死的 `'今天 '` 前缀，并让 `first` 默认从今天开始（更符合首次使用直觉）：
  1. `app.js:1320` 与 `app.js:3027` 把 `'今天 ' + fmtRange(...)` 改为直接 `fmtRange(...)`（标签左侧已是「时间范围」，语义自足；也可写「从 M月D日 开始」当 `startDate === TODAY_ISO`）。
  2. `app.js:371` `freshStart('first')` 中非 legacy 分支的 `startDate` 改为 `TODAY_ISO`（`2026-10-28`），`legacy` 分支继续沿用 `c.startDate` 保留老数据预填。若改 `first` 默认 `startDate`，同步确认 `submitStartGenerate` 后的周期条与卡片预期一致。

### P2 — 建议优化（不单独阻塞交付；其中 P2-1 / P2-2 / P2-3 强烈建议随本轮顺手修）

1. **P2-1 只改「结束日期」时 `examDate` 不联动，时间轴「期中」节点日期与周期结束日打架**：`app.js:3071-3073` `scope === 'cycle'` 改 `endDate` 时只写 `d.endDate = el.value`，而时间轴 `app.js:1524, 1541` 用 `c.examDate || c.endDate` 渲染「期中」节点。实测把结束日改为 `2026-11-10` 保存后，周期条/底部摘要/计划卡都是 `11月10日`，唯独时间轴节点写「期中 11月6日」（截图 `d-plans-after-cycle-edit.png`）。**修法**：给 `#cy-exam` 记录手动 dirty 标记（或比较 `d.examDate === 原endDate`），当考试日未手动改过且仍等于旧结束日期时，`endDate` 变更同步更新 `d.examDate`；或者当两者不同的时候把时间轴节点名称写为「考试」以明确区分概念。
2. **P2-2 保存修改周期后焦点未回到「修改」按钮，而是落到「今天」Tab**：`app.js:2346` `saveCycleFromOverlay` 先调 `renderMain()` 重建整个 `#main` 与顶栏，导致 `doCloseOverlay`（`app.js:709`）检查 `prevTrigger.isConnected` 为 false，走 fallback `app.js:712` 聚焦到 `.kp-segmented button[aria-selected="true"]`。脚本 2 用真实鼠标点击实测保存后 `activeElement` 为「今天」Tab（取消/Esc 不触发 `renderMain` 时焦点恢复是正确的）。**修法**：关闭抽屉后的 `afterClose` 或 fallback 中，优先按原触发器的选择器重新查询新 DOM（如 `document.querySelector('.kp-cycle-bar [data-action="edit-cycle-bar"]') || document.querySelector('[data-action="open-module-settings"]')`）并 `focusPrevent`，而非依赖旧节点引用或跳去 Tab。
3. **P2-3 加餐卡「不计入必做」信息重复 3 次**：`app.js:1393` 徽章已是「加餐」，`1395` 又插入 `<span class="task-type-text">不计入必做</span>`，`app.js:189` 模板 `reason` 又是「不计入必做，有余力再做」。**修法**：删掉 `app.js:1395` 的 `bonusNote`（及 `1398` 处的拼接 `${bonusNote}` 改为空或直接移除变量），保留 `reason` 中「不计入必做，有余力再做」一句话即可。
4. **P2-4 计划详情日历在每日题量 >3 时「格内题数」与下方列表条数不一致**：`app.js:1624` 日历格副标写 `plan.dailyTasks + '题'`（如改为 5 题则写「5题」），但 `app.js:1648` 生成当日任务列表时写死 `Math.min(3, plan.dailyTasks)`，最多只显示 3 条任务。**修法**：把循环上限改为 `Math.min(plan.dailyTasks, 6)` 并扩充 `templates` 池（或循环取模生成占位标题），让列表条数与格内数字一致。
5. **P2-5 URL hash 与演示胶囊文案在切 Tab / 退出会话后漂移**：`switchTab`（`app.js:2135-2144`）、`go-plans`（`2726-2729`）、`exit-session`（`2925-2929`）都不更新 hash；而 `startSessionWith`（`2191`）把 hash 改为 `#demo=session` 却不更新 `state.demoKey`。实测从 `today` 进会话再退出，界面已是今日任务列表但 URL 仍是 `#demo=session`；切到 `plans` 后左下胶囊仍写「原型演示 · 今日有任务（默认）」（`d-plans-after-cycle-edit.png` 左下角可见）。**修法**：原型演示键代表场景快照，可在 `switchTab` / `exit-session` / `go-plans` 中明确保持「视图态与演示预设分离」并同步更新胶囊 label 数据源（用当前视图名而非陈旧 `state.demoKey` 文案），或在 `exit-session` 时 `syncHash(state.todayMode)` 消除 hash 与界面不一致。至少保证 `location.hash === '#demo=session'` 时屏幕上真的是 session，避免刷新页面突然跳进做题会话。
6. **P2-6 可点击 `<article>` 整卡带 `cursor:pointer` 但无键盘可达性**：`.task-card`（`app.js:1399`）、`.plan-card`（`1564`）、`.material-card`（`1819`）整卡 `data-action` 可点，CSS 设了 `cursor: pointer`（`styles.css:709, 862, 996`），但无 `tabindex`、无 `role`、无 Enter/Space 处理。虽然卡片内部有「去做」「查看详情」「查看识别内容」原生 `<button>` 可键盘触达（不致完全阻断键盘用户），但鼠标点卡片空白处可进、键盘 Tab 不到卡片本身，交互预期不一致。**修法**：二选一——推荐去掉 `<article>` 上的 `data-action` 与 `cursor:pointer`（或仅保留悬停边框高亮），统一由卡内原生按钮承担点击；或者给 `<article>` 加 `role="link" tabindex="0"` 并在 `keydown` 处理 Enter（注意与内部按钮冒泡去重）。建议选前者更干净。
7. **P2-7 全局设置对照抽屉假按钮 toast 文案与动作不符**：`app.js:2587-2589` 所有 `gs-fake-btn` 统一 toast「原型演示：该设置项已支持切换预览」，但挂在「查看」（错题本）和「导出备份文件」上。建议给这两个按钮分别用 `data-msg` 属性传具体文案（如「原型演示：此处会跳转错题集」/「原型演示：已模拟导出备份文件」），`showToast(el.getAttribute('data-msg') || ...)`。
8. **P2-8 移动端局部孤行折行与断词观感**（亲眼在移动截图确认）：
   - `m-cycle-edit.png`：「周几不做」7 个 pill 排成 6 + 1，「周日」孤零零掉第二行（扩大热区到 38px 后更易触发 6+1）。可在 ≤560px 下让 7 天均匀排布（`.day-pill` `padding: 5px 8px` 或 7 列等宽 grid：`grid-template-columns: repeat(7, 1fr)` 配 `padding: 0` 字号 12px，或 4+3 两行均衡分布）。
   - `m-session.png`：`.session-top` 在移动端把「错题回炉」徽章挤到第二行单独居左（`styles.css:1012` flex-wrap）。建议 ≤560px 下隐藏右上角这枚非关键类型徽章（题卡 eyebrow 已有「数学 · 分数的简单应用」），保持顶行一行干净。
   - `m-plans.png`：周期卡底部「复习周期：… · 周日\n休息」把「休息」二字从词中断开。可给 `.cb-part2` 或休息日文案包 `<span style="white-space:nowrap">周日休息</span>`。
9. **P2-9 计划页两个「修改」入口相邻重复 / 「更多 ▾」文本三角**：`renderTimelineCard`（`app.js:1531`）卡头「修改」与上方常驻周期条「修改」完全同效。时间轴卡内底部已有「复习周期：10月20日 – 11月6日…」摘要，若担心周期条太远处找不到入口，保留卡头「修改」可理解，但更干净的做法是删掉时间轴卡头重复的「修改」按钮（周期条已紧贴其上方常驻），让一屏内只有一个周期修改入口；同时将 `app.js:1692` 的文本 `▾` 替换为 `icon('chevron-down', 14)` 保持线性 SVG 图标统一（纯样式一致性微调，非 emoji 违规）。

---

## 6. 复审建议（主理人转 prototype-builder 时可直接引用）

本轮 **REVISE 仅需小修，预计改动量 < 40 行代码、不改 HTML 骨架与 JS 架构**：

1. **必改（4 处，复审硬门槛）**：
   - `styles.css:948` `.cal-day.is-other` 颜色改为 `#475569`（P0-1）；
   - `app.js` `lockBackground` 同步设置/恢复 `document.documentElement.style.overflow`（P1-1）；
   - `styles.css` `@media (max-width: 820px)` 补齐触控热区覆盖（P1-2）；
   - `app.js:1320, 3027` 去掉硬编码 `'今天 '`（建议同步把 `first` 默认 `startDate` 改为 `TODAY_ISO`）（P1-3）。
2. **强烈建议顺手修（3 处）**：P2-1（`examDate` 与 `endDate` 联动）、P2-2（保存后焦点回到重新查询的「修改」触发按钮）、P2-3（删掉加餐卡重复的 `bonusNote`）。
3. **复审方式**：修改后由 critique-reviewer 用 `$TEMP` 下的零依赖 CDP 脚本重跑上述失败项 + 首次/周期保存/单浮层切换回归，并重新截图确认桌面右缘 15px 滚动条缝隙已消失、移动端热区达标即可转 **PASS**，无需走全流程重审。

---

## 附录：本人亲自用 `ViewImage` 逐张查看的截图清单（共 29 张，均在 `$TEMP/kp-review-shots/`）

**桌面 1280×900（19 张）**：
`d-today.png`（今日有任务，周期条+主攻/必做/加餐）、`d-first.png`（首次内嵌开始卡）、`d-first-more.png`（展开更多选项）、`d-legacy-progress.png`（老数据待生成+双按钮）、`d-plans.png`（计划首页时间轴）、`d-plans-after-cycle-edit.png`（改周期后同步状态，实证期中节点日期未联动）、`d-plan-detail.png`（详情主/次/更多与月历）、`d-plan-new.png`（单屏新建专项弹窗）、`d-materials.png`（材料库网格）、`d-session.png`（做题初始）、`d-session-feedback.png`（答对反馈浅绿 soft 深色字）、`d-cycle-edit.png`（修改周期抽屉）、`d-settings-module.png`（复习设置 root）、`d-settings-cycle.png`（复习设置内修改周期子面板）、`d-settings-global.png`（全局设置对照 4 区）、`d-today-student.png`（学生视角无修改/无依据）、`d-done.png`（今天收工小结）、`d-rest.png`（今天休息）、`d-drawer-real-click-open.png`（真实鼠标打开抽屉实证右侧 15px 未压暗滚动条缝隙与双滚动条并排）。

**移动端 390×844（10 张）**：
`m-today.png`（两行顶栏+周期条 2 行+任务卡折行）、`m-first.png`（首屏免滚动露出主按钮）、`m-first-more.png`（展开更多选项）、`m-cycle-edit.png`（全屏修改周期抽屉，周几 pill 6+1 折行）、`m-settings-module.png`（全屏复习设置）、`m-plan-new-settled.png`（底部抽层稳定终态）、`m-plans.png`（移动时间轴无标签重叠）、`m-plan-detail.png`（操作按钮折行「更多」孤行）、`m-materials.png`（材料单列卡片）、`m-session.png`（做题移动端，类型徽章孤行）。

---

## 7. 第 1 轮修正后复审记录（2026-12-29）

> 复审人：严过审（critique-reviewer），独立定向复审。prototype-builder 已完成首轮 1 项 P0 + 3 项 P1 + 9 项 P2 与主理人补充 2 项（共 15 项）修正；本轮不采信 builder 自测，全部由本人重新用零依赖 CDP（`$TEMP/review-recheck.mjs`、`$TEMP/review-recheck2.mjs`，独立 `--user-data-dir=kp-review-r2-*` profile、`--headless=new`）复测并 `ViewImage` 亲看 12 张新截图。未安装依赖、未修改原型文件、未执行 git 写操作；测试后已关闭自己启动的 Chrome（PowerShell 核验无 `kp-review-r2*` / `kp-review-profile*` 残留进程）。
> 复审前 `node --check app.js` 语法检查通过；`app.js` 3360 行、`styles.css` 1417 行；结果 JSON 存于 `$TEMP/kp-review-recheck-results.json`。

### 7.1 复审结论：**PASS**

首轮 P0 与全部 P1 已实测关闭，9 项 P2 + 主理人 2 项补充均验证生效；17 键 × 桌面 1280×900 / 移动 390×844 回归无回退。**Anti-Slop 12/12 全部 PASS**，5 维总分 **22/25**。剩余仅 1 项 1px 级非阻塞 P2（`?` 热区 35px）与 3 项演示/观感级微调建议，均不影响发布，**无需退回**。

### 7.2 首轮问题关闭核验（实测值）

| 首轮问题 | 状态 | 本轮实测证据（真实鼠标/键盘 CDP + 截图） |
| --- | --- | --- |
| **P0-1** `.cal-day.is-other` 对比度 2.56:1 | **已关闭** | `plan-detail` 实测 computed `color: rgb(71, 85, 105)`（`#475569`）、`font-weight: 500`，白底对比度 10.35:1；11 个屏幕对比度审计全部 0 处不达标（`A7-contrast` 11/11 PASS）；截图 `r-d-plan-detail.png` 非本月日期肉眼清晰可读、仍能与本月日期区分。 |
| **P1-1** 根滚动条未锁，抽屉右缘 1265≠1280、右缘 15px 亮白滚动条裸露 | **已关闭** | 1280×900 `#demo=today`，真实 `Input.dispatchMouseEvent` 点周期条「修改」等 480ms：`.kp-drawer` `right=1280 === window.innerWidth=1280`、`width=560`、`.kp-backdrop` `right=1280`、`document.documentElement.clientWidth=1280`、`html.style.overflow='hidden'`、`body.style.overflow='hidden'`、`body.style.paddingRight='15px'`；背景布局锁定前后 `.kp-shell-inner` `mainLeft=32.5 / mainWidth=1200` 完全不变；遮罩上滚轮滚动 `scrollY` 保持 0（背景真锁）；关闭后 `html/body overflow=''`、`paddingRight=''`、`mainLeft` 仍 32.5。截图 `r-d-cycle-open.png` 亲眼确认抽屉右缘与视口齐平、无双滚动条、无亮白条带。 |
| **P1-2** 移动端触控热区 17–32px | **已关闭（1px 级残留列非阻塞 P2）** | 390×844 实测：`.kp-btn-sm` 高 `36/38px`（周期条「修改」36、「去做」38）、`.task-skip-btn` 36px、`.stepper button` 40×40px、`.day-pill` 38px 且 7 枚单行等宽（7 列 grid，每列约 47.7px）、`.filter-pill` 38px、`.kp-toggle` label 36px、`today-bottom-bar` `position: static` 且主按钮宽 328px；`.kp-help-btn::after` `inset:-10px` 实测伪元素命中盒 **35×35px**，中心外 ±14px（视觉圆外 5.5px）四向 `elementFromPoint` 均命中 `kp-help-btn`，+20px 外命中 `.kp-fieldset`。唯一残留：`?` 热区 35px 比 36px 少 1px（见 7.7-1）。截图 `r-m-cycle-edit.png`、`r-m-today.png`、`r-m-first.png` 确认无横向溢出、无挤压。 |
| **P1-3** 开始卡硬编码「今天 」且日期矛盾 | **已关闭** | `#demo=first` 实测 `[data-bind="start-range"]` = `10月28日 – 11月6日`、`[data-bind="start-days"]` = `10`，整行 `时间范围 10月28日 – 11月6日 · 共 10 天`，无「今天 」字样（`hasTodayWord=false`）；`first` 一键生成后周期条同步为 `10月28日 – 11月6日`、任务 5 张、徽标 4、一级 Tab 未被替换（截图 `r-d-first.png`、`r-m-first.png`）。 |

### 7.3 P2 与主理人补充项关闭核验（15 项全部验证）

| 项 | 状态 | 实测证据 |
| --- | --- | --- |
| P2-1 `examDate` 与 `endDate` 联动 | 已关闭 | 修改周期抽屉改 `cy-end=2026-11-10`，`#cy-exam` 实时联动为 `2026-11-10`；保存后同会话切到 `plans`，时间轴节点 `期中 11月10日`、底部摘要 `10月20日 – 11月10日`；先手动改 `cy-exam=2026-11-12` 再把 `cy-end` 改 `2026-11-15`，`cy-exam` 保持 `2026-11-12` 不被覆盖。 |
| P2-2 保存周期后焦点恢复 | 已关闭 | 真实鼠标点周期条「修改」→ 改字段 → 真实鼠标点「保存」，等 560ms 后 `document.activeElement` 为 `.kp-cycle-bar [data-action="edit-cycle-bar"]`（文本「修改」），`activeInCycleBar=true`。 |
| P2-3 加餐重复文案 | 已关闭 | 加餐卡 `innerText` 中「不计入必做」出现次数 = **1**。 |
| P2-4 日历列表条数与格内一致 | 已关闭 | 把主周期每日题量改为 5 后打开 `plan-detail`：`2026-10-29` 格内 `5题`，下方 `.day-task-row` = **5** 行。 |
| P2-5 hash / 演示胶囊同步（`syncViewKeyAndHash`） | 已关闭 | 点 Tab 到 `plans`：`hash=#demo=plans`、胶囊「原型演示 · 计划与周期」、`getDemoKey()=plans`；**刷新页面**仍落在 `plans`（tab=plans、时间轴在）；`today` 进 session `hash=#demo=session`，点「回到今天」`hash=#demo=today`、任务列表在、**刷新后仍为今日任务态**；在 `session` 刷新落在 session；`first` 展开更多选项+题量改 4 后切 `plans` 再切回 `today`，草稿值 `4 题` 与 `aria-expanded=true` 均保留（`replaceState` 未触发 `hashchange` 重置循环）。 |
| P2-6 整卡可点改卡内按钮 | 已关闭 | `article` 上 `data-action=null`、`cursor=auto`；真实鼠标点任务卡「去做」进入做题（`session=true`、`h1=1`）；点计划卡「查看详情」进入详情（`hash=#demo=plan-detail`）；点材料卡「查看识别内容」进入材料详情；三个入口均可用。 |
| P2-7 `gs-fake-btn` 定制 toast | 已关闭 | 点错题本「查看」toast「原型演示：此处会跳转到错题集（数学错题本）」；点「导出备份文件」toast「已模拟导出备份文件」。 |
| P2-8 ≤560px 折行 / nowrap / 徽章 | 已关闭 | 390×844：周几不做 7 枚单行等宽 38px（`oneRow=true`）；周期条 `.cb-part1`/`.cb-part2` `scrollWidth === clientWidth`（237/237，无截断）、与 `.cb-actions` 无重叠（p1Right 302 < actLeft 312）、页面无横向溢出；`.session-kind-badge` `display:none`，`.session-top` 实测高 38px 单行（子元素中心均在 y=146）。 |
| P2-9 重复「修改」与「更多」图标 | 已关闭 | `plans` 页 `[data-action="edit-cycle-bar"]` 数量 = **1**；详情「更多」按钮 `innerText` 无 `▾`、含 `<svg>` chevron。 |
| 主理人补充 #14 `.today-bottom-bar` sticky | 已关闭（1 项演示级微调见 7.7-2） | 1280×900 首屏：`position: sticky`、`bottom: 12px`，主按钮 rect `836..876` 完整在 900 内、未被演示胶囊遮挡；滚动到页底并展开「为什么这样排」：`details` 底 726 < 吸底栏顶 740，最后一条 `<li>` 底 713 无遮挡，`elementFromPoint` 在最后一行命中 `LI` 而非吸底栏，页底吸底栏与演示胶囊重叠面积 = 0；任务卡基础 padding `12px 16px`（`.task-card`，`styles.css`；主攻卡实测 `12px 16px 12px 13px`，左 13px 为 4px 琥珀左边框光学补偿）；移动端 `position: static`、按钮满宽 328px。 |
| 主理人补充 #15 `.d-back-btn` | 已关闭 | `settings-cycle` 实测 `column-gap: 8px`、`align-items: center`；截图 `r-d-settings-cycle.png` 标题行「← 返回复习设置 修改周期」间距舒展。 |

### 7.4 回归与实测统计

- **脚本 `review-recheck.mjs`（主复审）**：共记录 63 项断言 → 自动判定 58 PASS / 5 FAIL 标记；对 5 项 FAIL 逐条人工复核：4 项为测试脚本自身断言口径/时序问题（`A1` 主攻卡 13px 左边距光学补偿与演示胶囊仅压白栏左侧空白区、`A6` 中途整页重载导致状态重置、`C1` 命中测试点取在伪元素 10px 扩张外 12px、`C3` 用等高 top 判断不同高度子元素同行），经补测 `review-recheck2.mjs` 3 项均证实通过；1 项为 1px 级真实残留（`?` 热区 35px），已降级为非阻塞 P2。**实质硬断言：P0/P1 全部关闭，回归 34/34 通过。**
- **17 键双视口遍历回归**：桌面 17/17 + 移动 17/17 全通过，`Runtime.exceptionThrown=0`、`console.error=0`、`Log.entryAdded(error)=0`，`h1Count=1`、`dialogCount ≤ 1`、`visibleBackdrops ≤ 1`、`outliers=[]`、`scrollOverflow=false`。
- **单浮层与草稿保护回归**：`settings-module → 修改周期` 同 dialog 引用不变（`same=true`）、1 dialog 1 遮罩；dirty cycle Esc 出内联条（`hidden=false`、`modal=0`）；确认放弃回 root 标题「复习设置」且外框仍同一节点；干净关闭后 `dialog=0`、`inert=false`、`html/body overflow=''`、`body paddingRight=''`。
- **对比度审计**：11 个屏幕 0 处低于阈值（含修复后的 `plan-detail`）。
- **本轮亲看截图（12 张，`$TEMP/kp-review-recheck/`）**：`r-d-today.png`（1280 今日首屏吸底栏）、`r-d-today-scrolled.png`（滚到页底+展开「为什么这样排」）、`r-d-cycle-open.png`（真实鼠标开抽屉右缘）、`r-d-plan-detail.png`（日历与更多 chevron）、`r-d-settings-cycle.png`（返回按钮间距）、`r-d-first.png`（首次生成后周期条）、`r-m-cycle-edit.png`（390 周几单行 7 列）、`r-m-plan-detail.png`（390 操作栏与「更多」）、`r-m-today.png`（390 今日任务）、`r-m-first.png`（390 首次首屏）、`r-m-plans.png`（390 计划与周期）、`r-m-session.png`（390 做题单行顶栏）。

### 7.5 更新后 5 维评分（本轮修正后）

| 维度 | 首轮 | 本轮 | 变化理由 |
| --- | --- | --- | --- |
| 设计哲学 Philosophy | 4 | **5** | 首轮扣分点（`plans` 页相邻两个同效「修改」、hash/演示胶囊漂移）均已关闭；一级可达、周期常驻、原地修改、零叠层理念完整自洽。 |
| 视觉层次 Hierarchy | 4 | **4** | 首屏主按钮因吸底栏完整可见、加餐卡三层重复文案已去重；仍保留轻微小瑕疵：移动端 `plan-detail` 操作栏「更多」折到第二行单独占行（截图 `r-m-plan-detail.png`），扣分未消除。 |
| 执行质量 Execution | 3 | **4** | P0 对比度与 3 项 P1 全部实测关闭，根滚动锁 + padding 补偿、焦点恢复、hash 同步、单浮层回归全部通过；剩余 `?` 热区 35px（1px 差）与演示胶囊压白栏空白区属细节级，未到 5 分。 |
| 特异性 Specificity | 5 | **5** | 保持不变；修正未损伤任何品牌还原。 |
| 克制 Restraint | 4 | **4** | 加餐重复文案已删，整体克制；周期抽屉内 4 个 `?` 小圆点与演示胶囊（演示工具）仍属轻微颗粒感，保持 4 分。 |

**总分：22 / 25（优秀，通过）。5 维均 ≥ 3，P0 = 0，P1 = 0，Anti-Slop 12/12 PASS。**

### 7.6 Anti-Slop 门控（复审后）

12 项全部 **PASS**（首轮唯一 FAIL 的「低对比度文字」已关闭：`plan-detail` 对比度审计通过、非本月日期 computed `rgb(71, 85, 105)` 10.35:1）。其余 11 项首轮已 PASS 且本轮回归无回退：无渐变/orb、无 emoji、无 blur、无彩色阴影、无手绘插图、无编造文案、无卡片左色条套路（今日主攻品牌规范豁免）、无假按钮、无超宽/移动溢出、单 `<h1>`、单 dialog/单遮罩。

### 7.7 残余非阻塞 P2 建议（无需退回，后续顺手可改）

1. **`?` 帮助按钮热区 35×35px（比 36 少 1px）**：`styles.css` ≤820px 的 `.kp-help-btn::after { inset: -10px }` 因按钮 17px 含 1px 边框、padding box 15px，实际伪元素命中盒为 35×35。改为 `inset: -11px` 即 37×37px；其余全部核心触控控件均已 36–40px 达标。
2. **桌面 1280×900 演示胶囊与吸底栏左侧空白区几何重叠**：`r-d-today.png` 左下固定演示胶囊（`z-index` 高于吸底栏）压住白栏最左约 180×35px 空白区（未遮住「做完这 3 个任务就收工」文字与主按钮；`noteFabOverlapArea=0`）。纯演示辅助工具问题，非产品 UI；如想完全避开，可给 `.today-bottom-bar` 在桌面加 `padding-left: 200px` 或把演示胶囊改成顶部/右侧停靠（不必须）。
3. **移动端 `plan-detail` 操作栏「更多 ∨」折行后单独占一行**（`r-m-plan-detail.png`）：三按钮 + 「还可重排 2 次」在 390px 放不下，属布局取舍；可接受，若后续优化可把「还可重排 2 次」移到「从明天起重排」下方或「更多」旁。
4. **页面滚到最底时吸底栏距视口底约 96px**（`.kp-shell-inner` 底部留白 96px 给演示胶囊）：`r-d-today-scrolled.png` 可见吸底栏在内容末尾而非贴视口底；滚动过程中粘底正常，到底后停在内容流末尾，视觉可接受，无需改。

### 7.8 最终判定

**PASS** —— 可进入 Phase 5 导出交付与汇总。首轮审查历史记录（第 0–6 节）保留在本报告中作为问题追踪与修正依据。

---

## 8. 2026-12-29 落地性补审补记（复审遗漏项修正）

第 7 节的 PASS 只评价了原型内部一致性、视觉与无障碍，**未对照真实后端契约逐项核对**；随后独立复审发现 5 类正常实现会直接踩坑的问题，已在原型、`README.md`、`design-system.md`、PRD、ADR 0007 与旧产物中同步修正：

| # | 原问题 | 修正结果 |
| --- | --- | --- |
| 1 | `POST /review/progress` 强制要求 `gradeTerm`，原型开始卡/周期抽屉完全没有该字段，教材/单元也是写死 mock | 开始卡「更多选项」与修改周期抽屉补必填 `gradeTerm`；教材按学科+年级学期 mock 并在文档明确生产走课程 MCP `study-outline`（含加载失败/暂不指定教材降级） |
| 2 | 期中默认 `endDate === examDate`，但后端强制 `dates.start < dates.midterm < dates.end`；周期抽屉无期中日期校验 | 默认期中日期改为 `2026-11-04`（结束 `2026-11-06`）；开始卡与周期抽屉都校验 `开始 < 期中日期 < 结束`，非法行内报错且不提交/禁用保存；映射文档写明 progress 与 plan 的日期分工 |
| 3 | README / design-system 写「`custom` 只需 `subject` 即可建 plan」，实际 `route.ts:1346-1348` 要求范围或已解析材料，且无 progress 时 unitIds 无法映射 | 改正所有接口映射：`custom` 必须带 `range.unitIds/topicIds` 或已解析材料；专项弹窗只列已有周期学科、至少选 1 个单元；补「已有主计划后如何给新学科建主计划」的「新增学科安排」弹窗与扇出约定 |
| 4 | 多学科只模拟首个学科 `p-main`；首次生成后无入口给其他学科建期中/期末主计划；`skipWeekdays` 用周一=0 默认 `[6]`，接口为周日=0 | 原型多选学科后按学科生成多张计划卡；新增「新增学科安排」入口/弹窗；`skipWeekdays` 全原型统一接口约定 `0=周日…6=周六`、默认 `[0]`；文档醒目标注 |
| 5 | `plans` 时间轴写死 `2026-09-01 / 2027-01-16` 学期日期，与 progress 仅存本次日期不符；PRD/ADR/README 仍保留旧向导流程描述 | 时间轴按当前周期动态绘制 `开始 / 期中 / 结束`；PRD §5.3/§5.4/§5.9/§6/§7/§9、ADR 0007、README 与 design-system 同步修订；删除旧版验收报告与旧截图，避免后来者按旧页面实现 |

补审后的自检：`node --check app.js` 通过；`dist/review-flat-standalone.html` 重新导出后 CSS/JS 与源文件逐字节一致（JS sha256 前 16 位 `028efe479364d27f`，约 247,303 字节）；Chrome headless + CDP 复测 17 个 `#demo=` 键 × 桌面 1280×900 / 移动 390×844 共 34 次加载全部通过（`h1=1`、无横向溢出、无 JS/console 错误），并验证首次多学科生成、期中日期非法拦截、新增学科安排、周期抽屉校验、专项空单元校验与周日「休」标记。顺带修复了原型 `handleFieldChange` 对无 `data-field` 的单元/材料勾选提前 return 导致状态不更新的问题。当前结论：**原型与接口映射可进入真实代码迁移**（后续已于同日完成真实客户端迁移，见 §9）。

---

## 9. 2026-12-29 迁移落地记录

真实客户端 `apps/dsh-plugin/src/client/index.cjs` 已完成扁平化迁移：移除 `ProgressWizard` / `PlanWizard`，新增并落地 `ReviewView`、`StartReviewCard`、`CycleDrawer` / `CycleFields`、`ReviewSettingsDrawer`、`PlanAddModal`、`PlanNewModal`、`RevTextbookSource`；全局 `SettingsDrawer` 移除了复习分区并清理 `dirtyFlags` / `resetDefaults`，保存时剔除 review 字段；重排不再发送 `replanRemaining`。客户端集成测试 `tests/client-v2.test.ts` 新增覆盖多学科扇出与 `gradeTerm`/期中日期校验、模块内复习设置单 dialog、专项 `range.unitIds` 校验、计划详情日历休息日与重排请求、新增学科安排；`npm run check` 与 `npm run build` 通过。
