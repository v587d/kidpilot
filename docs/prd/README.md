# docs/prd

Product requirement documents and clickable prototypes.

## Documents

- [KidPilot v2 requirements](kidpilot-v2-requirements.md) — 家庭 AI 错题与启发学习工作台（v2.0）。
- [Core grading & tutoring design (MVP, archived)](core-grading-tutoring-design.md) — 旧版单次批改方案，供对照。
- [AI feature roadmap](ai-feature-roadmap.md) — ADR 0004 审阅结论、候选功能评估与下一步 AI 功能路线图。
- [PRD: AI 举一反三（变式生成与练习）](ai-variant-prd.md) — 第二个迁入 AI 工作区运行时的功能需求（已实现）。
- [PRD: AI 启发辅导（多轮苏格拉底式引导）](ai-tutor-prd.md) — 已实现：多轮 DSH 会话运行时 + 集中在右上角 Agent 窗口的多轮辅导（配套 ADR 0005）。
- [PRD: 学习阶段复习计划](stage-review-prd.md) — 学习阶段 × 教辅材料 × AI 排期（后端与前端扁平化交互均已实现，见 PRD §7 与原型；配套 ADR 0007）。

## Prototypes

- [prototype/index.html](prototype/index.html) — v2 家庭学习工作台全闭环原型。
- [prototype/ai-variant.html](prototype/ai-variant.html) — AI 举一反三交互原型：详情页 → 出题设置 → Agent 运行抽屉（实时/完成/失败）→ 练习抽屉（作答/判定/保存）→ 写回详情页；含 Hub、后台完成提醒，以及「变式题加入试卷排版」说明。支持 `#demo=setup|running|collapsed|success|practice|judged|saved|failed|hub` 直接打开对应状态。
- [prototype/ai-tutor.html](prototype/ai-tutor.html) — AI 启发辅导交互原型：详情页/复习入口 → 右上角统一 Agent 窗口（`AiRunDrawer`）内的多轮深入对话、答案锁与解锁、剧透拦截、收起后台提醒、Hub 只有一条记录、进程重启恢复与「去练举一反三」联动。支持 `#demo=detail|opening|chat|partial|guard|done|reveal|collapsed|hub|restart|failed-turn` 直接打开对应状态。
- [prototype/stage-review/index.html](prototype/stage-review/index.html) — 复习模块扁平化重设计交互原型（取代旧「3 步学期进度 + 6 步计划向导」版；1 屏生成今日任务、常驻周期条原地可改、模块内复习设置与全局设置分离；17 个 `#demo=` 状态，规范见 `prototype/stage-review/design-system.md`，入口说明与落地接口契约见 `prototype/stage-review/README.md`）。**真实产品代码已按 README §4.1 迁移落地（2026-12-29）。**

