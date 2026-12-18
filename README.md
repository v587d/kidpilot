# KidPilot
> The AI Copilot for Kids, Parents & Teachers — built as a DeepSeek harness plugin.

## Layout

```text
apps/dsh-plugin/  DeepSeek Harness function-plugin entry
apps/mcp-server/  standalone MCP server (stdio) for the datasets
tests/          package-level tests
docs/dev/       how-tos and decision records
docs/refs/      external links and reference material
assets/         icons and static assets
data/           curated datasets under data/@author/project/
AGENTS.md       standing rules for coding agents — read first
```

## Local development

```sh
npm install
npm run check          # typecheck + test
npm run build           # output to apps/*/lib/
```

Load the plugin and the standalone MCP server into the dsh Web UI:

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

```yaml
- insert:
    - id: kidpilot
      name: '/absolute/path/to/kidpilot/apps/dsh-plugin/src/index.ts'
      config:
        greeting: "Hi, I'm KidPilot."
```

## Privacy

Using this plugin sends data to an AI service provider. Do not put credentials, personal data, or anything you do not want to leave your machine into prompts, tool arguments or results, or session logs. Review what is shared before enabling the plugin. Never commit secrets: `DEEPSEEK_API_KEY` and optional `DEEPSEEK_BASE_URL` come from the environment or a root `.env`.

## License

Source code is licensed under the [MIT License](LICENSE). Bundled datasets under
`data/` are third-party works licensed under **CC BY-NC 4.0** (non-commercial,
attribution required); see each dataset's `LICENSE` and manifest. The MIT
License does not cover those datasets. `@kidpilot/mcp-server` packages both, so
its SPDX expression is `MIT AND CC-BY-NC-4.0` (see
[apps/mcp-server/NOTICE](apps/mcp-server/NOTICE)).

## Conventions

Plugin rules, verification requirements, and privacy guidance live in [AGENTS.md](AGENTS.md); read it before making changes.
