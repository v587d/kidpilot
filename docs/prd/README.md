# docs/prd

Product requirement documents and clickable prototypes.

## Documents

- [KidPilot v2 requirements](kidpilot-v2-requirements.md) — 家庭 AI 错题与启发学习工作台（v2.0）。
- [Core grading & tutoring design (MVP, archived)](core-grading-tutoring-design.md) — 旧版单次批改方案，供对照。
- [AI feature roadmap](ai-feature-roadmap.md) — ADR 0004 审阅结论、候选功能评估与下一步 AI 功能路线图。
- [PRD: AI 举一反三（变式生成与练习）](ai-variant-prd.md) — 第二个迁入 AI 工作区运行时的功能需求。

## Prototypes

- [prototype/index.html](prototype/index.html) — v2 家庭学习工作台全闭环原型。
- [prototype/ai-variant.html](prototype/ai-variant.html) — AI 举一反三交互原型：详情页 → 出题设置 → Agent 运行抽屉（实时/完成/失败）→ 练习抽屉（作答/判定/保存）→ 写回详情页；含 Hub、后台完成提醒，以及「变式题加入试卷排版」说明。支持 `#demo=setup|running|collapsed|success|practice|judged|saved|failed|hub` 直接打开对应状态。
