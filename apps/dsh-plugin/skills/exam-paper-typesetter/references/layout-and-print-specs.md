# 版式、打印与防跨页技术规范

## 1. 纸张与页边距（严格 A4 纵向）

- 页面：`w:pgSz w:w="11906" w:h="16838"`（210mm × 297mm，纵向，`orient` 非 landscape）。
- 默认边距（`primary_lower` / `primary_upper`）：上下 `14mm`、左右 `15mm`，正文净宽 `18cm`；页眉/页脚距边界 `7mm`。
- `compact`：上下 `12mm`；`binding_margin`：左 `22mm`、右 `14mm`。
- `validate_docx.py` 会强制校验所有 `sectPr` 的 `pgSz` 和四边边距 ≥ `10mm`（567 twips）。用户要求自定义页边距时不得小于 10mm（打印机和装订安全线）。

## 2. 字号、字体与行距配置

| Profile | 适用 | 正文 | 标题 | 默认行距 | 默认题间距 | 默认填空倍率 |
| --- | --- | --- | --- | --- | --- | --- |
| `primary_lower` | 一二年级（默认） | 12pt | 18pt | 1.42 | 11pt | 1.25 |
| `primary_upper` | 三四五六年级 | 11pt | 17pt | 1.35 | 10pt | 1.15 |
| `secondary` | 初中 | 10.5pt | 16pt | 1.28 | 8pt | 1.0 |

- 中文/西文字体分别写入 `w:rFonts` 的 `w:eastAsia` 与 `w:ascii`/`w:hAnsi`/`w:cs`，默认中文微软雅黑、西文 Arial（`secondary` 用宋体 + Times New Roman），保证小学生字迹友好且数字对齐清晰。
- 绝不为“省纸多塞几题”把小学低年级正文压到 10.5pt 以下或把作答行高压缩到无法写字。宁可留白或让页面多一页。

## 3. 纯黑 `#000000` 三重保障

1. 每个 run 创建时显式 `run.font.color.rgb = RGBColor(0,0,0)`，并移除 `themeColor/themeTint/themeShade`。
2. 保存 `.docx` 后用 `enforce_pure_black_docx()` 遍历 zip 内所有 `word/*.xml`：
   - 所有 `w:color` 改为 `000000`，下划线 `w:u` 颜色改 `000000`；
   - 所有表格/单元格/段落/run 边框（非 none/nil）颜色改 `000000`；
   - 所有 `w:shd` 底纹强制白底 `FFFFFF`（不浪费墨也不显灰）；移除所有 `w:highlight`；
   - 按 ECMA-376 官方顺序对 `tblPr/trPr/tcPr/pPr/rPr/sectPr/tblBorders` 子元素做稳定排序，避免 Word 桌面版打开时提示“文件损坏需要修复”；
   - 在 `settings.xml` 加入 `<w:updateFields w:val="true"/>` 让页码域自动刷新。
3. `validate_docx.py` 在生成后再扫一遍全部 XML，确认没有非纯黑颜色、灰底或高亮残留。

## 4. 题目绝不跨页拆开的实现原理

Word 的 `break-inside: avoid` 没有直接 OOXML 属性，本题库用**双层保险**：

1. **单行无边框容器表格 + `cantSplit`**：每道题（题干段落 + 表格/链条/竖式/图片/作答线）整体放进一个 1×1 的无边框表格单元格内，该唯一表格行带 `<w:cantSplit/>`，Word/LibreOffice 不会在一行中间分页。
2. **段内 `keepNext`/`keepLines` 串联**：`finalize_question_cell()` 给题目内段落加 `keepLines`，并把内容段落与紧随其后的嵌套表格用 `keepNext` 链到一起，避免尾部表格/图片单独掉到下一页。
3. **相邻题目不粘连**：两张相邻表格之间插入一个精确行高（`w:lineRule="exact"`）的间隔段落（`q_gap_pt`），既保证题间严格留白，又防止 Word 把相邻两张表自动合并成一张表。

注意：容器内嵌套表格后面必须保留一个 `<w:p>`（Word OOXML 合法性要求），代码会自动补一个 2pt 的极小行距空段。

## 5. 预分页模拟与 `page_break_before`

- 构建前按块类型估算每道题物理高度（cm），模拟贪心装页（首页扣除卷头信息栏高度），只在 `q_gap_pt` 的 `0.68x ~ 1.1x` 候选范围内选 `(尾页孤题惩罚, 页数, 与基准差距)` 最优值。
- 模拟器只微调题间距，**绝不改变题目顺序、绝不抽换题目、绝不缩字号**。
- 估算与真实 Word/LibreOffice 排版可能有 10–20% 偏差，因此最终判定一律以渲染出的 PNG 为准：
  - 若某道题跨页或版面不匀：把该题序号（1 起始）加入顶层 `page_break_before`，或在 `section_headings` 指定大题标题（大题标题自带 `keep_with_next`，会跟下一道题走）。
  - 不要把所有题都强制一题一页（24 题会变成 24 页）；优先利用留白均衡分布。

## 6. 为什么预览必须用 `convert`（PDF）再 `render`（PDFium）

实测在 Windows 显示缩放为 125% 的环境下，直接用 LibreOffice Kit 的 `render --input xxx.docx`（`rasterEngine: "libreoffice"` 原生绘制路径）会把版面按 **1.25 倍**放大绘制到 A4 画布上，导致文字冲出右页边、右半部分被裁切，并在表格周围画出非打印的浅灰表格边界线。

`render_preview.py` 固定采用两步法：
1. `libreoffice-kit convert --input xxx.docx --output <临时文件>.pdf`：LibreOffice Writer 排版导出 PDF（`MediaBox = 595.3 × 841.89 pt`，坐标完全精确，表格样式与打印一致）。
2. `libreoffice-kit render --input <临时文件>.pdf --output-dir <全新目录> --pages all --dpi 120`：PDFium 按 PDF 坐标光栅化出 `page-0001.png`…，无字体缺失时 `missingFonts` 为空。

注意事项：
- LibreOffice Kit 的 `--output-dir` 必须事先**不存在**，否则抛 `EEXIST`；脚本每次自动递增 `preview_v1`、`preview_v2`…。
- 临时 PDF 在渲染结束后自动删除；不要预先 `mkdir` 目标目录。
- 只查找 DSH 安装目录下的 `@deepseek-ai/libreoffice-kit/lib/cli.js`（通过 Uninstall 注册表定位 DSH 安装位置），**不搜索系统 LibreOffice、不下载引擎、不调用 Word COM**（COM 自动化在沙箱安全策略下会被直接拦截）。

## 7. 打印给家长的固定说明

- 纸张：A4、纵向；缩放选 **100% / 实际大小**（不要“适应页面”以外的多页缩放或小册子拼版）。
- 学生练习只打印前面的题目页（或直接打 `*-学生纯题目.docx`）；合并版的答案在独立 Word 分节中，页码独立从 1 计，页脚印有“参考答案”。
