# `exam_spec.json` 输入规范与组件参考

## 1. 顶层字段

| 字段 | 类型 / 默认值 | 说明 |
| --- | --- | --- |
| `title` | string，默认 `"错题重做练习卷"` | 卷首标题（居中加粗） |
| `subtitle` | string / null | 副标题，如 `"二年级上 · 数学（共 24 题）"` |
| `basename` | string，默认 `"错题重做练习卷"` | 输出文件名前缀 |
| `profile` | `"primary_lower"`（默认）/ `"primary_upper"` / `"secondary"` | 小学低年级（12pt 正文）/ 高年级（11pt）/ 中学（10.5pt 宋体） |
| `compact` | bool，默认 `false` | 紧凑模式（边距 12mm、略紧行距），一般不用开 |
| `binding_margin` | bool，默认 `false` | 左侧装订线模式（左 22mm、右 14mm） |
| `cjk_font` / `latin_font` | string / null | 默认中文 `Microsoft YaHei`、英文数字 `Arial`（中学宋体+Times） |
| `icon_mode` | `"unicode"`（默认）或 `"png"` | unicode 用几何符号字形；png 用内存绘制的高清纯黑几何图形图片 |
| `icons` | object | `{"map": {"⬛":"■"}, "png": {}, "conflict_policy": "distinct"}` |
| `image_policy` | `"clean_only"`（默认）/ `"all"` / `"none"` | 只嵌 `classification == "clean_figure"` 的图；`none` 完全不嵌外部图 |
| `include_answers` | bool，默认 `true` | 是否生成带参考答案合并版 |
| `emit_student_copy` | bool，默认 `true` | 是否单独输出学生纯题目版（推荐保持 `true`） |
| `answers_columns` | `"auto"` / `1` / `2` / `3` | 答案栏数，`auto` 在短答案较多时自动双栏 |
| `include_solutions` | bool，默认 `true` | 是否在答案区显示 `solution` 解析 |
| `show_source_id` | bool，默认 `false` | 是否在题干后印出纯黑小字 `（来源 shortId）` |
| `show_student_bar` | bool，默认 `true` | 是否显示姓名/班级/日期/用时/得分栏 |
| `student_fields` | string[] | 自定义卷头信息栏标签 |
| `page_break_before` | number[]，默认 `[]` | 需要强制另起一页的题目序号（1 起始） |
| `section_headings` | object | `{"1": "一、基础练习", "13": "二、应用题"}`，键为 1 起始题序号 |
| `layout` | object | 覆盖配置项：`{"q_gap_pt": 11, "line_spacing": 1.4, "margin_top_mm": 14}`（键名限 `create_exam_doc` 的 cfg 键） |
| `preview_dpi` | int，默认 `120` | 预览 PNG 分辨率 |
| `corrections` | array，默认 `[]` | 显式勘误：`{"question": 20, "find": "...", "replace": "...", "reason": "..."}`（也支持按 `source_id` 匹配） |
| `review_notes` | string[] | 人工/AI 核对结论，原样写入 `核对说明.md` |
| `questions` | array（必填） | 题目数组，顺序即试卷顺序 |

## 2. `questions[]` 字段

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `number` | int（可选） | 一般省略，按顺序自动编号 `1..N` |
| `source_id` | string | KidPilot `shortId`，便于追溯 |
| `stem` | string | 原始题干；末尾若有 `参考答案：...` 会自动剥离；`![alt](url)` 图片会被自动提取不印 Markdown |
| `include_stem` | bool | 无显式 `blocks` 时默认 `false`（因 blocks 已含题干文本）；有显式 `blocks` 时默认 `true`（把 `stem` 作为 blocks 上方说明段） |
| `blocks` | array | 显式组件数组；不写则由脚本自动解析 `stem` |
| `blanks` | array | 按顺序指定 `（ ）` / `( )` 填空的类型或尺寸，如 `["digit", {"type":"short_zh","len":2}, {"width_cm":3.0,"style":"line"}]` |
| `answer` | string 或 `{"answer":"...", "solution":"..."}` | 参考答案（建议写成可读 Unicode 算式） |
| `solution` | string | 解析（在答案区以“解析：”输出） |
| `answer_origin` | `"ai_inferred"` 等 | 若为 AI 补算的参考答案，设 `"ai_inferred"`，答案末尾自动标注“（AI 核算）” |
| `images` | array | `[{"src": "/kidpilot/api/uploads/xxx.jpg 或本地路径", "classification": "photo_with_answers", "note": "含手写答案18"}]` |
| `image_classifications` | object | 便捷写法：`{"img_xxx.jpg": "clean_figure"}`，按文件名给 `stem` 里的图片打分类 |

### 填空类型（`blanks` 元素或内联 `[[blank:类型]]` / `[[blank:类型:字数]]`）

- `digit`（约 1.2cm，1 位数字/比较符号）、`sign`（符号）、`choice`（选项字母）、`direction`（东南西北等 1 字方向词）、`number`（约 1.6–1.9cm，多位数）
- `name_zh`（姓名）、`short_zh`（短词，可配 `len` 字数）、`phrase_zh`（短语）、`word_en` / `phrase_en` / `sentence_en`（英文填空）
- `equation`（较长算式空，配 `style: "line"` 下划线）；`box_1`（单格方框）、`box_2`（双方框）
- 显式 dict：`{"type": "short_zh", "len": 2, "style": "paren"}`（`paren` 括号内空 / `line` 下划线 / `box` 方框），或直接 `{"width_cm": 2.5, "style": "line"}`。
- 显式方框语法：在文本中写 `\boxed{ }` 或 `[[blank:box_1]]`；下划线写 `___`；比较符号/算式里的 `（ ）` 自动换成对应宽度填空。

## 3. `blocks` 组件清单

所有组件都在同一道“题容器”（带 `cantSplit` 的 1×1 表格单元格）内渲染，因此整道题不会被分页拆开。

1. **普通段落** `paragraph`
   ```json
   {"type": "paragraph", "text": "（1）菜市场里有西红柿 25 筐，（    ）。", "bold": false, "space_after_pt": 3}
   ```
   支持内嵌 `$...$`、`\frac{1}{2}`（简单分数生成 Word 原生可编辑 OMML 上下分数）、`\boxed{}`、`[[blank:...]]`、图标 emoji。

2. **数据表格** `data_table`
   ```json
   {"type": "data_table", "headers": ["", "周一借出", "周二借出"], "rows": [["《水浒传》", "26本", "？"], ["《木偶奇遇记》", "18本", "47本"]], "align": "center", "col_widths_cm": [6.0, 5.6, 5.6], "allow_blanks": false}
   ```
   - 顶/底线 1.5pt、表头底线 1pt、内线 0.5pt，全纯黑；表头加粗重复、每行 `cantSplit`、无底纹灰底。
   - `allow_blanks: false`（默认）时单元格内 `？` 保持问号（表格待求值标记），不会被误换成括号填空；需表格内填空时设 `true` 并用 `[[blank:...]]`。

3. **选项网格** `options`
   ```json
   {"type": "options", "items": ["A. 再买多少个菠萝...", "B. 桃子比菠萝多多少个？", "C. 一共有多少个？", "D. 梨比桃子多多少？"]}
   ```
   - 短选项自动 4 列或 2 列（默认最多 4 个且很短时一排），长选项自动 2 列或 1 列；也可显式 `cols: 2`。

4. **链条计算（单条/多条）** `chain_calc` / `chain_group`
   ```json
   {"type": "chain_group", "chains": [
     {"label": "(1)", "start": "84", "steps": [["-25", "□"], ["-18", "□"], ["-16", "□"]]},
     {"label": "(2)", "start": "79", "steps": [["+16", "□"], ["-27", "□"], ["-39", "□"]]}
   ]}
   ```
   - 运算符在上方居中，下方是代码绘制的连续实心黑箭头（不会断线），目标框为带四边框的方格；`steps` 里填 `"□"` 表示待填方格，填具体数则印出。

5. **平行多列** `aligned_columns`
   ```json
   {"type": "aligned_columns", "columns": [["46 − 9 = （  ）", "先算：", "再算："], ["36 − 8 = （  ）", "先算：", "再算："]], "row_heights_cm": [0.95, 1.15, 1.15]}
   ```
   - 左列第一行、右列第一行严格横向对齐，适合“两道题并列各写先算再算”。配 `row_heights_cm` 给孩子留出书写高度。

6. **竖式方框组** `vertical_group`
   ```json
   {"type": "vertical_group", "items": [[["□", "2"], "−26", ["3", "□"]], [["5", "□"], "−□7", ["", "6"]]]}
   ```
   - 每个 item 为 `[被减数各位数组, 减数（首字符可为 + − 运算符号）, 结果各位数组]`；`"□"` 画成方框，字符串首字符 `−` 或 `+` 自动作为左侧运算符并延长横线。每排最多放 3 组（超过自动分排）。

7. **步骤横线** `step_lines`
   ```json
   {"type": "step_lines", "steps": ["先算", "再算", "最后算"]}
   ```
   - 左标签右底边实线的书写行，行高 1.08cm，适合写分步算式。

8. **作图框 / 并排画布 / 横线 / 英语格 / 作文格**
   - `{"type": "drawing_box", "height_cm": 4.5, "label": "画图区", "dashed": true}`
   - `{"type": "drawing_panels", "panels": [{"label": "问题（1）示意图", "height_cm": 4.2}, {"label": "问题（2）示意图", "height_cm": 4.2}]}`（1–3 个并排虚线画布）
   - `{"type": "writing_lines", "num_lines": 2, "line_height_cm": 0.95, "prompt": "列式解答："}`
   - `{"type": "english_lines", "num_groups": 2}`（四线三格）、`{"type": "composition_grid", "cols": 20, "rows": 15}`（方格稿纸）

9. **干净线段图（代码绘制，零手写剧透）** `segment_diagram`
   ```json
   {"type": "segment_diagram", "spec": {
     "rows": [
       {"label": "筐里：", "ratio": 0.47, "below_label": "16 个"},
       {"label": "盒子里：", "ratio": 1.0, "above_label": "34 个"}
     ],
     "diff_label": "（？）个",
     "max_width_cm": 11.0,
     "max_height_cm": 4.6
   }}
   ```
   - `ratio` 控制两条线段长度比例（如 `16/34 ≈ 0.47`）；`label` 在线段左侧，`above_label` 在线段上方，`below_label` 在线段下方；第二条线段比第一条多出的部分自动画上横括号和 `diff_label`；`dashed_connector`（默认 `true`）画两条线段末端的虚线对齐线。

10. **外部插图** `image`
    ```json
    {"type": "image", "src": "本地路径或/kidpilot/api/uploads/...", "classification": "clean_figure", "max_width_cm": 8.5, "max_height_cm": 5.8, "caption": ""}
    ```
    - 必须 `classification: "clean_figure"` 且 `image_policy` 允许才会嵌入；同时受最大宽、最大高约束等比缩放，避免竖图过高撑爆页面；默认转灰度省墨。
