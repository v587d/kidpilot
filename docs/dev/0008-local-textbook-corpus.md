# ADR 0008: 本地教材库（PDF 不进仓库，OCR 按需解析）

- **状态**：Accepted（本地穿透、OCR 页码范围、插件状态展示已实现；OCR 结果自动登记待实现）
- **日期**：2026-12-28
- **关系**：依赖 [ADR 0003](0003-ai-workspace-runtime.md) 的 AI 运行时与材料处理约定；教材目录、对齐与题库见 [data/README.md](../../apps/mcp-server/data/README.md)。

## 一句话结论

教材 PDF 只放在用户电脑上，仓库只放「从哪拿、怎么校验、目录元数据」；OCR 不整本跑，用到哪一页解析哪一页。

## 为什么要这样

教材正文有版权。仓库和 npm 包里不放 PDF，既避免分发原文，也不让项目背上版权风险。用户想用 AI 结合教材讲题，只需要本地有一份自己合法拿到的 PDF，再按需解析相关页面即可，没必要把整本书传上云或存进 Git。

## 东西放哪

| 位置 | 放什么 | 能不能进 Git / npm |
| --- | --- | --- |
| 仓库 `apps/mcp-server/data/@kidpilot/*` | 教材目录、对齐关系、知识点、题库、来源清单和获取说明 | 能，且只放元数据 |
| 本机 `<DSH_HOME>/storages/kidpilot-state/curriculum/` | 用户自己下载的 PDF、本地清单、OCR 缓存 | 不能 |
| OCR 临时文件 | 上传前生成的页图或拆分后的单页 PDF | 不能 |

本地目录约定：

```text
<DSH_HOME>/storages/kidpilot-state/curriculum/
  books/<textbook_id>/source.pdf
  books/<textbook_id>/local-manifest.json
  cache/<textbook_id>/<sha256>/pages/<page>.md
  cache/<textbook_id>/<sha256>/index.json
```

`local-manifest.json` 记录：`textbook_id`、`edition`、`sha256`、`pages`、`source_url`、`retrieved_at`。一本教材一个 `textbook_id`；新版本用新 ID，所以目录里不再按版次分一层。换文件时按 `sha256` 让旧缓存失效。`index.json` 的 `pages` 登记 `{ page, printed_page, file }`，`chapters` 可把 `chapter_id` 映射到页码数组。

**不要**把本地 PDF 放进 `apps/mcp-server/data/` 下：`scripts/mcp-packages.mjs` 会把整个 `data/` 复制进 npm 发布包，`.gitignore` 拦不住 `npm pack`。本地教材库必须放在仓库外；如果将来一定要放仓库内，必须同时改打包过滤和 CI 检查。

## 四条红线

1. 仓库和 npm 包里不出现教材 PDF，也不出现整本 OCR 出来的 Markdown。
2. 仓库不提供绕过登录、鉴权或技术措施的下载脚本，只给官方平台入口和手动获取说明。
3. 本地工具只读取用户自己准备好的文件，默认仅限个人学习使用，不再分发。
4. 提交和发布前都要检查：`git ls-files` 和打包产物里不能有 `*.pdf` 或大段教材原文。

## 分四层

| 层 | 内容 | 放哪 | 进仓库吗 |
| --- | --- | --- | --- |
| L0 公共元数据 | 目录、课标、知识点、题库、对齐关系 | `apps/mcp-server/data/` | 进 |
| L1 本地原文 | 用户自己的教材 PDF + 本地清单 | 本机教材库 | 不进 |
| L2 本地派生 | 按章节或页码 OCR 出的 Markdown、页码索引 | 本机缓存 | 不进 |
| L3 公共说明 | 来源清单、获取指引、贡献模板 | 仓库 `@kidpilot/shj54-textbook-sources/` | 进，只含元数据 |

仓库里的 `sources.json` 每册书记录：`textbook_id`、`title`、`subject`、`grade`、`term`、`edition`、`isbn`、`official_url`、`expected_pages`。它只回答「这本书是哪本、官方在哪、目录长什么样」，不提供下载直链，也不放 PDF。当前覆盖二年级上、下册数学与语文（国家平台），以及二上英语与道德与法治；国家平台暂无小学二年级英语电子教材，二下英语未收录。上海空中课堂只提供视频课与学习任务单/课件，不含教材 PDF；其「电子版教材下载途径」指向的上海微校下载页仅收录第二学期旧版（牛津上海版 / 新世纪版 试用本）整包 ZIP，与 2025 新沪教版《英语（上海版）》不配套；上海数字教材（2020sh.etextbook.cn）仅提供阅读器客户端并需登录。因此二年级英语上下册的官方 PDF 目前无法匿名获取。

## 用户怎么用

1. 在仓库的来源清单里找到需要的教材，按说明自己去官方平台获取 PDF。
2. 把 PDF 放到本机教材库对应目录，运行本地校验工具登记（算 `sha256`、核对页数、写 `local-manifest.json`）。
3. 需要哪一章，就只解析那一章对应的页码，结果放进本地缓存。
4. 做题、讲题、生成变式时，AI 引用「教材 + 章节 + 页码」，没本地文件就只给目录和来源提示，不自动下载。

## OCR 怎么配合

- OCR MCP 解析 PDF（单文件不超过 50MB）支持 `pageRanges` 参数，只解析指定页码范围（如 `33-34`、`2,4-6`），仅对 PDF 生效；非 PDF 传该参数会返回 `OCR_INVALID_INPUT`。不传时仍按整文件解析。
- 本机教材库默认在 `<DSH_HOME>/storages/kidpilot-state/curriculum/`，不在 OCR 默认允许目录内；需要用户显式把该目录加入 `KIDPILOT_OCR_ALLOWED_DIRS` 才会放行。
- 不整本上传：整本上传慢、费额度，也会把整本受版权保护的内容发给第三方 OCR 服务。按需传页，并在上传前提示「这一页会发送到已配置的 OCR 服务」。
- OCR 结果只留本地缓存，不进仓库、不进 npm 包、不写进无关日志。

## 和现有 MCP 怎么联动

- **curriculum MCP 直接负责「本地教材穿透」**：它本来就管教材身份、目录、章节和页码，所以由它统一回答「这本教材本地有没有、在哪、能不能直接读、没有的话去哪拿、放到哪」。
  - 有本地 PDF：返回 PDF 路径、`sha256`、页数，以及该章节对应的页码范围。
  - 有 OCR 缓存：返回 Markdown 文件路径和页码索引；需要正文时按章节返回片段，并限制长度，不整本倒出来。
  - 只有 PDF 没有 Markdown：返回 PDF 路径和章节页码范围，提示需要先按需 OCR。
  - 本地没有：返回官方来源页、建议存放目录和文件名规则，并注明「仅限个人学习使用，请自行确认有权获取，不要再分发」；不自动下载。
- **OCR MCP**：继续只管「文件 → 文字 / 坐标」，不依赖 curriculum MCP，也不认识教材目录。
- **dsh 插件只做传话和编排**：把 curriculum MCP 返回的本地状态展示给用户（当前通过 `RevTextbookSource` 接入开始卡「更多选项」与 `CycleFields` 修改周期抽屉的教材区域：`GET /kidpilot/api/curriculum/textbook-source?textbookId=...`，见 `docs/prd/prototype/stage-review/README.md` §4.1），展示 `ready` / `pdf_only` / `missing` / `invalid`、本地路径或官方来源链接；需要 OCR 时，拿 curriculum MCP 给的 PDF 路径和页码去调 OCR MCP，再把结果登记回本地缓存（此自动编排尚未实现，当前只展示状态和路径）。匹配和路径规则不放在插件里，避免两处维护。
- 两个 MCP 仍然互不依赖：curriculum MCP 只读本地文件、不调用 OCR；OCR MCP 不读教材目录；插件在中间串流程。

### curriculum MCP 的本地穿透约定

- 新增只读工具，例如 `get_textbook_source`：入参 `textbook_id`、可选 `chapter_id`、可选 `include_markdown`；返回结构化结果，包含 `local_status`（`ready` / `pdf_only` / `missing` / `invalid`）、`pdf_path`、`md_path`、`page_range`（印刷页码）、`pdf_page_range`（供 OCR `pageRanges` 使用的 PDF 物理页码）、`pdf_page_offset`、`source_url`、`target_path`、`license_note` 和下一步提示。印刷页码与 PDF 物理页的偏移记在目录书的 `pdf_page_offset`（来自平台 `ebook_mapping.front_page`，数学 7、语文 5），缓存 `index.json` 的 `page` 使用 PDF 物理页码、`printed_page` 记录印刷页码。
- 默认只返回路径和状态；显式要求正文时才返回章节对应的 Markdown 片段，并设字数上限，避免把整本书塞进模型上下文。
- 本地目录由环境变量配置，例如 `KIDPILOT_TEXTBOOK_DIR`，默认 `<DSH_HOME or ~/.dsh>/storages/kidpilot-state/curriculum`。路径只能由已登记的 `textbook_id` 和版本拼出来，拒绝 `..` 和指向目录外的符号链接，不接受模型传入任意文件路径。
- 返回的下载指引只指向官方来源页和本地目标目录，不返回绕过鉴权的直链，不提供自动下载动作。

## 教材更新怎么办

- 仓库里的来源清单只记公开元数据。定时任务每周检查官方平台的版本号和单册信息，有变化就开 Issue/PR，附差异，人工确认后再改目录。
- 新版本用新的 `textbook_id`，旧版本保留，别覆盖。孩子还在用旧教材的家庭不能被迫跟着变。
- 本机文件用 `sha256` 校验；文件换了、版本换了，旧 OCR 缓存自动失效，重新按需解析。
- 社区贡献只收元数据、目录页照片和校对结果，不收教材 PDF 和整本 OCR 全文。

## 不做的事

- 不在仓库里放自动批量下载 PDF 的脚本，不放绕过登录/鉴权的代码。
- 不把教材 PDF、整本 OCR Markdown 提交到 Git 或打进 npm 包。
- 不在没有本地教材时假装有原文，也不伪造章节和知识点的对齐。
- 不把整本教材发给 OCR 云端，只按需传页。

## 落地顺序

1. ✅ 定好本机教材库目录，加 `.gitignore` 和提交/打包防泄漏检查。
2. ✅ 在 `@kidpilot/shj54-textbook-sources/` 放来源清单和获取说明（纯元数据）。
3. ✅ 写本地校验/登记工具：核对文件、算哈希、写 `local-manifest.json`（`scripts/textbook-local.mjs`）。
4. ✅ 给 OCR MCP 加页码范围，并允许读取本机教材库。
5. ✅ curriculum MCP 增加本地穿透工具：返回本地 PDF / Markdown 位置，没有则给官方来源和存放位置。
6. ◐ 插件展示本地状态已完成；在需要时把 PDF 路径和页码交给 OCR MCP，并把 OCR 结果登记回本地缓存的自动编排待实现。
