# KidPilot

> An AI learning toolkit for children, built from standalone MCP servers and a DeepSeek Harness plugin.

[中文文档](README.zh-CN.md)

KidPilot helps an AI tutor work with curriculum content, homework mistakes, review plans, and printable exams.

> **Current curriculum scope**
>
> Bundled textbook and curriculum data currently covers Shanghai primary grades 1–5 and junior grades 6–9. Open an [issue](https://github.com/v587d/kidpilot/issues) if you need another region.

## Packages

| Package | Use |
| --- | --- |
| [`@v587d/kidpilot-dsh`](apps/dsh-plugin/) | DeepSeek Harness plugin with the learning workbench, tutoring, review, exams, and local state |
| [`@v587d/kidpilot-curriculum-mcp`](apps/mcp-server/) | Standalone curriculum, topic, prerequisite, standards, and question-bank MCP server |
| [`@v587d/kidpilot-ocr-mcp`](apps/mcp-server/OCR_README.md) | Optional OCR MCP server for PaddleOCR AI Studio |

The three packages are released independently. The DSH plugin mounts the curriculum MCP automatically. OCR is opt-in because selected files are sent to the configured OCR service.

## Quick start

Requires Node.js 22 or newer.

### Use the MCP servers directly

No repository clone is needed.

```sh
npx -y @v587d/kidpilot-curriculum-mcp
npx -y @v587d/kidpilot-ocr-mcp@latest
```

Add the server you need to an MCP-capable client. The curriculum server works without credentials. OCR requires `PADDLE_OCR_TOKEN` and an allowed upload directory.

See [the curriculum MCP guide](apps/mcp-server/README.md) and [the OCR guide](apps/mcp-server/OCR_README.md) for client configuration, tools, and environment variables.

### Use it in DeepSeek Harness

```sh
dsh plugin --profile web add @v587d/kidpilot-dsh
```

Restart `dsh web`, then open **KidPilot** in the sidebar. The plugin provides:

- image or text intake for mistakes
- mistake notebook and tutoring
- stage-review plans: manual term progress and stages, uploaded teaching materials parsed into a frozen plan context, AI-arranged or rule-fallback daily sprints, knowledge-point state from answer evidence, today's task sessions, wrong-answer collection and a material library
- curriculum and prerequisite lookup
- statistics and printable exams
- in-KidPilot AI exam typesetting, AI variant generation (举一反三), multi-turn Socratic AI tutoring (启发辅导), knowledge-point/prerequisite judgement and explanation, mastery assessment, reference-answer regeneration, and the stage-review plan and material-parse orchestrators (复习计划 / 教辅材料解析), all with a permanent Agent entry, cross-feature interaction history, key-node progress or multi-turn conversation in the shared Agent drawer, answer-gated hints until unlock, downloadable Word deliverables or structured result cards, and optional variants added to exam papers ([AI workspace runtime](docs/dev/0003-ai-workspace-runtime.md), [AI product and Agent UX baseline](docs/dev/0004-ai-product-decisions.md))
- local JSON or SQLite state with backup and restore

The curriculum MCP is mounted by the plugin bundle. OCR is off by default; enable it as described below when needed.

<a id="enable-ocr"></a>
### Enable OCR (optional)

The OCR MCP is not mounted by the plugin bundle. When enabled, selected images or PDFs are sent to the configured OCR service.

1. Get a `PADDLE_OCR_TOKEN` from [PaddleOCR AI Studio](https://aistudio.baidu.com/paddleocr).
2. Add the OCR MCP row to your DSH profile's `cordis.patch.yml` (default `~/.dsh/profiles/web/cordis.patch.yml`):

   ```yaml
   - insert:
       - id: mcp-kidpilot-ocr
         name: '@deepseek-ai/dsh-mcp-client'
         config:
           serverName: kidpilot_ocr
           transport: stdio
           command: npx
           args: ['-y', '@v587d/kidpilot-ocr-mcp@latest']
           env:
             BACKEND: aistudio
             PADDLE_OCR_ENGINE: vl
             PADDLE_OCR_TOKEN: !!js process.env.PADDLE_OCR_TOKEN
   ```

3. Set `PADDLE_OCR_TOKEN` in the environment before starting `dsh web`, or write the token directly into `env.PADDLE_OCR_TOKEN` (never commit it). After restarting, open KidPilot's image upload view and click **Check again** (「重新检查」).

The default allowed upload directory is `<DSH_HOME or ~/.dsh>/storages/kidpilot-uploads`, which matches the plugin's staging directory. Set `KIDPILOT_OCR_ALLOWED_DIRS` to allow other directories. See the [OCR guide](apps/mcp-server/OCR_README.md) for all environment variables.

## Development

```sh
npm install
npm run check
npm run build
npm run smoke
```

Run the local DSH bundle patch with:

```sh
dsh web --patch ./apps/dsh-plugin/cordis.patch.yml
```

Project layout:

```text
apps/dsh-plugin/   DeepSeek Harness plugin and client workbench
apps/mcp-server/   curriculum and OCR MCP servers, bundled data, package manifests
tests/             unit and integration tests
docs/              development, product, and reference documentation
scripts/           packaging and release helpers
```

## Documentation

- [DSH plugin](apps/dsh-plugin/README.md)
- [Curriculum MCP](apps/mcp-server/README.md)
- [OCR MCP](apps/mcp-server/OCR_README.md)
- [Chinese README](README.zh-CN.md)

## Privacy

Curriculum results come from bundled local data and are returned to the MCP client's model context. The OCR server uploads selected images or PDFs to the configured OCR endpoint. Review the data flow before enabling OCR, and keep credentials out of prompts, tool arguments, logs, and commits.

## License and data

Source code is MIT licensed. The bundled `@xiaoyang111222/` and `@momoheal/` datasets are CC BY-NC 4.0 and require attribution for non-commercial use. KidPilot-curated catalog and alignment data are MIT licensed. See [`NOTICE`](apps/mcp-server/NOTICE) and each dataset's `LICENSE`.

KidPilot builds on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), [Model Context Protocol](https://modelcontextprotocol.io/), [cn-math-taxonomy](https://github.com/xiaoyang111222/cn-math-taxonomy), and [studyhard](https://github.com/momoheal/studyhard).
