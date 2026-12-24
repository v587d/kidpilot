# KidPilot

> The AI Copilot for Kids — standalone MCP servers plus a DeepSeek Harness plugin.

> **Scope:** Textbooks and curriculum standards bundled by the curriculum MCP cover **only Shanghai's 5·4 system** (primary grades 1–5, junior grades 6–9); other provinces and municipalities are not included. Please open an [issue](https://github.com/v587d/kidpilot/issues) if you need another region.

## npm packages

This monorepo publishes three independent npm packages, each with its own
version and release cadence:

| Package | Source | Purpose |
| --- | --- | --- |
| `@v587d/kidpilot-curriculum-mcp` | `apps/mcp-server/src/servers/curriculum/` | Standalone stdio curriculum/question-bank MCP server with bundled datasets |
| `@v587d/kidpilot-ocr-mcp` | `apps/mcp-server/src/servers/ocr/` | Standalone stdio OCR MCP server for PaddleOCR AI Studio |
| `@v587d/kidpilot-dsh` | `apps/dsh-plugin/` | DeepSeek Harness function plugin with the v2 family mistake-notebook workbench, grading/tutoring tools, spaced review, printable exams, local state, and bundle patch |

Both MCP servers live under `apps/mcp-server/src/servers/`, with shared MCP
code in `apps/mcp-server/src/shared/`. The `apps/mcp-server/` workspace also
holds the curriculum datasets and both published package manifests
(`package.curriculum.json`, `package.ocr.json`), plus OCR docs
(`OCR_README.md`); `package.json` is the private build workspace. Both MCP
packages are staged and published from there. The OCR MCP is a separate package
so it can be installed and configured without curriculum data or the Harness
plugin.

All three packages are published to npm. Pushes to `main` run the npm publish
workflow; each package is published only when its manifest version is not
already on the registry.

## Use MCP standalone (no repo clone needed)

To use KidPilot tools in an MCP-capable chat client, you do **not** need to
clone this repository or install the DeepSeek Harness plugin. Both MCP servers
speak MCP over stdio and bundle their own runtime files:

```sh
npx -y @v587d/kidpilot-curriculum-mcp   # curriculum datasets and question bank
npx -y @v587d/kidpilot-ocr-mcp@latest   # PaddleOCR AI Studio OCR
```

Register them in a client with the generic `mcpServers` configuration below.
The OCR row requires your own `PADDLE_OCR_TOKEN`; it calls the official AI
Studio job endpoint by default
(`https://paddleocr.aistudio-app.com/api/v2/ocr/jobs`), so set `PADDLE_JOB_URL`
only to override it. Uploads are limited to an allowed directory that defaults
to `<DSH_HOME or ~/.dsh>/storages/kidpilot-uploads` (created on startup when
unset) unless you set `KIDPILOT_OCR_ALLOWED_DIRS`. Replace every placeholder
and never commit a token:

```jsonc
{
  "mcpServers": {
    "kidpilot-curriculum-mcp": {
      "command": "npx",
      "args": ["-y", "@v587d/kidpilot-curriculum-mcp"]
    },
    "kidpilot-ocr-mcp": {
      "command": "npx",
      "args": ["-y", "@v587d/kidpilot-ocr-mcp@latest"],
      "env": {
        "BACKEND": "aistudio",
        "PADDLE_OCR_ENGINE": "vl",
        "PADDLE_OCR_TOKEN": "<set-from-environment-or-secret-store>",
        // Optional; defaults to <DSH_HOME or ~/.dsh>/storages/kidpilot-uploads.
        "KIDPILOT_OCR_ALLOWED_DIRS": "/absolute/path/to/allowed-uploads"
      }
    }
  }
}
```

Then ask in chat, for example: “Use kidpilot to look up the Grade 7 math
topics on linear equations in one variable and their prerequisite chain, then
create three practice questions.” For OCR, pass a local file path inside the
allowed uploads directory and ask to parse the page or recognize a cropped
formula.

## Use in DeepSeek Harness

Install the DSH plugin bundle (no repo clone needed). Its bundle patch mounts
the curriculum MCP through `@deepseek-ai/dsh-mcp-client`, so the curriculum
tools appear as `mcp__kidpilot__*` after restart:

```sh
dsh plugin --profile web add @v587d/kidpilot-dsh
```

The curriculum server starts via `npx -y @v587d/kidpilot-curriculum-mcp`;
first launch needs Node.js >= 22 and network access to populate the npx cache.
The patch follows the latest published curriculum package; if its tool schema
ever changes incompatibly, a major `@v587d/kidpilot-dsh` release will pin a
compatible semver range.

OCR remains opt-in. Add this row through an `insert` entry in
`$DSH_HOME/profiles/web/cordis.patch.yml` (or a `--patch` overlay); it uploads
selected files to the configured AI Studio endpoint, so review the privacy
boundary first:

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

`inject: [credentials]` makes this row wait for the credentials provider, which
is required for `${credential:...}` templates. `PADDLE_OCR_TOKEN` must be mapped explicitly because the stdio client scrubs
ambient `*TOKEN*` variables. With `expandTemplates: true`, the local credential
provider resolves it from `~/.dsh/.credentials.yaml`, the launch environment,
the project `.env`, or `$DSH_HOME/.env`, and redacts it from MCP diagnostics.
Uploads default to `<DSH_HOME or ~/.dsh>/storages/kidpilot-uploads` (created on
startup when `KIDPILOT_OCR_ALLOWED_DIRS` is unset); set
`KIDPILOT_OCR_ALLOWED_DIRS` to a comma-separated list of absolute paths to
override that (`~` is not expanded). `BACKEND` and `PADDLE_OCR_ENGINE` default
to `aistudio` and `vl`; set `BACKEND: mock` only for offline testing.
`PADDLE_JOB_URL` defaults to the official AI Studio job endpoint
(`https://paddleocr.aistudio-app.com/api/v2/ocr/jobs`), so set it only to
override that endpoint. The OCR MCP submits an asynchronous multipart job,
polls `GET /jobs/{jobId}` (default every 5 s, overall wait up to 5 min), then
downloads and normalizes the returned JSONL pages. Optional model/poll
overrides are documented in [apps/mcp-server/OCR_README.md](apps/mcp-server/OCR_README.md).
See [apps/dsh-plugin/README.md](apps/dsh-plugin/README.md) for details.

The 录入 → 图片上传 tab calls `mcp__kidpilot_ocr__ocr_parse_page` automatically
for every added image. It expects the row's `serverName` to match the plugin's
`ocrServerName` (default `kidpilot_ocr`) and stages images in `ocrInputDir`
(default `<DSH_HOME>/storages/kidpilot-uploads`, the OCR allow-list default).
If you customize `KIDPILOT_OCR_ALLOWED_DIRS`, point `ocrInputDir` at one of
those directories. Without the OCR MCP, image uploads still work but show an
actionable unavailable message and can be completed with manual entry.

For curriculum server defaults, `KIDPILOT_DATA_DIR` is only needed to serve an
external data directory. See [apps/mcp-server/README.md](apps/mcp-server/README.md)
for the 11 curriculum tools (including grade 2 term 1 multi-source study views),
canonical IDs, and data notes, and
[apps/mcp-server/OCR_README.md](apps/mcp-server/OCR_README.md) for the 3 OCR
tools, privacy/security limits, mock backend, and environment variables.

## Layout

```text
apps/dsh-plugin/       DeepSeek Harness function-plugin entry
apps/mcp-server/       both MCP servers under src/servers/curriculum/ and src/servers/ocr/,
                       shared MCP helpers, bundled curriculum data/, OCR_README.md,
                       package.curriculum.json + package.ocr.json (published manifests),
                       private package.json (build workspace), and build output lib/
scripts/               npm packaging/publish helpers (both MCP packages staged at publish time)
tests/                 package-level and MCP unit/integration tests
docs/dev/              how-tos and decision records
docs/prd/              product design and interaction prototype
docs/refs/             external links and reference material
assets/                icons and static assets
AGENTS.md              standing rules for coding agents — read first
```

## Local development

```sh
npm install
npm run check          # typecheck + test
npm run build          # outputs apps/*/lib/
npm run smoke          # real stdio self-checks for both MCP servers
```

To test the local DeepSeek Harness bundle patch:

```sh
npm run build
dsh web --patch ./apps/dsh-plugin/cordis.patch.yml
dsh --profile web --dump-config   # confirm kidpilot and mcp-kidpilot appear
```

`apps/dsh-plugin/cordis.patch.yml` holds only portable declarations (no personal
paths or plaintext secrets). For opt-in OCR, store `PADDLE_OCR_TOKEN` in
`~/.dsh/.credentials.yaml` under `refs:` and mount the OCR row shown under
[Use in DeepSeek Harness](#use-in-deepseek-harness); uploads default to
`<DSH_HOME or ~/.dsh>/storages/kidpilot-uploads` unless overridden via
`KIDPILOT_OCR_ALLOWED_DIRS`.

## Configuration

Plugin configuration is supplied through the DSH patch row for `kidpilot`:

```yaml
- id: kidpilot
  config:
    greeting: "Hi, I'm KidPilot."
    storageBackend: json        # or opt-in sqlite
    maxHintAttempts: 3
    defaultDedupThreshold: 0.9
    defaultMasteryThreshold: 50
    defaultConfirmBeforeImport: true
    maxUploadImageBytes: 52428800   # 1–50 MiB; default 50 MiB
    maxIntakeImages: 200            # bulk image batch cap (1–500)
    ocrServerName: kidpilot_ocr     # MCP serverName for automatic OCR
    ocrTimeoutMs: 360000             # per-image OCR timeout (default > MCP 5min poll timeout)
    llmTimeoutMs: 60000             # solution-generation timeout (10s–10min)
    # ocrInputDir defaults to <DSH_HOME or ~/.dsh>/storages/kidpilot-uploads
    # storageDir defaults to <DSH_HOME or ~/.dsh>/storages/kidpilot-state
```

The plugin keeps the five original homework-session tools and adds the v2
mistake-notebook lifecycle: `kidpilot_upsert_mistake`,
`kidpilot_get_review_queue`, `kidpilot_record_practice`,
`kidpilot_create_exam`, and `kidpilot_submit_exam_results`. Reference answers
remain gated until tutoring reaches `reveal`/`done`. After restarting `dsh
web`, open **KidPilot** in the left sidebar for the warm, light six-view
workbench: 录入 (intake), 错题本 (notebook), 今日复习 (spaced review), 知识点
(curriculum/prerequisite view), 统计 (error and practice statistics), and
试卷 (A4 printable exams with source-ID result backfill). The workbench calls
the authenticated `/kidpilot/api` endpoints and supports student/parent roles,
settings, and complete JSON backup/restore. See
[apps/dsh-plugin/README.md](apps/dsh-plugin/README.md) for tool contracts,
route details, and error codes.

## Acknowledgements

KidPilot builds on the work of the open-source community:

- **[cn-math-taxonomy](https://github.com/xiaoyang111222/cn-math-taxonomy)** by
  [@xiaoyang111222](https://github.com/xiaoyang111222) — the curated K–12
  knowledge graph, prerequisite graph, question bank, curriculum standards, and
  Shanghai 5·4 textbook mappings that form the basis of the bundled subset.
- **[studyhard](https://github.com/momoheal/studyhard)** by
  [@momoheal](https://github.com/momoheal) — the supplementary Shanghai 5·4
  math and English dataset, including its tutoring content.
- **[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)**
  contributors — the plugin and MCP extension platform used by the DeepSeek
  Harness package.
- **[Model Context Protocol](https://modelcontextprotocol.io/)** and the
  [TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
  maintainers — the protocol and server SDK used by both MCP packages.
- **PaddleOCR / Baidu AI Studio** — the hosted OCR API and documentation used
  by `@v587d/kidpilot-ocr-mcp` (the OCR server sends user-selected files to
  the configured AI Studio endpoint).
- **上海空中课堂** (`basic.sh.smartedu.cn/airclassroom`) — grade 2 term 1
  English TOC and lesson task-sheet textbook identity (《英语（上海版）》,
  上海教育出版社, 2025年7月); only catalog metadata is stored.
- **国家中小学智慧教育平台** (`basic.smartedu.cn/tchMaterial`) — printed TOCs
  for grade 2 term 1 math, Chinese, and morality & law, cross-checked against
  EduGraph `catalog-supplements`; no textbook body, cover, or video content is
  bundled.

Dataset licenses and attribution requirements are described under
[License](#license) and in each dataset's `LICENSE` and `manifest.json`.

## Privacy

Using either MCP server or the plugin sends data to a service provider. The
curriculum server returns local dataset content into the MCP client's model
context. The OCR server sends selected image/PDF bytes Base64-encoded to the
configured OCR endpoint and returns recognized text/blocks into model context.
Do not put credentials, personal data, or anything you do not want to leave
your machine into prompts, tool arguments or results, or session logs. Review
what is shared before enabling a server or the plugin. Never commit secrets:
`PADDLE_OCR_TOKEN` comes from the environment or a local `.env` file; `.env`
is gitignored (see `.env.example`).

## License

Source code is licensed under the [MIT License](LICENSE). The
`@v587d/kidpilot-curriculum-mcp` package also bundles datasets under
`apps/mcp-server/data/`: KidPilot-curated `@kidpilot/` catalog and alignment
metadata are MIT, while third-party `@xiaoyang111222/` and `@momoheal/`
datasets are licensed under **CC BY-NC 4.0** (non-commercial, attribution
required); see each dataset's `LICENSE` and manifest. The MIT License does not
cover the third-party datasets, so that package's SPDX expression is
`MIT AND CC-BY-NC-4.0` (see [apps/mcp-server/NOTICE](apps/mcp-server/NOTICE)).
The OCR package and DSH plugin are MIT-licensed and bundle no third-party
datasets.

## Conventions

Plugin rules, verification requirements, and privacy guidance live in
[AGENTS.md](AGENTS.md); read it before making changes.
