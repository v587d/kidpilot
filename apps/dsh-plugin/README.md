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
- Local JSON or SQLite state, plus JSON backup and restore

Reference answers remain gated during tutoring until the reveal phase. Student
requests omit answers and solutions unless the saved preference allows them.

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
    examSkillEnabled: true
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
papers through the DSH session. The Node launcher discovers a Python runtime
with `docx`, `PIL`, and `lxml`, then uses DSH's LibreOffice Kit for rendering.
See [`skills/exam-paper-typesetter/`](skills/exam-paper-typesetter/) for the
runtime requirements.

## API

The authenticated workbench route is `/kidpilot/api`. Main endpoints include:

- `GET /overview`
- `GET|POST|PATCH|DELETE /mistakes`
- `GET|POST /mistakes/:id/tutor`
- `GET /review/today`
- `GET /stats/errors` and `GET /stats/practices`
- `GET|POST|PATCH|DELETE /exams`
- `GET|PUT /preferences`
- `GET /backup/export` and `POST /backup/import`
- `POST /intake/recognize`, `POST /intake/recognize-region`, `POST /intake/solve`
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
