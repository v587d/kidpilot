# Shanghai 5·4 + 人教语文 data

> **适用范围：** 本项目中的教材、课标数据仅包含**上海五四学制**（小学 1–5 年级，初中 6–9 年级），不包含其他省市教材或课标版本。如需其他省市数据，请提 [issue](https://github.com/v587d/kidpilot/issues)。

从 [xiaoyang111222/cn-math-taxonomy](https://github.com/xiaoyang111222/cn-math-taxonomy)（数据版本 v2026.12.11）**筛选出的有用部分**，放在 `@xiaoyang111222/cn-math-taxonomy/`：上海 5·4 教材映射，以及它依附的国家/人教知识图谱。

数据按作者分目录：`apps/mcp-server/data/@<作者>/<项目>/`。每个目录包含一个 `manifest.json`，记录数据集身份、来源、版本、许可和文件入口。每个目录只放从该项目筛选出的内容（含原项目 LICENSE），**不同作者的数据之间不合并**。`apps/mcp-server/data/catalog.json` 是 MCP 的数据集发现入口。

**License: CC BY-NC 4.0** — free for personal study, teaching, research with attribution; commercial use requires separate authorization from the upstream author. Keep this notice if redistributing.

## Contents

以下路径相对 `data/@xiaoyang111222/cn-math-taxonomy/`。

| Path | What it is |
| --- | --- |
| `mappings/hujiao-math.json` | 沪教版小学数学 (5·4), 195 entries, grades 1–5 |
| `mappings/hujiao-math-junior.json` | 沪教版初中数学 (5·4), 239 entries, grades 6–9 |
| `mappings/hujiao-english.json` | 沪教版小学英语 (5·4), 46 entries, grades 3–4 |
| `mappings/hujiao-english-junior.json` | 牛津上海版初中英语 (5·4), 113 entries, grades 6–9 |
| `mappings/hujiao-biology-junior.json` | 沪教版初中生物学 (5·4), 54 entries, grades 7–8 |
| `topics.json` | 1,893 knowledge points: math 612, English 532, biology 66, Chinese 683 |
| `dependencies.json` | 2,809 dependency links between those points |
| `questions/{math,english,biology,chinese}.json` | 2,595 / 2,128 / 264 / 2,732 questions for those points |
| `cn-curriculum-standards.json` | National 课标 (MOE 2022/2025) basis: math, English, biology, Chinese + `source` |
| `id-aliases.json`, `questions/index.json` | Small upstream support files |
| `docs/` | Upstream mapping/standards notes, including the 沪教版 rollout plan |
| `LICENSE` | 原项目 CC BY-NC 4.0 许可全文 |

Mappings give approximate textbook placement for a shared national knowledge graph; they are **draft** and do not replace a Shanghai-specific knowledge-point set. All 647 mapping entries resolve to a topic in `topics.json`.

## 第三方数据集（`apps/mcp-server/data/@<作者>/`）

`apps/mcp-server/data/@author/project/` 按作者分目录存放**从开源项目筛选出的有用部分**，不是整仓库快照；不同作者的数据之间不合并。

### `@xiaoyang111222/cn-math-taxonomy`

来源：https://github.com/xiaoyang111222/cn-math-taxonomy ，CC BY-NC 4.0。只保留了上海 5·4 相关的 5 份教材映射、按这些映射涉及的学科/年级过滤后的知识点、依赖关系、题库与课标，外加 3 份上游说明文档和 LICENSE，约 9 MB。全量 `questions.json`（15 MB）、其它学科/其它教材版本的映射均未复制。

`manifest.json` 记录本数据集的文件入口和统计信息。

### `@momoheal/studyhard`

来源：https://github.com/momoheal/studyhard ，CC BY-NC 4.0，目前保存的是该项目的完整数据集（约 3.3 MB）。

`manifest.json` 记录本数据集的文件入口、质量状态和 ID 说明。

补的缺口：

- 沪教版英语**一年级起点**：一年级上/下、二年级上/下共 4 册 40 个 Unit + 4 套册末卷，ID `cne_190`–`cne_233`（44 个知识点、400 道题、70 条依赖关系）。二年级上 10 个 Unit：My morning、My room、On the way、Playing sports、In the sky、In the sea、Seasons、Yummy fruit、The five senses、This is me。
- 沪教版数学 1–12 年级：含初中 8 册 28 章（含八下、九下）和 2024 审定版一年级数学。

注意：

- 作者声明是 **AI 生成初稿，未经一线教师审核**；单元名按公开目录整理，未逐页核对课本。
- ID 体系不同：它是 Unit 级 `cne_001`–`cne_233`，本项目是知识点级 `cne_p*` / `cne_j*`；一二年级课标挂接为 `inferred`。**不要按 ID 混用**。
- `apps/mcp-server/data/@momoheal/studyhard/docs/english-chapters.md` 是完整单元清单，适合先人工核对。

## Chinese (语文)

The upstream Chinese points are 统编版语文 (published by 人民教育出版社), grades 1–9: `cnc_p` for primary, `cnc_j` for junior. There is **no separate Shanghai 5·4 mapping file** for Chinese, but all 683 points carry 人教/统编 textbook placement in `topics.json` → `chapter` (e.g. `一年级上册 第1单元 识字·天地人`), so they are usable as 人教 data directly. The points keep 六三制 ordering: grade 6 is marked primary, while Shanghai's 5·4 system treats 六年级 as the first junior year. No reordering layer exists here.

## Known gaps

- **English grades 1–2: absent.** The repo's English graph starts at grade 3 (`cne_p` grades 3–6), following the national 2022 课标 three-year-start. Upstream's 沪教版英语 file says Shanghai Education Press lists 一上至五下 book names, but the platform has unit tables of contents only for 三上、四上、五上; no grade 1–2 unit list means no topics and no questions. Shanghai's actual grade 1–2 English content must come from another source.
- **Primary math:** new-edition tables of contents exist for 一上、一下、二上、二下、三上、四上、五上. 三下、四下、五下 have 24 `provisional` entries based on the older 二期课改 edition.
- **Junior math:** only 六上、六下、七上、七下、八上、九上 are on the platform; 八下 and 九下 are absent, so content first taught there has no placement.
- **Primary English:** only grades 3–4 actually mapped; no 三下/四下/五下.
- **Junior English:** 六上–九上 (7 volumes); 九下 is not on the platform.
- **Junior biology:** 七上–八下 (4 volumes), complete.
- **No Shanghai 5·4 source data** for chemistry (upstream states none exists), physics (only 沪科技版, a different publisher), 道法, 历史, 地理, or high school. High-school 沪教 mappings exist upstream but are excluded here.
- **Standards are national, not 上海市本地** — no 上海市课程标准 or 上海中考要求. Questions are generic, not Shanghai local exam items.

## Refresh

Fetch only the files listed above from `https://raw.githubusercontent.com/xiaoyang111222/cn-math-taxonomy/main/`, then re-filter `topics.json` / `dependencies.json` / `questions/*.json` to IDs matching `cnm_p*`, `cnm_<digit>*`, `cne_p*`, `cne_j*`, `cnb_j*`, `cnc_p*`, `cnc_j*` so both endpoints of every edge remain. Re-check that every mapping entry ID resolves.

## 覆盖矩阵（中文）

口径：上海五四学制（小学 1–5 年级，六年级为初中预备年级，初中 6–9 年级）。统计基于 `apps/mcp-server/data/@xiaoyang111222/cn-math-taxonomy/` 的实际文件。

图例：✅ 完整 / ⚠️ 部分、占位或错位 / ❌ 缺失 / n/a 该学段不涉及。

### 学科 × 数据层

| 学科 | 沪教5·4映射文件 | 课标 | 知识点 | 依赖关系 | 题目 |
| --- | --- | --- | --- | --- | --- |
| 数学 | ⚠️ 小学7册新版+3册旧版占位；初中6/8册 | ✅ 1,158条 | ✅ 612 | ✅ 1,092 | ✅ 2,595 |
| 语文 | ❌ 无五四制映射（人教统编知识点有） | ✅ 1–9年级 | ✅ 683（六年级错位⚠️） | ✅ 899 | ✅ 2,732 |
| 英语 | ⚠️ 小学仅3–4年级；初中7/8册 | ✅ 3–9年级 | ✅ 532（无1–2年级） | ✅ 729 | ✅ 2,128 |
| 生物 | ⚠️ 初中4/4册，九年级无 | ✅ 7–9学段 | ✅ 66 | ✅ 89 | ✅ 264 |
| 物理 | ❌ 上游仅沪科技版（另一出版社） | ❌ 未收录 | ❌ | ❌ | ❌ |
| 化学 | ❌ 上游明确无沪教五四制版 | ❌ 未收录 | ❌ | ❌ | ❌ |
| 道法/历史/地理 | ❌ | ❌ 未收录 | ❌ | ❌ | ❌ |

注意：语文的 ❌ 只表示**没有独立的沪教 5·4 映射文件**。人教/统编版的册次和章节直接写在 `topics.json` 的 `chapter` 字段里，683 条语文知识点**全部都有**（例：`一年级上册 第1单元 识字·天地人`、`七年级上册 第1单元 四季美景`），所以按人教版用是完整的。唯一问题是六年级按六三制归为小学，与上海 5·4 的预备年级错位。

### 年级 × 学科（沪教5·4映射条目数 · 题目数）

| 年级 | 数学 | 语文 | 英语 | 生物 |
| --- | --- | --- | --- | --- |
| 小一 | ✅ 49 · 224 | ❌ · 316 | ❌ · **0** | n/a |
| 小二 | ✅ 42 · 188 | ❌ · 316 | ❌ · **0** | n/a |
| 小三 | ⚠️ 29（仅三上，三下旧版）· 204 | ❌ · 328 | ⚠️ 21（仅三上）· 284 | n/a |
| 小四 | ⚠️ 41（仅四上，四下旧版）· 168 | ❌ · 332 | ⚠️ 25（仅四上）· 296 | n/a |
| 小五 | ⚠️ 34（仅五上，五下旧版）· 212 | ❌ · 336 | ❌ 无映射 · 288 | n/a |
| 六 | ✅ 99（六上/六下）· 192 | ❌ · 348（标成小学⚠️） | ✅ 53 · 232 | n/a |
| 七 | ✅ 78（七上/七下）· 524 | ❌ · 236 | ✅ 23 · 432 | ✅ 30 · 160 |
| 八 | ⚠️ 38（仅八上，缺八下）· 520 | ❌ · 268 | ✅ 27 · 352 | ✅ 24 · 104 |
| 九 | ⚠️ 24（仅九上，缺九下）· 363 | ❌ · 252 | ⚠️ 10（仅九上，缺九下）· 244 | n/a |

题目数非 0 表示该年级有知识点和题目。教材列里的 ❌ 只表示没有独立的沪教 5·4 映射文件；语文的统编版章节在 `topics.json` 里是齐全的。

### 教材册次明细

| 学科 | 已有册次 | 缺失/占位 |
| --- | --- | --- |
| 数学小学 | 一上、一下、二上、二下、三上、四上、五上（新版） | 三下、四下、五下：24 条 `provisional` 旧版（二期课改）占位 |
| 数学初中 | 六上、六下、七上、七下、八上、九上 | 八下、九下：平台各版本均无 |
| 英语小学 | 三上、四上、五上有目录；映射只落 3–4 年级 | 一上–二下、三下、四下、五下 |
| 英语初中 | 六上–九上（7册） | 九下：平台无 |
| 生物初中 | 七上、七下、八上、八下 | 无（齐全） |
| 语文 | 无五四制映射 | 全部；且六年级按六三制归为小学 |

### 缺失汇总

1. **上海本地课标/中考要求**：这里全部是国家教育部课标，不是上海市课程标准。
2. **英语 1–2 年级**：无知识点、无题目、无映射、也无对应国家课标层级。上海从一年级开英语，但源数据从三年级起；候选补充见 `apps/mcp-server/data/@momoheal/studyhard`（未合并）。
3. **语文五四制映射**：没有独立的沪教 5·4 映射文件，但人教/统编版章节信息在 `topics.json` 里 683 条全有；只是六年级按六三制标成小学。
4. **物理、化学、道法、历史、地理**：本目录完全没有。
5. **八下/九下（数学）、九下（英语）**：平台无教材，无落点。
6. **本地考题**：题库是全国通用题，没有上海中考题。
7. **许可**：上游 CC BY-NC 4.0，商用需单独授权。

### 依赖关系（dependencies.json）

就是一张"学 B 前要先学 A"的表：一条记录形如 `prerequisiteId → topicId`。例如 `cnm_p001 → cnm_p002`，表示学「5 以内数的大小」前要先掌握「1 到 5 各数的认识」。

它只描述知识点之间的依赖，和教材册次无关；答错时沿着它往回找卡住的点。本目录共 2,809 条：数学 1,092、语文 899、英语 729、生物 89。
