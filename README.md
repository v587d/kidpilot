# KidPilot
> The AI Copilot for Kids, Parents & Teachers — use it as a standalone MCP server or as a DeepSeek Harness plugin.

> **Scope / 数据范围：** Textbooks and curriculum standards in this project cover **only Shanghai's 5·4 system** (primary grades 1–5, junior grades 6–9); other provinces and municipalities are not included. / 本项目中的教材、课标数据仅包含**上海五四学制**，不包含其他省市；如需支持其他地区，请提 [issue](https://github.com/v587d/kidpilot/issues)。

## npm packages

This monorepo publishes two independent npm packages, each with its own
version and release cadence:

| Package | Source | Purpose |
| --- | --- | --- |
| `@kidpilot/mcp-server` | `apps/mcp-server/` | Standalone stdio MCP server with bundled datasets (`kidpilot-mcp` bin) |
| `@kidpilot/dsh-plugin` | `apps/dsh-plugin/` | DeepSeek Harness function plugin (`kid_pilot_ping`) with bundle patch |

Neither package is published to npm yet; both are configured for separate
publication with `publishConfig.access: public`.

## Use MCP standalone (no repo clone needed)

After `@kidpilot/mcp-server` is published to npm, you do **not** need to clone this repository or install the DeepSeek Harness plugin. The standalone package bundles the datasets and speaks MCP over stdio.

```sh
# after npm publish
npx -y @kidpilot/mcp-server
# or install globally
npm install -g @kidpilot/mcp-server
kidpilot-mcp
```

> 当前 `@kidpilot/mcp-server` 尚未发布到 npm。在此之前，可从源码构建后运行 `node apps/mcp-server/lib/index.js`（无需安装 DeepSeek Harness 插件），或按 [apps/mcp-server/README.md](apps/mcp-server/README.md) 配置该本地命令；发布到 npm 后上面的 `npx`/全局安装命令即可直接使用，使用者无需克隆整个仓库。

Register it as a local stdio MCP server in your client. Generic `mcpServers` config:

```jsonc
{
  "mcpServers": {
    "kidpilot": {
      "command": "npx",
      "args": ["-y", "@kidpilot/mcp-server"]
    }
  }
}
```

OpenCode V2 (`opencode.jsonc`):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "kidpilot": {
        "type": "local",
        "command": ["npx", "-y", "@kidpilot/mcp-server"]
      }
    }
  }
}
```

Then ask in chat, for example: “用 kidpilot 查一下七年级数学「一元一次方程」的知识点和前置依赖，并出 3 道题。” Data is loaded from the bundle by default; set `KIDPILOT_DATA_DIR` only to serve an external data directory. See [apps/mcp-server/README.md](apps/mcp-server/README.md) for the 8 tools, `response_format`, and client details.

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

Using the MCP server or plugin sends data to an AI service provider. Do not put credentials, personal data, or anything you do not want to leave your machine into prompts, tool arguments or results, or session logs. Review what is shared before enabling the plugin. Never commit secrets: `DEEPSEEK_API_KEY` and optional `DEEPSEEK_BASE_URL` come from the environment or a root `.env`.

## License

Source code is licensed under the [MIT License](LICENSE). Bundled datasets under
`apps/mcp-server/data/` are third-party works licensed under **CC BY-NC 4.0**
(non-commercial, attribution required); see each dataset's `LICENSE` and
manifest. The MIT License does not cover those datasets.
`@kidpilot/mcp-server` packages both, so its SPDX expression is
`MIT AND CC-BY-NC-4.0` (see [apps/mcp-server/NOTICE](apps/mcp-server/NOTICE)).

## Conventions

Plugin rules, verification requirements, and privacy guidance live in [AGENTS.md](AGENTS.md); read it before making changes.
