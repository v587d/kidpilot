# AGENTS.md — KidPilot

**Budget: ≤800 words. On edit, relocate or condense; never exceed.**

KidPilot is an external [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh) plugin, not dsh core. dsh is a Cordis harness: tools, model adapters, file access, agent loop, and UI are plugins on `ctx`. Extend via documented extension points, never by editing the loop. Privacy: warn users that private data can flow to AI providers; OCR uploads local files to its configured API, so keep path whitelists, max-size/magic-byte checks, and secret redaction; never put credentials or unintended personal data in logs, prompts, or tool results.

## Authorities (read before coding)

- [Architecture and extension points](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/architecture.md)
- [Plugin anatomy, manifest, patch layers](https://deepseekdocs.com/en/docs/learn/core/plugin-anatomy)
- [First plugin, effects, inject](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/index.md)
- [Tool contract](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/cookbook/adding-a-tool.md)
- [dsh core AGENTS.md](https://github.com/deepseek-ai/deepseek-harness/blob/master/AGENTS.md) — wins on conflict.

Import only from `@deepseek-ai/*`; bare `cordis`/`schemastery` do not resolve in dsh's load closure.

## Layout

`apps/dsh-plugin/src/` is the Harness plugin source. Stage review lives in `review-plan.ts` (pure scheduling/validation/evidence state), `review-materials.ts`, and AI features `review-plan` / `material-parse` (ADR 0007). `src/ai/` is the AI workspace runtime (per-feature workspace, DSH-session run, yields, result validation, artifacts, scoped agent tools; see `docs/dev/0003-ai-workspace-runtime.md`; product/Agent UX baseline in `docs/dev/0004-ai-product-decisions.md`). `exam-skill.ts` registers the bundled `skills/exam-paper-typesetter/` Word exam skill in memory via optional `ctx.get('skills')`, controlled by `examSkillEnabled`. `apps/mcp-server/` contains both independent MCP servers under `src/servers/<name>/` (curriculum and OCR), shared MCP code, bundled dataset subsets under `data/@author/project/`, both published manifests (`package.curriculum.json`, `package.ocr.json`), and OCR docs (`OCR_README.md`); its `package.json` is a private build workspace and `scripts/publish-npm.mjs` stages/publishes both packages without a separate `apps/` package directory. Neither MCP server may depend on Harness packages or on each other. `tests/`, `docs/`, `scripts/`, and `assets/` hold tests, documentation, release helpers, and icons. `apps/dsh-plugin/cordis.patch.yml` is the committed bundle patch (no secrets or machine paths; secrets live in `~/.dsh/.credentials.yaml`).

## Rules

- Function plugin: named-export `name`, `inject`, `Config`, `apply`; **no default export** (class services only). Mixing forms drops the namespace.
- Declare `inject` before use; undeclared services are denied. Optional services use `ctx.get(name)`.
- `Config = Schema.object({...})` (`Schema` default import from `@deepseek-ai/schemastery`). Deployment-varying values come from patch/settings config; no hardcoded tunables; fail loud at load.
- Contributions are effects: `ctx.tools.register()`, `ctx.on()`, `ctx.effect()`; return disposers to the fiber, never clean up manually.
- Tools use `defineTool()`: `execute` returns canonical JSON, not content blocks; check constraints beyond schema; expected failures throw `HarnessError` with a stable `code`; honor `exec.signal`; policy lives in `tools/*` seams.
- Events: declaration merging with `@mode`/`@param` JSDoc; waterfall listeners must call `next()`; durable facts use session events. Model-visible means logged.
- ESM (`"type": "module"`), `strict` + `noImplicitAny`; NodeNext relative imports end in `.js`. Document every export; state contracts, not reasoning.
- UI tooltip: show only essential labels, values, and actions. Put optional field explanations in that field's `?` help tooltip. Do not add generic helper paragraphs or empty-state explanations unless strictly necessary.

## Verify

Node ≥22. Run `npm install`, `npm run check`, and `npm run build`. Output `apps/dsh-plugin/lib/`. Locally: `dsh web`; inspect with `dsh --profile web --dump-config`. When server code, `lib/`, profile, or MCP changes need a restart, do it yourself instead of asking the user to Ctrl+C: stop the existing `dsh web` listener (port 3080 here), relaunch `dsh web` in the background with Node/npm on PATH, and send the user the returned URL including its token; client-only rebuilds just need a page refresh and don't need a new URL. Never hardcode secrets or machine paths into committed files.

Product-visible changes need Cordis/plugin integration tests; `tests/index.test.ts`
covers mount, tool execution, disposal, and HMR reload, while package tests
verify the bundle patch that mounts the curriculum MCP. Update snapshots for
model-visible changes. To verify a profile composition locally, use a temporary
`DSH_HOME` with `dsh plugin add` and `dsh --dump-config`. One fact, one home:
tutorials progress by prerequisite, references by lookup, current tense only.
Update README and JSDoc. Never commit secrets; keys come from env or `.env`.

## Editing

- Follow the [README writing rules](docs/refs/readme-writing.md) when creating
  or updating README files.
- Follow the [SKILL.md writing rules](docs/refs/skill-writing.md) when creating
  or updating any bundled skill.
- **Prototypes live only under `docs/prd/prototype/`**: never create a root
  `prototype/` directory; keep each interactive prototype in its own subfolder
  (e.g. `docs/prd/prototype/stage-review/`) and link it from `docs/prd/README.md`.
- **Clean as you replace**: delete superseded, duplicate, or reference-less
  PRDs/ADRs/prototypes/reports/screenshots in the same change that replaces
  them and update every link. Never leave old and new versions side by side.
- Keep rules self-contained; link details instead of restating them. Relocate or condense to stay within budget.
