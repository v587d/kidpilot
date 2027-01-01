# 设计评审：复习模块头部与分段导航统一

- 日期：2027-01-01
- 范围：复习模块左上角头部（eyebrow / h1 / 行动区）与「今天 / 计划 / 材料库」分段导航；对照错题集、知识点、统计三个模块的头部与 Tab。
- 交付物：原型 `docs/prd/prototype/review-head/index.html`（含旧版 A/B 开关）、说明 `docs/prd/prototype/review-head/README.md`、规范 `DESIGN.md` §3/§4。
- 约束：本阶段按流程只改 `prototype/` 与 `docs/`（含 `DESIGN.md`），**未改业务代码**；真实代码落点见 §5。

## 1. 检查范围与视口

| 项 | 内容 |
| --- | --- |
| 入口 | `file:///D:/Projects/kidpilot/docs/prd/prototype/review-head/index.html` |
| 桌面 | 1440 × 900（Chromium，`scale: css`） |
| 移动 | 390 × 844 |
| 工具 | Playwright MCP：`browser_navigate` / `browser_resize` / `browser_click` / `browser_press_key` / `browser_evaluate` / `browser_snapshot` / `browser_take_screenshot` / `browser_console_messages` |
| 截图 | `docs/design-review/review-head/desktop-new.png`、`desktop-old.png`、`desktop-settings-drawer.png`、`mobile-new.png` |
| 控制台 | 桌面与移动全程 `Total messages: 0 (Errors: 0, Warnings: 0)` |
| 对照对象 | 真实代码 `apps/dsh-plugin/src/client/index.cjs`：错题集 `3118–3129`、知识点 `7341–7347`、统计 `7468–7477`、复习 `7176–7208`；共享样式 `9956–9961`、`9991–9996`、`11875–11928`、`13007–13011` |

## 2. Critique：当前复习头部的问题

| 级别 | 问题 | 证据 |
| --- | --- | --- |
| P1 | **头部层级与其余模块不一致**：复习把模块名「复习」当 h1（22px），与分段导航同排；错题集 / 知识点 / 统计都是「eyebrow（图标+模块名）+ 一句价值句 h1（25px）」，Tab 单独一行 `.kp-tabs-row` | `index.cjs:7181` vs `3120–3121` / `7344–7346` / `7471–7472`；对照用现状截图（本次评审输入 `pasted-image-1/2/3`） |
| P1 | **复习的 Tab 不是知识点那套 Tab**：带图标、13.5px/600、按钮 padding 8×18、容器 padding 4 / gap 4、选中用 `[aria-selected]` 属性选择器；知识点用 `Segmented`（`.kp-segmented-btn`，无图标、13px/600、7×14、容器 3/3） | `index.cjs:7182–7207` + 覆写 `11896–11928` vs `1614–1621` + `9991–9996` |
| P2 | **移动端 Tab 覆写与知识点分叉**：≤820px 复习 Tab 拉满整行、隐藏图标、40px 高；知识点保持紧凑换行 | `index.cjs:13009–13011` |
| P2 | **h1 与顶栏导航同名**（顶栏「复习」+ 页面 h1「复习」），首屏最贵的 25px 一行没传达任何信息 | `index.cjs:7181`、`1654–1660` |
| P2 | **共享 `.kp-segmented-btn` 未选中文字对比度不足**：`#64748B` on `#EEF2F7` = **4.23:1**（13px 常规字需 4.5:1）；知识点 / 统计同样存在 | `index.cjs:9993`；对比度实测（见 §4） |
| P3 | 桌面分段按钮高 31px，低于 36px 触屏底线（仅影响触屏平板横屏尺寸段） | 原型实测 `tabH = 31` |

## 3. 已修复项（原型层）

1. **复习头部改为统一模块头**：`.kp-page-head` = eyebrow（15px `review` 图标 + 「复习」，12/700 主色）+ `h1.kp-page-title`「跟着每天的计划，把学过的再过一遍」（25/800，`text-wrap: balance`）+ 右侧 `.kp-head-actions`「复习设置」（仅家长视角渲染）。桌面实测 `head = [52, 86, 1336, 54]`，与知识点 / 错题集同构。
2. **Tab 移出标题行**：新增 `.kp-tabs-row` 独立一行，顺序变为 `head → tabs → tabpanel`（`kp-cycle-bar` 同属今日面板，跟随其后）；间距与 `.kp-rev` 一致（`head → tabs` 14px、`tabs → panel` 14px）。
3. **Tab 与知识点完全同一套样式**：按钮改用 `kp-segmented-btn` / `kp-segmented-active`，去掉图标；实测计算样式 `font 13px / weight 600 / padding 7px 14px / radius 8px`，容器 `padding 3px / gap 3px / radius 10px / bg rgb(238,242,247)`，选中态 `rgb(59,91,219)` on `rgb(255,255,255)`（5.67:1）。
4. **对比度**：未选中 tab 文字 `#475569`（on `#EEF2F7` = 6.74:1）。其余关键文本：eyebrow 5.24、h1 13.57、复习设置 9.57、卡片正文 7.58，全部 ≥ 4.5:1。
5. **移动端（≤820px）**：头部改两列网格——eyebrow 与「复习设置」同一行（右对齐），句子标题与 Tab 各占整行；`.kp-segmented-btn` 最小高度 38px；390px 实测 `documentElement.scrollWidth = 390 = innerWidth`（无横向溢出），h1 22px 单行 `[14,136,343,28]`，tab 高 38px。学生视角下无按钮、头部高度收敛为 54px。
6. **交互与可访问性**（Playwright 实测）：
   - 无障碍快照：`heading "跟着每天的计划，把学过的再过一遍" [level=1]`、`tablist "复习模块导航"`、`tab "今天" [selected]` / `"计划"` / `"材料库"`、`button "复习设置"`；页面仅 1 个 h1。
   - 点击「计划」→ `panel-today hidden=true / panel-plans hidden=false`，`aria-selected` / `tabIndex` 同步，焦点留在被点 tab；`ArrowRight` → 焦点与选中移到「材料库」；`Home` → 回到「今天」。
   - 家长 ↔ 学生切换：学生视角「复习设置」按钮与 `.kp-head-actions` 整体不渲染。
   - 「复习设置」抽屉：打开后 `[role=dialog] = 1`、`.kp-rev-backdrop = 1`、`aria-modal="true"`、焦点进抽屉；`Esc` 关闭后焦点回到 `#openSettings`。
   - 旧版头部对照：`h1 = "复习"`（22px）、Tab 带图标 13.5px/`8px 18px`、容器 `285×46`，与现状截图一致。
7. **规范沉淀**：`DESIGN.md` §3 新增「模块头」规则（含四个模块的句子标题清单、≤820px 网格），§4 新增「模块内分段导航」规则（统一类名/尺寸/禁止覆写/38px 触屏高）；`docs/prd/README.md` 增加原型入口。

## 4. 剩余问题（P0–P3）

**P0：无。**

**P1（需要落地或拍板）**

1. ~~真实代码尚未改~~ **已落地（2027-01-01）**：`ReviewView` 头部、旧样式清理、共享 Tab 样式、测试断言全部完成，并已在 `dsh web` 真实端复验，见 §5 / §6。
2. ~~句子标题文案待拍板~~ **已定**：采用推荐句「跟着每天的计划，把学过的再过一遍」，切 Tab 不换句（与知识点、统计一致）。以后要改文案，四处口径见 `DESIGN.md` §3。
3. ~~共享 `.kp-segmented-btn` 颜色要一起改~~ **已落地**：`#64748B → #475569`（未选中 Tab on `#EEF2F7` 由 4.23:1 提到 6.74:1，知识点 / 统计同步受益）。

**P2（可选，建议确认）**

4. **移动端「复习设置」放在 eyebrow 行右侧**（桌面仍在标题右下）——已按此落地。单个 ghost 工具按钮若像错题集那样折到标题下方独占一行，会多占约 44px 首屏且视觉孤立；若坚持全模块一致，回退只需改 ≤820px 的 `.kp-page-head` 网格规则。
5. **桌面 Tab 高 31px**（与知识点现状一致）；≤820px 触屏断点已落地 `.kp-segmented-btn { min-height: 38px }`。若要让桌面也到 34–36px，可全局给 `.kp-segmented-btn` 设 `min-height: 34px`，视觉几乎无差。
6. **Tab 行与标题的间距**：复习沿用 `.kp-rev` 的 14px，知识点是 `.kp-view` 的 18px。若要求像素级一致，给复习模块的 `.kp-tabs-row` 单独 `margin-top: 4px` 或把 `.kp-rev` gap 调到 18px。
7. ~~旧 `.page-head*` 样式可整组删除~~ **已删除**（JSX + 全部复习作用域 CSS + 移动端覆写），`tests/client-v2.test.ts` 的旧断言已替换。
8. ~~真实端未复验~~ **已复验**（1440 / 390，见 §6）。

**P3（记录）**

9. eyebrow 图标用的是顶栏「复习」同一枚 `review`（双箭头），若想和顶栏再拉开一点可换 `target`（靶心）。现实装的是 `review`，与导航一致更容易认。
10. 左下角演示胶囊（头部 新版/旧版、视角 家长/学生）是原型专用，不进真实代码；`#old` 可直达旧版对照。
11. 面板内任务卡、计划卡、材料卡为示意数据，只为看头部与首屏关系，不代表真实排期与文案。
12. 「当前复习周期」条（`kp-cycle-bar`，仅老数据 `legacyToday` 状态出现）在新顺序下位于 Tab 行之后、今日面板内；`showCycleBar` 条件未改，真实端未构造该数据状态，未目视验证。

## 5. 已落地改动（2027-01-01）

| 位置 | 改动 |
| --- | --- |
| `index.cjs:7169–7173` | `tabs` 去掉 `icon` 字段（保留 `key` / `label`） |
| `index.cjs:7176–7211` | 头部换成 `.kp-page-head`（`.kp-head-title` 包 eyebrow + `h1.kp-page-title`「跟着每天的计划，把学过的再过一遍」；`isParent` 才渲染 `.kp-head-actions`）+ 其后 `.kp-tabs-row` 内的 `.kp-segmented`；tab 按钮加 `kp-segmented-btn` / `kp-segmented-active`，去掉 `<Icon>`，ARIA / `tabIndex` / `onKeyDown` 原样保留 |
| `index.cjs`（原 `11875–11878`、`11883–11894`、`11896–11928`、`13007–13011`） | 删除旧 `.page-head*` / 复习作用域 `.kp-segmented` 覆写；`head-settings-btn` 只留 `color: #334155; height: 36px; min-height: 36px`（受 `.kp-btn` 的 38px 作用，实际渲染 38px） |
| `index.cjs:9996` 与 ≤820px 媒体块 | `.kp-segmented-btn` 颜色 → `#475569`；新增 `.kp-segmented-btn { min-height: 38px }` |
| `index.cjs:12962–12966`（≤820px） | 复习模块头部网格：`grid-template-columns: minmax(0,1fr) auto; grid-template-areas: "eyebrow actions" "title title"`，`.kp-head-title { display: contents }` |
| `tests/client-v2.test.ts`（原 3191 行） | `expect(source).not.toContain('.kp-rev .page-head h1')` / `not.toContain('page-head-title-group')` / `toContain('跟着每天的计划，把学过的再过一遍')` / `toContain("className: cx('kp-segmented-btn', selected ? 'kp-segmented-active' : '')")` |
| `tests/client-v2.test.ts:740` | `expect(html).toContain('<h1>复习</h1>')` → `expect(html).toContain('复习</div><h1>跟着每天的计划，把学过的再过一遍</h1>')` |
| 校验 | `npm run check`：31 个测试文件 / 324 个测试全部通过；`npm run build` 成功（`lib/client.js` 已重建） |

## 6. 真实应用复验（`dsh web`，2027-01-01）

重启后地址：`http://127.0.0.1:3080/?token=WWHfT0t2V9LF_S59qZn2Iw94y7LS6WAuRlUDxF2Y4Vg`（旧的 3080 进程已按 AGENTS.md 停止并重启）。截图：`docs/design-review/review-head/real-desktop-parent.png`、`real-desktop-student.png`、`real-mobile-parent.png`。

| 检查 | 结果 |
| --- | --- |
| 桌面 1440（家长） | `.kp-rev-page .kp-page-head` = `[312,86,1096,54]`；eyebrow「复习」（25px h1 句子标题）；「复习设置」`[1300,102,108,38]` 在 `.kp-head-actions` 内；`.kp-tabs-row` = `[312,154,1096,37]`，与标题间距 14px |
| 复习 Tab 计算样式 | `font-size 13px / padding 7px 14px / color rgb(71,85,105)`，容器 `padding 3px / gap 3px`，选中 `kp-segmented-btn kp-segmented-active`；与知识点模块实测（`13px / 7px 14px / seg pad 3px gap 3px`）逐项一致 |
| 桌面 1440（学生） | 无 `.kp-head-actions` / 无「复习设置」，头部高度仍 54px，无占位空洞（截图 `real-desktop-student.png`） |
| 交互 | 点「计划」→ `panel-plans hidden=false` 其余隐藏，`aria-selected` / `tabIndex` / 类名同步，焦点留在 tab；`ArrowRight` → 「材料库」获得焦点并选中；`Home` → 回「今天」 |
| 移动 390（家长） | `innerWidth = documentElement.scrollWidth = 390`（无横向溢出）；第一行 eyebrow `[14,165,242,19]` + 复习设置 `[268,155,108,38]`，第二行 h1 `[14,201,362,28]`（22px），`.kp-tabs-row` `[14,243,362,44]`，tab 高 38px（`min-height: 38px` 生效） |
| 控制台 | 全程 `Errors: 0`（仅宿主页面加载时 1 条与本改动无关的 warning） |
| 知识点回归 | 头部与 Tab 仍为 13px / `7px 14px` / 容器 3px，仅未选中颜色变深（对比度修正），无布局位移 |

> 注：真实端 `h1` 在 ≤700px 才降到 22px（沿用全局 `.kp-page-title` 规则，与错题集/知识点一致）；原型已同步为 700px 断点。`kp-cycle-bar`（仅老数据 `legacyToday` 状态出现）未构造对应数据，未目视验证。

## 7. 追加：内容区宽度统一（2027-01-01，用户反馈「复习模块太宽」）

**问题**：复习模块壳层单独写了 `.kp-shell-inner.kp-shell-review { max-width: 1400px; padding: 22px 32px 96px }`，其余模块走 `.kp-shell-inner { max-width: 1200px; padding: 22px 28px 52px }`；窗口足够宽时复习内容比别的模块宽 200px，且 padding 也不同（32 vs 28），窄窗口下则反过来窄 8px。

**改动**（`apps/dsh-plugin/src/client/index.cjs`，仅样式）：

| 位置 | 改动 |
| --- | --- |
| 原 `11879` | 删除 `.kp-shell-inner.kp-shell-review { max-width: 1400px; padding: 22px 32px 96px; }`，保留 `.kp-shell-inner.kp-shell-review .kp-sr-page { max-width: 900px; margin: 0 auto; }`（答题会话居中） |
| 原 `12488–12492` | 删除 ≤1080px 的 `.kp-shell-inner.kp-shell-review { padding-left/right: 24px }` 与 ≤640px 的 `{ padding: 16px 14px 88px }` |
| 原 ≤820px 复习块首行 | 删除 `:is(.kp-rev, .kp-rev-overlay-root) .kp-shell-inner { padding: 16px 14px 80px; gap: 14px; }` |
| 原型 `docs/prd/prototype/review-head/index.html` | 同步删除 `.kp-shell-inner.kp-shell-review` 规则，并补齐与真实一致的 `.kp-shell-inner` 响应式断点（≤900 / ≤820 / ≤700） |
| `DESIGN.md` §3 | 内容区改为「所有模块统一 1200px + 同一套 padding 断点，禁止单模块另设更宽内容区」 |

**复验（`dsh web`，刷新页面即生效；`npm run check` 324 测试通过、`npm run build` 通过）**：

| 视口 | 复习 | 知识点（对照） |
| --- | --- | --- |
| 1440（DSH 侧栏展开，插件区 1160） | shell `[280,1160]`，`maxW 1200px`，`padding 22px 28px 52px`，头部 `[308,1104]` | shell `[280,1160]`，`maxW 1200px`，`padding 22px 28px 52px`，头部 `[308,1104]` |
| 1920（插件区 1640，超过 max-width） | shell `[500,1200]`，头部 `[528,1144]` | shell `[500,1200]`，头部 `[528,1144]` |
| 390 | `padding 16px 13px 72px`，内容宽 364，无横向溢出 | 同（共用 `.kp-shell-inner` 规则） |

截图：`docs/design-review/review-head/real-desktop-1920.png`。控制台 `Errors: 0`。
