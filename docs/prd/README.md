# docs/prd

Product requirement documents and clickable prototypes. 只有列在这里的文件才存在；旧方案随需求与设计调整已删除，见文末「已移除」。

## Documents

- [KidPilot v2 requirements](kidpilot-v2-requirements.md) — 家庭 AI 错题与启发学习工作台（v2.0）。
- [Core grading & tutoring design (MVP, archived)](core-grading-tutoring-design.md) — 旧版单次批改方案，供对照。
- [AI feature roadmap](ai-feature-roadmap.md) — ADR 0004 审阅结论、候选功能评估与下一步 AI 功能路线图。
- [PRD: AI 举一反三（变式生成与练习）](ai-variant-prd.md) — 第二个迁入 AI 工作区运行时的功能需求（已实现）。
- [PRD: AI 启发辅导（多轮苏格拉底式引导）](ai-tutor-prd.md) — 已实现：多轮 DSH 会话运行时 + 集中在右上角 Agent 窗口的多轮辅导（配套 ADR 0005）。

## Prototypes

- [prototype/review-head/index.html](prototype/review-head/index.html) — 复习模块头部与分段导航统一原型：eyebrow + 句子标题 + 与知识点同一套 `Segmented` Tab（无图标、同尺寸），含新旧头部 A/B 与家长/学生视角切换；说明见 `prototype/review-head/README.md`，评审见 `docs/design-review/review-head.md`。**已落地真实代码（2027-01-01）。**

## 已移除（目录里没有这些文件，不要去找）

需求与设计改过，以下旧文档与原型已整体删除；提到它们的链接属于未清完的旧引用，**现状以真实代码、`DESIGN.md` 和 `docs/dev/` 现行 ADR 为准**：

- 学习阶段复习计划 PRD（`stage-review-prd.md`）、ADR 0007（`docs/dev/0007-stage-review-plan.md`）与 `prototype/stage-review/`（设计规范、接口契约、`#demo=` 状态都在里面）——复习模块已按现行交互落地为 `apps/dsh-plugin/src/client/index.cjs` 的 `ReviewView`：今天 / 计划 / 材料库三个 Tab、模块头、周期条、模块内「复习设置」，约定见 `DESIGN.md` 与 `docs/design-review/`。
- 早期全闭环原型 `prototype/index.html`、`prototype/ai-variant.html`、`prototype/ai-tutor.html`——对应能力已经实现并在真实代码里继续演进，不再保留原型文件。
