# KidPilot
> The AI Copilot for Kids, Parents & Teachers — use it as a standalone MCP server or as a DeepSeek Harness plugin.

> **Scope:** Textbooks and curriculum standards in this project cover **only Shanghai's 5·4 system** (primary grades 1–5, junior grades 6–9); other provinces and municipalities are not included. Please open an [issue](https://github.com/v587d/kidpilot/issues) if you need another region.

## npm packages

This monorepo publishes two independent npm packages, each with its own
version and release cadence:

| Package | Source | Purpose |
| --- | --- | --- |
| `@v587d/kidpilot-mcp` | `apps/mcp-server/` | Standalone stdio MCP server with bundled datasets (`kidpilot-mcp` bin) |
| `@v587d/kidpilot-dsh` | `apps/dsh-plugin/` | DeepSeek Harness function plugin (`kid_pilot_ping`) with bundle patch |

Both packages are published to npm at version `0.1.0`. Pushes to `main` run the
npm publish workflow; each package is published only when its `package.json`
version is not already on the registry.

## Use MCP standalone (no repo clone needed)

To use KidPilot tools in an MCP-capable chat client, you do **not** need to
clone this repository or install the DeepSeek Harness plugin. Run the standalone
`@v587d/kidpilot-mcp` package; datasets are bundled and it speaks MCP over
stdio.

```sh
npx -y @v587d/kidpilot-mcp
# or install globally
npm install -g @v587d/kidpilot-mcp
kidpilot-mcp
```

> Prefer a source checkout? Build with
> `npm run build --workspace @v587d/kidpilot-mcp` and run
> `node apps/mcp-server/lib/index.js`; the npm package bundles the same data.

Register it as a local stdio MCP server in your client:

```jsonc
{
  "mcpServers": {
    "kidpilot": {
      "command": "npx",
      "args": ["-y", "@v587d/kidpilot-mcp"]
    }
  }
}
```

Then ask in chat, for example: “Use kidpilot to look up the Grade 7 math topics
on linear equations in one variable and their prerequisite chain, then create
three practice questions.” Data is loaded from the bundle by default; set
`KIDPILOT_DATA_DIR` only to serve an external data directory. See
[apps/mcp-server/README.md](apps/mcp-server/README.md) for the 8 tools,
`response_format`, and client details.

## Layout

```text
apps/dsh-plugin/  DeepSeek Harness function-plugin entry
apps/mcp-server/  standalone MCP server (stdio) with bundled data/
tests/          package-level tests
docs/dev/       how-tos and decision records
docs/refs/      external links and reference material
assets/         icons and static assets
AGENTS.md       standing rules for coding agents — read first
```

## Local development

```sh
npm install
npm run check          # typecheck + test
npm run build          # output to apps/*/lib/
```

To test the local DeepSeek Harness overlay:

```sh
cp cordis.yml.example cordis.yml
# replace the paths in cordis.yml with your checkout's absolute paths
npm run build           # the MCP row launches apps/mcp-server/lib/index.js
dsh web --patch ./cordis.yml
dsh --profile web --dump-config   # confirm kidpilot and mcp-kidpilot appear
```

`cordis.yml` holds machine-specific absolute paths and is gitignored. The MCP
row exposes `mcp__kidpilot__*` tools; see [apps/mcp-server/README.md](apps/mcp-server/README.md)
for the tool list, direct stdio usage (`node apps/mcp-server/lib/index.js`),
and `KIDPILOT_DATA_DIR`.

## Configuration

Plugin configuration is supplied through the DSH patch row for `kidpilot`:

```yaml
- id: kidpilot
  config:
    greeting: "Hi, I'm KidPilot."
```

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
  maintainers — the protocol and server SDK used by the standalone MCP server.

Dataset licenses and attribution requirements are described under
[License](#license) and in each dataset's `LICENSE` and `manifest.json`.

## Privacy

Using the MCP server or plugin sends data to an AI service provider. Do not put
credentials, personal data, or anything you do not want to leave your machine
into prompts, tool arguments or results, or session logs. Review what is shared
before enabling the MCP server or plugin. Never commit secrets:
`DEEPSEEK_API_KEY` and optional `DEEPSEEK_BASE_URL` come from the environment
or a root `.env`.

## License

Source code is licensed under the [MIT License](LICENSE). Bundled datasets under
`apps/mcp-server/data/` are third-party works licensed under **CC BY-NC 4.0**
(non-commercial, attribution required); see each dataset's `LICENSE` and
manifest. The MIT License does not cover those datasets.
`@v587d/kidpilot-mcp` packages both, so its SPDX expression is
`MIT AND CC-BY-NC-4.0` (see [apps/mcp-server/NOTICE](apps/mcp-server/NOTICE)).

## Conventions

Plugin rules, verification requirements, and privacy guidance live in
[AGENTS.md](AGENTS.md); read it before making changes.
