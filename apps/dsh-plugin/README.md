# @v587d/kidpilot-dsh

DeepSeek Harness function plugin for KidPilot. It registers the `kid_pilot_ping`
tool and ships a DSH bundle patch (`cordis.patch.yml`) for mounting through the
DSH plugin CLI.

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

Restart `dsh web`, then verify the mounted row:

```sh
dsh web --dump-config | grep -B1 -A2 kidpilot
```

For local development, use the manual overlay in
[`cordis.yml.example`](https://github.com/v587d/kidpilot/blob/main/cordis.yml.example)
or point a DSH profile patch at the built `apps/dsh-plugin/lib/index.js`.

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

## Relationship to the MCP servers

The distributions are separate npm packages:

- `@v587d/kidpilot-dsh` — this DeepSeek Harness plugin.
- [`@v587d/kidpilot-curriculum-mcp`](https://github.com/v587d/kidpilot/tree/main/apps/mcp-server#readme)
  — standalone stdio MCP server with the bundled Shanghai 5·4 curriculum
  datasets and question bank (formerly `@v587d/kidpilot-mcp`).
- [`@v587d/kidpilot-ocr-mcp`](https://github.com/v587d/kidpilot/blob/main/apps/mcp-server/OCR_README.md)
  — standalone stdio MCP server for PaddleOCR AI Studio OCR of local images
  and PDFs; built from `apps/mcp-server/src/servers/ocr/` and published
  separately, with its own API configuration and privacy review.

To use KidPilot dataset or OCR tools inside DeepSeek Harness, also configure
`@v587d/kidpilot-curriculum-mcp` and/or `@v587d/kidpilot-ocr-mcp` with
`@deepseek-ai/dsh-mcp-client` as shown in the
[root README](https://github.com/v587d/kidpilot#readme) and
`cordis.yml.example`.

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
