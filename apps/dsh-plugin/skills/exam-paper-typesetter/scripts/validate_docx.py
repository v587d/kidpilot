"""Pure-stdlib static QA for generated exam .docx files.

Checks A4 portrait geometry, safe print margins, pure-black text/borders, white
shading, absence of Markdown/LaTeX/color-emoji residue, continuous question
numbering, cantSplit/keepNext protection, and separate answer section.
Runs on ANY Python 3 interpreter (does not import python-docx).
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional
from xml.etree import ElementTree as ET

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def w(tag: str) -> str:
    return f"{{{W_NS}}}{tag}"


LATEX_RESIDUE_RE = re.compile(
    r"(\\frac|\\begin|\\end|\\boxed|\\xrightarrow|\\text\s*\{|\\mathrm|\\times|\\div|\\left|\\right|\\quad|\$)"
)
MARKDOWN_RESIDUE_RE = re.compile(r"(!\[[^\]]*\]\([^)]*\)|\]\(|(^|\s)#{1,6}\s|\*\*[^*]+\*\*|```)")

EMOJI_RANGES = (
    (0x1F000, 0x1FAFF),
    (0x2600, 0x26FF),
    (0x2700, 0x27BF),
    (0x2B00, 0x2BFF),
)


MONOCHROME_SHAPES = set("■□★☆◆◇●○◎▲▼△▽♥♡♠♣♦")


def _find_emoji(text: str) -> List[str]:
    out = set()
    for ch in text:
        if ch in MONOCHROME_SHAPES:
            continue
        cp = ord(ch)
        for lo, hi in EMOJI_RANGES:
            if lo <= cp <= hi:
                out.add(ch)
                break
    return sorted(out)


def _para_text(p: ET.Element) -> str:
    parts: List[str] = []
    for node in p.iter():
        if node.tag == w("t") and node.text:
            parts.append(node.text)
        elif node.tag == w("tab"):
            parts.append("\t")
    return "".join(parts)


def _is_question_wrapper(tbl: ET.Element) -> bool:
    rows = tbl.findall(f"./{w('tr')}")
    cells = tbl.findall(f"./{w('tr')}/{w('tc')}")
    if len(rows) != 1 or len(cells) != 1:
        return False
    trPr = rows[0].find(w("trPr"))
    if trPr is None or trPr.find(w("cantSplit")) is None:
        return False
    p = cells[0].find(w("p"))
    if p is None:
        return False
    return bool(re.match(r"^\d+\.(?=\s|$)", _para_text(p).lstrip()))


def validate_docx(path: str | Path, expect_answers: Optional[bool] = None, expected_count: Optional[int] = None) -> Dict[str, Any]:
    p = Path(path)
    errors: List[str] = []
    warnings: List[str] = []
    stats: Dict[str, Any] = {}

    if not p.is_file():
        return {"ok": False, "errors": [f"File not found: {p}"], "warnings": [], "stats": {}}

    with zipfile.ZipFile(p, "r") as zf:
        names = set(zf.namelist())
        for required in ("[Content_Types].xml", "word/document.xml", "word/styles.xml"):
            if required not in names:
                errors.append(f"Missing required OOXML part: {required}")
        if errors:
            return {"ok": False, "errors": errors, "warnings": warnings, "stats": stats}

        xml_parts = [n for n in sorted(names) if n.startswith("word/") and n.endswith(".xml")]
        for name in xml_parts:
            data = zf.read(name)
            try:
                root = ET.fromstring(data)
            except ET.ParseError as exc:
                errors.append(f"Invalid XML in {name}: {exc}")
                continue

            # Color / border / shading checks across every Word XML part.
            for el in root.iter(w("color")):
                val = (el.get(w("val")) or "").upper()
                if val != "000000":
                    errors.append(f"{name}: w:color val={val!r} is not pure black #000000")
                for attr in ("themeColor", "themeTint", "themeShade"):
                    if el.get(w(attr)) is not None:
                        errors.append(f"{name}: w:color still carries {attr}")

            for el in root.iter(w("u")):
                c = el.get(w("color"))
                if c is not None and c.upper() != "000000":
                    errors.append(f"{name}: underline color {c} is not pure black")

            for holder_name in ("tblBorders", "tcBorders", "pBdr", "bdr"):
                for holder in root.iter(w(holder_name)):
                    for side in list(holder):
                        val = (side.get(w("val")) or "none").lower()
                        if val not in ("none", "nil"):
                            col = (side.get(w("color")) or "auto").upper()
                            if col not in ("000000", "AUTO"):
                                errors.append(f"{name}: border color {col} is not pure black")

            for shd in root.iter(w("shd")):
                fill = (shd.get(w("fill")) or "auto").upper()
                if fill not in ("FFFFFF", "AUTO"):
                    errors.append(f"{name}: shading fill {fill} is not white (grey backgrounds waste ink)")

            for hl in root.iter(w("highlight")):
                errors.append(f"{name}: w:highlight present ({hl.get(w('val'))})")

        doc_root = ET.fromstring(zf.read("word/document.xml"))

    # Page geometry on every section.
    sects = list(doc_root.iter(w("sectPr")))
    for idx, sect in enumerate(sects, start=1):
        pgSz = sect.find(w("pgSz"))
        if pgSz is None:
            errors.append(f"Section {idx} has no pgSz")
        else:
            pw = int(pgSz.get(w("w")) or 0)
            ph = int(pgSz.get(w("h")) or 0)
            orient = pgSz.get(w("orient")) or "portrait"
            if abs(pw - 11906) > 20 or abs(ph - 16838) > 20 or orient == "landscape":
                errors.append(f"Section {idx} is not A4 portrait: w={pw}, h={ph}, orient={orient} (expect 11906x16838)")
        pgMar = sect.find(w("pgMar"))
        if pgMar is not None:
            for side in ("top", "bottom", "left", "right"):
                tw = int(pgMar.get(w(side)) or 0)
                if tw < 567:  # 10 mm
                    errors.append(f"Section {idx} margin {side}={tw} twips < 10 mm minimum")

    body = doc_root.find(w("body"))
    q_numbers: List[int] = []
    q_wrapper_count = 0
    if body is not None:
        for child in list(body):
            if child.tag == w("tbl") and _is_question_wrapper(child):
                q_wrapper_count += 1
                tr = child.find(w("tr"))
                tc = tr.find(w("tc"))
                first_p = tc.find(w("p"))
                m = re.match(r"^(\d+)\.(?=\s|$)", _para_text(first_p).lstrip())
                if m:
                    q_numbers.append(int(m.group(1)))
                # Check keepNext chain across direct block paragraphs/tables.
                direct_ps = [el for el in list(tc) if el.tag == w("p")]
                meaningful_ps = []
                for pel in direct_ps:
                    txt = _para_text(pel).strip()
                    has_drawing = pel.find(f".//{w('drawing')}") is not None
                    pPr = pel.find(w("pPr"))
                    sp = pPr.find(w("spacing")) if pPr is not None else None
                    is_filler = (not txt and not has_drawing and sp is not None and sp.get(w("lineRule")) == "exact")
                    if not is_filler:
                        meaningful_ps.append(pel)
                for mp in meaningful_ps[:-1]:
                    pPr = mp.find(w("pPr"))
                    if pPr is None or pPr.find(w("keepNext")) is None:
                        warnings.append(f"Question {q_numbers[-1] if q_numbers else '?'}: a paragraph inside question wrapper lacks keepNext (cantSplit still protects the page break)")

    stats["question_count"] = len(q_numbers)
    stats["question_wrapper_tables"] = q_wrapper_count
    stats["section_count"] = len(sects)
    if expected_count is not None and len(q_numbers) != int(expected_count):
        errors.append(f"Expected {expected_count} numbered questions, found {len(q_numbers)} (numbers={q_numbers})")
    if q_numbers and q_numbers != list(range(1, len(q_numbers) + 1)):
        errors.append(f"Question numbers are not continuous 1..N: {q_numbers}")

    has_answers_heading = False
    for pel in doc_root.iter(w("p")):
        txt = _para_text(pel)
        stripped = txt.strip()
        if stripped == "参考答案" or stripped.startswith("参考答案"):
            has_answers_heading = True
        m = MARKDOWN_RESIDUE_RE.search(txt)
        if m:
            errors.append(f"Markdown residue {m.group(0)!r} in paragraph: {stripped[:80]!r}")
        m2 = LATEX_RESIDUE_RE.search(txt)
        if m2:
            errors.append(f"LaTeX residue {m2.group(0)!r} in paragraph: {stripped[:80]!r}")
        em = _find_emoji(txt)
        if em:
            errors.append(f"Unmapped emoji {em} (may print grey/blank or color glyph) in paragraph: {stripped[:80]!r}")

    if expect_answers is True:
        if len(sects) < 2:
            errors.append("Expected reference answers in a separate Word section, but found only one section")
        if not has_answers_heading:
            errors.append("Expected reference answers section heading '参考答案'")
        if sects:
            pgNum = sects[-1].find(w("pgNumType"))
            if pgNum is None or pgNum.get(w("start")) != "1":
                errors.append("Last (answers) section does not restart page numbering at 1 (w:pgNumType w:start='1')")
    elif expect_answers is False:
        if has_answers_heading:
            errors.append("Student-only copy must not contain the reference answers section")
        if len(sects) != 1:
            warnings.append(f"Student-only copy has {len(sects)} sections (expected 1)")

    return {
        "ok": len(errors) == 0,
        "errors": errors[:120],
        "warnings": warnings[:60],
        "stats": stats,
    }


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="Validate pure-black A4 exam .docx layout invariants.")
    ap.add_argument("docx")
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--expect-answers", action="store_true", default=False)
    mode.add_argument("--student-only", action="store_true", default=False)
    ap.add_argument("--expect-count", type=int, default=None)
    ap.add_argument("--json-out", default=None)
    args = ap.parse_args(argv)

    expect_answers: Optional[bool] = None
    if args.expect_answers:
        expect_answers = True
    elif args.student_only:
        expect_answers = False

    res = validate_docx(args.docx, expect_answers=expect_answers, expected_count=args.expect_count)
    if args.json_out:
        Path(args.json_out).write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0 if res["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
