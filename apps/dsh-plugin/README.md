# @v587d/kidpilot-dsh

DeepSeek Harness function plugin for KidPilot. It registers the `kid_pilot_ping`
tool and ships a DSH bundle patch (`cordis.patch.yml`) that also mounts the
KidPilot curriculum MCP server through `@deepseek-ai/dsh-mcp-client`.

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

Override it in the DSH patch row config:

```yaml
- id: kidpilot
  config:
    greeting: "Hello, KidPilot here."
```

## Curriculum MCP (mounted by default)

The bundle patch inserts `mcp-kidpilot` using `@deepseek-ai/dsh-mcp-client`,
so the curriculum tools appear as `mcp__kidpilot__*` after restart with no
paths or environment variables to edit. The server reads the bundled Shanghai
5·4 datasets from its npm package, and the model receives returned dataset
content in its context.

## OCR MCP (opt-in)

OCR is not mounted by default. It uploads selected local images or PDFs to the
configured PaddleOCR AI Studio endpoint, so enable it only after reviewing that
privacy boundary. Add this top-level row to
`$DSH_HOME/profiles/web/cordis.patch.yml` (or a `--patch` overlay):

```yaml
- id: mcp-kidpilot-ocr
  name: '@deepseek-ai/dsh-mcp-client'
  config:
    serverName: kidpilot_ocr
    transport: stdio
    command: npx
    args: ['-y', '@v587d/kidpilot-ocr-mcp']
    expandTemplates: true
    env:
      BACKEND: 'aistudio'
      PADDLE_OCR_ENGINE: 'vl'
      PADDLE_OCR_TOKEN: '${credential:PADDLE_OCR_TOKEN}'
```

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

## Acknowledgements

This plugin builds on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness).
The KidPilot datasets are provided by the third-party projects and authors
credited in the [root README](https://github.com/v587d/kidpilot#acknowledgements).

## License

MIT — see [LICENSE](./LICENSE).
