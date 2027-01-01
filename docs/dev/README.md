# docs/dev

Development docs: how-tos, decision records, release notes.

- One topic per document; tutorials progress by prerequisite, references by lookup.
- State each fact in one place and link to it elsewhere.
- Use current tense; keep history in commits and decision records.
- Update the root README and JSDoc when plugin behavior changes.

Decision records:

- [ADR 0001: core orchestration hybrid](0001-core-orchestration-hybrid.md)
- [ADR 0002: KidPilot v2 development spec](0002-kidpilot-v2-development-spec.md)
- [ADR 0003: AI workspace runtime](0003-ai-workspace-runtime.md)
- [ADR 0004: AI product conventions and Agent interaction baseline](0004-ai-product-decisions.md)
- [ADR 0005: Multi-turn AI conversation runtime](0005-multi-turn-ai-runtime.md)（Accepted / Implemented）
- [ADR 0008: 本地教材库（PDF 不进仓库，OCR 按需解析）](0008-local-textbook-corpus.md)（Accepted；方案已定，待实现）

ADR 0007（学习阶段复习计划）随复习模块的需求与设计调整已删除；复习模块现状见 `apps/dsh-plugin/src/client/index.cjs` 的 `ReviewView` 与 `DESIGN.md`。
