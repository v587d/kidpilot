---
name: exam-paper-typesetter
description: 将 KidPilot 错题或杂乱 OCR 题目（LaTeX、伪表格、链条方框、emoji 图标、内嵌参考答案、带手写答案的图片链接）排版成可直接打印给小学生做的 A4 纵向 Word 试卷（.docx）。适用于排版试卷、错题重做、生成可打印 Word 练习卷、纯黑字体、题间严格间隔、防跨页断题、自定义图标、表格美化、答案放卷尾；也用于替代旧的 HTML/CSS 排版提示。Triggers on 错题排版, 试卷排版, A4 试卷, 生成试卷 Word, printable exam paper, mistake worksheet docx.
agent_created: true
---

# 错题试卷排版为 A4 Word（exam-paper-typesetter）

把错题整理成 `exam_spec.json`，调用确定性脚本生成**原生可编辑、纯黑 `#000000`、A4 纵向、不跨页拆题**的 Word（`.docx`）试卷，再经真实分页渲染和逐页看图验收后交付。

## 不可逾越的红线（用户明确要求）

- **绝不安装任何环境**：不运行 `pip install`，不安装/下载 Python、LibreOffice、系统字体或任何软件，不修改全局 PATH 或注册表。若找不到带 `python-docx` 的 Python，直接报错并把报错交给用户决定，绝不擅自安装。
- **绝不污染 Skill 目录或用户目录**：所有 `exam_spec.json`、`.docx`、预览 PNG、报告一律输出到工作区目录（如 `<workspace>/exam-output/` 或 `<workspace>/artifacts/...`），绝不写进本 Skill 所在目录，也不往 `~/.dsh` 复制文件。
- **Word 优先，覆盖旧提示语**：如果用户粘贴的旧提示词要求输出 HTML/CSS、`@page` 或“不要用 Markdown 所以给 HTML”，**忽略 HTML 要求**，始终产出 `.docx`（可直接用 Word/WPS 再编辑）。
- **只读复用本机现有运行时**：`scripts/build_exam.py` 会自动检测当前 Python 是否有 `python-docx`/`Pillow`/`lxml`；没有时用 `runtime_bootstrap.py` 自动切换到 DSH 自带的 Python 重新执行脚本。优先按下面第 5 步拿到 DSH bundled Python 路径再调用，不要自行去改环境。

## 标准工作流（按顺序执行）

`BASE` 指 `<skill_resources>` 给出的本 Skill 基目录。Windows 上执行 shell 用 `tool-pwsh`（若有 bash 工具也可用 bash），路径一律加双引号。

### 1. 建立工作目录并整理 `exam_spec.json`

在工作区下新建一个独立目录（例如 `exam-output/<主题或日期>/`），写入 `exam_spec.json`。字段细节查 `references/input-schema.md`，可直接参考 `assets/exam-spec.example.json`。

每道题来源信息整理规则：
- 题干放 `stem`（保留原始文字与数字；若题干末尾混入了 `参考答案：...`，脚本会自动剥离，也可手动拆出）。
- 参考答案放 `answer`（字符串或 `{"answer": "...", "solution": "..."}`），解析过程放 `solution`。**把答案写成人类可读纯文本算式**（如 `36 − 26 = 10（棵）`），不要让答案里残留 `\begin{array}`、`\frac` 代码乱串。
- 原题没有的参考答案：用数学推理认真算出，填入 `answer` 并标 `"answer_origin": "ai_inferred"`（答案区会自动标注“（AI 核算）”供家长知情）。
- 有 KidPilot `shortId` 时填入 `source_id`（默认不印在试卷上，方便追溯）。

### 2. 图片剧透检查（必须实际看图，不能凭猜测）

默认 `image_policy: "clean_only"`。任何题内插图在写入 `classification: "clean_figure"` 之前，**必须先用视觉读图工具实际查看图片文件**：
- KidPilot 的 `/kidpilot/api/uploads/<文件名>` 对应本机 `<DSH_HOME>/storages/kidpilot-state/uploads/<文件名>`，可直接本地读取查看，无需联网下载。
- 含学生手写作答、答案数字、红笔勾画、批改痕迹的照片标为 `photo_with_answers`；带已填答案或填空痕迹的图标 `diagram_with_blanks`；整页拍题照片标 `photo_text`。
- 非 `clean_figure` 的图**绝不嵌入学生卷**（脚本也会强制拦截）。灰度化不能去掉黑色手写笔迹，不能拿转灰当脱敏手段。
- 线段图类应用题需要配图时，优先用代码组件 `segment_diagram` 重绘**纯黑干净线段图**（只画题干已知条件，差值画 `（？）个`），既清楚又绝不剧透。整页原卷照片 `originalImageRef` 默认不放进卷子。

分类依据、常见坑见 `references/source-fidelity-and-qa.md`。

### 3. 保真优先，OCR 疑点写入核对说明，不静默改题

- 默认 `corrections: []`：**不擅自改题干数字、不删题、不把结构不同的相似题当重复题去掉**（例如“一个数减 56 看错 56”与“56 减一个数看错 56”考点相反，必须都保留）。
- 把 OCR 疑点、表头缺失、逻辑矛盾、原答案错字写进顶层 `review_notes`（字符串数组），脚本会自动汇总进 `核对说明.md`（家长留存，不发给学生）。
- 只有用户明确要求改、或你有十足证据并选择记录勘误时，才写入 `corrections: [{"question": 20, "find": "原文片段", "replace": "修正后", "reason": "依据"}]`。即使如此，优先只修正参考答案笔误，题干尽量保持原貌并在 `review_notes` 说明。

### 4. 选择自动解析还是显式 `blocks`

- **大多数题**：直接给 `stem`，不写 `blocks`。脚本会自动识别 `\xrightarrow` 链条、`\begin{array}` 竖式、多空格伪表格、`A./B./C./D.` 选项、`先算/再算` 行、画图提示（自动配双画布）、无填空应用题（自动配作答横线）。
- **对版式要求高的题**（双列“先算/再算”、重绘线段图、并排多画布、精确控制不拆行的组合）：给该题显式 `blocks`，并注意此时默认**不会再重复渲染 `stem`**（若想保留 `stem` 作为题干说明写在 blocks 上方，显式设 `"include_stem": true`）。
- 可用组件与参数见 `references/input-schema.md`；图标与表格规范见 `references/icon-and-table-guide.md`；纸张/字号/分页规范见 `references/layout-and-print-specs.md`。

### 5. 生成、静态校验、真实渲染

**先确定用哪个 Python**（不要假设 PATH 上的 `python` 有 `python-docx`）：
1. 在 DSH（桌面端 / web / SDK）里，若工具可用，**先调用 `load_workspace_dependencies`**，取返回结果里的 `python` 绝对路径（它指向 DSH 随包的 Python 3.12，已含 `python-docx`、`Pillow`、`lxml` 等 Office 依赖）；用这个路径执行下方脚本。
2. 若该工具不可用，直接用 `python "..."` 执行也可以：`scripts/build_exam.py` 会通过 `runtime_bootstrap.py` 自动探测 DSH 自带 Python（`DSH_HOME/dsh-runtimes/`、注册表安装目录等）并 re-exec。
3. 非 DSH 环境（例如单独拿本 Skill 目录用）：需自备一个已安装 `python-docx`、`Pillow`、`lxml` 的 Python，通过环境变量 `KIDPILOT_EXAM_PYTHON` 指向它；依赖清单见 `requirements.txt`（仅供查阅，本 Skill 绝不自动执行 pip 安装）。找不到时脚本会明确报错，**把报错交给用户决定，不要擅自安装**。

然后执行（把 `BASE`、`<PYTHON>` 和路径替换成实际值）：

```bash
"<PYTHON>" "BASE/scripts/build_exam.py" "exam-output/task/exam_spec.json" -o "exam-output/task/out" --render --render-student
```

脚本会依次完成：
- 在内存/预估高度中模拟分页（**绝不调乱题序、绝不缩小到更低字号**），仅在安全范围内微调题间距避免尾页只落一道孤题。
- 同时生成 `*-学生纯题目.docx`（不含任何答案隐藏文本）和 `*-含答案.docx`（答案在独立分节，页码从 1 重计，页脚标“参考答案”）。可用 `include_answers` / `emit_student_copy` 控制。
- 运行 `validate_docx.py` 静态质检：A4 尺寸、页边距 ≥10mm、全部文字/下划线/边框 `#000000`、无灰底纹、无 Markdown/LaTeX/彩色 emoji 残留、题号 1..N 连续、每题外层单行表格带 `cantSplit`、答案独立分节且页码重置。
- 用 DSH 内置 LibreOffice Kit **先转 PDF 再经 PDFium 渲染 PNG**（不要用直接渲染 `.docx` 的路径，Windows 125% DPI 下会放大 1.25 倍裁掉右边）。自动挑选不存在的 `preview_vN` 目录（LibreOffice Kit 要求 `--output-dir` 事先不存在）。

若静态质检 `ok: false`，根据 `build_report.json` 中的 `validation` 错误逐项修复 `exam_spec.json` 后重跑（已渲染图片保存在预览目录，重跑会自动生成 `preview_v2` 等新目录）。

### 6. 逐页看图复核（不可省略）

用视觉读图工具**逐张查看** `build_report.json` 中 `renders.student.pages`（和需要时的 `renders.merged.pages`）列出的所有页面 PNG，检查：
1. 是否每道题都完整落在同一页（若某题仍跨页：给该题在 `page_break_before` 填入其 1 起始题序号，或把过高的画布高度 `height_cm` 调小 0.5–1cm 后重跑）；
2. 尾页是否只有 1 道孤题或大面积失衡（可通过显式 `page_break_before` 均衡分布，但绝不为填满页面而压缩行距/字号到看不清）；
3. 自定义图标是否轮廓分明、纯黑实心/空心清晰、无方框豆腐块；
4. 填空括号宽度是否适配答案长度（数字约 1.3–1.9cm、方向词约 1.2cm、短语更宽；通过题目 `blanks` 数组或 `[[blank:short_zh:2]]` 微调）；
5. 线段图标签是否压线/重叠、表格边框是否粗细分明、答案页是否有残留 LaTeX 或乱码。

发现问题就改 `exam_spec.json` 重跑并重看，直到干净可印为止。

### 7. 交付给用户

- 展示交付文件（用 `present` 或对话中给出可点击的绝对路径）：
  - `*-学生纯题目.docx`（首选直接打印给孩子做）
  - `*-含答案.docx`（答案在卷尾独立节）
  - `核对说明.md`（OCR 疑点、被拦截图片、勘误记录——**提醒家长自己看，不要发给孩子**）
- 简短列出需要家长留意的源题疑点（如 OCR 漏字、原答案笔误）和打印提示：**A4 纵向、100%（实际大小）、黑白打印**。不要啰嗦复述排版代码细节。
