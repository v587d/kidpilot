# @v587d/kidpilot-curriculum-mcp

Standalone Model Context Protocol server for the curated KidPilot curriculum
datasets under `data/@<author>/<project>/`. It is independent from the
DeepSeek Harness plugin and from the OCR server: its runtime code does not
import Cordis, dsh packages, `apps/dsh-plugin`, or OCR modules. The same
`apps/mcp-server/` source tree also contains the OCR server under
`src/servers/ocr/`, published separately as `@v587d/kidpilot-ocr-mcp` (see
[OCR_README.md](./OCR_README.md)).

> **Scope:** Textbooks and curriculum standards bundled here cover **only
> Shanghai's 5·4 system** (primary grades 1–5, junior grades 6–9); other
> provinces and municipalities are not included. Please open an
> [issue](https://github.com/v587d/kidpilot/issues) if you need another region.

Built with the official TypeScript SDK v2 (`@modelcontextprotocol/server`) and
served over **stdio**; the server factory is transport-agnostic so a Streamable
HTTP entry can be added later without changing the tools.

## Use standalone (no repo clone)

The MCP server is self-contained: datasets are bundled inside the package and it
does not depend on the DeepSeek Harness plugin or the rest of the repository.
Use it from any MCP-capable client without cloning the full KidPilot repository
(Node.js >= 22):

```sh
npx -y @v587d/kidpilot-curriculum-mcp   # run the stdio server directly
```

> Prefer a source checkout? Build with
> `npm run build --workspace apps/mcp-server` and run
> `node /path/to/kidpilot/apps/mcp-server/lib/index.js` (compatibility entry),
> `node /path/to/kidpilot/apps/mcp-server/lib/servers/curriculum/index.js`, or
> `node /path/to/kidpilot/apps/mcp-server/lib/servers/ocr/index.js` for OCR.

Register it as a local stdio MCP server in your client:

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

For a source checkout, use `node /path/to/kidpilot/apps/mcp-server/lib/index.js`
as the local command. The bundled `data/` directory is used by default; set
`KIDPILOT_DATA_DIR` only when serving an external data directory.

Once connected, ask in chat, for example: “Use kidpilot to search the Grade 7
math topics on linear equations in one variable and create three practice
questions.” The 11 read-only tools are listed below.

The OCR server (`@v587d/kidpilot-ocr-mcp`) is built from
`apps/mcp-server/src/servers/ocr/` and packaged separately; see
[OCR_README.md](./OCR_README.md) for its 3 tools, environment variables,
privacy/security limits, and packaging commands. Datasets are never shared or
merged between packages.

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
| `get_textbook_contents` | Browse draft Shanghai 5·4 textbook mappings: textbook overview, units, or mapped topics by unit substring |
| `get_study_outline` | Multi-source study outline for a grade/term/subject: catalog tree plus aligned topics, question counts, gaps, review units, extras, and provenance (e.g. grade 2, term 1, english) |
| `get_chapter_resources` | One catalog chapter with aligned topic resources from all source datasets: mastery criteria, diagnostic/tutoring, standards, question counts, gaps, provenance |
| `get_data_coverage` | Catalog/alignment coverage summary for a grade/term/subject: nodes with/without topics, unique topics, questions, gaps, and source datasets |
| `get_questions` | Fetch questions by topic IDs or filters; answers/explanations optional; SVG figures opt-in |
| `check_answer` | Deterministic grading for choice, numeric/fraction/decimal, multi-value, and accepted-answer lists; subjective questions return `needs_self_check` |
| `search_standards` | Search curriculum standards or look up an exact standard ID |

The server also sends concise MCP `instructions` about canonical IDs, suggested
workflow, and data caveats; MCP clients add them to the model's
system/context.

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
npm run build --workspace apps/mcp-server                     # builds curriculum + OCR lib/
node apps/mcp-server/lib/index.js                              # stdio curriculum MCP (bin shim)
node apps/mcp-server/lib/servers/curriculum/index.js          # curriculum server entry
node apps/mcp-server/lib/servers/ocr/index.js                 # OCR server entry
npm run smoke --workspace apps/mcp-server                     # smoke:curriculum + smoke:ocr
```

`npm run build` from the repository root builds DSH plugin and both MCP
servers; `npm run check` runs typecheck and tests; `npm run smoke` runs both
MCP stdio self-checks.

## Packaging (maintainers)

For maintainers: datasets live inside the package at `apps/mcp-server/data/` and
are tracked in git, so the package directory is self-contained. The published
curriculum manifest is `package.curriculum.json`; `apps/mcp-server/package.json`
is the private build workspace. The release helper stages `lib/`, `data/`,
`README.md`, `LICENSE`, `NOTICE`, and the manifest into a self-contained npm
package. The server reads the bundled `data/` by default; `KIDPILOT_DATA_DIR`
overrides it when serving an external data directory.

```sh
npm run pack:curriculum   # from the repository root; writes curriculum .tgz
```

`lib/index.js` is a small compatibility shim importing
`./servers/curriculum/index.js`, so older scripts using
`node apps/mcp-server/lib/index.js` keep working.

The OCR package is staged from the same directory: its manifest is
`package.ocr.json`, its README is `OCR_README.md`, and the release script
assembles and packs it without a separate `apps/` package directory:

```sh
npm run pack:ocr   # from the repository root; writes the OCR .tgz
```

## Data notes

- **Scope:** Textbooks and curriculum standards cover **only Shanghai's 5·4
  system** (primary grades 1–5, junior grades 6–9); other provinces and
  municipalities are not included. Please open an
  [issue](https://github.com/v587d/kidpilot/issues) if you need another region.
- Bundled data lives in `apps/mcp-server/data/` (package-relative `data/`).
- `apps/mcp-server/data/@xiaoyang111222/cn-math-taxonomy`: curated knowledge
  graph, draft Shanghai 5·4 textbook mappings, curriculum standards, and SVG
  figures on some questions.
- `apps/mcp-server/data/@momoheal/studyhard`: supplementary dataset covering
  preschool through grade 12 with `tutoring` content; the manifest marks it as
  an AI-generated draft not reviewed by teachers.
- `apps/mcp-server/data/@kidpilot/shj54-textbook-catalog`: KidPilot-curated
  Shanghai 5·4 catalog metadata (MIT). Currently covers grade 2 term 1 for
  English, math, Chinese, and morality & law: English follows the Shanghai Air
  Classroom (上海空中课堂) TOC, with textbook identity 《英语（上海版）》/上海教育
  出版社/2025年7月 from the lesson task sheets; math/Chinese/politics use
  official SmartEdu printed TOCs cross-checked against EduGraph
  catalog-supplements. No textbook body, images, or video content is bundled.
- `apps/mcp-server/data/@kidpilot/shj54-alignments`: KidPilot-curated
  cross-source alignment table (MIT) referencing canonical IDs from the topic
  datasets; it never merges or rewrites source datasets. It carries English
  `pending_spot_check` status for studyhard units, inherited math mapping
  status, curated Chinese lesson alignment, and explicit gaps.
- Study views (`get_study_outline`, `get_chapter_resources`,
  `get_data_coverage`) compose catalog + alignment + topic sources at query
  time; each topic keeps its canonical ID, dataset, license, and alignment
  `review_status`.
- The upstream `questions/index.json` inside the xiaoyang dataset is not used
  for counts; questions are loaded from the four filtered subject files.
- Standards keep `confidence` (`exact`/`inferred`), `verbatim`, and audit notes.
- Third-party `xiaoyang` and `studyhard` datasets are CC BY-NC 4.0; keep
  attribution and check commercial-use requirements. KidPilot catalog and
  alignment datasets are MIT.
- `data/catalog.json` is the dataset discovery entry point.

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
  Harness package (see `apps/dsh-plugin/cordis.patch.yml` for the bundle patch).
- **[Model Context Protocol](https://modelcontextprotocol.io/)** and the
  [TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)
  maintainers — the protocol and server SDK used by this package.

## License

The server source code is licensed under the MIT License (see `LICENSE` in
this package). The bundled datasets under `apps/mcp-server/data/` remain under
CC BY-NC 4.0 with attribution and non-commercial restrictions; see `NOTICE` and
each dataset's `LICENSE`. The package SPDX expression is `MIT AND CC-BY-NC-4.0`.

## Privacy

Tool results come from local files and are returned into the MCP client's model
context. Do not send credentials or personal data in tool arguments; answers,
explanations, and tutoring content returned by tools become part of the session
log on the client side. The separate OCR package sends selected user files to a
configured OCR endpoint; review its privacy notes before enabling it.
