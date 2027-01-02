# @v587d/kidpilot-dsh

DeepSeek Harness plugin for KidPilot. It adds a local learning workbench,
mistake-notebook tools, tutoring, review scheduling, printable exams, and the
bundled curriculum MCP integration.

## Install

```sh
dsh plugin --profile web add @v587d/kidpilot-dsh
```

Requires DSH `0.4.0-rc.2`. Restart `dsh web`, then open **KidPilot** in the
sidebar. The workbench includes mistake intake, 错题集, 今日复习, 知识点, 统计,
and 试卷.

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
- Multi-turn AI Socratic tutoring in the shared Agent drawer with anti-spoiler answer gating and practice write-back
- Stage-review plans and practice history: manual term progress and stages, AI-arranged or rule-fallback daily sprints, uploaded teaching materials parsed into a frozen plan context, knowledge-point state derived from answer evidence, today's task session (摸底/练习/错题回炉/复测), wrong-answer collection into the mistake notebook, parent edits/replan/report, material library, and a `计划` execution heatmap counting daily logins, task starts, answered questions, and print runs
- Curriculum topics and prerequisite chains through the curriculum MCP
- Error and practice statistics
- Printable A4 exams with result backfill
- KidPilot AI workspace: in-KidPilot AI exam typesetting (with optional generated variants), AI variant generation (举一反三), multi-turn AI tutoring (启发辅导), knowledge-point/prerequisite judgement and explanation, mastery assessment, and reference-answer regeneration, with key-node progress, schema-validated results, downloadable artifacts, structured result cards, or multi-turn conversation, and DSH-session audit trails
- Local JSON or SQLite state, plus JSON backup and restore

Reference answers remain gated during tutoring until the reveal phase. Student
requests omit answers and solutions unless the saved preference allows them.

## KidPilot AI workspace

AI features that need an agent run inside KidPilot instead of opening a DSH
conversation. The runtime lives in `src/ai/`.

- **Workspace per feature**: each feature owns `<state>/ai/workspaces/<feature>/`
  (for example `exam-typeset`, `variant`, `tutor`, `topics`, `topic-explain`, `mastery`, `solution`, `review-plan`, or `material-parse`), registered with DSH as a workspace
  such as `KP · 试卷排版`, `KP · 举一反三`, `KP · 启发辅导`, `KP · 知识点判断`, `KP · 先修讲解`, `KP · 掌握度评估`, `KP · 重新生成解答`, or `KP · 今日复习计划`. Run records are stored under
  `<state>/ai/runs/`.
- **Run = DSH session**: every run is a real DSH agent session (`kp-<runId>`)
  using the bundle's dedicated empty `kidpilot` agent preset (so the user's
  default preset persona/tools never leak in) whose `cwd` is the feature workspace. The session log is the audit trail and
  is grouped under the workspace; the normal flow never navigates there. The
  runner names it with the run title and asks the DSH client to re-read its
  session list when the session appears and when the run ends, so it shows up
  in the sidebar without a manual reload.
- **Scoped tools only**: agent setup calls `tools.restrict({ allow: [] })` to
  hide every inherited tool (if that fails, session creation is aborted rather
  than silently exposing host tools) and registers KidPilot's own scoped tools:
  `kidpilot_list_files`, `kidpilot_read_file` (run directory plus the
  read-only bundled skill directory; skill paths must be absolute),
  `kidpilot_write_file`, `kidpilot_build_exam`, `kidpilot_view_image`, and
  `kidpilot_report_progress`. Tools are narrowed by feature (`variant` runs do
  not get `kidpilot_build_exam` or `kidpilot_view_image`, and additionally get
  `kidpilot_search_curriculum`, a read-only wrapper over the curriculum MCP
  `search_topics` tool). `tutor` conversation runs get only four scoped tools:
  `kidpilot_get_tutor_state`, `kidpilot_search_curriculum`,
  `kidpilot_write_file` (restricted to `result.json`), and
  `kidpilot_report_progress` (`diagnose` / `guide` / `review` stages only).
  `topics` and `topic-explain` add read-only wrappers
  `kidpilot_get_curriculum_topic` and `kidpilot_get_curriculum_prerequisites`
  over the curriculum MCP, and `topics` / `topic-explain` / `mastery` /
  `solution` restrict writes to `result.json`. No shell, network, approval, or
  user-question surface is exposed. The bundled skill text is injected as a
  per-agent prompt section.
- **Key-node yields**: runtime stages, tool activity, and agent-reported
  milestones are appended to the run and streamed to the panel through the
  long-poll endpoint `GET /kidpilot/api/ai/runs/:id/events`. Token streaming is
  not the contract; persisted yields survive collapsing the panel.
- **Deliverables, structured results, and write-back**: a feature declares a
  `result.json` contract. File deliverables must live under
  `<runDir>/artifacts/`; `docx`/`png`/`markdown` are signature-checked and
  indexed, then downloadable from KidPilot. PNG previews are internal QA
  artifacts: the delivery UI and all file counts use `deliverableArtifacts`
  (everything except `png`). Features without files (`variant`, `topics`,
  `topic-explain`, `mastery`, `solution`) return a validated structured result
  (`resultMode: 'structured'`), rendered as a feature result card instead of a
  deliverables section. After validation, a feature may implement `applyResult`
  to persist the result into KidPilot data (idempotent per run id; failure fails
  the run with `KIDPILOT_AI_COMMIT_FAILED`); `variant` writes
  `mistake.cachedVariant`, `topics` writes knowledge points/prerequisites,
  `mastery` writes `masteryProb`/`masterySource`/`masteryNote` without changing
  review scheduling, `solution` rewrites `answer`/`solution`, and `review-plan`
  writes today's plan snapshot (snapshot only; it never changes due dates).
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
  run; today's review list can start it from **打印练习** with selected question
  snapshots (`questions`). Mistakes that already have a generated variant can
  also be added via **加入变式题** (`variantMistakeIds`), which appends the
  variant question after the original mistakes. Exam items record
  `kind`/`sourceRunId`, and result backfill accepts an item `order` so variant
  rows are recorded as variant practice without overwriting `cachedVariant`.
- `variant` — AI variant generation (举一反三) for one mistake. Opens the right
  practice drawer (`VariantDrawer`) with difficulty 1–5 (defaults to the
  mistake difficulty), creates a run via `POST /ai/variant/runs`, writes the
  validated variant back to `mistake.cachedVariant`, and shows a structured
  result card with the answer folded by default. Answer judging stays a
  synchronous `POST /grade-answer` call, with manual parent judging as fallback.
- `tutor` — multi-turn AI Socratic tutoring (`mode: 'conversation'`) launched
  from mistake detail or review cards via **启发辅导** / **开始复习**. It opens
  directly inside the shared `AiRunDrawer` (`resultMode: 'conversation'`); the
  old centered `TutorModal` and fake `/mistakes/:id/tutor/*` routes are removed.
  One tutoring session is one conversation run and one DSH session (reused by
  default, resumed via `agents.resume` or a fresh session with transcript seed
  after idle TTL or restart; `restart: true` finishes the old run and starts a
  new one). The business truth lives in the homework session
  (`tutorPhase`, `attemptCount`, `turns[]` with `tutorReply`/`action`/`source`).
  After each reply the run settles in non-busy `waiting_user` (no concurrency
  slot, no top-bar spinner, not counted as in-progress in the hub, shown as
  `等你回复`). A background `running → waiting_user` transition pops an
  `AI 老师回复了` notice (`查看并继续回复` reopens the drawer). Reference
  answers and solutions never enter agent-readable context or tool results, or
  client DOM, until `unlockedSolution` is true; model replies pass a
  `turnToken` check and anti-spoiler gate (one repair, then a safe fallback
  marked `安全提示兜底`). Phase transitions and `source: 'tutor'` practice
  records are decided by server rules and idempotent by `turnToken`. Each
  turn times out after `aiTurnTimeoutMs` or can be stopped individually via
  `POST /ai/runs/:id/interrupt`, returning to `waiting_user` with a
  **重试这一句** retry action; **结束辅导** completes the run without changing
  unlock state, and unlocked/completed sessions can jump straight to
  **去练举一反三**.

- `review-plan` — full stage-review plan generation/replan (复习计划).
  `POST /review/plans` snapshots the selected materials, all matching mistakes
  (no per-topic cap, any topic state), and bank candidates into the plan
  context and starts a one-shot `review-plan` run. Mistake candidates are
  exposed to the model as IDs only; the scoped `kidpilot_read_plan_mistakes`
  tool returns the full stem plus practice count, mastery, last result and
  related metadata (no answers, wrong answers, or screenshots), restricted to
  this run's candidate IDs. When AI is unavailable, fails, or produces an
  invalid draft after one repair, a deterministic rule schedule with the same
  hard constraints (dates, budgets, coverage, whitelist-only questions, mastered
  review window, no fabricated questions) is used with `source: 'rule'`.
  `applyResult` checks `revision`
  optimism and resolves real answers from the server-side context; the model
  never sees answers/solutions. `POST /review/plans/:id/replan` only rebuilds
  tomorrow-onward sprints (today and completed items stay; max 3 manual replans
  per day), with automatic backlog replan on a new day. Legacy review plan
  fields (`reviewRound`/`nextReviewAt`/`memory`) are read-only and no longer
  written or shown.
- `material-parse` — structure OCR/pasted material text into a new immutable
  material version (title, kind, summary, knowledge points, questions with
  optional answers). Questions are validated (canonical IDs, limits) and the
  write-back is idempotent; failed parses can be retried or edited by hand.

- `topics` — knowledge-point and prerequisite judgement from mistake detail
  (**AI 判断知识点**). `POST /ai/topics/runs` with `{ mistakeId }`; validates
  canonical IDs against this run's curriculum-tool candidates or the mistake's
  existing IDs, then writes `canonicalTopicIds`, `customKnowledgePoints`, and
  `prerequisiteIds` back to the mistake. Shown as a grouped structured card.
- `topic-explain` — child-friendly prerequisite explanation from mistake detail
  (**AI 讲解先修**) or the knowledge tree (**AI 讲解先修知识点**).
  `POST /ai/topic-explain/runs` accepts `{ mistakeId }` or
  `{ topic, canonicalTopicIds?, prerequisiteIds?, subject?, gradeTerm? }`;
  returns a Markdown explanation, cited canonical IDs, and follow-up suggestions.
- `mastery` — AI mastery assessment from mistake detail (**AI 评估掌握度**).
  `POST /ai/mastery/runs` with `{ mistakeId }`; evaluates recent practice
  history and writes `masteryProb` / `masterySource: 'ai'` / `masteryNote`
  without changing spaced-review scheduling.
- `solution` — regenerate a saved mistake's reference answer and solution from
  mistake detail (**重新生成解答**, with overwrite confirmation).
  `POST /ai/solution/runs` with `{ mistakeId }`; writes `answer`/`solution`
  back. Unsaved intake drafts still use the synchronous `POST /intake/solve`
  micro-call.

- Intake topic auto-linking (`decisionModelEnabled`, default `true`): after
  `POST /mistakes` creates or updates a mistake with empty `canonicalTopicIds`
  and a parseable `subject` + `gradeTerm`, a background job fetches candidate
  topics from the curriculum MCP (`get_study_outline` intersected with
  `search_topics`, cached per subject/grade term), asks the OpenCode Go System
  One decision model (`gemini-decision-2` by default) one `choice` question
  using the catalog's ready-made `description`, and writes the chosen canonical
  topic ID only when confidence clears `decisionTopicMinConfidence`. Credentials
  resolve per call through DSH's `credentials` service using
  `decisionCredentialRef`; missing credentials, MCP failures, and API errors
  fail soft without blocking intake. Existing manual/AI topic IDs are never
  overwritten; this path never writes `customKnowledgePoints`. The decision
  model ID (manual free-text field; the thin System One client does not fetch a
  model catalog) and confidence threshold can be changed in Settings → AI 运行;
  they persist as `decisionModelName` and `decisionTopicMinConfidence`
  preferences. The client polls `GET /mistakes/:id/topic-link` after save and
  refreshes with a toast when a topic is linked or no textbook topic matched.

The former browser-side `openConversation` prompt-injection entry points have
been removed. Agent runs require the host `agents` service and a configured
model; without them the run endpoints return `KIDPILOT_AI_UNAVAILABLE` while
model settings stay readable.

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
    aiRunTimeoutMs: 3600000      # default wall-clock limit per one-shot AI run (default 60 min; 0 disables; 1 min–24 h);也可在右上角设置中修改
    aiTurnTimeoutMs: 180000      # timeout per tutor turn (10 s–15 min)
    aiSessionIdleTtlMs: 1800000  # idle conversation handle TTL before eviction (1–120 min)
    aiMaxConcurrentRuns: 2       # concurrent busy AI runs/turns (1–8); waiting_user does not count
    examSkillEnabled: true
    variantSkillEnabled: true  # register the bundled variant-designer skill
    tutorSkillEnabled: true    # register the bundled socratic-tutor skill
    decisionModelEnabled: true # intake auto-links mistake knowledge points
    decisionModelBaseUrl: https://opencode.ai/inference/go/systemone/v1
    decisionModelName: gemini-decision-2
    decisionCredentialRef: OPENCODE_GO_API_KEY
    decisionTimeoutMs: 15000
    decisionTopicMinConfidence: 0.5
```

State defaults to `<DSH_HOME or ~/.dsh>/storages/kidpilot-state`. Uploaded
images are kept under the state directory. The plugin validates file size and
type, stores relative image references, and excludes credentials and raw
Base64 data from state and backups.

## OCR

OCR is opt-in. Mount `@v587d/kidpilot-ocr-mcp` in the profile patch and configure
`PADDLE_OCR_TOKEN` before using image recognition; see [Enable OCR](../../README.md#enable-ocr)
for the profile patch and token setup. It sends selected images or PDFs to the
configured PaddleOCR AI Studio endpoint. The OCR server and its environment
variables are documented in [`../mcp-server/OCR_README.md`](../mcp-server/OCR_README.md).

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

## Tutor skill

The package also includes the `socratic-tutor` skill and registers it in
memory when `tutorSkillEnabled` is enabled (default `true`). It instructs the
`tutor` agent to ask one guiding question per turn, never reveal the answer or
full solution before the state machine unlocks them, call
`kidpilot_get_tutor_state` for fresh business state, and write each turn's
`result.json` echoing the current `turnToken`. It is not copied into `~/.dsh`.
See [`skills/socratic-tutor/`](skills/socratic-tutor/).

## API

The authenticated workbench route is `/kidpilot/api`. Main endpoints include:

- `GET /overview`
- `GET|POST|PATCH|DELETE /mistakes`
- `GET|POST /review/progress`, `PATCH|DELETE /review/progress/:id`, `POST /review/progress/:id/archive` — manual term progress and derived stages
- `GET|POST /review/plans`, `GET|PATCH|DELETE /review/plans/:id`, `POST /review/plans/:id/replan|pause|resume|archive|sync-context` — stage-review plans, frozen context snapshots, edits and replanning
- `GET /review/today` — merged active-plan sprints for today, with badge count and generating plans; `GET /mistakes/:id/topic-link` — in-memory decision-model auto-link status for a saved mistake; `POST /review/items/:id/answer|skip|alternate` — task session grading/idempotency, skip and backup question swap; `POST|DELETE /review/topics/:id/override` — parent mastered override
- `GET|POST /review/materials`, `GET|PATCH|DELETE /review/materials/:id`, `POST /review/materials/:id/parse` — material library, OCR/AI parsing and manual corrections
- `GET /stats/errors` and `GET /stats/practices`
- `GET|POST|PATCH|DELETE /exams` — `POST` accepts optional `variantMistakeIds`; `PATCH` results accept optional `order`
- `GET|PUT /preferences`
- `GET /backup/export` and `POST /backup/import`
- `POST /intake/recognize`, `POST /intake/recognize-region`, `POST /intake/solve`
- `GET|PUT /ai/model` — model catalog, DSH default, KP preference, effective route
- `POST /ai/exam-typeset/runs` — start an in-KidPilot exam typesetting run (`mistakeIds`, optional `variantMistakeIds`, optional `questions` snapshots from today's review list, optional `title`)
- `POST /ai/variant/runs` — start a variant generation run (`{ mistakeId, difficulty? }`)
- `POST /ai/topics/runs` — judge knowledge points and prerequisites (`{ mistakeId }`) and write them back
- `POST /ai/topic-explain/runs` — generate a prerequisite explanation (`{ mistakeId }` or `{ topic, canonicalTopicIds?, prerequisiteIds?, subject?, gradeTerm? }`)
- `POST /ai/mastery/runs` — assess mastery from practice history (`{ mistakeId }`) and write it back
- `POST /ai/solution/runs` — regenerate reference answer and solution for a saved mistake (`{ mistakeId }`) and write them back
- `POST /review/plans`, `POST /review/plans/:id/replan` and `POST /review/materials/:id/parse` start one-shot `review-plan` / `material-parse` runs automatically when AI is available (recorded under the shared Agent hub; `GET /ai/runs?feature=review-plan`)
- `POST /ai/tutor/runs` — start or reuse a tutor conversation (`{ mistakeId, restart? }`); `restart: true` completes existing active tutor runs for the mistake and creates a new one
- `POST /ai/tutor/runs/:id/turns` — send a turn (`{ action: 'message' | 'hint' | 'reveal', text? }`) → `202 { run, turnToken }` (`409` if busy; repeated reveal at reveal phase returns `200 { skipped: true }`)
- `POST /ai/tutor/runs/:id/complete` — end a tutor conversation run (`succeeded`, does not unlock the solution)
- `POST /ai/runs/:id/interrupt` — stop the current conversation turn and return to `waiting_user`
- `GET /ai/runs?feature=exam-typeset&limit=30`, `GET /ai/runs/:id` (`feature` also accepts `variant`, `tutor`, `topics`, `topic-explain`, `mastery`, `solution`, `review-plan`, `material-parse`)
- `GET /ai/runs/:id/events?after=<seq>&waitMs=<ms>` — long-poll key nodes and status; for conversation runs also returns `conversation` (contains `standardAnswer`/`fullSolution` only when unlocked)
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

The test suite covers storage parity, stage-review pure functions and routes,
AI feature validation/write-back, duplicate detection, exam generation, tools,
and the client workbench.

## Related packages

- [`@v587d/kidpilot-curriculum-mcp`](../mcp-server/README.md) — standalone
  curriculum and question-bank MCP server
- [`@v587d/kidpilot-ocr-mcp`](../mcp-server/OCR_README.md) — optional OCR MCP
  server
- [Root README](../../README.md) — project overview and language links

## License

MIT. See [`../../LICENSE`](../../LICENSE).
