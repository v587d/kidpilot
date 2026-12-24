# @v587d/kidpilot-dsh

DeepSeek Harness function plugin for KidPilot. It ships a warm, light v2
family learning workbench (录入、错题本、今日复习、知识点、统计、试卷), the
original grading/tutoring tools plus the v2 mistake-notebook lifecycle tools,
and a DSH bundle patch (`cordis.patch.yml`) that also mounts the KidPilot
curriculum MCP server through `@deepseek-ai/dsh-mcp-client`.

> **Scope:** KidPilot textbook and curriculum data (served by the companion
> `@v587d/kidpilot-curriculum-mcp` package) covers **only Shanghai's 5·4
> system** (primary grades 1–5, junior grades 6–9); other provinces and
> municipalities are not included. Please open an
> [issue](https://github.com/v587d/kidpilot/issues) if you need other regions.

## Install

Install from npm:

```sh
dsh plugin --profile web add @v587d/kidpilot-dsh
```

Restart `dsh web`, then verify the mounted rows:

```sh
dsh web --dump-config | grep -E 'id: (kidpilot|mcp-kidpilot)'
```

The bundle patch launches the curriculum MCP with
`npx -y @v587d/kidpilot-curriculum-mcp`. First launch needs Node.js >= 22 and
network access to populate the npx cache; later launches reuse it. The patch
follows the latest published curriculum package; if its tool schema ever
changes incompatibly, a major `@v587d/kidpilot-dsh` release will pin a
compatible semver range.

For local development, pass the bundled patch directly to DSH:

```sh
npm run build
dsh web --patch ./apps/dsh-plugin/cordis.patch.yml
```

## Configuration

The plugin schema accepts:

| Field | Default | Meaning |
| --- | --- | --- |
| `greeting` | `"Hi, I'm KidPilot."` | Prefix used by the `kid_pilot_ping` health-check tool |
| `storageBackend` | `"json"` | Local state backend: `"json"` (default) or opt-in `"sqlite"` using Node's `node:sqlite` |
| `storageDir` | `<DSH_HOME or ~/.dsh>/storages/kidpilot-state` | Local state directory; never hardcode personal paths in the patch |
| `maxHintAttempts` | `3` | Failed attempts before a question's reference answer and full solution unlock |
| `defaultDedupThreshold` | `0.9` | Default stem-similarity threshold (0.5–1.0) for duplicate detection |
| `defaultMasteryThreshold` | `50` | Default mastery percentage (30–95) separating 复习中 from 已掌握 |
| `defaultConfirmBeforeImport` | `true` | Default for the pre-import human confirmation workflow |
| `maxUploadImageBytes` | `52428800` | Maximum original-image upload size in bytes (1–50 MiB; default 50 MiB, aligned with OCR) |
| `maxIntakeImages` | `200` | Maximum images in one bulk intake batch (1–500) |
| `ocrServerName` | `"kidpilot_ocr"` | MCP `serverName` providing `ocr_parse_page` / `ocr_health` |
| `ocrInputDir` | `<DSH_HOME or ~/.dsh>/storages/kidpilot-uploads` | Staging directory visible to the OCR MCP allow-list |
| `ocrTimeoutMs` | `360000` | Per-image OCR tool-call timeout (10s–10min; keep above the OCR MCP job poll timeout `KIDPILOT_OCR_POLL_TIMEOUT_MS`, default 5min) |
| `llmTimeoutMs` | `60000` | Per-request LLM solution-generation timeout (10s–10min) |
| `examSkillEnabled` | `true` | Register the bundled `exam-paper-typesetter` Word skill in memory with DSH's skill registry (no files copied to `~/.dsh`) |

Override any field in the DSH patch row config:

```yaml
- id: kidpilot
  config:
    greeting: "Hello, KidPilot here."
    maxHintAttempts: 3
    defaultDedupThreshold: 0.9
    defaultMasteryThreshold: 50
    defaultConfirmBeforeImport: true
    maxUploadImageBytes: 52428800
    maxIntakeImages: 200
    ocrServerName: kidpilot_ocr
    # ocrInputDir: /absolute/path/visible/to/ocr
    ocrTimeoutMs: 360000
    llmTimeoutMs: 60000
    # examSkillEnabled: true
    # storageBackend: json
    # storageDir: /absolute/path/to/state
```

## Local state

The JSON backend keeps the legacy `homework-state.json` for grading sessions and
writes v2 collections separately and atomically (temporary file + rename):
`notebooks.json`, `mistakes.json`, `practices.json`, `exams.json`, and
`preferences.json`. The SQLite backend creates the same collections as tables
and adds indexes on `mistakes(short_id)` and `practices(mistake_id, ts)`. A
default “数学” notebook and default preferences are seeded lazily on first
access. Backups use schema version 2 and include sessions, notebooks, mistakes,
practice history, exams, preferences, and original-image references.

Images are stored as files under `<storageDir>/uploads/` after magic-byte and
size checks; the database stores only a relative `originalImageRef`. Raw Base64
image data, credentials, and secrets are never persisted in state files or
backups. Answers and solutions are stored locally; reference answers are visible in mistake detail for both roles, while heuristic tutoring still unlocks hints progressively.
For automatic OCR, a temporary copy is staged in `ocrInputDir` (the OCR MCP
default allow-list directory), passed to `ocr_parse_page`, then removed. The
managed upload remains in `<storageDir>/uploads/`. If the OCR row uses a custom
`KIDPILOT_OCR_ALLOWED_DIRS`, point `ocrInputDir` at one of those directories.
OCR failures append one sanitized JSON line per attempt to
`<storageDir>/ocr-errors.log` (timestamp, OCR tool name, timeout flag, and
upstream error message/trace ID when available). File names, image bytes,
Base64, and credentials are never written to this log.

## Domain tools

The plugin registers `kid_pilot_ping`, the five original homework-session tools,
and five v2 tools. All tools use `defineTool()`, return canonical JSON, and
throw `HarnessError` subclasses with stable codes for expected failures.

| Tool | Purpose |
| --- | --- |
| `kidpilot_create_homework_session` | Register OCR-split questions and lightweight `sourceMeta` (file name/page count only; Base64/data URLs/secrets are rejected) |
| `kidpilot_record_question_result` | Record correctness/`needsReview`, `gradingSource`, mistake type, canonical topic/prerequisite IDs, and private answer/solution |
| `kidpilot_get_tutor_context` | Read the current phase's non-spoiling context; `standardAnswer`/`fullSolution` are omitted until `reveal`/`done` |
| `kidpilot_advance_tutor_step` | Record an attempt (`correct`/`partial`/`incorrect`/`request_reveal`) and advance `pending → hint_1 → hint_2 → hint_3 → reveal → done` |
| `kidpilot_get_session_summary` | Aggregate stats, mistake breakdown, weak topics, and next-focus prerequisites |
| `kidpilot_upsert_mistake` | Create a mistake item, reject an unconfirmed duplicate, or merge a confirmed duplicate as a `dedup_reerror` attempt |
| `kidpilot_get_review_queue` | Return today's due spaced-repetition queue ordered earliest-due first, without reference answers |
| `kidpilot_record_practice` | Record tutor/variant/exam/manual/re-error practice, refresh mastery fallback and the 1/2/4/7/15/30-day schedule |
| `kidpilot_create_exam` | Snapshot selected mistakes into a printable paper exam |
| `kidpilot_submit_exam_results` | Batch backfill exam outcomes to source mistake timelines and mark the exam completed |

Sessions move through `created → graded → tutoring → completed`. Mistakes derive
their state strictly from practice records: no effective practice is 待复习;
otherwise mastery below the threshold is 复习中, and mastery at or above it is
已掌握. Curriculum IDs must use `@<author>/<project>:<raw_id>`. Expected
failures include `KIDPILOT_SESSION_NOT_FOUND`, `KIDPILOT_QUESTION_NOT_FOUND`,
`KIDPILOT_MISTAKE_NOT_FOUND`, `KIDPILOT_EXAM_NOT_FOUND`,
`KIDPILOT_NOTEBOOK_NOT_FOUND`, `KIDPILOT_DUPLICATE_DETECTED`,
`KIDPILOT_INVALID_CANONICAL_ID`, `KIDPILOT_INVALID_STATE_TRANSITION`,
`KIDPILOT_INVALID_INPUT`, `KIDPILOT_STORAGE_ERROR`, `KIDPILOT_OCR_UNAVAILABLE`,
`KIDPILOT_OCR_FAILED`, `KIDPILOT_LLM_UNAVAILABLE`, and `KIDPILOT_LLM_FAILED`.

## Workbench page

The package declares `dsh.client` and ships `lib/client.js` (generated from
`src/client/index.cjs` by `scripts/build-dsh-plugin-client.mjs` during
`npm run build`). After restarting `dsh web`, open **KidPilot** in the left
sidebar. The desktop layout uses a single light top bar; below 820px it switches
to a six-item bottom navigation bar. Internal enum codes and canonical ID
prefixes are not shown in card/list copy; canonical IDs live only in a
collapsed traceability section.

The six main navigation views plus the detail view are:

1. **录入** — bulk image intake (click or drag, multi-select, paste, camera; up
   to `maxIntakeImages`, default 200) with automatic per-image OCR and
   question splitting; selected files, OCR queue progress, modal draft edits,
   and unconfirmed drafts live in a plugin-context workbench store so they
   survive both in-app view switches and leaving to a DSH session (or another
   global panel) and coming back, within the same page session. Inner navigation
   (active view, detail id, exam id) is preserved the same way; a full browser
   refresh still clears unconfirmed intake drafts.
   OCR Markdown is normalized before drafting: PaddleOCR HTML wrappers and
   `imgs/...` crop links are matched against the OCR result's `pages[].images`
   figure crops, stored as content-addressed managed uploads
   (`/kidpilot/api/uploads/img_fig-….jpg`) and embedded into stems as Markdown
   images so the preview and mistake detail render the actual figures; figures
   without a usable crop fall back to a `[图]` placeholder with a warning.
   `\(...\)`/`\[...\]` delimiters become `$...$`/`$$...$$`, and leftover
   tags/entities are removed. `ocr_parse_page` is always called with
   `lowContrastHandwriting: true` so faint pencil writing is picked up; because
   PaddleOCR-VL returns handwriting as ordinary text mixed with printed stems,
   only explicitly labeled answer lines (`作答：`/`我的答案：`/`学生作答：`/
   `错误作答：` and homework shorthand `答：`/`答案：`, but not `参考答案：`)
   are moved into 错误作答 automatically. For unlabeled handwriting, the
   confirmation modal offers 识别手写作答: the user drags a rectangle over the
   student's writing on the original image (shown at 100% width with the
   识别所选区域 / 清除框选 buttons at the top of the panel; the toggle becomes
   an X 关闭识别 button while open), the crop is sent to
   `ocr_recognize_region` through `/intake/recognize-region`, and the recognized
   text replaces 错误作答 without touching the stem.
   The confirmation modal is a wide 50/50 split layout. The left half is a
   dedicated original-image viewer that fits the uploaded image to the pane and
   supports inline zoom (wheel, 缩小/放大/还原 buttons, 25%–400%, double-click
   toggle, drag to pan) so the user can inspect the question without leaving the
   form; hovering the image shows a Taobao-style loupe that magnifies the area
   under the cursor, and a 全屏 button opens the optional full-screen lightbox
   (Esc closes). Multi-image intake shows thumbnails under the viewer. The right
   half lists pending questions as numbered tabs (第 1 题, 第 2 题, …; 图 N · 题 M
   for multi-image) with two-step removal only (no per-question checkboxes: every
   remaining draft is saved by 确认入库, and X is the single way to exclude a
   question). Numbers are assigned once per draft, so removing a question never
   renumbers the others. Below the tabs is the editable form (notebook placement
   is chosen per question through 放入错题本). The form's 编辑题干 field has
   区域识别 and 预览 buttons beside the label: 区域识别 opens the same
   drag-to-select original-image panel used by 识别手写作答 and re-runs OCR on
   the chosen region, replacing the stem with the recognized text (useful when
   the first full-page OCR missed a question); 预览 toggles the textarea into a
   full Markdown + LaTeX view rendered by marked and KaTeX (headings, emphasis,
   lists, tables, code blocks, inline/display math including `\xrightarrow` and
   `\boxed`, and clickable inline figures that open the full-screen lightbox;
   返回编辑 switches back). Bare LaTeX pasted without `$...$` delimiters (for
   example `\begin{array}...\end{array}` blocks, including rows that start with
   `- `) and fenced `katex`/`ketex`/`latex`/`tex`/`math` blocks are detected and
   rendered too; math is replaced with placeholders before Markdown parsing so
   LaTeX syntax is never misread as Markdown lists. KaTeX's stylesheet and
   woff2 fonts are bundled into
   `lib/client.js` by `scripts/build-dsh-plugin-client.mjs`, so previews work
   offline; raw Markdown/HTML is escaped and unsafe link schemes are rejected.
   The form also repairs
   formula/HTML layout in place, and can regenerate the reference answer through
   the host DSH LLM service. Its form keeps 错误作答
   and 参考答案 as separate full-width resizable textareas, uses multi-select
   cause chips plus a 自定义 chip that turns into an inline input: type and
   press Enter or blur to add (leading/trailing whitespace is trimmed, at most
   10 characters, stored verbatim alongside built-in categories); leaving it
   empty or pressing Esc cancels, and no separate confirm/cancel row is shown.
   A clickable
   five-star difficulty rating, a 一年级上–高三下
   grade/term dropdown directly left of the subject dropdown (both remember the
   last choice), a 筛选标签 input using `#tag` syntax (split on `#`) beside the
   per-question 放入错题本 selector; the three dropdowns in this form open
   upward by default so their options stay visible without scrolling, and no
   separate 解析 input; intake-only
   hidden fields (卷别, 判分来源, OCR 置信度, 课标/先修知识点 ID) are not shown
   in the intake confirmation (卷别 is still editable in 错题详情, and low OCR
   confidence still triggers the automatic yellow warning); answers are visible
   in both parent and student views. AI results are never written until the
   user confirms the editable drafts; duplicate comparison and multi-question
   editing are part of that confirmation,
   including when only one question remains. The X button on a question tab
   means "do not import this question" and is two-step to avoid misclicks: the
   first click highlights the tab and shows an inline 确认移除 / 取消 prompt
   (clicking X again or 取消 backs out), and only 确认移除 removes the draft from
   the pending intake list immediately (and drops the image entry when no drafts
   remain), so removed questions do not reappear after confirming or closing the
   modal. Clicking the dimmed backdrop
   never dismisses a modal or the settings drawer; intake dialogs close only
   through their explicit 取消 / close controls. The settings drawer closes via
   取消 / X / Esc (or after 保存设置), and prompts with 继续编辑 / 放弃修改
   when unsaved changes are pending, so stray clicks cannot discard edits.
   Manual text and direct entry
   skip OCR.
2. **错题本** — responsive three-column cards with semantic state strips,
   mastery, six-character short IDs, tags, difficulty, search, grade/tag/status/
   paper-tier filters, 录入错题 and 导出试卷. 导出试卷 selects all currently
   filtered mistakes and switches the actions to 交给AI排版试卷 / 取消;
   交给AI排版试卷 opens a DSH session pre-filled with the selected questions
   (including `shortId`, grade/subject, reference answers, and source-image names
   for cross-checking) and loads the bundled `exam-paper-typesetter` skill to
   produce pure-black A4 `.docx` papers rather than HTML/CSS.

### Bundled `exam-paper-typesetter` Word skill

`skills/exam-paper-typesetter/` ships inside `@v587d/kidpilot-dsh` (`files` includes
`skills`) and is registered in memory through `ctx.skills.registerProvider()`
whenever `examSkillEnabled` is `true` (the default). Project/user skills named
`exam-paper-typesetter` can override it via higher-precedence skill roots. Nothing
is copied into `~/.dsh`, and the plugin never installs Python, `pip` packages, or
LibreOffice. Because every `.py` script needs a Python interpreter to start,
`scripts/exam.mjs` is a zero-dependency Node launcher: Node is the runtime DSH
always has (DSH itself runs on Node), so the launcher probes
`KIDPILOT_EXAM_PYTHON`, `runtime.local.json`, `DSH_PRIMARY_RUNTIME`,
`DSH_HOME/dsh-runtimes/`, a sibling bundled runtime, standard desktop install
locations, virtualenvs, `PATH` (`python3`/`python`/`py -3`), and finally the
cached portable runtime from `setup_runtime.mjs`, verifying
`import docx, PIL, lxml` before spawning `build_exam.py`. On DSH Desktop (and
SDK/container deployments with `DSH_PRIMARY_RUNTIME`), `load_workspace_dependencies`
returns the bundled primary-runtime Python directly; plain DSH web/npm does not
bundle Python, so a machine with no Python at all gets an actionable diagnostic
(exit 2) instead of a silent install — see `requirements.txt` (reference only).
With explicit user consent, `scripts/setup_runtime.mjs --yes` downloads a pinned
python-build-standalone 3.12 archive (SHA-256 verified) into the user cache and
installs `python-docx`/`Pillow`/`lxml` into that portable runtime only; running it
without `--yes` prints the plan and exits 3. It never touches PATH, the registry,
or global site-packages, and `exam.mjs` discovers the cached runtime automatically.
`scripts/runtime_bootstrap.py` remains a secondary re-exec helper when a Python
was started but lacks the packages. Pages are rendered through DSH's bundled
LibreOffice Kit (`convert` to PDF, then PDFium to PNG; node/CLI are discovered
from the desktop payload or an npm-installed `dsh`), and static checks cover A4
geometry, `#000000` text/borders, `cantSplit` anti-split wrappers, continuous
numbering, and separate reference-answer sections.
3. **错题详情** — stem and LaTeX rendering, knowledge tags, prerequisite chain,
   mastery card, original image, practice/variant timeline, reference answer
   visible to both roles, wrong answer/cause chips, subject/grade info,
   edit/delete for parents, and entry points for heuristic tutoring and
   variants.
4. **今日复习** — the due queue with rule text, due dates, round progress, and
   direct review/variant actions.
5. **知识点** — a five-level accordion tree derived from stored curriculum links
   and tags, custom-tag view, usage statistics, prerequisite-chain side panel,
   and conversation prompts for the full curriculum MCP graph.
6. **统计** — 错题统计 (stock) and 练习统计 (activity) tabs with range/subject
   filters, subject donut, new-vs-mastered trend, cause/difficulty bars, weak
   topics, 26-week heatmap, and repeated-wrong top 10.
7. **试卷** — generated/completed exam list and batch result backfill to source
   mistakes. Paper typesetting is handed to the AI session; the plugin keeps no
   hardcoded printable exam HTML generator.

The **启发辅导** modal keeps the anti-spoiler state machine and returns only
friendly step labels. **举一反三** supports strict answer comparison or explicit
AI semantic marking and caches an unfinished variant draft locally. The
settings drawer slides in flush from the right viewport edge, portaled to
`document.body` via host `react-dom` (`createPortal`) so host panel padding,
border-radius, and transforms cannot inset it (full-width sheet below 560px)
with a section quick-nav (smooth scroll + scroll-spy highlight), staggered card
sections, animated switch cards, threshold sliders with quick presets and
dynamic hints, a chip editor for difficulty labels (1–10 labels, Enter/comma to
add), notebook creation with live name preview and Enter shortcut, a
restore-defaults button, complete JSON backup/restore, and the external-service
privacy boundary.

### Workbench API

The host registers an auth-required `/kidpilot` prefix route. The client uses
`/kidpilot/api/...`; the same handler also accepts `/api/kidpilot/...` when
mounted directly. Legacy `/kidpilot/sessions` routes remain available. v2
endpoints return `{ ok: true, data }` or `{ ok: false, error: { code, message } }`:

- `GET /overview`
- `POST /mistakes/check-dup`, `POST /mistakes`, `GET /mistakes`
- `GET|PATCH|DELETE /mistakes/:id`, `POST /mistakes/:id/practices`
- `GET /mistakes/:id/tutor`, `POST /mistakes/:id/tutor/start`, `POST /mistakes/:id/tutor/advance`
- `GET /review/today`
- `GET /stats/errors`, `GET /stats/practices`
- `GET|POST /exams`, `GET|PATCH|DELETE /exams/:id`, `POST /exams/:id/results`
- `GET|PUT /preferences`, `GET /notebooks`, `POST /notebooks`, `DELETE /notebooks/:id`
- `GET /backup/export`, `POST /backup/import`
- `GET /intake/config`, `POST /intake/recognize`, `POST /intake/recognize-region`, `POST /intake/solve`
- `POST /uploads`, `GET /uploads/:ref`

`:id` values reject path separators and traversal segments. Student detail
requests omit answers/solutions (and variant answers) unless `reveal=1` or the
saved preference disables collapsing. OCR MCP is not mounted by
the plugin bundle; mount `@v587d/kidpilot-ocr-mcp` in the profile patch (see
below) when real OCR tools are needed.

## Curriculum MCP (mounted by default)

The bundle patch inserts `mcp-kidpilot` using `@deepseek-ai/dsh-mcp-client`,
so the curriculum tools appear as `mcp__kidpilot__*` after restart with no
paths or environment variables to edit. The server reads the bundled Shanghai
5·4 datasets from its npm package, and the model receives returned dataset
content in its context.

## OCR MCP (opt-in)

OCR is not mounted by default. It uploads selected local images or PDFs to the
configured PaddleOCR AI Studio endpoint, so enable it only after reviewing that
privacy boundary. Add this row through an `insert` entry in
`$DSH_HOME/profiles/web/cordis.patch.yml` (or a `--patch` overlay):

```yaml
- insert:
    - id: mcp-kidpilot-ocr
      name: '@deepseek-ai/dsh-mcp-client'
      inject: [credentials]
      config:
        serverName: kidpilot_ocr
        transport: stdio
        command: npx
        args: ['-y', '@v587d/kidpilot-ocr-mcp@latest']
        expandTemplates: true
        env:
          BACKEND: 'aistudio'
          PADDLE_OCR_ENGINE: 'vl'
          PADDLE_OCR_TOKEN: '${credential:PADDLE_OCR_TOKEN}'
```

A bare top-level `- id:` entry only overrides a row that already exists;
using one for this new row fails config composition with
`entry "mcp-kidpilot-ocr" not found`, so wrap new rows in `- insert:`.

- `inject: [credentials]` makes this row start after the credentials provider
  is ready; without it, `${credential:...}` templates fail with
  `MCP_CREDENTIALS_UNAVAILABLE` on startup.
- `PADDLE_OCR_TOKEN` must be mapped explicitly because the stdio client
  scrubs ambient `*TOKEN*` variables. With `expandTemplates: true`, the local
  credential provider resolves `${credential:...}` from
  `~/.dsh/.credentials.yaml`, the launch environment, the project `.env`, or
  `$DSH_HOME/.env`, and redacts the value from MCP diagnostics.
- `KIDPILOT_OCR_ALLOWED_DIRS` is optional. When unset, uploads are allowed
  under `<DSH_HOME or ~/.dsh>/storages/kidpilot-uploads` (created on startup); a
  custom comma-separated list must use absolute paths (`~` is not expanded).
- `BACKEND` defaults to `aistudio` and `PADDLE_OCR_ENGINE` to `vl`; set
  `BACKEND: mock` only for offline testing. `PADDLE_JOB_URL` defaults to
  `https://paddleocr.aistudio-app.com/api/v2/ocr/jobs`; set it only to
  override the official endpoint.

## Relationship to the MCP servers

The distributions remain separate npm packages:

- `@v587d/kidpilot-dsh` — this DeepSeek Harness plugin and its bundle patch.
- [`@v587d/kidpilot-curriculum-mcp`](https://github.com/v587d/kidpilot/tree/main/apps/mcp-server#readme)
  — standalone stdio MCP server with the bundled Shanghai 5·4 curriculum
  datasets and question bank; mounted automatically by this plugin's patch.
- [`@v587d/kidpilot-ocr-mcp`](https://github.com/v587d/kidpilot/blob/main/apps/mcp-server/OCR_README.md)
  — standalone stdio MCP server for PaddleOCR AI Studio OCR of local images
  and PDFs; built from `apps/mcp-server/src/servers/ocr/` and published
  separately, with its own API configuration and privacy review.

Both MCP servers are also usable outside DeepSeek Harness as shown in the
[root README](https://github.com/v587d/kidpilot#readme).

## Development

```sh
npm run build --workspace @v587d/kidpilot-dsh
npm run typecheck --workspace @v587d/kidpilot-dsh
npm run check   # from the repository root: typecheck + tests
```

The test suite covers review scheduling, dedup/short IDs, printable exam HTML
escaping, statistics/heatmap aggregation, JSON and SQLite store parity and
backup validation, Cordis tool/route integration, and a render smoke test for
all six client views and key modals.

## Acknowledgements

This plugin builds on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).
The KidPilot datasets are provided by the third-party projects and authors
credited in the [root README](https://github.com/v587d/kidpilot#acknowledgements).

## License

MIT — see [LICENSE](./LICENSE).
