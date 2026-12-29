# @v587d/kidpilot-ocr-mcp

Standalone stdio Model Context Protocol server for OCR of homework and exam
images or PDFs. It calls a hosted PaddleOCR AI Studio REST API and returns
normalized text, LaTeX, Markdown, and reading-order blocks.

The AI Studio backend uses the asynchronous job API: it uploads the file as
`multipart/form-data` (including `pageRanges` for PDF page ranges when
requested), polls the job until `done`/`failed`, downloads the returned JSONL
pages, and then normalizes the same page/block shapes returned by the tools.

The OCR source lives in `apps/mcp-server/src/servers/ocr/`, alongside the
curriculum server under `apps/mcp-server/src/servers/curriculum/`. It is
compiled with the shared MCP layer into `apps/mcp-server/lib/` and published as
this separate npm package from the same directory (manifest
`apps/mcp-server/package.ocr.json`, README `apps/mcp-server/OCR_README.md`),
without a separate `apps/` package directory. It is independent from the
DeepSeek Harness plugin and from the companion
[`@v587d/kidpilot-curriculum-mcp`](https://github.com/v587d/kidpilot/tree/main/apps/mcp-server#readme)
package; no curriculum datasets are bundled here.

> **Privacy warning:** When `BACKEND=aistudio`, the selected local
> image or PDF is Base64-encoded and sent to the configured OCR endpoint.
> OCR text, blocks, and figure crops (`pages[].images`) are returned into the
> MCP client's model context and may become part of session logs. Do not send
> credentials or unintended personal data. Review the provider's data-handling
> terms before use.

## Tools

All tools are read-only and accept `response_format: "markdown" | "json"`
(default `markdown`). JSON results use the normalized snake-less fields defined
in the server types, including `pageCount`, `fileType`, and `logId`.

| Tool | Inputs | Behavior |
| --- | --- | --- |
| `ocr_health` | `{ response_format? }` | Reports backend, engine, endpoint/token configured booleans (never secret values), existing and missing allowed-directory counts, and capabilities. `ok` is false when the endpoint, token, or an existing allowed directory is missing. Never makes a paid OCR inference request. |
| `ocr_parse_page` | `{ filePath, enableChart?, useDocUnwarping?, lowContrastHandwriting?, pageRanges?, response_format? }` | Validates a local file, runs full-page OCR/PDF parsing, and returns per-page Markdown, blocks, figure crops, warnings, and privacy flags. For PDFs, optional `pageRanges` (for example `33-34` or `2,4-6`) limits parsing to those pages. |
| `ocr_recognize_region` | `{ filePath, mode: "ocr" \| "formula" \| "table", response_format? }` | Re-recognizes a pre-cropped local image as plain text, a math formula (LaTeX-friendly), or a table. Use it for low-confidence regions from `ocr_parse_page`. |

Every response has raw page image output disabled (`visualize: false` is forced
on all API payloads). The server never returns `ocrImage`,
`docPreprocessingImage`, `inputImage`, or other Base64 page images. Figure
crops referenced by the Markdown are requested separately
(`returnMarkdownImages: true`) and returned as `pages[].images` (relative
`imgs/...` path → `data:image/...;base64,...` data URL, or a pre-signed URL when
the service runs in URL-return mode); Markdown output never embeds Base64.

**Responsibility boundary:** the OCR API only returns text, LaTeX, Markdown,
and coordinates. It does not grade answers or produce red-cross/red-check
marks or suspected-lucky-guess labels. Downstream agents should combine OCR
output with a multimodal model and the curriculum MCP's `check_answer` tool
for grading and mistake analysis.

## Install and use standalone

Run directly with `npx` or install globally (Node.js >= 22):

```sh
npx -y @v587d/kidpilot-ocr-mcp@latest # stdio server
npm install -g @v587d/kidpilot-ocr-mcp
kidpilot-ocr-mcp
```

Register it as a local stdio MCP server in any MCP-capable client. Supply
secrets from your environment or secret store; the placeholder below is not a
real token:

```jsonc
{
  "mcpServers": {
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

Some clients support their own environment expansion syntax; replace the
placeholder accordingly. Never commit the token. `PADDLE_JOB_URL` is optional
and defaults to the official AI Studio job endpoint
`https://paddleocr.aistudio-app.com/api/v2/ocr/jobs`. `KIDPILOT_OCR_ALLOWED_DIRS`
is optional; when omitted, uploads are restricted to
`<DSH_HOME or ~/.dsh>/storages/kidpilot-uploads`, which the server creates on
startup. To parse a local textbook PDF, add its directory explicitly, e.g.
`KIDPILOT_OCR_ALLOWED_DIRS=<uploads>,<DSH_HOME>/storages/kidpilot-state/curriculum`.

### Offline mock mode

For CI, tests, and local UI integration without a network call, set
`BACKEND=mock`. The mock adapter returns deterministic fixture
pages and region results and still enforces the allowed-directory, size, and
format checks:

```sh
BACKEND=mock \
KIDPILOT_OCR_ALLOWED_DIRS=/absolute/path/to/allowed-uploads \
node apps/mcp-server/lib/servers/ocr/index.js
```

`KIDPILOT_OCR_MOCK_FIXTURE` may point to a JSON fixture overriding the default
data. Supported shape:

```jsonc
{
  "pages": [
    { "markdown": "# Page", "blocks": [{ "type": "text", "text": "..." }] }
  ],
  "warnings": [],
  "regions": {
    "ocr": { "text": "...", "confidence": 0.98 },
    "formula": { "text": "x = 4", "blocks": [{ "type": "formula", "text": "x = 4" }] },
    "table": { "text": "| A | B |" }
  }
}
```

A nested `{ "parse": { "pages": [...], "warnings": [...] }, "regions": ... }`
shape is also accepted. Missing fields fall back to the built-in fixture.

## Configuration

| Variable | Default | Rules |
| --- | --- | --- |
| `BACKEND` | `aistudio` | `aistudio` or `mock`; any other value fails startup. |
| `PADDLE_OCR_ENGINE` | `vl` | `vl` (PaddleOCR-VL), `structure` (PP-StructureV3), or `ppocr` (PP-OCRv5/v6); invalid values fail startup. |
| `PADDLE_JOB_URL` | `https://paddleocr.aistudio-app.com/api/v2/ocr/jobs` | Optional override for the AI Studio job endpoint; must be a valid `https://` or `http://` URL. |
| `PADDLE_OCR_TOKEN` | required for `aistudio` | Sent only as `Authorization: Bearer <TOKEN>`; never printed to stderr/stdout or returned by tools. |
| `PADDLE_OCR_MODEL` | engine-derived | Optional model override. Defaults: `vl` → `PaddleOCR-VL-1.8`, `structure` → `PP-StructureV3`, `ppocr` → `PP-OCRv6`. |
| `KIDPILOT_OCR_TIMEOUT_MS` | `120000` | Positive integer per-HTTP-request timeout (applies to each job submit POST, job poll GET, and result download GET, not the whole job; suggested range `30000..120000`). Also set plugin `ocrTimeoutMs` above `KIDPILOT_OCR_POLL_TIMEOUT_MS` so inner errors surface first. |
| `KIDPILOT_OCR_POLL_INTERVAL_MS` | `5000` | Positive integer delay between async job polls. |
| `KIDPILOT_OCR_POLL_TIMEOUT_MS` | `300000` | Positive integer maximum wait for one async OCR job. |
| `KIDPILOT_OCR_MAX_IMAGE_BYTES` | `52428800` (50 MB) | Positive integer maximum size per image or PDF; aligned with the PaddleOCR async upload limit. |
| `KIDPILOT_OCR_ALLOWED_DIRS` | `<DSH_HOME or ~/.dsh>/storages/kidpilot-uploads` (created on startup when unset) | Optional comma-separated local directories; file paths are resolved with realpath and must stay inside them. Directories that do not exist cannot authorize files. |
| `KIDPILOT_OCR_MOCK_FIXTURE` | optional | JSON fixture path for `mock` mode. |

The server validates configuration at startup and exits non-zero with a clear
stderr message on invalid or missing values. Stdout carries only MCP protocol
messages; logs go to stderr.

## API payload presets

`apps/mcp-server/src/servers/ocr/presets.ts` builds engine-specific
`optionalPayload` objects for the hosted PaddleOCR async job API:

- `vl`: PaddleOCR-VL (layout detection, unwarping, reading-order tuning, low
  temperature).
- `structure`: PP-StructureV3 (formula, table, text-line orientation, layout
  detection).
- `ppocr`: PP-OCRv5/v6 (text detection/recognition with orientation).
- All full-page and cropped-region payloads force `visualize: false`.
- VL region recognition sets `useLayoutDetection: false` and uses
  `promptLabel: "ocr" | "formula" | "table"` so the prompt label takes effect.
- The job request sends `model`, JSON-encoded `optionalPayload`, and the file
  as multipart fields. Results are read from `data.resultUrl.jsonUrl` JSONL.

Reference API documentation:

- PP-OCRv5 / v6: <https://ai.baidu.com/ai-doc/AISTUDIO/Kmfl2ycs0>
- PP-StructureV3: <https://ai.baidu.com/ai-doc/AISTUDIO/Bmfz6me8d>
- PaddleOCR-VL: <https://ai.baidu.com/ai-doc/AISTUDIO/Vmkz2nz1p>
- Official API TypeScript SDK (async submit/poll/JSONL): <https://www.paddleocr.ai/latest/version3.x/inference_deployment/serving/paddleocr_official_api/typescript.html>

## Security and error codes

`loadValidatedFile` resolves the requested path and configured directories with
`fs.realpath`, rejects paths outside `KIDPILOT_OCR_ALLOWED_DIRS`, checks the
file is a regular file within `KIDPILOT_OCR_MAX_IMAGE_BYTES`, and verifies magic
bytes for PDF (`%PDF-`), PNG, JPEG, and WebP. File bytes are passed to the
adapter in memory without caching or writing to disk. `ocr_health` reports only
directories that currently exist and counts missing ones separately, so a
missing default directory shows `ok: false` instead of failing later on every
file.

| Error code | Meaning |
| --- | --- |
| `OCR_CONFIG_INVALID` | Missing/invalid job URL, token, allowed directories, enums, or limits; also raised when none of the configured allowed directories exist. |
| `OCR_PATH_DENIED` | Path does not resolve inside the allowed directories or is not a regular file. |
| `OCR_IMAGE_TOO_LARGE` | File exceeds `KIDPILOT_OCR_MAX_IMAGE_BYTES`. |
| `OCR_UNSUPPORTED_FORMAT` | File is not PDF, PNG, JPEG, or WebP by magic bytes. |
| `OCR_TIMEOUT` | An HTTP request exceeded `KIDPILOT_OCR_TIMEOUT_MS` (message includes `stage: submit`, `poll`, or `result-download`), or the job did not finish within `KIDPILOT_OCR_POLL_TIMEOUT_MS`. |
| `OCR_API_ERROR` | Non-2xx response, API `code !== 0`, failed job state, or request failure. |
| `OCR_INVALID_RESPONSE` | Response is missing `data.jobId`, `resultUrl.jsonUrl`, or expected page fields such as `layoutParsingResults` or `ocrResults`. |

Errors and logs never include the token or uploaded Base64 content.

## Build and verify

```sh
npm install
npm run check                                              # typecheck + unit tests
npm run build                                              # builds DSH + both MCP servers
npm run smoke --workspace apps/mcp-server   # smoke:curriculum + smoke:ocr
node apps/mcp-server/lib/servers/ocr/index.js              # stdio server entry
```

The `apps/mcp-server` build compiles `src/shared/`, `src/servers/curriculum/`,
and `src/servers/ocr/` into `apps/mcp-server/lib/`, preserving the deployed
layout `lib/servers/ocr/index.js`.

## Packaging (maintainers)

From the repository root, `npm run pack:ocr` stages
`apps/mcp-server/lib/servers/ocr/`, `apps/mcp-server/lib/shared/`,
`apps/mcp-server/OCR_README.md` (as `README.md`), `LICENSE`, and
`apps/mcp-server/package.ocr.json` (as `package.json`) into a self-contained
tarball. Pushing to `main` runs `scripts/publish-npm.mjs`; this package is
published only when its version in `package.ocr.json` is not already on the
registry.

## Acknowledgements

- PaddleOCR and Baidu AI Studio for the hosted OCR API and API documentation.
- [Model Context Protocol](https://modelcontextprotocol.io/) and the
  [TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
  maintainers for the protocol and server SDK.
- The KidPilot curriculum data and Harness plugin contributors; see the
  [root README](https://github.com/v587d/kidpilot#acknowledgements).

## License

MIT — see [LICENSE](./LICENSE). No third-party datasets are bundled in this
package.
