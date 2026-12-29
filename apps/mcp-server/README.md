# @v587d/kidpilot-curriculum-mcp

Standalone stdio MCP server for KidPilot's bundled curriculum data, topics,
prerequisites, standards, textbook mappings, and question bank.

The OCR server is published separately as
[`@v587d/kidpilot-ocr-mcp`](OCR_README.md). Neither server depends on the
DeepSeek Harness plugin or on the other server.

> **Scope**
>
> Bundled curriculum data currently covers Shanghai primary grades 1–5 and
> junior grades 6–9. Other regions are not included. Open an
> [issue](https://github.com/v587d/kidpilot/issues) for another region.

## Run standalone

Requires Node.js 22 or newer. No repository clone is needed.

```sh
npx -y @v587d/kidpilot-curriculum-mcp
```

Register it as a local stdio server:

```jsonc
{
  "mcpServers": {
    "kidpilot-curriculum-mcp": {
      "command": "npx",
      "args": ["-y", "@v587d/kidpilot-curriculum-mcp"]
    }
  }
}
```

The package uses its bundled `data/` directory. Set `KIDPILOT_DATA_DIR` only
when serving an external data directory.

`get_textbook_source` looks for user-provided textbook PDFs and OCR Markdown
caches in a local textbook directory: `KIDPILOT_TEXTBOOK_DIR` when set,
otherwise `<DSH_HOME or ~/.dsh>/storages/kidpilot-state/curriculum`. PDFs are
never bundled or downloaded automatically; missing copies return the official
source URL, target path, and a personal-study-only notice. See
[`data/@kidpilot/shj54-textbook-sources/README.md`](data/@kidpilot/shj54-textbook-sources/README.md).

## Tools

All tools are read-only and support `response_format: "markdown" | "json"`.

| Tool group | Tools |
| --- | --- |
| Discovery | `list_datasets`, `get_data_coverage` |
| Topics | `search_topics`, `get_topic`, `get_prerequisites` |
| Textbooks | `get_textbook_contents`, `get_study_outline`, `get_chapter_resources`, `get_textbook_source` |
| Questions | `get_questions`, `check_answer` |
| Standards | `search_standards` |

The server sends MCP instructions covering the suggested lookup workflow,
canonical IDs, and dataset caveats.

## Canonical IDs

Datasets remain independent. Use canonical IDs when a result crosses dataset
boundaries:

```text
@<author>/<project>:<raw_id>
@xiaoyang111222/cn-math-taxonomy:cnm_p001
@momoheal/studyhard:cnm_001
```

Raw IDs work when unique. For an ambiguous ID, pass the `dataset` argument or
use the canonical candidate returned by the server.

## Data

Bundled data is under [`data/`](data/).

- `@xiaoyang111222/cn-math-taxonomy` provides the curated knowledge graph,
  questions, standards, figures, and draft textbook mappings.
- `@momoheal/studyhard` provides supplementary topics, questions, and tutoring
  content. Its manifest marks it as an AI-generated draft not reviewed by
  teachers.
- `@kidpilot/shj54-textbook-catalog` and
  `@kidpilot/shj54-alignments` provide KidPilot-curated catalog and alignment
  metadata.
- `@kidpilot/shj54-textbook-sources` lists textbook identities, official URLs,
  and local placement paths only; it contains no textbook body.

Third-party datasets are CC BY-NC 4.0. KidPilot-curated catalog and alignment
data are MIT licensed. See [`NOTICE`](NOTICE) and each dataset's `LICENSE`.

## Build and test

```sh
npm install
npm run build --workspace apps/mcp-server
npm run typecheck --workspace apps/mcp-server
npm run smoke --workspace apps/mcp-server
npm run pack:curriculum
```

From the repository root, `npm run build` builds the plugin and both MCP
servers, `npm run check` runs typecheck and tests, and `npm run smoke` runs both
MCP self-checks.

## Configuration

| Variable | Purpose |
| --- | --- |
| `KIDPILOT_DATA_DIR` | Use an external directory containing `catalog.json` and datasets |

At startup the server validates the catalog and required dataset files. In
stdio mode, protocol messages use stdout and diagnostics use stderr.

## Related documentation

- [`OCR_README.md`](OCR_README.md) — OCR installation, configuration, and privacy
- [`../dsh-plugin/README.md`](../dsh-plugin/README.md) — DeepSeek Harness plugin
- [`../../README.md`](../../README.md) — project overview
- [`../../README.zh-CN.md`](../../README.zh-CN.md) — Chinese overview

## License

The server source is MIT licensed. Bundled third-party datasets retain their
own licenses. See [`LICENSE`](LICENSE), [`NOTICE`](NOTICE), and each dataset's
manifest.
