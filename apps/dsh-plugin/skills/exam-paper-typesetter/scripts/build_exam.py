#!/usr/bin/env python3
"""Deterministic exam builder: exam_spec.json -> editable pure-black A4 Word (.docx).

Zero-install guarantee: this script NEVER runs pip, never installs Python, and
never modifies global environment. If the invoking interpreter lacks
python-docx/Pillow, runtime_bootstrap re-executes the script with an already
installed DSH bundled Python (or KIDPILOT_EXAM_PYTHON).
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from runtime_bootstrap import ensure_docx_python  # noqa: E402

ensure_docx_python()

import argparse  # noqa: E402
import json  # noqa: E402
import math  # noqa: E402
import os  # noqa: E402
import re  # noqa: E402
from typing import Any, Dict, List, Optional, Sequence, Tuple  # noqa: E402

import docx_exam_builder as B  # noqa: E402
from validate_docx import validate_docx  # noqa: E402


SKILL_ROOT = Path(__file__).resolve().parent.parent
UPLOAD_MARKER = "/kidpilot/api/uploads/"

# ---------------------------------------------------------------------------
# Text helpers and raw stem normalization
# ---------------------------------------------------------------------------

IMAGE_MD_RE = re.compile(r"!\[[^\]]*\]\(([^)]+)\)")
REF_ANS_INLINE_RE = re.compile(r"(?:^|\n)[ \t]*参考答案[ \t]*[:：][ \t]*")
OPT_LINE_RE = re.compile(r"^[A-Da-d][.、．][ \t]*")
SUBQ_RE = re.compile(r"^[（(]\s*\d+\s*[）)]")
WIDE_GAP_RE = re.compile(r"[ \t\u3000]{6,}")


def disp_width(s: str) -> float:
    return sum(1.0 if ord(ch) > 127 else 0.52 for ch in s)


def split_embedded_answer(raw_stem: str) -> Tuple[str, str]:
    """Separate an accidentally inlined '参考答案：...' block from the stem."""
    s = (raw_stem or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    s = re.sub(r"^题干[ \t]*[:：][ \t]*", "", s)
    m = REF_ANS_INLINE_RE.search(s)
    if not m:
        return s, ""
    stem_part = s[: m.start()].strip()
    ans_part = s[m.end():].strip()
    return stem_part, ans_part


def infer_blank_hints(stem: str) -> List[Any]:
    """Infer reasonable physical blank widths from context of each empty paren."""
    hints: List[Any] = []
    pattern = re.compile(r"[（(]\s*[）)]")
    for m in pattern.finditer(stem):
        before = stem[max(0, m.start() - 14): m.start()]
        after = stem[m.end(): m.end() + 10]
        if re.search(r"(不能求出|合适的选项|选)[^（(]{0,6}$", before):
            hints.append("choice")
        elif re.search(r"(方向|面|左|右|东|南|西|北)[^（(]{0,4}(是|向)?$", before) and re.search(r"^(，|。|\)|）|$)", after):
            hints.append("direction")
        elif re.search(r"[+\-=×÷]\s*$", before):
            hints.append("digit")
        elif re.match(r"\s*(个|人|棵|辆|页|筐|本|下|天|米|只|条|元|角|厘米|厘米)", after):
            hints.append("number")
        elif re.search(r"\)\s*和\s*$", before):
            hints.append("name_zh")
        else:
            hints.append("number")
    return hints


def _clean_box_inner(inner: str) -> str:
    inner = re.sub(r"\\phantom\s*\{[^}]*\}", "", inner).strip()
    return "□" if inner in ("", "□", " ") else inner


BOX_INNER_RE = re.compile(r"\\boxed\s*\{([^{}]*)\}")


def box_content_to_text(cell_str: str) -> str:
    """Convert \\boxed{...} (including \\phantom{0} inside) into '□' or literal content."""
    s = re.sub(r"\\phantom\s*\{[^}]*\}", "", cell_str)
    for _ in range(4):
        if "\\boxed" not in s:
            break
        s2 = BOX_INNER_RE.sub(lambda m: _clean_box_inner(m.group(1)), s)
        if s2 == s:
            break
        s = s2
    return s


def smart_join_lines(lines: Sequence[str]) -> str:
    """Join OCR-wrapped prose lines naturally while keeping equation pairs on separate lines."""
    clean_lines = [ln.strip() for ln in lines if ln.strip()]
    if not clean_lines:
        return ""
    out = clean_lines[0]
    for nxt in clean_lines[1:]:
        prev = out.rsplit("\n", 1)[-1]
        def _is_math_fragment(t: str) -> bool:
            if re.search(r"[=＝]", t):
                return True
            return disp_width(t) <= 13 and not re.search(r"[，。；！？,;!?]$", t) and not re.search(r"[？?]", t)
        if _is_math_fragment(prev) and _is_math_fragment(nxt):
            sep = "\n"
        elif prev and (prev[-1].isascii() and prev[-1].isalnum()) and (nxt[0].isascii() and nxt[0].isalnum()):
            sep = " "
        else:
            sep = ""
        out += sep + nxt
    return out


def parse_latex_chain_line(line: str) -> Optional[Dict[str, Any]]:
    """Parse '...(1) $ 98 \\xrightarrow{-30} \\boxed{} ... $' into chain spec."""
    if "\\xrightarrow" not in line:
        return None
    s = line.replace("$", "").strip()
    label_m = re.match(r"^\s*[（(]\s*\d+\s*[）)]\s*", s)
    label = None
    if label_m:
        label = label_m.group(0).strip()
        s = s[label_m.end():]
    parts = re.split(r"\\xrightarrow\s*\{([^{}]*)\}", s)
    # parts = [start, op1, rest1, op2, rest2, ...]
    start_val = B.normalize_math_text(parts[0].replace("\\ ", " ")).strip()
    steps: List[List[str]] = []
    for i in range(1, len(parts) - 1, 2):
        op = B.normalize_math_text(parts[i]).strip()
        seg = parts[i + 1]
        # Take target up to next operator/space separator; boxes may be empty.
        bm = re.search(r"\\boxed\s*\{([^{}]*)\}", seg)
        if bm:
            target = _clean_box_inner(bm.group(1))
            # Ensure no non-box text before box other than whitespace
            pre = seg[: bm.start()].strip()
            if pre:
                start_val = start_val  # extra tokens belong to surrounding text; handled below
        else:
            mnum = re.match(r"\s*([0-9□]+)", seg)
            target = mnum.group(1) if mnum else "□"
        steps.append([op, target])
    if not steps:
        return None
    return {"label": label, "start": start_val, "steps": steps}


def parse_vertical_arrays(text: str) -> List[List[Any]]:
    """Parse LaTeX array environments into vertical_group items [(top, bot, res), ...]."""
    envs = re.findall(r"\\begin\s*\{array\}\s*\{[^{}]*\}([\s\S]*?)\\end\s*\{array\}", text)
    items: List[List[Any]] = []
    for body in envs:
        body = body.replace("\\hline", "")
        raw_rows = re.split(r"\\\\", body)
        rows: List[List[str]] = []
        for r in raw_rows:
            cells = [c.strip() for c in r.split("&")]
            clean_cells: List[str] = []
            for c in cells:
                cleaned = box_content_to_text(c)
                cleaned = re.sub(r"\\phantom\s*\{[^}]*\}", "", cleaned).strip()
                clean_cells.append(cleaned)
            if any(clean_cells):
                rows.append(clean_cells)
        if len(rows) >= 2:
            top = rows[0][1:] if rows[0] and rows[0][0] == "" else rows[0]
            mid = rows[1]
            op = ""
            if mid and mid[0] in ("-", "−", "+", "×"):
                op = "−" if mid[0] == "-" else mid[0]
                mid_digits = mid[1:]
            else:
                mid_digits = mid
            res = rows[-1][1:] if len(rows[-1]) == len(top) + 1 and rows[-1][0] == "" else rows[-1]
            items.append([top, (op + "".join(mid_digits)) if op else mid_digits, res])
    return items


def auto_parse_blocks(stem: str, notes: List[str]) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Convert messy OCR/plain/LaTeX stem into structured layout blocks.

    Returns (blocks, extracted_images_meta). Does NOT change problem meaning.
    """
    lines = stem.split("\n")
    # Extract markdown images first.
    extracted_imgs: List[Dict[str, Any]] = []
    kept_lines: List[str] = []
    for ln in lines:
        found = IMAGE_MD_RE.findall(ln)
        for url in found:
            extracted_imgs.append({"src": url.strip(), "classification": None})
        ln_no_img = IMAGE_MD_RE.sub("", ln).rstrip()
        kept_lines.append(ln_no_img)

    blocks: List[Dict[str, Any]] = []
    i = 0
    n = len(kept_lines)
    plain_buf: List[str] = []

    def flush_plain() -> None:
        nonlocal plain_buf
        if plain_buf:
            joined = smart_join_lines(plain_buf)
            if joined:
                blocks.append({"type": "paragraph", "text": joined})
            plain_buf = []

    while i < n:
        ln = kept_lines[i]
        stripped = ln.strip()
        if not stripped:
            flush_plain()
            i += 1
            continue

        # 1. LaTeX vertical array group (may span multiple environments separated by \qquad).
        if "\\begin{array}" in stripped or "\\begin {array}" in stripped or stripped in ("\\qquad", "\\quad"):
            flush_plain()
            buf = []
            while i < n:
                s_cur = kept_lines[i].strip()
                if not s_cur or s_cur in ("\\qquad", "\\quad") or "\\begin{array}" in s_cur:
                    if s_cur in ("\\qquad", "\\quad"):
                        buf.append(s_cur)
                        i += 1
                        continue
                    if "\\begin{array}" in s_cur:
                        while i < n:
                            buf.append(kept_lines[i])
                            done = "\\end{array}" in kept_lines[i]
                            i += 1
                            if done:
                                break
                        continue
                break
            arr_text = "\n".join(buf)
            items = parse_vertical_arrays(arr_text)
            if items:
                for k in range(0, len(items), 3):
                    blocks.append({"type": "vertical_group", "items": items[k: k + 3]})
            else:
                notes.append("检测到 array 环境但未解析出完整竖式，已转纯文本清理。")
                blocks.append({"type": "paragraph", "text": B.clean_bare_latex_for_text(arr_text)})
            i += 1
            continue

        # 2. Chain calculations (each non-empty chain line -> one chain_calc row).
        if "\\xrightarrow" in ln:
            flush_plain()
            chain = parse_latex_chain_line(ln)
            if chain:
                lbl = chain.get("label")
                if lbl:
                    # Prefix like '(1)' becomes left label only if short; keep readable label.
                    pass
                blocks.append({"type": "chain_calc", **chain})
            else:
                blocks.append({"type": "paragraph", "text": B.clean_bare_latex_for_text(ln)})
            i += 1
            continue

        # 3. Options A./B./C./D.
        if OPT_LINE_RE.match(stripped):
            flush_plain()
            opts = []
            while i < n and kept_lines[i].strip() and OPT_LINE_RE.match(kept_lines[i].strip()):
                opts.append(kept_lines[i].strip())
                i += 1
            blocks.append({"type": "options", "items": opts})
            continue

        # 4. Step-only lines ('先算：' '再算：' '最后算：' with no content after colon).
        bare_step_re = re.compile(r"^(先算|再算|最后算)\s*[:：]\s*$")
        if bare_step_re.match(stripped):
            flush_plain()
            steps = []
            while i < n and bare_step_re.match(kept_lines[i].strip()):
                steps.append(re.sub(r"\s*[:：]\s*$", "", kept_lines[i].strip()))
                i += 1
            blocks.append({"type": "step_lines", "steps": steps})
            continue

        # 5. Parallel '先算：...    先算：...' two-column layout (e.g. Q7).
        wide_parts = WIDE_GAP_RE.split(stripped)
        if len(wide_parts) >= 2 and re.match(r"^先算", wide_parts[0]) and re.match(r"^先算", wide_parts[1]):
            flush_plain()
            col_a: List[str] = []
            col_b: List[str] = []
            while i < n and kept_lines[i].strip():
                parts = WIDE_GAP_RE.split(kept_lines[i].strip(), maxsplit=1)
                if len(parts) == 2:
                    col_a.append(parts[0].strip())
                    col_b.append(parts[1].strip())
                    i += 1
                else:
                    break
            blocks.append({"type": "aligned_columns", "columns": [col_a, col_b]})
            continue

        # 6. Pseudo-table detection: >=2 adjacent non-empty lines separated by 4+ spaces
        #    and numeric/book cells (not natural prose sentences).
        def _looks_table_line(s: str) -> bool:
            if not s or len(WIDE_GAP_RE.split(s)) < 2:
                return False
            fields = [x for x in WIDE_GAP_RE.split(s) if x.strip()]
            # Reject sentence-like lines with many Chinese clauses except short table cells.
            return all(len(f.strip()) <= 14 for f in fields)

        if _looks_table_line(stripped):
            tbl_lines: List[List[str]] = []
            j = i
            while j < n and (not kept_lines[j].strip() or _looks_table_line(kept_lines[j].strip())):
                s2 = kept_lines[j].strip()
                if s2:
                    tbl_lines.append([x.strip() for x in WIDE_GAP_RE.split(s2) if x.strip()])
                j += 1
                if j - i > 40:
                    break
            # Require that following lines don't continue with ordinary sentence subquestions only.
            if len(tbl_lines) >= 2 and any(any(re.search(r"\d", c) for c in row) for row in tbl_lines[1:]):
                flush_plain()
                max_cols = max(len(r) for r in tbl_lines)
                headers = tbl_lines[0]
                body_rows = tbl_lines[1:]
                if len(headers) == max_cols - 1:
                    headers = [""] + headers
                elif len(headers) < max_cols:
                    headers = headers + [""] * (max_cols - len(headers))
                blocks.append({"type": "data_table", "headers": headers, "rows": body_rows})
                i = j
                continue

        # 7. Subquestions and normal prose: keep subquestion lines as separate paragraphs,
        #    merge wrapped prose lines of the same sentence.
        if SUBQ_RE.match(stripped):
            flush_plain()
            buf = [stripped]
            i += 1
            while i < n and kept_lines[i].strip() and not SUBQ_RE.match(kept_lines[i].strip()) and not OPT_LINE_RE.match(kept_lines[i].strip()) and "\\xrightarrow" not in kept_lines[i] and "\\begin{array}" not in kept_lines[i]:
                buf.append(kept_lines[i].strip())
                i += 1
            blocks.append({"type": "paragraph", "text": smart_join_lines(buf)})
            continue

        plain_buf.append(stripped)
        i += 1

    flush_plain()

    # Auto answer workspace for open word problems that lack inline blanks / workspace blocks.
    has_inline_blank = bool(re.search(r"[（(]\s*[）)]|___|\\boxed", stem))
    has_workspace_block = any(b["type"] in ("writing_lines", "step_lines", "drawing_box", "drawing_panels", "aligned_columns", "vertical_group") for b in blocks)
    has_draw_hint = "画图" in stem or "画一画" in stem
    if has_draw_hint and not any(b["type"] == "drawing_panels" for b in blocks):
        # Provide two side-by-side labeled drawing canvases by default.
        blocks.append({
            "type": "drawing_panels",
            "panels": [
                {"label": "问题（1）示意图", "height_cm": 4.2},
                {"label": "问题（2）示意图", "height_cm": 4.2},
            ],
        })
    elif not has_inline_blank and not has_workspace_block and re.search(r"[？?]", stem):
        lines_n = 3 if ("先算" in stem or "最后算" in stem or "答：" in stem) else 2
        blocks.append({"type": "writing_lines", "num_lines": max(2, lines_n), "prompt": "列式解答："})

    return blocks, extracted_imgs


# ---------------------------------------------------------------------------
# Icon mapping and collision protection
# ---------------------------------------------------------------------------

ICON_CHAR_RE = re.compile(
    r"[\U0001F000-\U0001FAFF\u2600-\u27BF\u2B00-\u2BFF\uFE0F]"
)


def collect_icon_sources(text: str, icon_map: Dict[str, str]) -> List[str]:
    """Find original emoji icons present in text (including mapped multi-char keys)."""
    found: List[str] = []
    # Check known mapping keys first (longest first to catch ❤️ before ❤).
    keys = sorted(icon_map.keys(), key=len, reverse=True)
    tmp = text
    for k in keys:
        if k in tmp:
            found.append(k)
            tmp = tmp.replace(k, "")
    for m in ICON_CHAR_RE.finditer(tmp):
        ch = m.group(0)
        if ch in ("□", "■", "△", "▲", "▽", "▼", "☆", "★", "○", "●", "◇", "◆", "♥", "♡"):
            continue
        found.append(ch)
    # Deduplicate preserving order.
    seen = set()
    out = []
    for f in found:
        if f not in seen:
            seen.add(f)
            out.append(f)
    return out


def resolve_icon_map(spec: dict, all_stems: List[str]) -> Tuple[Dict[str, str], Dict[str, Any], List[str]]:
    icons_cfg = spec.get("icons") or {}
    base_map: Dict[str, str] = dict(B.DEFAULT_ICON_UNICODE)
    base_map.update(icons_cfg.get("map") or {})
    # Identity for geometric glyphs themselves.
    for sym in ("■", "□", "★", "☆", "◆", "◇", "●", "○", "▲", "▼", "△", "♥"):
        base_map.setdefault(sym, sym)

    conflict_policy = icons_cfg.get("conflict_policy", "distinct")
    notes: List[str] = []
    used_targets: Dict[str, str] = {}
    final_map: Dict[str, str] = {}

    # Walk sources in first-appearance order across questions.
    sources: List[str] = []
    for s in all_stems:
        for src in collect_icon_sources(s, base_map):
            if src not in sources:
                sources.append(src)

    used_targets_list: List[str] = []
    for src in sources:
        mapped = base_map.get(src, src)
        if src in base_map and src in B.GEOMETRIC_SYMBOLS:
            final_map[src] = mapped
            used_targets_list.append(mapped)
            continue
        if mapped in used_targets and used_targets[mapped] != src and conflict_policy == "distinct":
            available = [sh for sh in B.FALLBACK_SHAPES if sh not in used_targets_list]
            replacement = available[0] if available else mapped
            final_map[src] = replacement
            used_targets[replacement] = src
            used_targets_list.append(replacement)
            notes.append(f"图标冲突消解：{src} 与 {used_targets.get(mapped, '')} 默认同为 {mapped}，已将 {src} 区分为 {replacement}。")
        else:
            final_map[src] = mapped
            used_targets.setdefault(mapped, src)
            used_targets_list.append(mapped)

    return final_map, icons_cfg.get("png") or {}, notes


# ---------------------------------------------------------------------------
# Image resolution and policy
# ---------------------------------------------------------------------------

def dsh_home_dir() -> Path:
    return Path(os.environ.get("DSH_HOME") or (Path.home() / ".dsh"))


def resolve_image_path(src: str, base_dir: Path) -> Optional[Path]:
    s = (src or "").strip()
    m = IMAGE_MD_RE.search(s)
    if m:
        s = m.group(1).strip()
    if s.startswith("file:///"):
        s = s[8:]
    if s.startswith(UPLOAD_MARKER):
        name = Path(s[len(UPLOAD_MARKER):]).name
        p = dsh_home_dir() / "storages" / "kidpilot-state" / "uploads" / name
        return p if p.is_file() else None
    if s.startswith("/") and not Path(s).is_absolute() and os.name == "nt":
        # URL-like path not starting with our marker.
        p = dsh_home_dir() / "storages" / "kidpilot-state" / "uploads" / Path(s).name
        return p if p.is_file() else None
    cand = Path(s)
    if cand.is_file():
        return cand.resolve()
    rel = (base_dir / s).resolve()
    if rel.is_file():
        return rel
    uploads = dsh_home_dir() / "storages" / "kidpilot-state" / "uploads" / Path(s).name
    if uploads.is_file():
        return uploads
    return None


# ---------------------------------------------------------------------------
# Corrections (explicit only; never silently alter source questions)
# ---------------------------------------------------------------------------

def apply_corrections(q: dict, qnum: int, corrections: Sequence[dict], report_notes: List[str]) -> dict:
    """Return a shallow-copied question with explicitly approved corrections applied."""
    out = dict(q)
    relevant = [c for c in corrections if c.get("question") == qnum or (c.get("source_id") and c.get("source_id") == q.get("source_id"))]
    if not relevant:
        return out
    stem = str(out.get("stem") or "")
    ans_raw = out.get("answer")
    ans_str = ans_raw if isinstance(ans_raw, str) else (str((ans_raw or {}).get("answer") or "") if isinstance(ans_raw, dict) else "")
    for c in relevant:
        find_s = str(c.get("find") or "")
        repl_s = str(c.get("replace") or "")
        reason = str(c.get("reason") or "人工确认勘误")
        applied = False
        if find_s and find_s in stem:
            stem = stem.replace(find_s, repl_s)
            applied = True
        if find_s and find_s in ans_str:
            ans_str = ans_str.replace(find_s, repl_s)
            out["answer"] = ans_str
            applied = True
        if applied:
            report_notes.append(f"第 {qnum} 题应用显式勘误：{find_s!r} → {repl_s!r}（原因：{reason}）")
        else:
            report_notes.append(f"⚠ 第 {qnum} 题勘误未匹配到原文：{find_s!r}（未生效，请核对 find 字段）")
    out["stem"] = stem
    return out


# ---------------------------------------------------------------------------
# Block rendering onto a question cell
# ---------------------------------------------------------------------------

def block_texts(blocks: Sequence[Dict[str, Any]]) -> str:
    parts: List[str] = []
    for b in blocks:
        t = b.get("type")
        if t == "paragraph":
            parts.append(str(b.get("text") or ""))
        elif t == "options":
            parts.extend(str(x) for x in (b.get("items") or b.get("options") or []))
        elif t == "data_table":
            parts.extend(str(x) for x in (b.get("headers") or []))
            for r in b.get("rows") or []:
                parts.extend(str(x) for x in r)
        elif t in ("chain_calc",):
            parts.append(str(b.get("start") or "") + str(b.get("label") or ""))
            for op, _tg in b.get("steps") or []:
                parts.append(str(op))
        elif t == "chain_group":
            for ch in b.get("chains") or []:
                parts.append(str(ch.get("start") or ""))
        elif t == "aligned_columns":
            for col in b.get("columns") or []:
                parts.extend(str(x) for x in col)
    return "\n".join(parts)


def _new_para(cell, cfg, space_after: float = 3.0):
    p = cell.add_paragraph()
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(space_after)
    p.paragraph_format.line_spacing = float(cfg["line_spacing"])
    return p


from docx.shared import Pt  # noqa: E402  (after ensure_docx_python)


def render_block(
    cell,
    cfg: Dict[str, Any],
    block: Dict[str, Any],
    qctx: Dict[str, Any],
    report_notes: List[str],
    base_dir: Path,
) -> None:
    t = str(block.get("type") or "paragraph")
    icon_mode = qctx["icon_mode"]
    icon_map = qctx["icon_map"]
    png_map = qctx["png_map"]
    cursor = qctx["blank_cursor"]
    hints = qctx["blank_hints"]

    if t == "paragraph":
        txt = str(block.get("text") or "")
        if block.get("clean_latex"):
            txt = B.clean_bare_latex_for_text(txt)
        reuse = bool(qctx.get("reuse_first_para")) and len(cell.paragraphs) == 1 and not cell.paragraphs[0].text and len(cell._tc) <= 2
        if qctx.get("append_to_number_para") and len(cell.paragraphs) >= 1 and cell.paragraphs[0].text.strip() == f"{qctx['num']}.":
            p = cell.paragraphs[0]
            p.paragraph_format.space_after = Pt(float(block.get("space_after_pt", 3.0)))
            p.paragraph_format.line_spacing = float(cfg["line_spacing"])
        elif reuse:
            p = cell.paragraphs[0]
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(float(block.get("space_after_pt", 3.0)))
            p.paragraph_format.line_spacing = float(cfg["line_spacing"])
            qctx["reuse_first_para"] = False
            rn = p.add_run(f"{qctx['num']}. ")
            B.apply_run_style(rn, cfg, size_pt=block.get("size_pt"), bold=True)
        else:
            p = _new_para(cell, cfg, float(block.get("space_after_pt", 3.0)))
        if block.get("align") == "center":
            p.alignment = B.WD_ALIGN_PARAGRAPH.CENTER
        B.add_rich_text(
            p, txt, cfg, size_pt=block.get("size_pt"), bold=bool(block.get("bold")),
            icon_mode=icon_mode, icon_map=icon_map, png_map=png_map,
            blank_hints=hints, blank_cursor=cursor,
        )
        return

    if t == "data_table":
        cw = B.get_content_width_cm(cfg) - 0.8
        tbl = B.add_data_table(
            cell, cfg,
            headers=block.get("headers") or [],
            rows=block.get("rows") or [],
            col_widths_cm=block.get("col_widths_cm"),
            align=str(block.get("align") or "center"),
            max_width_cm=float(block.get("max_width_cm") or cw),
            icon_mode=icon_mode, icon_map=icon_map, png_map=png_map,
            blank_hints=block.get("blank_hints"), blank_cursor=[0] if block.get("blank_hints") else cursor,
            allow_blanks=bool(block.get("allow_blanks", False)),
        )
        B._ensure_trailing_paragraph(cell)
        return

    if t in ("options", "options_grid"):
        opts = block.get("items") or block.get("options") or []
        B.add_options_grid(
            cell, cfg, opts, icon_mode=icon_mode, icon_map=icon_map, png_map=png_map,
            cols=block.get("cols"), blank_hints=hints, blank_cursor=cursor,
        )
        return

    if t == "chain_calc":
        steps = [(str(a), str(b)) for a, b in (block.get("steps") or [])]
        B.add_chain_calc(
            cell, cfg, str(block.get("start") or ""), steps,
            label=block.get("label"), icon_mode=icon_mode, icon_map=icon_map, png_map=png_map,
        )
        B._ensure_trailing_paragraph(cell)
        return

    if t == "chain_group":
        for ch in block.get("chains") or []:
            steps = [(str(a), str(b2)) for a, b2 in (ch.get("steps") or [])]
            B.add_chain_calc(
                cell, cfg, str(ch.get("start") or ""), steps,
                label=ch.get("label"), icon_mode=icon_mode, icon_map=icon_map, png_map=png_map,
            )
        return

    if t == "vertical_group":
        items = []
        for it in block.get("items") or []:
            # Accept list [top, bot, res] or dict form.
            if isinstance(it, dict):
                items.append((it.get("top") or [], it.get("bottom") or "", it.get("result") or []))
            else:
                items.append((it[0], it[1], it[2]))
        B.add_vertical_calc_group(cell, cfg, items)
        B._ensure_trailing_paragraph(cell)
        return

    if t == "aligned_columns":
        B.add_aligned_columns(
            cell, cfg, block.get("columns") or [[]], icon_mode=icon_mode, icon_map=icon_map,
            png_map=png_map, blank_hints=hints, blank_cursor=cursor,
            row_heights_cm=block.get("row_heights_cm"),
        )
        return

    if t == "step_lines":
        B.add_step_lines(cell, cfg, block.get("steps") or ["先算", "再算"], float(block.get("line_width_ratio", 0.86)))
        return

    if t == "drawing_box":
        B.add_drawing_box(
            cell, cfg, height_cm=block.get("height_cm"), label=str(block.get("label") or ""),
            dashed=bool(block.get("dashed", True)), width_cm=block.get("width_cm"),
        )
        return

    if t == "drawing_panels":
        B.add_drawing_panels(cell, cfg, block.get("panels") or [])
        return

    if t == "writing_lines":
        B.add_writing_lines(
            cell, cfg, num_lines=block.get("num_lines"), line_height_cm=block.get("line_height_cm"),
            prompt=block.get("prompt"),
        )
        return

    if t == "english_lines":
        B.add_english_four_lines(cell, cfg, int(block.get("num_groups") or 2))
        return

    if t == "composition_grid":
        B.add_composition_grid(cell, cfg, int(block.get("cols") or 20), int(block.get("rows") or 20))
        return

    if t == "segment_diagram":
        spec = block.get("spec") or {k: v for k, v in block.items() if k != "type"}
        B.add_segment_diagram(cell, cfg, spec)
        return

    if t == "image":
        policy = qctx["image_policy"]
        cls = block.get("classification") or "unknown"
        src = str(block.get("src") or "")
        resolved = resolve_image_path(src, base_dir)
        if policy == "none":
            report_notes.append(f"第 {qctx['num']} 题：image_policy=none，未嵌入图片 {Path(src).name}。")
            return
        if policy == "clean_only" and cls != "clean_figure":
            report_notes.append(
                f"第 {qctx['num']} 题图片防护：{Path(src).name} 分类为 {cls}（非 clean_figure），"
                f"为防止剧透答案/混入批改痕迹，未嵌入学生卷。原因：{block.get('note') or '未经视觉确认'}"
            )
            return
        if resolved is None:
            report_notes.append(f"⚠ 第 {qctx['num']} 题图片文件未找到：{src}")
            B.add_drawing_box(cell, cfg, height_cm=2.4, label=f"（题图文件缺失：{Path(src).name}）")
            return
        B.add_image_or_placeholder(
            cell, cfg, str(resolved),
            max_width_cm=float(block.get("max_width_cm") or 8.5),
            max_height_cm=float(block.get("max_height_cm") or 5.8),
            caption=block.get("caption"),
            grayscale=bool(block.get("grayscale", True)),
        )
        return

    # Unknown block type: render text field defensively rather than silently dropping.
    fallback_txt = str(block.get("text") or block.get("content") or "")
    report_notes.append(f"⚠ 第 {qctx['num']} 题未知 block 类型 {t!r}，已按普通文本兜底。")
    if fallback_txt:
        p = _new_para(cell, cfg)
        B.add_rich_text(p, fallback_txt, cfg, blank_hints=hints, blank_cursor=cursor)


# ---------------------------------------------------------------------------
# Height estimation and non-reordering pagination simulation
# ---------------------------------------------------------------------------

def estimate_question_height_cm(q: dict, cfg: Dict[str, Any], q_gap_pt: float) -> float:
    body_pt = float(cfg["body_pt"])
    line_cm = body_pt * float(cfg["line_spacing"]) * B.CM_PER_PT
    cjk_per_line = max(16.0, (B.get_content_width_cm(cfg) - 0.3) / (body_pt * B.CM_PER_PT))
    h = 0.25  # cell margins

    def para_h(text: str) -> float:
        lines = max(1, int(math.ceil(disp_width(text) / cjk_per_line)))
        return lines * line_cm + 0.12

    if q.get("include_stem", True) and q.get("_clean_stem"):
        h += para_h(q["_clean_stem"])
    for b in q["_blocks"]:
        t = b.get("type")
        if t == "paragraph":
            h += para_h(str(b.get("text") or ""))
        elif t == "data_table":
            nrows = 1 + len(b.get("rows") or [])
            h += nrows * 0.86
        elif t == "options":
            opts = b.get("items") or b.get("options") or []
            maxw = max((disp_width(str(o)) for o in opts), default=0)
            ncols = min(4, len(opts)) if len(opts) <= 4 and maxw <= 9 else (2 if maxw <= 20 else 1)
            h += math.ceil(len(opts) / max(1, ncols)) * (line_cm + 0.1)
        elif t == "chain_calc":
            h += 1.55
        elif t == "chain_group":
            h += 1.55 * max(1, len(b.get("chains") or []))
        elif t == "vertical_group":
            h += 3.2
        elif t == "aligned_columns":
            nrows = max((len(c) for c in (b.get("columns") or [])), default=1)
            h += nrows * (line_cm + 0.14)
        elif t == "step_lines":
            h += 1.05 * len(b.get("steps") or [])
        elif t == "drawing_box":
            h += float(b.get("height_cm") or cfg["default_draw_height_cm"]) + 0.2
        elif t == "drawing_panels":
            h = h + max(float(p.get("height_cm") or 4.2) for p in (b.get("panels") or [{}])) + 0.85
        elif t == "writing_lines":
            h += (b.get("num_lines") or 2) * float(b.get("line_height_cm") or cfg["default_line_height_cm"]) + (0.7 if b.get("prompt") else 0.1)
        elif t == "segment_diagram":
            h += float((b.get("spec") or b).get("max_height_cm") or 4.8) * 0.75 + 0.3
        elif t == "image":
            cls = b.get("classification") or "unknown"
            if qctx_policy_allows_image(q, cls):
                h += min(float(b.get("max_height_cm") or 5.8), 5.0) + 0.4
        elif t in ("english_lines", "composition_grid"):
            h += 3.0
    h += float(q_gap_pt) * B.CM_PER_PT
    return h


def qctx_policy_allows_image(q: dict, cls: str) -> bool:
    pol = q.get("_image_policy", "clean_only")
    return pol == "all" or (pol == "clean_only" and cls == "clean_figure")


def simulate_pages(heights_cm: Sequence[float], usable_first_cm: float, usable_next_cm: float, breaks_before: Sequence[int]) -> List[List[int]]:
    pages: List[List[int]] = [[]]
    used = 0.0
    cap = usable_first_cm
    for idx, h in enumerate(heights_cm):
        qnum = idx + 1
        force = qnum in breaks_before
        if pages[-1] and (force or used + h > cap + 1e-6):
            pages.append([qnum])
            used = h
            cap = usable_next_cm
        else:
            pages[-1].append(qnum)
            used += h
    return pages


def choose_gap_pt(heights_at_unit: List[Tuple[float, float]], cfg: Dict[str, Any], usable_first: float, usable_next: float, breaks_before: Sequence[int]) -> Tuple[float, List[List[int]]]:
    """Choose q_gap_pt within safe bounds; never reorder, never drop questions."""
    base_gap = float(cfg["q_gap_pt"])
    candidates = sorted(set(round(base_gap * f, 2) for f in (0.68, 0.8, 0.9, 1.0, 1.1)))
    min_usable = min(usable_next, max(8.0, usable_next))
    # If a single question exceeds page height, keep gap minimal and warn later.
    best: Optional[Tuple[Tuple[float, float, float], float, List[List[int]]]] = None
    for gap in candidates:
        hs = [h0 + (h1 - h0) * (gap / base_gap) for (h0, h1) in heights_at_unit]
        pages = simulate_pages(hs, usable_first, usable_next, breaks_before)
        last_n = len(pages[-1]) if pages else 0
        orphan_pen = 1.0 if (len(pages) >= 2 and last_n == 1) else 0.0
        score = (orphan_pen, float(len(pages)), abs(gap - base_gap) * 0.01)
        if best is None or score < best[0]:
            best = (score, gap, pages)
    assert best is not None
    return best[1], best[2]


# ---------------------------------------------------------------------------
# Full document builder
# ---------------------------------------------------------------------------

def prepare_questions(spec: Dict[str, Any], base_dir: Path, notes: List[str]) -> List[Dict[str, Any]]:
    raw_qs = spec.get("questions") or []
    if not raw_qs:
        raise ValueError("exam_spec.json must contain a non-empty 'questions' array")
    corrections = spec.get("corrections") or []
    icon_map_pre = dict(B.DEFAULT_ICON_UNICODE)
    icon_map_pre.update((spec.get("icons") or {}).get("map") or {})

    prepared: List[Dict[str, Any]] = []
    all_text_for_icons: List[str] = []
    image_policy = str(spec.get("image_policy") or "clean_only")

    for idx, raw_q in enumerate(raw_qs, start=1):
        qnum = int(raw_q.get("number") or idx)
        q = apply_corrections(raw_q, qnum, corrections, notes)
        raw_stem = str(q.get("stem") or "")
        clean_stem, embedded_ans = split_embedded_answer(raw_stem)
        # Extract inline images from stem so they never print as markdown.
        stem_imgs = IMAGE_MD_RE.findall(clean_stem)
        clean_stem_no_img = IMAGE_MD_RE.sub("", clean_stem)
        # Collapse accidental hard line breaks inside Chinese words like '苹\n12' or '草\n莓'
        # ONLY where a Chinese character is directly followed by newline+1-2 chars; keep list/subq breaks.
        clean_stem_no_img = re.sub(r"[ \t]+\n[ \t]*", "\n", clean_stem_no_img).strip()

        answer = q.get("answer")
        if answer is None or (isinstance(answer, str) and not answer.strip()):
            if embedded_ans:
                answer = embedded_ans
        elif embedded_ans and q.get("append_embedded_answer", False):
            answer = (str(answer) + "\n" + embedded_ans).strip()

        # Non-mutating review notes for suspicious source data.
        if isinstance(answer, str):
            if B.latex_has_unbalanced_env(answer) or ("\\begin{array}" in answer and "\\end{array}" not in answer):
                notes.append(f"第 {qnum} 题参考答案存在未闭合的 LaTeX 环境，已做去代码符号清理，请家长核对答案数值。")
            elif "\\frac" in answer and re.search(r"答[：:]?", answer):
                notes.append(f"第 {qnum} 题参考答案被 OCR 误包成分数 \\frac{{算式}}{{答语}}，已按行展开显示。")

        explicit_blocks = q.get("blocks")
        has_explicit_blocks = bool(explicit_blocks)
        if has_explicit_blocks:
            blocks = list(explicit_blocks)
            extracted_imgs: List[Dict[str, Any]] = []
        else:
            blocks, extracted_imgs = auto_parse_blocks(clean_stem_no_img, notes)

        # Merge explicit images metadata with stem markdown images / raw_q.images.
        explicit_images = q.get("images") or []
        images_meta: List[Dict[str, Any]] = []
        for e in explicit_images:
            if isinstance(e, str):
                images_meta.append({"src": e, "classification": "unknown"})
            else:
                images_meta.append(dict(e))
        for s_url in stem_imgs + [im["src"] for im in extracted_imgs]:
            norm_url = IMAGE_MD_RE.search(s_url).group(1) if IMAGE_MD_RE.search(s_url) else s_url
            matched = None
            for m in images_meta:
                m_src = IMAGE_MD_RE.search(str(m.get("src") or ""))
                m_norm = m_src.group(1) if m_src else str(m.get("src") or "")
                if m_norm == norm_url or Path(m_norm).name == Path(norm_url).name:
                    matched = m
                    break
            if matched is None:
                images_meta.append({"src": norm_url, "classification": None})
            elif matched.get("classification") is None and q.get("image_classifications"):
                # Allow a parallel dict mapping basename -> classification.
                pass

        # Support compact 'image_classifications': {'img_xxx.jpg': 'clean_figure'}
        ic_map = q.get("image_classifications") or {}
        for m in images_meta:
            bname = Path(IMAGE_MD_RE.search(str(m["src"])).group(1) if IMAGE_MD_RE.search(str(m["src"])) else str(m["src"])).name
            if (m.get("classification") in (None, "unknown")) and bname in ic_map:
                m["classification"] = ic_map[bname]

        # Append image blocks from stem/explicit metadata unless blocks already placed an image manually.
        has_manual_image_block = any(b.get("type") == "image" for b in blocks)
        if not has_manual_image_block:
            for m in images_meta:
                blocks.append({
                    "type": "image",
                    "src": m["src"],
                    "classification": m.get("classification") or "unknown",
                    "max_width_cm": m.get("max_width_cm", 8.5),
                    "max_height_cm": m.get("max_height_cm", 5.8),
                    "note": m.get("note"),
                })

        # Report unconfirmed images when they are skipped (done at render time too, record once).
        for m in images_meta:
            cls = m.get("classification") or "unknown"
            if image_policy == "clean_only" and cls != "clean_figure":
                notes.append(
                    f"第 {qnum} 题插图未嵌入：{Path(str(m['src'])).name}（classification={cls}，"
                    f"image_policy=clean_only）。{m.get('note') or '需先用视觉工具确认无手写答案/批改痕迹并标记 clean_figure 才会嵌入。'}"
                )

        # For Q17-like clean redraw instruction, auto segment_diagram block can be passed in blocks.
        blank_hints = q.get("blanks")
        if blank_hints is None:
            blank_hints = infer_blank_hints(clean_stem_no_img + "\n" + block_texts(blocks))

        pq = dict(q)
        # Auto-parsed blocks already contain the full stem text; rendering stem again would duplicate it.
        if "include_stem" in q:
            include_stem_val = bool(q["include_stem"])
        else:
            include_stem_val = has_explicit_blocks
        pq.update({
            "include_stem": include_stem_val,
            "num": qnum,
            "stem": clean_stem_no_img,
            "_clean_stem": clean_stem_no_img,
            "_blocks": blocks,
            "_answer": answer,
            "_image_policy": image_policy,
            "_blank_hints": blank_hints,
        })
        prepared.append(pq)
        all_text_for_icons.append(clean_stem_no_img + "\n" + block_texts(blocks))

    icon_map, png_map, icon_notes = resolve_icon_map(spec, all_text_for_icons)
    notes.extend(icon_notes)
    spec["_resolved_icon_map"] = icon_map
    spec["_resolved_png_map"] = png_map
    return prepared


def build_document(spec: Dict[str, Any], prepared: Sequence[Dict[str, Any]], cfg: Dict[str, Any], doc, include_answers: bool, notes: List[str], base_dir: Path) -> None:
    q_gap = float(cfg["q_gap_pt"])
    icon_map = spec["_resolved_icon_map"]
    png_map = spec["_resolved_png_map"]
    icon_mode = str(spec.get("icon_mode") or "unicode")
    show_source_id = bool(spec.get("show_source_id", False))
    page_breaks = set(spec.get("page_break_before") or [])
    overrides = spec.get("layout") or spec.get("overrides") or {}
    line_spacing_override = overrides.get("line_spacing")

    student_fields = spec.get("student_fields")
    B.add_exam_header(
        doc, cfg,
        title=str(spec.get("title") or "错题重做练习卷"),
        subtitle=spec.get("subtitle") or None,
        show_student_bar=bool(spec.get("show_student_bar", True)),
        student_fields=student_fields,
    )

    # Optional section headings: mapping 'at_question' (1-based index) -> heading text.
    section_headings = spec.get("section_headings") or {}

    for idx, q in enumerate(prepared):
        qnum = int(q["num"])
        key = str(idx + 1)
        if key in section_headings and qnum not in page_breaks:
            B.add_section_heading(doc, cfg, str(section_headings[key]), space_before_pt=6.0 if idx else 2.0)
        elif key in section_headings and qnum in page_breaks:
            B.add_section_heading(doc, cfg, str(section_headings[key]), space_before_pt=2.0)

        force_pb = (qnum in page_breaks) or (idx + 1 in page_breaks)
        B.start_question_block(
            doc, cfg, number=None, stem="", force_page_break=force_pb,
            icon_mode=icon_mode, icon_overrides=None,
        )
        # Get last table's cell (start_question_block appends 1x1 wrapper).
        wrap_tbl = doc.tables[-1]
        cell = wrap_tbl.cell(0, 0)

        cursor = [0]
        qctx = {
            "num": qnum,
            "icon_mode": icon_mode,
            "icon_map": icon_map,
            "png_map": png_map,
            "blank_cursor": cursor,
            "blank_hints": q["_blank_hints"],
            "image_policy": q["_image_policy"],
        }
        source_id = q.get("source_id") if show_source_id else None
        rendered_stem = False
        include_stem = bool(q.get("include_stem", True))
        if include_stem and q["_clean_stem"]:
            B._add_first_paragraph_with_text(
                cell, cfg, q["_clean_stem"], number=qnum,
                blank_hints=q["_blank_hints"], blank_cursor=cursor,
                icon_mode=icon_mode, icon_map=icon_map, png_map=png_map,
                source_id=source_id, space_after=3.0,
            )
            rendered_stem = True

        qctx["reuse_first_para"] = False
        qctx["append_to_number_para"] = False
        if not rendered_stem:
            p0 = cell.paragraphs[0]
            p0.paragraph_format.space_before = Pt(0)
            p0.paragraph_format.space_after = Pt(3)
            p0.paragraph_format.line_spacing = 1.2
            rn0 = p0.add_run(f"{qnum}. ")
            B.apply_run_style(rn0, cfg, bold=True)
            if source_id:
                rs0 = p0.add_run(f"   （来源 {source_id}）")
                B.apply_run_style(rs0, cfg, size_pt=max(8.5, float(cfg["body_pt"]) - 2.5))
            qctx["append_to_number_para"] = True

        for b in q["_blocks"]:
            render_block(cell, cfg, b, qctx, notes, base_dir)
            qctx["append_to_number_para"] = False

        B.finalize_question_cell(cell)
        if idx < len(prepared) - 1:
            B.add_question_spacer(doc, cfg, q_gap)

    if include_answers:
        answers_list: List[Tuple[Any, Any]] = []
        for q in prepared:
            ans = q.get("_answer")
            sol = q.get("solution")
            origin = q.get("answer_origin")
            if isinstance(ans, dict):
                entry: Any = dict(ans)
                if sol and not entry.get("solution"):
                    entry["solution"] = sol
            else:
                entry = {"answer": str(ans) if ans is not None and str(ans).strip() else "（未提供参考答案，可由 AI 核算后填入 answer 字段）"}
                if sol:
                    entry["solution"] = str(sol)
            if origin == "ai_inferred":
                entry["answer"] = str(entry.get("answer") or "") + "（AI 核算）"
            answers_list.append((int(q["num"]), entry))
        B.add_answer_section(
            doc, cfg, answers_list,
            columns=spec.get("answers_columns", "auto"),
            title=str(spec.get("answers_title") or "参考答案"),
            icon_mode=icon_mode, icon_map=icon_map, png_map=png_map,
            include_solutions=bool(spec.get("include_solutions", True)),
        )


def run_build(spec_path: Path, out_dir: Path, render: bool = False, render_student: bool = False) -> Dict[str, Any]:
    spec_path = spec_path.resolve()
    base_dir = spec_path.parent
    spec = json.loads(spec_path.read_text(encoding="utf-8"))
    out_dir = out_dir.resolve()
    if out_dir == SKILL_ROOT or SKILL_ROOT in out_dir.parents:
        raise RuntimeError(f"Refusing to write build outputs inside skill directory {SKILL_ROOT}; choose an output directory in the workspace.")
    out_dir.mkdir(parents=True, exist_ok=True)

    notes: List[str] = list(spec.get("review_notes") or [])
    corrections = spec.get("corrections") or []
    # Track corrections that were applied inside prepare_questions (collect via temporary list).
    corr_notes: List[str] = []
    prepared = prepare_questions(spec, base_dir, corr_notes)
    # Separate review_notes supplied by caller from generated notes; both belong in 核对说明.
    review_notes_user = list(spec.get("review_notes") or [])
    notes = corr_notes + review_notes_user

    profile = str(spec.get("profile") or "primary_lower")
    compact = bool(spec.get("compact", False))
    binding = bool(spec.get("binding_margin", False))
    overrides = dict(spec.get("layout") or spec.get("overrides") or {})
    doc_tmp, cfg = B.create_exam_doc(
        profile=profile, compact=compact, binding_margin=binding,
        cjk_font=spec.get("cjk_font"), latin_font=spec.get("latin_font"),
        show_footer=True, overrides=overrides,
    )
    # Compute simulated heights for gap selection.
    unit_doc, unit_cfg = B.create_exam_doc(profile=profile, compact=compact, binding_margin=binding, overrides=overrides)
    heights_at_unit = []
    for q in prepared:
        h_unit = estimate_question_height_cm(q, unit_cfg, float(unit_cfg["q_gap_pt"]))
        hs = dict(unit_cfg)
        hs["q_gap_pt"] = float(unit_cfg["q_gap_pt"]) * 1.1
        h_hi = estimate_question_height_cm(q, hs, hs["q_gap_pt"])
        heights_at_unit.append((h_unit, h_hi))
    usable_page = 29.7 - (float(unit_cfg["margin_top_mm"]) + float(unit_cfg["margin_bottom_mm"])) / 10.0 - 0.5
    usable_first = usable_page - (2.5 if spec.get("show_student_bar", True) else 1.6) - (0.7 if spec.get("subtitle") else 0)
    breaks_before = spec.get("page_break_before") or []
    chosen_gap, sim_pages = choose_gap_pt(heights_at_unit, unit_cfg, usable_first, usable_page, breaks_before)

    if chosen_gap != float(unit_cfg["q_gap_pt"]):
        overrides["q_gap_pt"] = chosen_gap
        notes.append(f"版面预分页：为避免尾页孤题，在保持字号/填空宽度不变的前提下将题间距设为 {chosen_gap} pt。")
    # Check for oversized single questions.
    max_q_h = max((h0 for h0, _ in heights_at_unit), default=0)
    if max_q_h > usable_page:
        notes.append(f"⚠ 有单题估算高度约 {max_q_h:.1f}cm 超过单页可用高度 {usable_page:.1f}cm，Word 可能仍拆分该题；建议用 explicit blocks 精简画布高度或调整显式分页。")

    # Build student-only version first (never contains hidden answer strings in XML).
    doc_stu, cfg_stu = B.create_exam_doc(
        profile=profile, compact=compact, binding_margin=binding,
        cjk_font=spec.get("cjk_font"), latin_font=spec.get("latin_font"),
        show_footer=True, overrides=overrides,
    )
    build_document(spec, prepared, cfg_stu, doc_stu, include_answers=False, notes=notes, base_dir=base_dir)

    basename = str(spec.get("basename") or "错题重做练习卷")
    student_path = out_dir / f"{basename}-学生纯题目.docx"
    B.enforce_pure_black_docx.__globals__  # sanity reference
    doc_stu.save(str(student_path))
    B.enforce_pure_black_docx(student_path)
    stu_validation = validate_docx(student_path, expect_answers=False, expected_count=len(prepared))

    merged_path: Optional[Path] = None
    merged_validation: Optional[Dict[str, Any]] = None
    include_answers = bool(spec.get("include_answers", True))
    emit_student_copy = bool(spec.get("emit_student_copy", True)) and include_answers
    if not include_answers:
        # Single student document when answers disabled: rename semantics to plain basename.
        plain_path = out_dir / f"{basename}.docx"
        if plain_path != student_path:
            student_path.replace(plain_path)
            student_path = plain_path
            stu_validation = validate_docx(student_path, expect_answers=False, expected_count=len(prepared))

    if include_answers:
        doc_m, cfg_m = B.create_exam_doc(
            profile=profile, compact=compact, binding_margin=binding,
            cjk_font=spec.get("cjk_font"), latin_font=spec.get("latin_font"),
            show_footer=True, overrides=overrides,
        )
        build_document(spec, prepared, cfg_m, doc_m, include_answers=True, notes=notes, base_dir=base_dir)
        merged_path = out_dir / f"{basename}-含答案.docx"
        doc_m.save(str(merged_path))
        B.enforce_pure_black_docx(merged_path)
        merged_validation = validate_docx(merged_path, expect_answers=True, expected_count=len(prepared))

    # De-duplicate repeated notes while preserving order.
    dedup_notes: List[str] = []
    seen_n = set()
    for n in notes:
        if n not in seen_n:
            seen_n.add(n)
            dedup_notes.append(n)

    renders: Dict[str, Any] = {}
    render_errors: List[str] = []
    if render:
        from render_preview import render_docx
        targets: List[Tuple[str, Path]] = [("merged", merged_path)] if merged_path else [("student", student_path)]
        if render_student and merged_path:
            targets.append(("student", student_path))
        for label, p in targets:
            try:
                renders[label] = render_docx(p, out_dir / f"preview-{label}", dpi=int(spec.get("preview_dpi") or 120))
            except Exception as exc:
                render_errors.append(f"{label}: {exc}")

    missing_ans = [int(q["num"]) for q in prepared if not q.get("_answer")]
    report = {
        "ok": stu_validation["ok"] and (merged_validation["ok"] if merged_validation else True) and not render_errors,
        "student_docx": str(student_path) if (emit_student_copy or not include_answers) else None,
        "merged_docx": str(merged_path) if merged_path else None,
        "question_count": len(prepared),
        "simulated_student_pages": len(sim_pages),
        "simulated_pages_question_numbers": sim_pages,
        "chosen_q_gap_pt": chosen_gap,
        "validation": {"student": stu_validation, "merged": merged_validation},
        "missing_reference_answers": missing_ans,
        "notes": dedup_notes,
        "renders": {k: {"output_dir": v["output_dir"], "page_count": v["page_count"], "pages": v["pages"], "missing_fonts": v["missing_fonts"]} for k, v in renders.items()},
        "render_errors": render_errors,
    }
    (out_dir / "build_report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    md_lines = [
        f"# 《{spec.get('title') or basename}》核对说明（家长留存，勿发给学生）",
        "",
        f"- 题目数量：{len(prepared)} 题（顺序与原题保持一致，未自动删改或去重）",
        f"- 预分页估算：学生卷约 {len(sim_pages)} 页，每页题号分布：{sim_pages}（实际页码以 Word 打开效果为准）",
        f"- 题间距：`{chosen_gap} pt`；正文 `{cfg_stu['body_pt']} pt`（{profile}）",
        f"- 学生纯题目版：`{student_path.name}`",
    ]
    if merged_path:
        md_lines.append(f"- 含参考答案合并版：`{merged_path.name}`（答案位于独立分节，页码重新从 1 计，打印时只打前面的题目页即可）")
    md_lines += ["", "## 一、静态质检结果", ""]
    md_lines.append(f"- 学生卷校验：`{'通过' if stu_validation['ok'] else '未通过'}`")
    if merged_validation:
        md_lines.append(f"- 含答案版校验：`{'通过' if merged_validation['ok'] else '未通过'}`")
    for label, vres in (("学生卷", stu_validation), ("含答案版", merged_validation)):
        if vres and vres["errors"]:
            md_lines.append(f"- {label}错误：{vres['errors'][:10]}")

    md_lines += ["", "## 二、源数据核对与保真说明", ""]
    md_lines.append("- 默认遵循**保真原则**：不静默修改题干数字、条件和原参考答案。所有 OCR 疑点均列在下方供家长确认。")
    if missing_ans:
        md_lines.append(f"- 以下题号未提供参考答案：{missing_ans}（可由 AI 验算后写入 answer 字段并标记 answer_origin='ai_inferred'）。")
    if dedup_notes:
        md_lines += ["", "### 明细"] + [f"- {n}" for n in dedup_notes]
    else:
        md_lines.append("- 未发现需要额外说明的自动检测项。")

    md_lines += ["", "## 三、打印与再编辑提示", ""]
    md_lines += [
        "1. 纸张选择 **A4 纵向（100% 缩放 / 实际大小）**，不要选择“每张多页”或“缩放到小册子”。",
        "2. 只给孩子做练习时，直接打印《学生纯题目》版，或在合并版中只选前面的题目页页码。",
        "3. 全部文字与边框均为 `#000000` 纯黑、无灰底纹；题目均包裹在 `cantSplit` 单行表格内，不会在分页处被拦腰截断。",
        "4. 用 Microsoft Word 或 WPS 打开后可直接改字、调图、增删题目；若增删题目后题号变化，可用查找替换或让 AI 重新生成。",
    ]
    (out_dir / "核对说明.md").write_text("\n".join(md_lines) + "\n", encoding="utf-8")
    return report


def main(argv: Optional[Sequence[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="Build pure-black A4 editable Word exam papers from exam_spec.json.")
    ap.add_argument("spec", help="Path to exam_spec.json")
    ap.add_argument("-o", "--out-dir", default=None, help="Output directory (defaults to <spec_dir>/output)")
    ap.add_argument("--render", action="store_true", help="Render pages to PNG via DSH LibreOffice Kit after building")
    ap.add_argument("--render-student", action="store_true", help="Also render the student-only docx")
    args = ap.parse_args(list(argv) if argv is not None else None)

    spec_path = Path(args.spec)
    out_dir = Path(args.out_dir) if args.out_dir else (spec_path.resolve().parent / "output")
    report = run_build(spec_path, out_dir, render=args.render, render_student=args.render_student)
    summary = {k: v for k, v in report.items() if k != "notes"}
    summary["notes_count"] = len(report["notes"])
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    return 0 if report["ok"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
