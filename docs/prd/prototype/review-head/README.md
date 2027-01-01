# 复习模块头部重设计原型

零构建、可交互的单文件原型：`index.html`（双击或 `file:///D:/Projects/kidpilot/docs/prd/prototype/review-head/index.html`）。

背景：复习模块左上角一直是「h1 复习 + 分段 Tab」，与错题集 / 知识点 / 统计的「eyebrow + 一句价值句 + 独立 Tab 行」不一致；且复习的分段 Tab 带图标、字号更大，和知识点模块的 `Segmented` 长得不一样。本原型给出统一后的头部与 Tab，并保留旧版用于对照。

## 看什么

新头部（默认）：

```
⟳ 复习                                    ⚙ 复习设置   ← eyebrow 12/700 主色（15px 图标）+ 头部操作
跟着每天的计划，把学过的再过一遍                       ← h1 25/800 句子标题
[ 今天 | 计划 | 材料库 ]                              ← `.kp-tabs-row` 内 `.kp-segmented`（与知识点同一套）
```

- 分段导航与知识点 / 统计完全同一套类名与尺寸：`.kp-segmented` + `.kp-segmented-btn`（无图标、13px/600、padding 7×14、容器 padding 3 / gap 3 / 圆角 10、选中 `.kp-segmented-active`）。保留 `role="tablist"`、`role="tab"`、`aria-selected`、`aria-controls`、roving tabindex、`←/→/Home/End`。
- 未选中 tab 文字 `#475569`（原 `.kp-segmented-btn` 的 `#64748B` 在 `#EEF2F7` 上只有 4.23:1）。
- ≤820px：`.kp-page-head` 变两列网格——eyebrow 与「复习设置」同一行（右对齐），句子标题与分段导航各占一整行；`.kp-segmented-btn` 最小高度 38px。
- 学生视角：不渲染「复习设置」按钮，也不留空 `.kp-head-actions`。
- 「复习设置」抽屉只验证入口与单浮层（1 dialog、Esc 关闭、焦点回到触发按钮），表单沿用现有 `ReviewSettingsDrawer`。

## 演示控制（左下角胶囊，仅原型）

- **头部：新版 / 旧版**（也可用 `#old` 直接打开旧版）
- **视角：家长 / 学生**（等价于顶栏「家长视角」按钮）

## 落地状态：已落地（2027-01-01）

真实代码 `apps/dsh-plugin/src/client/index.cjs` 已按本原型实现，并在 `dsh web` 上按 1440 / 390 两个视口复验（记录见评审报告 §5–§6）：

1. `ReviewView` 头部改为 `.kp-page-head`（`.kp-head-title` 包 `.kp-eyebrow` + `h1.kp-page-title`「跟着每天的计划，把学过的再过一遍」；`isParent` 才渲染 `.kp-head-actions` 里的「复习设置」）+ 其后 `.kp-tabs-row` 内的 `.kp-segmented`；tab 用 `kp-segmented-btn` / `kp-segmented-active`，无图标，ARIA / roving tabindex / 方向键原样保留。
2. 复习作用域的旧 `.page-head*` 与 `.kp-segmented` 覆写样式（含 ≤820px 的拉满+隐藏图标规则）已删除；`tabpanel`、`kp-cycle-bar`、各弹层顺序不变。
3. 共享样式（全模块受益）：`.kp-segmented-btn` 未选中文字 `#475569`；≤820px `.kp-segmented-btn { min-height: 38px }`；≤820px 复习头部网格（`.kp-head-title { display: contents }` + `grid-template-areas: "eyebrow actions" "title title"`）。
4. `tests/client-v2.test.ts` 两处断言已随迁移更新（旧 `.kp-rev .page-head h1` 断言替换为 eyebrow / 句子标题 / `kp-segmented-btn` 断言；渲染断言改为新 h1 文本）；`npm run check`（324 测试）与 `npm run build` 通过。
5. `DESIGN.md` §3 模块头、§4 分段导航已记录；`docs/prd/README.md` 原型状态已改为已落地。
6. 内容区宽度已与其余模块统一：删掉复习专用的 `.kp-shell-inner.kp-shell-review { max-width: 1400px; padding: 22px 32px 96px }` 及 ≤1080 / ≤640 / ≤820 的复习壳层内边距覆盖，复习与其他模块共用 `max-width: 1200px` 与同一套 padding 断点；原型同步为同一壳层规则。

原型的 ≤700px `.kp-page-title` 22px 与真实代码（全局 `.kp-page-title` 规则）一致。

评审记录见 [`docs/design-review/review-head.md`](../../../design-review/review-head.md)。
