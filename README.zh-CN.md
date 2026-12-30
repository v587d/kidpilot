# KidPilot

> 面向儿童的 AI 学习工具，包含独立 MCP 服务和 DeepSeek Harness 插件。

[English README](README.md)

KidPilot 帮助 AI 家教处理教材与课程内容、错题、复习计划和可打印试卷。

> **当前课程范围**
>
> 内置教材和课程数据目前覆盖上海小学一至五年级和初中六至九年级（沪五四学制）。如果需要其他地区，请提交 [issue](https://github.com/v587d/kidpilot/issues)。

## 包

| 包 | 用途 |
| --- | --- |
| [`@v587d/kidpilot-dsh`](apps/dsh-plugin/) | DeepSeek Harness 插件，提供学习工作台、辅导、复习、试卷和本地状态 |
| [`@v587d/kidpilot-curriculum-mcp`](apps/mcp-server/) | 独立的课程、知识点、先修关系、课标和题库 MCP 服务 |
| [`@v587d/kidpilot-ocr-mcp`](apps/mcp-server/OCR_README.md) | 可选的 PaddleOCR AI Studio OCR MCP 服务 |

三个包独立发布。DSH 插件会自动挂载课程 MCP。OCR 默认关闭，因为选中的文件会发送到配置的 OCR 服务。

## 快速开始

需要 Node.js 22 或更高版本。

### 直接使用 MCP 服务

无需克隆仓库。

```sh
npx -y @v587d/kidpilot-curriculum-mcp
npx -y @v587d/kidpilot-ocr-mcp@latest
```

在支持 MCP 的客户端中添加所需服务。课程服务无需凭据。OCR 需要 `PADDLE_OCR_TOKEN` 和允许上传的目录。

客户端配置、工具列表和环境变量请查看[课程 MCP 文档](apps/mcp-server/README.md)与 [OCR 文档](apps/mcp-server/OCR_README.md)。

### 在 DeepSeek Harness 中使用

```sh
dsh plugin --profile web add @v587d/kidpilot-dsh
```

重启 `dsh web`，然后在侧边栏打开 **KidPilot**。插件提供：

- 图片或文本录入错题
- 错题集和启发式辅导
- 学习阶段复习计划：手动设定学期进度与阶段、上传教辅材料并固化为计划上下文、AI 排期或规则兜底生成逐日 sprint、按答题证据派生知识点状态、今日任务会话、答错自动收进错题集与材料库
- 课程与先修知识点查询
- 统计和可打印试卷
- 在 KidPilot 内完成的 AI 试卷排版、AI 举一反三（变式生成与练习）、多轮 AI 启发辅导、知识点/先修判断与讲解、掌握度评估、重新生成解答、AI 复习计划与教辅材料解析编排：常驻 Agent 入口、跨功能交互记录、右上角统一 Agent 窗口内的关键节点进度或多轮对话、未解锁前严格隐藏的答案门控、可下载的 Word 交付文件或结构化结果卡，变式题可加入试卷排版（[AI 工作区运行时](docs/dev/0003-ai-workspace-runtime.md)、[AI 产品与 Agent 交互基线](docs/dev/0004-ai-product-decisions.md)）
- 本地 JSON 或 SQLite 状态，以及备份和恢复

插件包会自动挂载课程 MCP。OCR 默认关闭，需要时按下文启用。

<a id="enable-ocr"></a>
### 启用 OCR（可选）

OCR MCP 默认不随插件挂载。启用后，选中的图片或 PDF 会发送到配置的 OCR 服务。

1. 到 [PaddleOCR AI Studio](https://aistudio.baidu.com/paddleocr) 申请 `PADDLE_OCR_TOKEN`。
2. 在 DSH profile 的 `cordis.patch.yml`（默认 `~/.dsh/profiles/web/cordis.patch.yml`）中加入 OCR MCP 行：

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

3. 启动 `dsh web` 前设置环境变量 `PADDLE_OCR_TOKEN`；也可以把 token 直接填入 `env.PADDLE_OCR_TOKEN`（不要提交到版本库）。重启后打开 KidPilot 的图片上传页，点击「重新检查」。

允许上传的目录默认是 `<DSH_HOME 或 ~/.dsh>/storages/kidpilot-uploads`，与插件暂存目录一致；如需其他目录，设置 `KIDPILOT_OCR_ALLOWED_DIRS`。完整环境变量见 [OCR 文档](apps/mcp-server/OCR_README.md)。

## 开发

```sh
npm install
npm run check
npm run build
npm run smoke
```

使用本地 DSH bundle patch：

```sh
dsh web --patch ./apps/dsh-plugin/cordis.patch.yml
```

项目结构：

```text
apps/dsh-plugin/   DeepSeek Harness 插件和学习工作台前端
apps/mcp-server/   课程与 OCR MCP 服务、内置数据和发布清单
tests/             单元测试和集成测试
docs/              开发、产品和参考文档
scripts/           打包与发布辅助脚本
```

## 文档

- [DSH 插件](apps/dsh-plugin/README.md)
- [课程 MCP](apps/mcp-server/README.md)
- [OCR MCP](apps/mcp-server/OCR_README.md)
- [English README](README.md)

## 隐私

课程结果来自本地内置数据，并会返回到 MCP 客户端的模型上下文。OCR 服务会把选中的图片或 PDF 上传到配置的 OCR 端点。启用 OCR 前请确认数据流向，并不要把凭据放入提示词、工具参数、日志或提交内容。

## 许可证与数据

源代码采用 MIT 许可证。内置的 `@xiaoyang111222/` 和 `@momoheal/` 数据集采用 CC BY-NC 4.0，非商业使用需要署名。KidPilot 整理的目录和对齐数据采用 MIT 许可证。详情见 [`NOTICE`](apps/mcp-server/NOTICE) 和各数据集的 `LICENSE`。

KidPilot 使用了 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)、[Model Context Protocol](https://modelcontextprotocol.io/)、[cn-math-taxonomy](https://github.com/xiaoyang111222/cn-math-taxonomy) 和 [studyhard](https://github.com/momoheal/studyhard)。
