# KidPilot MCP server

Standalone Model Context Protocol server for the curated KidPilot datasets under
`data/@<author>/<project>/`. It is independent from the DeepSeek Harness plugin:
it does not depend on Cordis, dsh packages, or the `apps/dsh-plugin` workspace.

> **Scope / 数据范围：** Textbooks and curriculum standards bundled here cover **only Shanghai's 5·4 system** (primary grades 1–5, junior grades 6–9); other provinces and municipalities are not included. / 本项目中的教材、课标数据仅包含**上海五四学制**，不包含其他省市；如需支持其他地区，请提 [issue](https://github.com/v587d/kidpilot/issues)。

Built with the official TypeScript SDK v2 (`@modelcontextprotocol/server`) and
served over **stdio**; the server factory is transport-agnostic so a Streamable
HTTP entry can be added later without changing the tools.

## Use standalone (no repo clone)

The MCP server is self-contained: datasets are bundled inside the package and it
does not depend on the DeepSeek Harness plugin or the rest of the repository.
After publishing to npm, use it from any MCP-capable client without cloning the
full KidPilot repository (Node.js >= 22):

```sh
npx -y @kidpilot/mcp-server        # run the stdio server directly
# or install globally
npm install -g @kidpilot/mcp-server
kidpilot-mcp
```

> `@kidpilot/mcp-server` is not published to npm yet. Until then, build from a
> source checkout with `npm run build --workspace @kidpilot/mcp-server` and run
> `node /path/to/kidpilot/apps/mcp-server/lib/index.js` (or use that command in
> your MCP client configuration below).

Register it as a local stdio MCP server in your client. Generic `mcpServers`
config:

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

For a source checkout, use `node /path/to/kidpilot/apps/mcp-server/lib/index.js`
as the local command. When OpenCode runs on Windows while Node is in WSL, use
`["wsl.exe", "-e", "node", "/path/to/kidpilot/apps/mcp-server/lib/index.js"]`.
The bundled `data/` directory is used by default; set `KIDPILOT_DATA_DIR` only
when serving an external data directory.

Once connected, ask in chat, for example: “用 kidpilot 搜索七年级数学「一元一次方程」的知识点，并出 3 道题。” The 8 read-only tools are listed below.

## Canonical IDs and datasets

Datasets are independent and complementary; they are never merged. Raw IDs can
collide across datasets (315 shared `cnm_###` topic IDs, plus question and
standard IDs), so tools output and prefer canonical IDs:

```text
@<author>/<project>:<raw_id>
@xiaoyang111222/cn-math-taxonomy:cnm_p001
@momoheal/studyhard:cnm_001
```

The namespace is the dataset `path` from `data/catalog.json` (the same path as
the data directory). Raw IDs are still accepted when they resolve uniquely, or
together with a `dataset` argument; ambiguous raw IDs return an error listing
the canonical candidates.

Search tools query every dataset by default; pass `dataset` (namespace or
catalog id) to narrow to one. Each dataset's dependency graph is traversed
independently and never connects to another dataset.

## Tools

All tools are read-only and accept `response_format: "markdown" | "json"`
(default `markdown`).

| Tool | Purpose |
| --- | --- |
| `list_datasets` | Dataset metadata: scope, license, quality notes, counts, subjects/grades, canonical ID example |
| `search_topics` | Keyword + subject/grade/semester/domain/type search; lightweight cards with canonical IDs and pagination |
| `get_topic` | Full topic detail: mastery criteria, diagnostic question, tutoring, resolved standards, textbook mappings, direct prerequisites/dependents, caveats; resolves historical aliases |
| `get_prerequisites` | Multi-hop prerequisite/dependent traversal within one dataset; edges, strengths, reasons, roots, learning order |
| `get_textbook_contents` | Browse draft 沪教版 5·4 mappings: textbook overview, units, or mapped topics by unit substring |
| `get_questions` | Fetch questions by topic IDs or filters; answers/explanations optional; SVG figures opt-in |
| `check_answer` | Deterministic grading for choice, numeric/fraction/decimal, multi-value, and accepted-answer lists; subjective questions return `needs_self_check` |
| `search_standards` | Search curriculum standards or look up an exact standard ID |

The server also sends concise MCP `instructions` about canonical IDs, suggested
workflow, and data caveats; MCP clients such as DeepSeek Harness and OpenCode
add them to the model's system/context.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `KIDPILOT_DATA_DIR` | `apps/mcp-server/data/` (bundled in both checkouts and standalone installs) | Directory containing `catalog.json` and `@author/project/` datasets |

The server validates the catalog and all dataset files at startup and exits
non-zero with a clear stderr message if required data is missing or malformed.
In stdio mode stdout carries only MCP protocol messages; logs go to stderr.

## Build and run

```sh
npm install
npm run build --workspace @kidpilot/mcp-server
node apps/mcp-server/lib/index.js          # stdio MCP server
npm run smoke --workspace @kidpilot/mcp-server   # real stdio client self-check
```

`npm run build` from the repository root builds both the Harness plugin and this
server; `npm run check` runs typecheck and tests.

## Packaging (maintainers)

For maintainers: datasets live inside the package at `apps/mcp-server/data/` and
are tracked in git, so the package directory is self-contained. `npm pack` /
`npm publish` includes `lib/`, `data/` (catalog, manifests, datasets, README,
licenses), `LICENSE`, `NOTICE`, and the `kidpilot-mcp` bin. The server reads the
bundled `data/` by default; `KIDPILOT_DATA_DIR` overrides it when serving an
external data directory.

```sh
npm pack --workspace @kidpilot/mcp-server   # produces kidpilot-mcp-server-0.1.0.tgz
```

## Connect from DeepSeek Harness

Configure one `@deepseek-ai/dsh-mcp-client` row per server in `cordis.yml` or a
profile patch after building:

```yaml
- insert:
    - id: mcp-kidpilot
      name: '@deepseek-ai/dsh-mcp-client'
      config:
        serverName: kidpilot
        transport: stdio
        command: node
        args: ['/absolute/path/to/kidpilot/apps/mcp-server/lib/index.js']
        cwd: '/absolute/path/to/kidpilot'
        env:
          KIDPILOT_DATA_DIR: '/absolute/path/to/kidpilot/apps/mcp-server/data'
```

Tools appear to the model as `mcp__kidpilot__list_datasets`,
`mcp__kidpilot__search_topics`, and so on. `serverName` must be unique within
the registration scope (`[A-Za-z0-9_-]{1,32}`). See
`cordis.yml.example` for a combined plugin + MCP overlay.

## Data notes

- **Scope / 范围：** Textbooks and curriculum standards cover **only Shanghai's 5·4 system** (primary grades 1–5, junior grades 6–9); other provinces and municipalities are not included. / 本项目中的教材、课标数据仅包含**上海五四学制**，不包含其他省市；如需其他地区数据，请提 [issue](https://github.com/v587d/kidpilot/issues)。
- Bundled data lives in `apps/mcp-server/data/` (package-relative `data/`).
- `apps/mcp-server/data/@xiaoyang111222/cn-math-taxonomy`: curated knowledge
  graph, 沪教版 5·4 draft mappings, curriculum standards, and SVG figures on
  some questions.
- `apps/mcp-server/data/@momoheal/studyhard`: supplementary dataset covering 学前–12 with
  `tutoring` content; manifest marks it as an AI-generated draft not reviewed
  by teachers.
- The upstream `questions/index.json` inside the xiaoyang dataset is not used
  for counts; questions are loaded from the four filtered subject files.
- Standards keep `confidence` (`exact`/`inferred`), `verbatim`, and audit notes.
- Both datasets are CC BY-NC 4.0; keep attribution and check commercial-use
  requirements.
- `data/catalog.json` is the dataset discovery entry point.

## License

The server source code is licensed under the MIT License (see `LICENSE` in
this package). The bundled datasets under `apps/mcp-server/data/` remain under CC BY-NC 4.0
with attribution and non-commercial restrictions; see `NOTICE` and each
dataset's `LICENSE`. The package SPDX expression is `MIT AND CC-BY-NC-4.0`.

## Privacy

Tool results come from local files and are returned into the MCP client's model
context. Do not send credentials or personal data in tool arguments; answers,
explanations, and tutoring content returned by tools become part of the session
log on the client side.
