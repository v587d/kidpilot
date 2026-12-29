# Shanghai 5·4 + PEP Chinese data

> **Scope:** Textbooks and curriculum standards in this project cover **only
> Shanghai's 5·4 system** (primary grades 1–5, junior grades 6–9); textbook or
> curriculum versions from other provinces and municipalities are not included.
> Please open an [issue](https://github.com/v587d/kidpilot/issues) if you need
> data for other regions.

A curated subset from
[xiaoyang111222/cn-math-taxonomy](https://github.com/xiaoyang111222/cn-math-taxonomy)
(dataset version v2026.12.11), stored under `@xiaoyang111222/cn-math-taxonomy/`:
Shanghai 5·4 textbook mappings plus the national/PEP knowledge graph they
reference.

Datasets are organized by author: `apps/mcp-server/data/@<author>/<project>/`.
Each directory contains a `manifest.json` recording dataset identity, source,
version, license, and file entry points. Each directory contains only content
curated from that project (including its original `LICENSE`); **datasets from
different authors are never merged**. `apps/mcp-server/data/catalog.json` is the
MCP dataset discovery entry point.

**License (third-party datasets): CC BY-NC 4.0** — free for personal study,
teaching, and research with attribution; commercial use requires separate
authorization from the upstream author. Keep this notice when redistributing.
KidPilot-curated catalog and alignment datasets under `@kidpilot/` are MIT;
each dataset manifest records its own license and source.

## Contents

Paths below are relative to `apps/mcp-server/data/@xiaoyang111222/cn-math-taxonomy/`.

| Path | What it is |
| --- | --- |
| `mappings/hujiao-math.json` | Shanghai Education Press (Hujiao) primary math (5·4), 195 entries, grades 1–5 |
| `mappings/hujiao-math-junior.json` | Hujiao junior math (5·4), 239 entries, grades 6–9 |
| `mappings/hujiao-english.json` | Hujiao primary English (5·4), 46 entries, grades 3–4 |
| `mappings/hujiao-english-junior.json` | Oxford Shanghai junior English (5·4), 113 entries, grades 6–9 |
| `mappings/hujiao-biology-junior.json` | Hujiao junior biology (5·4), 54 entries, grades 7–8 |
| `topics.json` | 1,893 knowledge points: math 612, English 532, biology 66, Chinese 683 |
| `dependencies.json` | 2,809 dependency links between those points |
| `questions/{math,english,biology,chinese}.json` | 2,595 / 2,128 / 264 / 2,732 questions for those points |
| `cn-curriculum-standards.json` | National curriculum standards (MOE 2022/2025) basis: math, English, biology, Chinese + `source` |
| `id-aliases.json`, `questions/index.json` | Small upstream support files |
| `docs/` | Upstream mapping/standards notes, including the Hujiao rollout plan |
| `LICENSE` | Upstream CC BY-NC 4.0 license text |

Mappings give approximate textbook placement for a shared national knowledge
graph; they are **draft** and do not replace a Shanghai-specific knowledge-point
set. All 647 mapping entries resolve to a topic in `topics.json`.

## Third-party datasets (`apps/mcp-server/data/@<author>/`)

`apps/mcp-server/data/@author/project/` stores curated subsets of open-source
projects by author, not full repository snapshots; datasets from different
authors are not merged.

### `@xiaoyang111222/cn-math-taxonomy`

Source: <https://github.com/xiaoyang111222/cn-math-taxonomy>, CC BY-NC 4.0. Only
the 5 textbook mappings relevant to Shanghai 5·4, the knowledge points,
dependencies, question bank, and curriculum standards filtered to the
subjects/grades covered by those mappings, plus 3 upstream notes documents and
`LICENSE`, are kept (about 9 MB). The full upstream `questions.json` (15 MB) and
mappings for other subjects or textbook versions are not copied.

`manifest.json` records this dataset's file entry points and counts.

### `@momoheal/studyhard`

Source: <https://github.com/momoheal/studyhard>, CC BY-NC 4.0. Currently stores
the project's complete dataset (about 3.3 MB).

`manifest.json` records this dataset's file entry points, quality status, and ID
notes.

Gaps filled:

- **Hujiao English from grade 1:** 4 books (grades 1–2, first and second
  semesters), 40 Units + 4 end-of-book papers, IDs `cne_190`–`cne_233` (44
  knowledge points, 400 questions, 70 dependencies). The 10 Grade 2 first-semester
  Units are: My morning, My room, On the way, Playing sports, In the sky, In the
  sea, Seasons, Yummy fruit, The five senses, This is me.
- **Hujiao math grades 1–12:** includes the 8 junior volumes and 28 chapters
  (including Grade 8 second semester and Grade 9 second semester) and the
  2024-approved Grade 1 math.

Notes:

- The author states this is an **AI-generated draft not reviewed by frontline
  teachers**; unit names were compiled from public tables of contents and were
  not checked page by page against the textbooks.
- The ID system differs: this dataset uses Unit-level IDs `cne_001`–`cne_233`,
  while this project uses knowledge-point-level IDs `cne_p*` / `cne_j*`; grade
  1–2 standard links are `inferred`. **Do not mix IDs across the two systems.**
- `apps/mcp-server/data/@momoheal/studyhard/docs/english-chapters.md` is the
  complete unit list and is useful for manual verification.

## Chinese language

The upstream Chinese points use the PEP/Unified edition for grades 1–9:
`cnc_p` for primary and `cnc_j` for junior. There is **no separate Shanghai 5·4
mapping file** for Chinese, but all 683 points carry PEP/Unified textbook
placement in `topics.json` → `chapter` (for example, a Grade 1 first-semester
unit titled “Literacy: Heaven, Earth, and People”), so they are usable as PEP
data directly. The points keep the 6-3 system ordering: grade 6 is marked as
primary, while Shanghai's 5·4 system treats grade 6 as the first year of junior
high. No reordering layer exists here.

## Known gaps

- **English grades 1–2: absent.** The repository's English graph starts at
  grade 3 (`cne_p` grades 3–6), following the national 2022 curriculum
  standards' three-year start. Upstream's Hujiao English file says Shanghai
  Education Press lists book names from Grade 1 first semester through Grade 5
  second semester, but the platform has unit tables of contents only for Grade
  3 first semester, Grade 4 first semester, and Grade 5 first semester; without
  a grade 1–2 unit list there are no topics and no questions. Shanghai's actual
  grade 1–2 English content must come from another source.
- **Primary math:** new-edition tables of contents exist for Grade 1 first and
  second semesters, Grade 2 first and second semesters, Grade 3 first semester,
  Grade 4 first semester, and Grade 5 first semester. Grade 3 second semester,
  Grade 4 second semester, and Grade 5 second semester have 24 `provisional`
  entries based on the older second-round curriculum reform edition.
- **Junior math:** only Grade 6 first and second semesters, Grade 7 first and
  second semesters, Grade 8 first semester, and Grade 9 first semester are on
  the platform; Grade 8 second semester and Grade 9 second semester are absent,
  so content first taught there has no placement.
- **Primary English:** only grades 3–4 are actually mapped; Grade 3 second
  semester, Grade 4 second semester, and Grade 5 second semester are absent.
- **Junior English:** Grade 6 first semester through Grade 9 first semester
  (7 volumes); Grade 9 second semester is not on the platform.
- **Junior biology:** Grade 7 first semester through Grade 8 second semester
  (4 volumes), complete.
- **No Shanghai 5·4 source data** for chemistry (upstream states none exists),
  physics (only the Shanghai Science & Technology edition, a different
  publisher), ethics and law, history, geography, or high school. High-school
  Hujiao mappings exist upstream but are excluded here.
- **Standards are national, not Shanghai-local** — there are no Shanghai
  curriculum standards or Shanghai Zhongkao requirements. Questions are generic,
  not Shanghai local exam items.

## Refresh

Fetch only the files listed above from
`https://raw.githubusercontent.com/xiaoyang111222/cn-math-taxonomy/main/`, then
re-filter `topics.json` / `dependencies.json` / `questions/*.json` to IDs
matching `cnm_p*`, `cnm_<digit>*`, `cne_p*`, `cne_j*`, `cnb_j*`, `cnc_p*`,
`cnc_j*` so both endpoints of every edge remain. Re-check that every mapping
entry ID resolves.

## Coverage matrix

Basis: Shanghai's 5·4 system (primary grades 1–5, grade 6 is the junior
preparatory year, junior grades 6–9). Counts are based on the actual files under
`apps/mcp-server/data/@xiaoyang111222/cn-math-taxonomy/`.

Legend: ✅ complete / ⚠️ partial, placeholder, or misaligned / ❌ missing /
n/a not applicable.

### Subject × data layer

| Subject | Hujiao 5·4 mapping files | Standards | Topics | Dependencies | Questions |
| --- | --- | --- | --- | --- | --- |
| Math | ⚠️ primary 7 new-edition volumes + 3 old-edition placeholders; junior 6/8 volumes | ✅ 1,158 | ✅ 612 | ✅ 1,092 | ✅ 2,595 |
| Chinese | ❌ no 5·4 mapping (PEP/Unified topics available) | ✅ grades 1–9 | ✅ 683 (grade 6 misaligned ⚠️) | ✅ 899 | ✅ 2,732 |
| English | ⚠️ primary only grades 3–4; junior 7/8 volumes | ✅ grades 3–9 | ✅ 532 (no grades 1–2) | ✅ 729 | ✅ 2,128 |
| Biology | ⚠️ junior 4/4 volumes, no grade 9 | ✅ grades 7–9 stage | ✅ 66 | ✅ 89 | ✅ 264 |
| Physics | ❌ upstream only the Shanghai Science & Technology edition (different publisher) | ❌ not included | ❌ | ❌ | ❌ |
| Chemistry | ❌ upstream explicitly has no Hujiao 5·4 edition | ❌ not included | ❌ | ❌ | ❌ |
| Ethics/History/Geography | ❌ | ❌ not included | ❌ | ❌ | ❌ |

Note: the ❌ for Chinese only means there is **no separate Hujiao 5·4 mapping
file**. The PEP/Unified volume and chapter information is written directly in
the `chapter` field of `topics.json`; all 683 Chinese knowledge points have it,
so they are complete when used as PEP data. The only issue is that grade 6 is
classified as primary under the 6-3 system, which does not align with Shanghai
5·4's junior preparatory grade.

### Grade × subject (Hujiao 5·4 mapping entries · question count)

| Grade | Math | Chinese | English | Biology |
| --- | --- | --- | --- | --- |
| Grade 1 | ✅ 49 · 224 | ❌ · 316 | ❌ · **0** | n/a |
| Grade 2 | ✅ 42 · 188 | ❌ · 316 | ❌ · **0** | n/a |
| Grade 3 | ⚠️ 29 (first semester only; second semester old edition) · 204 | ❌ · 328 | ⚠️ 21 (first semester only) · 284 | n/a |
| Grade 4 | ⚠️ 41 (first semester only; second semester old edition) · 168 | ❌ · 332 | ⚠️ 25 (first semester only) · 296 | n/a |
| Grade 5 | ⚠️ 34 (first semester only; second semester old edition) · 212 | ❌ · 336 | ❌ no mapping · 288 | n/a |
| Grade 6 | ✅ 99 (both semesters) · 192 | ❌ · 348 (marked primary ⚠️) | ✅ 53 · 232 | n/a |
| Grade 7 | ✅ 78 (both semesters) · 524 | ❌ · 236 | ✅ 23 · 432 | ✅ 30 · 160 |
| Grade 8 | ⚠️ 38 (first semester only; second semester missing) · 520 | ❌ · 268 | ✅ 27 · 352 | ✅ 24 · 104 |
| Grade 9 | ⚠️ 24 (first semester only; second semester missing) · 363 | ❌ · 252 | ⚠️ 10 (first semester only; second semester missing) · 244 | n/a |

A non-zero question count means that grade has knowledge points and questions.
An ❌ in the textbook column only means there is no separate Hujiao 5·4 mapping
file; the Chinese Unified-edition chapters are complete in `topics.json`.

### Textbook volume details

| Subject | Volumes present | Missing/placeholder |
| --- | --- | --- |
| Primary math | Grade 1 first/second semester, Grade 2 first/second semester, Grade 3 first semester, Grade 4 first semester, Grade 5 first semester (new edition) | Grade 3 second semester, Grade 4 second semester, Grade 5 second semester: 24 `provisional` old-edition (second-round curriculum reform) placeholders |
| Junior math | Grade 6 first/second semester, Grade 7 first/second semester, Grade 8 first semester, Grade 9 first semester | Grade 8 second semester, Grade 9 second semester: absent on the platform for all versions |
| Primary English | Tables of contents exist for Grade 3 first semester, Grade 4 first semester, Grade 5 first semester; mappings land only on grades 3–4 | Grade 1 first semester–Grade 2 second semester, Grade 3 second semester, Grade 4 second semester, Grade 5 second semester |
| Junior English | Grade 6 first semester–Grade 9 first semester (7 volumes) | Grade 9 second semester: unavailable on the platform |
| Junior biology | Grade 7 first/second semester, Grade 8 first/second semester | None (complete) |
| Chinese | No 5·4 mapping | All; and grade 6 is classified as primary under the 6-3 system |

### Summary of gaps

1. **Shanghai-local standards/Zhongkao requirements:** everything here is based
   on national Ministry of Education curriculum standards, not Shanghai
   curriculum standards.
2. **English grades 1–2:** no knowledge points, questions, mappings, or matching
   national standard level. Shanghai starts English in grade 1, but the source
   data starts in grade 3; see
   `apps/mcp-server/data/@momoheal/studyhard` for candidate supplementary data
   (not merged).
3. **Chinese 5·4 mapping:** no separate Hujiao 5·4 mapping file, but PEP/Unified
   chapter information is present for all 683 points in `topics.json`; the only
   issue is that grade 6 is marked as primary under the 6-3 system.
4. **Physics, chemistry, ethics and law, history, geography:** not included at
   all.
5. **Grade 8 second semester / Grade 9 second semester (math), Grade 9 second
   semester (English):** not on the source platform, so no placement.
6. **Local exam questions:** the question bank is national general-purpose
   content, not Shanghai Zhongkao questions.
7. **License:** upstream CC BY-NC 4.0; commercial use requires separate
   authorization.

### Dependencies (`dependencies.json`)

This is a table of “learn A before B”: each record has the form
`prerequisiteId → topicId`. For example, `cnm_p001 → cnm_p002` means “comparing
numbers within 5” requires first knowing “recognizing numbers 1 to 5.”

It describes only prerequisites between knowledge points, not textbook volumes;
when an answer is wrong, follow it backward to find the blocking point. This
directory contains 2,809 links: math 1,092, Chinese 899, English 729, biology
89.

## KidPilot-curated study datasets (`@kidpilot/`)

These datasets are independent of the third-party topic datasets above and do
not merge or rewrite them; the MCP study tools join them at query time and keep
every source's canonical ID, license, and status visible.

### `@kidpilot/shj54-textbook-catalog` (MIT, grade 2 terms 1–2)

`catalog.json` contains 6 textbook volumes / 153 catalog nodes:

| `textbook_id` | Subject | Volume | Nodes | TOC source |
| --- | --- | --- | ---: | --- |
| `airclassroom-shj54-english-g2-vol1` | english | 小学二年级第一学期（英语） | 14 | 上海空中课堂；教材身份按学习任务单：《英语（上海版）》，上海教育出版社，2025年7月 |
| `official-shj54-math-g2-vol1` | math | 二年级上册（五·四学制） | 7 | 国家中小学智慧教育平台印刷目录（经 EduGraph catalog-supplements 对照） |
| `official-shj54-chinese-g2-vol1` | chinese | 二年级上册（五·四学制） | 51 | 同上；含 8 单元、23 篇课文、8 个语文园地、快乐读书吧及识字表/写字表/词语表附录节点 |
| `official-shj54-politics-g2-vol1` | politics | 二年级上册（五·四学制） | 20 | 同上；4 单元 16 课 |
| `official-shj54-math-g2-vol2` | math | 二年级下册（五·四学制） | 6 | 国家中小学智慧教育平台印刷目录（经 EduGraph catalog-supplements 对照） |
| `official-shj54-chinese-g2-vol2` | chinese | 二年级下册（五·四学制） | 55 | 同上；含 8 单元、24 篇课文、8 个语文园地及识字表/写字表/词语表附录节点 |

English grade 2 term 1 follows the Shanghai Air Classroom TOC: Starter, Unit
1–10, IPA (1)–(3). The EduGraph Oxford Shanghai 2A reference TOC is **not**
used for this grade; grade 2 English is not on the national platform, so no
grade 2 term 2 English catalog is bundled yet. No textbook body, images, cover
art, or video content is bundled. Math and Chinese books record
`pdf_page_offset` (platform `ebook_mapping.front_page`) so printed pages can be
converted to PDF physical pages: `pdf_page = printed_page + pdf_page_offset`
(math 7, Chinese 5).

### `@kidpilot/shj54-alignments` (MIT, grade 2 term 1)

Audit: `docs/audits/shj54-g2t1-audit-2026-12-24.md`.

`alignments.json` references canonical IDs from other datasets only:

- 68 topic alignments: Chinese 39 (`@xiaoyang111222/cn-math-taxonomy:cnc_p080`–`cnc_p118` →
  lesson/garden nodes, `curated`); math 19 (18 inherited from xiaoyang
  `hujiao-math.json` as `inherited_draft`, plus `cnm_p298` as a `review` topic
  for unit 7 复习); English 10 units (`@momoheal/studyhard:cne_210`–`cne_219`).
- 10 `review_of` chapter relations for IPA (1)–(3) → covered units; 1 extra
  final-review resource (`@momoheal/studyhard:cne_232`, not in the TOC).
- 3 gaps: English Starter has no topic; math `cnm_p041` is `not_in_volume`
  (2024 沪教版二上目录无「厘米和米」单元，待上游归属复核); politics has no
  topic source yet.
- 2026-12-24 content spot-check (see
  `docs/audits/shj54-g2t1-audit-2026-12-24.md`): English units carry
  `content_status`: u5/u7 `aligned`; u1–4/u8/u9 `partial` (studyhard core words
  are simplified or miss phrases/touch); u6 (`fish/whale/crab/sea` vs public
  `seahorse/dolphin/clownfish`) and u10 (`tall/short/hair/eyes` vs public
  `draw a picture/read a book/make breakfast`) are `mismatch` with
  `review_status: needs_revision`. Title alignment remains valid; content
  needs revision before treating studyhard English as verified.
- Math unit 7 复习 now has `cnm_p298` (4 questions), so math grade 2 term 1 has
  19 unique topics / 76 questions; `cnm_p041` stays outside the volume.

Current gaps in the 5·4 catalog layer (to be filled in later volumes): grade 2
term 1 only; English/math/chinese/politics (science and arts not included);
morality & law has catalog only; Chinese appendices (识字表/写字表/词语表)
are explicit gaps; studyhard English units u6/u10 need content revision and
the rest remain pending final textbook confirmation.

### `@kidpilot/shj54-textbook-sources` (MIT, metadata only)

This directory is not a curriculum dataset and is not registered in
`data/catalog.json`. It records textbook identity, official source URL, ISBN,
expected page count, and local placement path for the six grade 2 term 1–2
volumes (math and Chinese terms 1–2, plus term 1 English and morality & law). It contains no PDF body, cover, or OCR text. Local PDFs and OCR caches
live outside the repository by default
(`<DSH_HOME or ~/.dsh>/storages/kidpilot-state/curriculum`, override with
`KIDPILOT_TEXTBOOK_DIR`); `get_textbook_source` reports local status and paths
or returns obtain guidance without downloading anything. See
`@kidpilot/shj54-textbook-sources/README.md` and
`docs/dev/0008-local-textbook-corpus.md`.
