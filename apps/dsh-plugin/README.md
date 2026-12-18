# @v587d/kidpilot-dsh-plugin

DeepSeek Harness function plugin for KidPilot. It registers the `kid_pilot_ping`
tool and ships a DSH bundle patch (`cordis.patch.yml`) for mounting through the
DSH plugin CLI.

> **Scope / 数据范围：** KidPilot textbook and curriculum data (served by the
> companion `@v587d/kidpilot-mcp` package) covers **only Shanghai's 5·4
> system** (primary grades 1–5, junior grades 6–9); other provinces and
> municipalities are not included. Please open an
> [issue](https://github.com/v587d/kidpilot/issues) if you need other regions.

## Install

After this package is published to npm:

```sh
dsh plugin --profile web add @v587d/kidpilot-dsh-plugin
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

## Relationship to the MCP server

The two distributions are separate npm packages:

- `@v587d/kidpilot-dsh-plugin` — this DeepSeek Harness plugin.
- [`@v587d/kidpilot-mcp`](https://github.com/v587d/kidpilot/tree/main/apps/mcp-server#readme)
  — standalone stdio MCP server with the bundled KidPilot datasets.

To use KidPilot dataset tools inside DeepSeek Harness, also configure
`@v587d/kidpilot-mcp` with `@deepseek-ai/dsh-mcp-client` as shown in the
[root README](https://github.com/v587d/kidpilot#readme).

## Development

```sh
npm run build --workspace @v587d/kidpilot-dsh-plugin
npm run typecheck --workspace @v587d/kidpilot-dsh-plugin
npm run check   # from the repository root: typecheck + tests
```

## License

MIT — see [LICENSE](./LICENSE).
