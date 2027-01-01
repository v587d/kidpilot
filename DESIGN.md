# DESIGN.md — KidPilot 视觉与交互约定

> 来源：`apps/dsh-plugin/src/client/index.cjs` 的现行样式（`.kp-root` tokens / Topbar / 组件 CSS）与 `docs/prd/prototype/` 既有原型。
> 用途：后续 PRD、原型、HIFI 精修与真实代码实现共用同一套口径；数值以真实代码为准，本文只做索引与约束。

## 1. 颜色

| Token（真实代码） | 值 | 用途 |
| --- | --- | --- |
| `--kp-bg` | `#F4F6FA` | 页面底色 |
| `--kp-card` | `#FFFFFF` | 卡片、抽屉、顶栏 |
| `--kp-ink` / `--kp-muted` / `--kp-faint` | `#1F2937` / `#64748B` / `#94A3B8` | 正文 / 次级文字 / 占位 |
| `--kp-border` | `#E5E9F0` | 卡片与分隔线；强调边框 `#CBD5E1` |
| `--kp-primary` / `--kp-primary-hover` / `--kp-primary-soft` | `#3B5BDB` / `#2F4BC0` / `#EEF2FF` | 主操作、当前导航、选中态 |
| `--kp-green` + `-soft` | `#16A34A` / `#F0FDF4` | 对 / 已掌握 / 完成 |
| `--kp-amber` + `-soft` | `#D97706` / `#FFFBEB` | 今日主攻、差一点、提醒 |
| `--kp-indigo` + `-soft` | `#4F46E5` / `#EEF2FF` | AI / 辅导 / 复习中 |
| `--kp-red` + `-soft` | `#E11D48` / `#FEF2F2` | 做错、未完成徽标、错误态 |

规则：主色只承担「主操作 + 当前导航 + 选中」；语义色永远配文字/图标，不单靠颜色。新增文案色须与底色的对比度 ≥ 4.5:1。

## 2. 字体与排版

- 字体：系统 UI 栈（`-apple-system, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`），不引入 webfont。
- 基准 14px / 1.55；正文 13–14px；次级 12–12.5px；极小 11px。
- 页面标题 `h1` 22–25px / 800，`letter-spacing: -.015em`，允许 `text-wrap: balance`；卡片标题 15px / 700；弹层标题 18–19px / 700。
- eyebrow / 小标签：12px / 700，主色（`.kp-eyebrow`），带可选 14–16px 线性图标。
- 数字列（统计、掌握度、进度）使用 `font-variant-numeric: tabular-nums`。
- 省略号统一用 `…`；中文引号用「」；不出现内部枚举（`masteryProb`、`reviewRound`、`llm_inferred` 等）在面向孩子的文案里。

## 3. 布局与形状

- 顶栏：**顶部导航**（`Topbar`）：品牌（KidPilot 标志 + 标题 17/800 + 副标题 11px）+ 6 个带图标导航（录入 / 错题集 / 复习 / 知识点 / 统计 / 试卷）+ 右侧（视角切换 `role-pill`、Agent、设置）。桌面 64px 高。原型中 ≤820px 改为顶部两行、导航横向可滚动，**不使用底部导航**。
- 模块头（错题集 / 知识点 / 统计 / 复习统一，`.kp-page-head`）：左侧 eyebrow（15px 模块图标 + 模块名，12/700 主色）+ `h1.kp-page-title`（25/800，**一句孩子视角的价值句，不写模块名**）+ 右侧 `.kp-head-actions`；模块内分段导航放在其下独立一行 `.kp-tabs-row`，不塞进标题行。学生视角不需要的操作整块不渲染，不留空 `.kp-head-actions`。
  - 现有句子标题：错题集「把每一次卡住，变成下一次会做」、知识点「顺着知识点，找到卡住的那一节」、统计「看见进步，不制造焦虑」、复习「跟着每天的计划，把学过的再过一遍」。改口径时四处一起审。
  - ≤820px（复习模块）：`.kp-page-head` 用两列网格——eyebrow 与「复习设置」同一行（右对齐），句子标题与分段导航各占一整行。
- 内容区：**所有模块统一** `.kp-shell-inner` 的 `max-width: 1200px` 与同一套内边距断点（桌面 `22px 28px 52px`，≤900 `18px 18px 44px`，≤820 `16px 14px 72px`，≤700 左右 `13px`）；禁止再给单个模块（含复习）另设更宽的内容区。答题会话主列 `.kp-sr-page` 居中、最大 900px。
- 圆角：卡片 14px；按钮/导航/输入 9–12px；小标签 999px（pill）；小圆角 8px。
- 阴影：`0 1px 2px rgba(15,23,42,.04), 0 8px 24px rgba(15,23,42,.04)`；浮层 16–40px 扩散；不使用彩色阴影。
- 间距：4 的倍数；页面纵向间距 14–18px，卡片内 16–20px；页面左右 20–28px（≤820px 为 14px）。
- 抽屉：右侧滑出，宽 `min(560px, 100vw)`；弹窗：居中 `min(480px, 100%)`，≤560px 为底部抽层。

## 4. 组件与状态规则

- 按钮：`.btn` 基础（白底灰边）、`.btn-primary`（主色实心）、`.btn-soft`（主色浅底）、`.btn-ghost`（无底）；`.btn-sm` 用于行内次级；hover / active / `:focus-visible`（2px 主色轮廓）/ disabled（50% 透明）必备。触屏断点下目标高度 ≥ 36–40px。
- 标签 chip：中性（灰）/ 蓝（必做、当前）/ 琥珀（今日主攻、差一点）/ 绿（亲子共做、对）/ 靛（AI）/ 玫瑰（失败）。只做状态标识，不做可点击筛选（除既有筛选页）。
- 模块内分段导航（`Segmented` / `.kp-segmented` + `.kp-segmented-btn`）：**全模块同一套**——无图标、13/600、按钮 padding 7×14、容器 padding 3 / gap 3 / 圆角 10、选中 `.kp-segmented-active`（白底 + 主色字 + 1px 阴影）；未选中文字 `#475569`（`#64748B` 落在 `#EEF2F7` 上只有 4.23:1）。复习的「今天 / 计划 / 材料库」直接复用这套类名，**禁止**再用 `:is(.kp-rev) .kp-segmented` 覆写尺寸或加回图标；保留 `role="tablist"` / `role="tab"` / `aria-controls` / roving tabindex 与方向键。≤820px 下 `.kp-segmented-btn` 最小高度 38px。
- 计划条目：待做卡左侧序号块（1、2、3…）+ 最多 1 个层级 chip + 纯文本「学科 · 类型」，标题只写一次知识点，右侧显示「N 题 · 约 X 分钟」与「去做」；主攻项左侧 4px 琥珀条 + 琥珀 chip；已完成/已跳过收起为紧凑行（状态圆图标 + 标题 + 结果标签 + 查看详情）。今日筛选默认收进单行工具条，不抢占首屏任务区。
- 反馈：`correct / partial / wrong` 三态背景 + 徽章 + 一句话原因 + 下次再见时间 + 主操作（下一关 / 让 AI 讲讲）。
- 弹层：`role="dialog" aria-modal="true" tabindex="-1"`；打开时焦点移入、背景 `inert`、Esc 关闭并回到主区；底色遮罩 `rgba(15,23,42,.36–.42)`。
- 空态 / 错误：图标圆 + 一句标题 + 一句下一步（+ 主按钮）；不堆解释段落。
- 加载：骨架卡片 + 「正在……」文案；异步动作在按钮内 spinner + 文案变化。
- Toast：深色 pill，居中底部，`role="status"`，约 2.6s 自动消失。
- 徽标：顶栏「复习」红色计数 = 今日计划 `focus + core` 的 `pending` 数；无进行中计划、无今日任务或全部完成/跳过时隐藏；加餐不计入。
- 复习模块文案：用「期中前 / 期中后」「每天做什么」「会复习哪些知识点」「用了哪些材料」「为什么这样排」替代阶段Ⅰ/Ⅱ、sprint、材料上下文、计划依据等行话；任务层级和任务类型沿用 PRD 命名（`今日主攻 / 必做 / 加餐`、`摸底 / 练习 / 错题回炉 / 复测`）；上传入口统一用「上传教辅材料」，不区分材料来源；教材下拉只映射课程 MCP catalog 的正式教材值，无合适教材时允许「暂不指定教材」。

## 5. 动效

- 只用 `transform` / `opacity` 过渡；时长 150–380ms；抽屉 `cubic-bezier(.22,.61,.36,1)`；不写 `transition: all`。
- `prefers-reduced-motion: reduce` 下关闭动画与骨架 shimmer。

## 6. 文案基调

- 面向 2018 后孩子：短、动词开头、具体、有结束感（「今天收工」「下次再见」）；不排名、不羞辱、不「错误/失败」贴标签。
- 对孩子隐藏百分比、轮次、算法术语；家长视角再给数据依据与日期。
- 空态是邀请（「去错题集看看」）；错误说清怎么修（「检查一下连接，再试一次」）。
- 可选字段解释放该字段的 `?` 提示；不加通用说明段落。

## 7. 可访问性底线

- 页面有且仅有一个 `h1`；交互用原生 `<button>` / `<a>`；图标按钮必须 `aria-label`；装饰图标 `aria-hidden`。
- 顶部「跳到主要内容」链接；`main` 可聚焦；粘性顶栏配合 `scroll-padding-top`。
- 表单控件有 `<label for>` / `aria-label`；输入 `autocomplete="off"`（非登录字段）。
- 异步反馈（判定、toast）用 `role="status"` / `aria-live="polite"`；脉动、加载文本以 `…` 结尾。
