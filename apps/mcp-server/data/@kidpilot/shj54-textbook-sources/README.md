# 上海五四学制教材来源清单（二上、二下）

本目录只放**元数据**：教材是哪本、官方在哪看、页数多少、本地应该放在哪里。这里不放教材 PDF，也不放整本 OCR 出来的 Markdown。

## 怎么用

1. 在本目录的 `sources.json` 里找到需要的教材，打开 `official_url`，自行从官方平台获取 PDF。
2. 把文件放到本机教材库（默认 `<DSH_HOME or ~/.dsh>/storages/kidpilot-state/curriculum/`，可用 `KIDPILOT_TEXTBOOK_DIR` 覆盖）下的对应路径，例如：

   ```text
   <本地教材库>/books/official-shj54-math-g2-vol1/source.pdf
   ```

3. 运行本地登记工具，核对文件并写入 `local-manifest.json`：

   ```sh
   node scripts/textbook-local.mjs register --textbook official-shj54-math-g2-vol1 --pdf /path/to/math.pdf
   ```

4. 之后在 curriculum MCP 里调用 `get_textbook_source`，它会返回本地状态、PDF / Markdown 路径、印刷页码范围（`page_range`）和供 OCR 使用的 PDF 物理页码范围（`pdf_page_range`）；本地没有时只给官方来源和存放位置。`pdf_page_range` 由目录的 `pdf_page_offset` 换算（PDF 页 = 印刷页 + 偏移）。

## 注意

- 教材正文版权归各出版社所有。请自行确认有权获取，**仅限个人学习使用，不要再分发**。
- 小学二年级英语（2025 新沪教版《英语（上海版）》）暂无公开匿名 PDF：国家平台不收录二年级英语（从三年级起）；上海空中课堂只提供视频课、学习任务单与课件（无教材 PDF）；空中课堂「电子版教材下载途径」里的上海微校下载页（`smilewlog01.shec.edu.cn/download/`）只有第二学期的**旧版**（牛津上海版 / 新世纪版 试用本）整包 ZIP，与二上《英语（上海版）》不是同一套教材；上海数字教材（`2020sh.etextbook.cn`）只提供阅读器客户端，需账号登录。二上英语目录按上海空中课堂，二下英语目录与来源暂未收录。
- 仓库和 npm 包里不会包含教材 PDF，也不会包含绕过登录或鉴权的下载步骤。
- 本地教材库默认在仓库外，不要放进 `apps/mcp-server/data/`；`scripts/mcp-packages.mjs` 会把整个 `data/` 复制进 npm 发布包。
- 本地 OCR 缓存按 `cache/<textbook_id>/<sha256>/` 存放，换文件或换版本后自动失效。
