# @v587d/kidpilot-dsh

DeepSeek Harness plugin for KidPilot. It adds a local learning workbench,
mistake-notebook tools, tutoring, review scheduling, printable exams, and the
bundled curriculum MCP integration.

## Install

```sh
dsh plugin --profile web add @v587d/kidpilot-dsh
```

Restart `dsh web`, then open **KidPilot** in the sidebar. The workbench includes
mistake intake, 错题本, 今日复习, 知识点, 统计, and 试卷.

The bundle mounts `@v587d/kidpilot-curriculum-mcp` automatically. The first
launch needs Node.js 22 or newer and network access for the `npx` cache.

For a source checkout:

```sh
npm run build
dsh web --patch ./apps/dsh-plugin/cordis.patch.yml
```

## What it provides

- Image or text intake with editable drafts and optional OCR
- Mistake records, duplicate detection, tags, causes, and source images
- Anti-spoiler tutoring with progressive hints
- Practice history and 1/2/4/7/15/30-day review scheduling
- Curriculum topics and prerequisite chains through the curriculum MCP
- Error and practice statistics
- Printable A4 exams with result backfill
- KidPilot AI workspace: in-KidPilot AI exam typesetting (with optional generated variants) and AI variant generation (举一反三), key-node progress, schema-validated results, downloadable artifacts or structured result cards, and DSH-session audit trails
- Local JSON or SQLite state, plus JSON backup and restore

Reference answers remain gated during tutoring until the reveal phase. Student
requests omit answers and solutions unless the saved preference allows them.

## KidPilot AI workspace

AI features that need an agent run inside KidPilot instead of opening a DSH
conversation. The runtime lives in `src/ai/`.

- **Workspace per feature**: each feature owns `<state>/ai/workspaces/<feature>/`
  (for example `exam-typeset` or `variant`), registered with DSH as a workspace
  such as `KP · 试卷排版` or `KP · 举一反三`. Run records are stored under
  `<state>/ai/runs/`.
- **Run = DSH session**: every run is a real DSH agent session (`kp-<runId>`)
  whose `cwd` is the feature workspace. The session log is the audit trail and
  is grouped under the workspace; the normal flow never navigates there. The
  runner names it with the run title and asks the DSH client to re-read its
  session list when the session appears and when the run ends, so it shows up
  in the sidebar without a manual reload.
- **Scoped tools only**: agent setup calls `tools.restrict({ allow: [] })` to
  hide every inherited tool and registers KidPilot's own scoped tools:
  `kidpilot_list_files`, `kidpilot_read_file`, `kidpilot_write_file`,
  `kidpilot_build_exam`, `kidpilot_view_image`, and
  `kidpilot_report_progress`. Tools are narrowed by feature (`variant` runs do
  not get `kidpilot_build_exam` or `kidpilot_view_image`, and additionally get
  `kidpilot_search_curriculum`, a read-only wrapper over the curriculum MCP
  `search_topics` tool). No shell, network,
  approval, or user-question surface is exposed. The bundled skill text is
  injected as a per-agent prompt section.
- **Key-node yields**: runtime stages, tool activity, and agent-reported
  milestones are appended to the run and streamed to the panel through the
  long-poll endpoint `GET /kidpilot/api/ai/runs/:id/events`. Token streaming is
  not the contract; persisted yields survive collapsing the panel.
- **Deliverables, structured results, and write-back**: a feature declares a
  `result.json` contract. File deliverables must live under
  `<runDir>/artifacts/`; `docx`/`png`/`markdown` are signature-checked and
  indexed, then downloadable from KidPilot. PNG previews are internal QA
  artifacts: the delivery UI and all file counts use `deliverableArtifacts`
  (everything except `png`). Features without files (such as `variant`) return
  a validated structured result (`resultMode: 'structured'`), rendered as a
  feature result card instead of a deliverables section. After validation, a
  feature may implement `applyResult` to persist the result into KidPilot data
  (idempotent per run id; failure fails the run with
  `KIDPILOT_AI_COMMIT_FAILED`); `variant` writes `mistake.cachedVariant`.
- **Agent entry and interaction history**: the KP top bar has a permanent,
  fixed-shape **Agent** icon next to the role switch. It only shows a spinner
  ring while a run is active; clicking it opens the cross-feature **Agent**
  history drawer (`GET /ai/runs?limit=50`, no feature filter). Each record
  shows the user request, the agent's reply/latest progress and the deliverable
  count. Opening a record shows the run detail drawer (`kp-ai-run-drawer`).
- **Run drawer**: live runs show the blue "in progress" hero with the current
  node, progress bar, stage checklist and full timeline. Successful runs switch
  to a delivery-first layout: deliverables on top, with the full run process
  folded behind **查看运行过程** (data is retained, never cleared). Features
  without deliverables show their structured result card instead. Per-feature
  wording comes from `AI_FEATURE_UI` with generic fallbacks. **收起** or the
  header double-chevron hides the drawer while keeping it mounted and polling;
  the top-bar Agent icon keeps its loading ring. A completion notice pops under
  the icon only when a background run finishes while the drawer is closed (8 s
  auto-dismiss, manual close, not repeated after the result was viewed).
  **完成** clears the current task; history stays in the Agent hub.
- **Model**: new runs follow DSH's `agentDefaultModel`. A KP-only override can
  be set in **设置 → 学习与视角 → AI 模型**; it is stored in `<state>/ai/settings.json` and
  never edits `cordis.patch.yml` or the DSH default. It also applies to the
  existing in-KidPilot solve and grade endpoints.

Current features:

- `exam-typeset` — A4 Word exam typesetting. Notebook multi-select starts the
  run; mistakes that already have a generated variant can also be added via
  **加入变式题** (`variantMistakeIds`), which appends the variant question after
  the original mistakes. Exam items record `kind`/`sourceRunId`, and result
  backfill accepts an item `order` so variant rows are recorded as variant
  practice without overwriting `cachedVariant`.
- `variant` — AI variant generation (举一反三) for one mistake. Opens the right
  practice drawer (`VariantDrawer`) with difficulty 1–5 (defaults to the
  mistake difficulty), creates a run via `POST /ai/variant/runs`, writes the
  validated variant back to `mistake.cachedVariant`, and shows a structured
  result card with the answer folded by default. Answer judging stays a
  synchronous `POST /grade-answer` call, with manual parent judging as fallback.

Remaining AI entry points (knowledge-point judgement, explanations, tutoring,
regenerate solution, mastery evaluation) still use the older prompt-injection
flow until they are migrated onto this runtime. Agent runs require the host
`agents` service and a configured model; without them the run endpoints return
`KIDPILOT_AI_UNAVAILABLE` while model settings stay readable.

The product principles and interaction baseline for every AI feature (including
what not to regress) live in
[ADR 0004: AI product conventions and Agent interaction baseline](../../docs/dev/0004-ai-product-decisions.md).

AI runs and artifacts under `<state>/ai/` are currently outside the JSON
backup/restore payload.

## Tools

The plugin registers the health check, five homework-session tools, and five
mistake-notebook tools:

| Tool | Purpose |
| --- | --- |
| `kid_pilot_ping` | Health check |
| `kidpilot_create_homework_session` | Create an OCR-split homework session |
| `kidpilot_record_question_result` | Record grading and mistake metadata |
| `kidpilot_get_tutor_context` | Read the current non-spoiling tutor context |
| `kidpilot_advance_tutor_step` | Advance tutoring and record an attempt |
| `kidpilot_get_session_summary` | Summarize a homework session |
| `kidpilot_upsert_mistake` | Create or merge a mistake |
| `kidpilot_get_review_queue` | Return today's due review items |
| `kidpilot_record_practice` | Record practice and update mastery |
| `kidpilot_create_exam` | Create a printable exam snapshot |
| `kidpilot_submit_exam_results` | Apply exam results to source mistakes |

## Configuration

Plugin settings are supplied in the `kidpilot` DSH patch row.

```yaml
- id: kidpilot
  config:
    storageBackend: json        # json or sqlite
    maxHintAttempts: 3
    defaultDedupThreshold: 0.9
    defaultMasteryThreshold: 50
    maxUploadImageBytes: 52428800
    maxIntakeImages: 200
    ocrServerName: kidpilot_ocr
    ocrTimeoutMs: 360000
    llmTimeoutMs: 60000
    aiRunTimeoutMs: 900000       # wall-clock limit per AI run (1–60 min)
    aiMaxConcurrentRuns: 2       # concurrent AI runs (1–8)
    examSkillEnabled: true
    variantSkillEnabled: true  # register the bundled variant-designer skill
```

State defaults to `<DSH_HOME or ~/.dsh>/storages/kidpilot-state`. Uploaded
images are kept under the state directory. The plugin validates file size and
type, stores relative image references, and excludes credentials and raw
Base64 data from state and backups.

## OCR

OCR is opt-in. Mount `@v587d/kidpilot-ocr-mcp` in the profile patch before using
image recognition. It sends selected images or PDFs to the configured PaddleOCR
AI Studio endpoint. The OCR server and its environment variables are documented
in [`../mcp-server/OCR_README.md`](../mcp-server/OCR_README.md).

## Exam paper skill

The package includes the `exam-paper-typesetter` skill and registers it in
memory when `examSkillEnabled` is enabled. It generates pure-black A4 `.docx`
papers. In the AI workspace the agent runs the skill through
`kidpilot_build_exam`; the Node launcher discovers a Python runtime with
`docx`, `PIL`, and `lxml`, then uses DSH's LibreOffice Kit for rendering.
The skill remains available to ordinary DSH conversations as well. See
[`skills/exam-paper-typesetter/`](skills/exam-paper-typesetter/) for the
runtime requirements.

## Variant skill

The package also includes the `variant-designer` skill and registers it in
memory when `variantSkillEnabled` is enabled (default `true`). It guides the
`variant` feature to produce one same-knowledge-point variant question at the
requested difficulty, write `result.json` in the run directory, and self-check
the answer, non-copying, and grade scope. It prefers curriculum knowledge
points matched through `kidpilot_search_curriculum` (stored with `canonicalId`
in `CachedVariant.knowledgePoints`, shown with a canonical chip) and falls back
to clearly marked custom points without `canonicalId` when no suitable
curriculum topic exists. It is not copied into `~/.dsh`. See
[`skills/variant-designer/`](skills/variant-designer/).

## API

The authenticated workbench route is `/kidpilot/api`. Main endpoints include:

- `GET /overview`
- `GET|POST|PATCH|DELETE /mistakes`
- `GET|POST /mistakes/:id/tutor`
- `GET /review/today`
- `GET /stats/errors` and `GET /stats/practices`
- `GET|POST|PATCH|DELETE /exams` — `POST` accepts optional `variantMistakeIds`; `PATCH` results accept optional `order`
- `GET|PUT /preferences`
- `GET /backup/export` and `POST /backup/import`
- `POST /intake/recognize`, `POST /intake/recognize-region`, `POST /intake/solve`
- `GET|PUT /ai/model` — model catalog, DSH default, KP preference, effective route
- `POST /ai/exam-typeset/runs` — start an in-KidPilot exam typesetting run (`mistakeIds`, optional `variantMistakeIds`, optional `title`)
- `POST /ai/variant/runs` — start a variant generation run (`{ mistakeId, difficulty? }`)
- `GET /ai/runs?feature=exam-typeset&limit=30`, `GET /ai/runs/:id`
- `GET /ai/runs/:id/events?after=<seq>&waitMs=<ms>` — long-poll key nodes and status
- `POST /ai/runs/:id/cancel`
- `GET /ai/artifacts/:id/content[?download=1]`
- `POST /uploads` and `GET /uploads/:ref`

Responses use `{ ok: true, data }` or
`{ ok: false, error: { code, message } }`.

## Development

```sh
npm run build --workspace @v587d/kidpilot-dsh
npm run typecheck --workspace @v587d/kidpilot-dsh
npm run check
```

The test suite covers storage parity, review scheduling, duplicate detection,
exam generation, routes, tools, and the client workbench.

## Related packages

- [`@v587d/kidpilot-curriculum-mcp`](../mcp-server/README.md) — standalone
  curriculum and question-bank MCP server
- [`@v587d/kidpilot-ocr-mcp`](../mcp-server/OCR_README.md) — optional OCR MCP
  server
- [Root README](../../README.md) — project overview and language links

## License

MIT. See [`../../LICENSE`](../../LICENSE).
