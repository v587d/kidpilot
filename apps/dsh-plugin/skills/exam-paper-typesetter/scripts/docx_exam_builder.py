"""Pure-black, editable A4 Word (.docx) primitives for printable exam papers.

All visible text, formula runs, borders, underlines, and icons are forced to
pure black (#000000) and CJK fonts are bound through w:eastAsia. Layout uses
native Word paragraphs and tables so parents can edit every word in Word/WPS.
"""

from __future__ import annotations

import io
import math
import os
import re
import zipfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple, Union
from xml.sax.saxutils import escape as xml_escape

from docx import Document
from docx.enum.section import WD_SECTION
from docx.enum.table import WD_ALIGN_VERTICAL, WD_TABLE_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn
from docx.shared import Cm, Mm, Pt, RGBColor

PURE_BLACK_HEX = "000000"
PURE_BLACK = RGBColor(0x00, 0x00, 0x00)
TWIPS_PER_CM = 566.929133858
CM_PER_PT = 1.0 / 28.3464567

PROFILES: Dict[str, Dict[str, Any]] = {
    "primary_lower": {
        "body_pt": 12.0,
        "title_pt": 18.0,
        "subtitle_pt": 10.5,
        "line_spacing": 1.42,
        "q_gap_pt": 11.0,
        "blank_mult": 1.25,
        "margin_top_mm": 14.0,
        "margin_bottom_mm": 14.0,
        "margin_left_mm": 15.0,
        "margin_right_mm": 15.0,
        "default_answer_lines": 2,
        "default_line_height_cm": 0.95,
        "default_draw_height_cm": 4.6,
        "cjk_font": "Microsoft YaHei",
        "latin_font": "Arial",
    },
    "primary_upper": {
        "body_pt": 11.0,
        "title_pt": 17.0,
        "subtitle_pt": 10.0,
        "line_spacing": 1.35,
        "q_gap_pt": 10.0,
        "blank_mult": 1.15,
        "margin_top_mm": 14.0,
        "margin_bottom_mm": 14.0,
        "margin_left_mm": 15.0,
        "margin_right_mm": 15.0,
        "default_answer_lines": 2,
        "default_line_height_cm": 0.9,
        "default_draw_height_cm": 4.2,
        "cjk_font": "Microsoft YaHei",
        "latin_font": "Arial",
    },
    "secondary": {
        "body_pt": 10.5,
        "title_pt": 16.0,
        "subtitle_pt": 9.5,
        "line_spacing": 1.28,
        "q_gap_pt": 8.0,
        "blank_mult": 1.0,
        "margin_top_mm": 13.0,
        "margin_bottom_mm": 13.0,
        "margin_left_mm": 15.0,
        "margin_right_mm": 15.0,
        "default_answer_lines": 2,
        "default_line_height_cm": 0.85,
        "default_draw_height_cm": 3.8,
        "cjk_font": "SimSun",
        "latin_font": "Times New Roman",
    },
}

DEFAULT_ICON_UNICODE: Dict[str, str] = {
    "⬛": "■", "⬜": "□", "▪": "■", "▫": "□",
    "⭐": "★", "🌟": "☆", "🔶": "◆", "🔷": "◇", "🔸": "◆", "🔹": "◇",
    "⚫": "●", "⚪": "○", "🔴": "●", "🔵": "○", "🟢": "◎", "🟡": "○",
    "🔺": "▲", "🔻": "▼", "❤️": "♥", "❤": "♥", "💛": "♡", "💙": "♡",
    "♠️": "♠", "♣️": "♣", "♦️": "♦",
}

DEFAULT_ICON_PNG_SPECS: Dict[str, Tuple[str, bool]] = {
    "⬛": ("square", True), "⬜": ("square", False), "■": ("square", True), "□": ("square", False),
    "⭐": ("star", True), "🌟": ("star", False), "★": ("star", True), "☆": ("star", False),
    "🔶": ("diamond", True), "🔷": ("diamond", False), "🔸": ("diamond", True), "🔹": ("diamond", False),
    "◆": ("diamond", True), "◇": ("diamond", False), "⚫": ("circle", True), "⚪": ("circle", False),
    "●": ("circle", True), "○": ("circle", False), "🔺": ("triangle", True), "△": ("triangle", False),
    "▲": ("triangle", True), "❤️": ("heart", True), "❤": ("heart", True), "♥": ("heart", True), "♡": ("heart", False),
}

FALLBACK_SHAPES: List[str] = ["■", "★", "◆", "●", "▲", "□", "☆", "◇", "○", "△", "▼", "♥"]
GEOMETRIC_SYMBOLS = set("■□★☆◆◇●○◎▲▼△▽♥♡♠♣♦")

LATEX_SYMBOL_MAP = [
    (r"\times", "×"), (r"\div", "÷"), (r"\pm", "±"), (r"\cdot", "·"),
    (r"\leqslant", "≤"), (r"\geqslant", "≥"), (r"\leq", "≤"), (r"\geq", "≥"),
    (r"\neq", "≠"), (r"\approx", "≈"), (r"\angle", "∠"), (r"\perp", "⊥"),
    (r"\parallel", "∥"), (r"\triangle", "△"), (r"\rightarrow", "→"),
    (r"\dots", "…"), (r"\cdots", "…"), (r"\%", "%"), (r"\#", "#"), (r"\&", "&"),
]

BLANK_TYPES_CM: Dict[str, float] = {
    "sign": 0.85, "choice": 0.95, "digit": 0.95, "direction": 1.15,
    "number": 1.55, "name_zh": 1.65, "short_zh": 2.2, "phrase_zh": 4.4,
    "word_en": 2.6, "phrase_en": 4.8, "sentence_en": 8.0, "equation": 6.0,
}

TOKEN_SPLIT_RE = re.compile(
    r"(\[\[blank:[^\]]+\]\]|\\boxed\s*\{\s*\\phantom\s*\{[^{}]*\}\s*\}|\\boxed\s*\{[^{}]*\}|\\frac\s*\{[^{}]*\}\s*\{[^{}]*\}"
    r"|\$\$[\s\S]*?\$\$|\$[^$\n]+?\$|\\\([\s\S]*?\\\)"
    r"|[（\(]\s*[）\)]|_{3,}|＿{3,})"
)


BOX_TOKEN_RE = re.compile(r"\\boxed\s*\{([\s\S]*?)\}")


def cm_to_twips(cm_val: float) -> int:
    return int(round(cm_val * TWIPS_PER_CM))


def set_char_spacing_twips(run, twips: int) -> None:
    rPr = run._r.get_or_add_rPr()
    el = rPr.find(qn("w:spacing"))
    if el is None:
        el = OxmlElement("w:spacing")
        rPr.append(el)
    el.set(qn("w:val"), str(int(twips)))


def set_run_border(run, sz: int = 6, space_pt: int = 2) -> None:
    rPr = run._r.get_or_add_rPr()
    bdr = rPr.find(qn("w:bdr"))
    if bdr is None:
        bdr = OxmlElement("w:bdr")
        rPr.append(bdr)
    bdr.set(qn("w:val"), "single")
    bdr.set(qn("w:sz"), str(sz))
    bdr.set(qn("w:space"), str(space_pt))
    bdr.set(qn("w:color"), PURE_BLACK_HEX)


def _symbol_font_name() -> str:
    return "Segoe UI Symbol" if os.name == "nt" else "DejaVu Sans"


def set_rfonts(rPr, latin: str, cjk: str) -> None:
    rFonts = rPr.find(qn("w:rFonts"))
    if rFonts is None:
        rFonts = OxmlElement("w:rFonts")
        rPr.insert(0, rFonts)
    rFonts.set(qn("w:ascii"), latin)
    rFonts.set(qn("w:hAnsi"), latin)
    rFonts.set(qn("w:eastAsia"), cjk)
    rFonts.set(qn("w:cs"), latin)


def force_pure_black_rpr(rPr) -> None:
    color = rPr.find(qn("w:color"))
    if color is None:
        color = OxmlElement("w:color")
        rPr.append(color)
    color.set(qn("w:val"), PURE_BLACK_HEX)
    for attr in ("w:themeColor", "w:themeTint", "w:themeShade"):
        q = qn(attr)
        if q in color.attrib:
            del color.attrib[q]


def apply_run_style(
    run,
    cfg: Dict[str, Any],
    size_pt: Optional[float] = None,
    bold: bool = False,
    italic: bool = False,
    underline: bool = False,
    latin_font: Optional[str] = None,
    cjk_font: Optional[str] = None,
) -> None:
    """Apply dual CJK/Latin font binding, exact size, and strict #000000 color."""
    sz = float(size_pt if size_pt is not None else cfg["body_pt"])
    latin = latin_font or str(cfg["latin_font"])
    cjk = cjk_font or str(cfg["cjk_font"])
    run.font.size = Pt(sz)
    run.bold = bold
    run.italic = italic
    run.underline = underline
    run.font.color.rgb = PURE_BLACK
    rPr = run._r.get_or_add_rPr()
    set_rfonts(rPr, latin, cjk)
    force_pure_black_rpr(rPr)


def normalize_math_text(text: str) -> str:
    """Convert common LaTeX commands and keyboard operators to clean Unicode text."""
    text = (text or "").replace("\u200b", "").replace("\ufeff", "").replace("\ufe0f", "").replace("\ufe0e", "")
    text = re.sub(r"\\phantom\{[^}]*\}", "", text)
    text = re.sub(r"\\text\s*\{([^{}]*)\}", r"\1", text)
    text = re.sub(r"\\mathrm\s*\{([^{}]*)\}", r"\1", text)
    for cmd, sym in LATEX_SYMBOL_MAP:
        text = re.sub(re.escape(cmd) + r"(?![a-zA-Z])", sym, text)
    text = re.sub(r"\\[,;:!]|\s+\\(?=\s)", " ", text)
    text = text.replace("\\boxed", "")
    text = re.sub(r"(?<=[\d）\)□])\s*-\s*(?=[\d（\(])", " − ", text)
    text = re.sub(r"(?<=\d)\s*\+\s*(?=\d)", " + ", text) if "→" not in text else text
    text = re.sub(r"（(\s*)\)", r"（\1）", text)
    text = re.sub(r"\((\s*)）", r"（\1）", text)
    return text


def _frac_fallback_repl(m) -> str:
    num, den = m.group(1).strip(), m.group(2).strip()
    # OCR frequently wraps "calculation / 答：..." in a bogus \frac{...}{...}.
    if re.search(r"[一-鿿]", den) or den.startswith("答"):
        return f"{num}\n{den}"
    return f"({num})/({den})"


def clean_bare_latex_for_text(text: str) -> str:
    """Last-resort cleanup for garbled LaTeX in answers so raw commands never print."""
    s = (text or "").replace("$", "")
    s = s.replace("\\hline", " ").replace("\\qquad", "\n").replace("\\quad", " ")
    s = re.sub(r"\\(?:begin|end)\s*\{[a-zA-Z*]+\}(?:\s*\{[^{}]*\})?", " ", s)
    s = re.sub(r"\\(?:left|right)", "", s)
    s = re.sub(r"\\phantom\s*\{[^{}]*\}", "", s)
    # Apply fraction fallback twice to catch non-nested pairs cleanly.
    for _ in range(2):
        s = re.sub(r"\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}", _frac_fallback_repl, s)
    s = s.replace("\\\\", "\n").replace("\\", "")
    s = s.replace("&", " ")
    s = re.sub(r"\{([^{}]*)\}", r"\1", s)
    s = normalize_math_text(s)
    s = re.sub(r"[ \t]{2,}", " ", s)
    s = re.sub(r"\n\s*\n+", "\n", s)
    return s.strip()


def latex_has_unbalanced_env(text: str) -> bool:
    return text.count("\\begin{") != text.count("\\end{")


def normalize_icons_text(text: str, icon_map: Optional[Dict[str, str]] = None) -> str:
    mapping = dict(DEFAULT_ICON_UNICODE)
    if icon_map:
        mapping.update(icon_map)
    for src in sorted(mapping.keys(), key=len, reverse=True):
        if src in text:
            text = text.replace(src, mapping[src])
    return text.replace("\ufe0f", "").replace("\ufe0e", "")


def normalize_icons(text: str, icon_overrides: Optional[Dict[str, str]] = None) -> str:
    """Backward-compatible pure-black icon mapping helper."""
    return normalize_icons_text(text, icon_overrides)


def compute_blank(answer_type: str, expected_len: Optional[int] = None, style: str = "paren", profile: str = "primary_lower") -> str:
    """Backward-compatible text blank string (builder uses NBSP runs instead)."""
    base = BLANK_TYPES_CM.get(answer_type, 1.6)
    w = base * (1.2 if style == "paren" else 1.0)
    if expected_len:
        w = max(w * 0.7, expected_len * 0.42 + 0.4)
    if style == "box":
        return " □ "
    if style == "underline":
        return "_" * max(4, int(round(w * 4)))
    return "（" + "　" * max(1, int(round(w / 0.42))) + "）"


def render_shape_icon_png(shape: str, filled: bool = True, size_px: int = 160, stroke_ratio: float = 0.075) -> io.BytesIO:
    """Render a crisp 4x-supersampled pure-black geometric PNG icon into memory."""
    from PIL import Image, ImageDraw

    ss = size_px * 4
    img = Image.new("RGBA", (ss, ss), (255, 255, 255, 0))
    draw = ImageDraw.Draw(img)
    pad = int(ss * 0.10)
    stroke = max(2, int(ss * stroke_ratio))
    fill_color = (0, 0, 0, 255) if filled else None
    line_color = (0, 0, 0, 255)
    cx, cy = ss / 2.0, ss / 2.0
    r = (ss / 2.0) - pad
    if shape == "square":
        draw.rectangle([pad, pad, ss - pad, ss - pad], fill=fill_color, outline=line_color, width=stroke)
    elif shape == "circle":
        draw.ellipse([pad, pad, ss - pad, ss - pad], fill=fill_color, outline=line_color, width=stroke)
    elif shape in ("diamond", "triangle", "star"):
        if shape == "diamond":
            pts = [(cx, pad), (ss - pad, cy), (cx, ss - pad), (pad, cy)]
        elif shape == "triangle":
            pts = [(cx, pad), (ss - pad, ss - pad), (pad, ss - pad)]
        else:
            pts = []
            inner_r = r * 0.42
            for i in range(10):
                angle = -math.pi / 2 + i * (math.pi / 5)
                rad = r if i % 2 == 0 else inner_r
                pts.append((cx + rad * math.cos(angle), cy + rad * math.sin(angle)))
        draw.polygon(pts, fill=fill_color)
        draw.line(pts + [pts[0]], fill=line_color, width=stroke, joint="curve")
    elif shape == "heart":
        pts = []
        for deg in range(0, 360, 4):
            t = math.radians(deg)
            x = 16 * (math.sin(t) ** 3)
            y = -(13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t))
            pts.append((cx + (x / 17.5) * r, cy + (y / 17.5) * r))
        draw.polygon(pts, fill=fill_color)
        draw.line(pts + [pts[0]], fill=line_color, width=stroke, joint="curve")
    else:
        raise ValueError(f"Unsupported icon shape: {shape}")
    final = img.resize((size_px, size_px), Image.Resampling.LANCZOS)
    bg = Image.new("L", final.size, 255)
    bg.paste(final, mask=final.split()[3])
    bw = bg.point(lambda v: 0 if v < 160 else 255, mode="L")
    buf = io.BytesIO()
    bw.save(buf, format="PNG")
    buf.seek(0)
    return buf


def add_inline_blank(paragraph, width_cm: float, cfg: Dict[str, Any], kind: str = "fill", size_pt: Optional[float] = None) -> None:
    """Append a non-breaking blank run (underline, box, or in-paren space)."""
    sz = float(size_pt if size_pt is not None else cfg["body_pt"])
    w = max(0.4, float(width_cm))
    base_char_cm = sz * 0.278 * CM_PER_PT
    n = max(2, min(80, int(round(w / max(base_char_cm, 0.05)))))
    target_tw = cm_to_twips(w)
    base_tw = n * (sz * 0.278 * 20)
    extra_tw = max(0, int(round((target_tw - base_tw) / max(1, n))))
    run = paragraph.add_run("\u00a0" * n)
    apply_run_style(run, cfg, size_pt=sz, underline=(kind == "line"))
    if extra_tw > 0:
        set_char_spacing_twips(run, extra_tw if kind == "line" else min(extra_tw, 20))
    if kind == "box":
        set_run_border(run, sz=8, space_pt=2)


def blank_width_cm(hint: Any, cfg: Dict[str, Any]) -> Tuple[float, str, str]:
    """Resolve a hint into (width_cm, style, resolved_type)."""
    mult = float(cfg.get("blank_mult", 1.2))
    if isinstance(hint, dict):
        htype = str(hint.get("type") or "number")
        style = str(hint.get("style") or ("box" if htype.startswith("box") else "paren"))
        if "width_cm" in hint:
            return max(0.5, min(14.0, float(hint["width_cm"]))), style, htype
        expected_len = hint.get("len") or hint.get("expected_len")
    else:
        htype = str(hint or "number")
        style = "box" if htype.startswith("box") else "paren"
        expected_len = None

    base = BLANK_TYPES_CM.get(htype, 1.55)
    if htype in ("box_1", "box_2") or style == "box":
        side = 0.82 * mult if htype != "box_2" else 1.15 * mult
        return max(0.65, min(1.6, side)), "box", htype

    cjk_char_cm = float(cfg["body_pt"]) * CM_PER_PT
    if expected_len and isinstance(expected_len, (int, float)) and expected_len > 0:
        el = float(expected_len)
        if htype.endswith("_zh") or htype in ("direction", "name_zh"):
            w_cm = el * cjk_char_cm * 1.18 + 0.35
        elif htype.endswith("_en"):
            w_cm = el * cjk_char_cm * 0.36 + 0.5
        else:
            w_cm = el * cjk_char_cm * 0.62 + 0.45
    else:
        w_cm = base * mult

    max_w = max(2.0, min(11.0, get_content_width_cm(cfg) * 0.55))
    min_w = 0.75 if htype in ("sign", "choice", "digit") else 1.1
    return round(max(min_w, min(max_w, w_cm)), 2), style, htype


def _emit_symbol_aware(paragraph, text, cfg, size_pt, bold, italic) -> None:
    if not text:
        return
    buf: List[str] = []

    def flush() -> None:
        if buf:
            r = paragraph.add_run("".join(buf))
            apply_run_style(r, cfg, size_pt=size_pt, bold=bold, italic=italic)
            buf.clear()

    sym_pt = (float(size_pt) if size_pt else float(cfg["body_pt"])) * 1.04
    for ch in text:
        if ch in GEOMETRIC_SYMBOLS:
            flush()
            r = paragraph.add_run(ch)
            apply_run_style(r, cfg, size_pt=sym_pt, bold=bold, latin_font=_symbol_font_name(), cjk_font=_symbol_font_name())
        else:
            buf.append(ch)
    flush()


def _emit_plain_with_icons(paragraph, text: str, cfg: Dict[str, Any], size_pt: Optional[float], bold: bool, italic: bool, icon_mode: str, icon_map: Dict[str, str], png_map: Dict[str, Any]) -> None:
    if not text:
        return
    if icon_mode == "png":
        specs: Dict[str, Any] = dict(DEFAULT_ICON_PNG_SPECS)
        specs.update(png_map or {})
        tokens = [k for k in specs.keys() if k in text]
        pattern = "(" + "|".join(re.escape(k) for k in sorted(tokens, key=len, reverse=True)) + ")" if tokens else None
        parts = re.split(pattern, text) if pattern else [text]
        icon_pt = float(size_pt if size_pt is not None else cfg["body_pt"]) * 0.92
        for part in parts:
            if not part:
                continue
            if part in specs:
                spec = specs[part]
                r = paragraph.add_run()
                if isinstance(spec, (tuple, list)):
                    buf = render_shape_icon_png(spec[0], filled=bool(spec[1]))
                    r.add_picture(buf, width=Pt(icon_pt), height=Pt(icon_pt))
                elif isinstance(spec, str) and os.path.isfile(spec):
                    r.add_picture(spec, width=Pt(icon_pt))
                else:
                    r2 = paragraph.add_run(str(spec))
                    apply_run_style(r2, cfg, size_pt=size_pt, bold=bold, italic=italic)
            else:
                _emit_symbol_aware(paragraph, normalize_icons_text(part, {}), cfg, size_pt, bold, italic)
        return
    _emit_symbol_aware(paragraph, normalize_icons_text(text, icon_map), cfg, size_pt, bold, italic)


def append_omml_fraction(paragraph, num_text: str, den_text: str, cfg: Dict[str, Any], size_pt: Optional[float] = None) -> bool:
    """Append a native editable Word OMML stacked fraction when operands are simple."""
    if "\\" in num_text or "\\" in den_text:
        return False
    sz_half = int(round(float(size_pt if size_pt is not None else cfg["body_pt"]) * 2))

    def _mr(t: str) -> str:
        return (
            '<m:r><w:rPr>'
            '<w:rFonts w:ascii="Cambria Math" w:hAnsi="Cambria Math" w:cs="Cambria Math"/>'
            f'<w:color w:val="000000"/><w:sz w:val="{sz_half}"/><w:szCs w:val="{sz_half}"/>'
            f'</w:rPr><m:t>{xml_escape(t)}</m:t></m:r>'
        )

    xml = (
        f'<m:oMath {nsdecls("m", "w")}><m:f><m:num>{_mr(num_text)}</m:num>'
        f'<m:den>{_mr(den_text)}</m:den></m:f></m:oMath>'
    )
    paragraph._p.append(parse_xml(xml))
    return True


def latex_inline_to_plain(s: str) -> str:
    s = normalize_math_text(s)
    s = re.sub(r"\^\{\\circ\}", "°", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s


def append_styled_text(
    paragraph,
    text: str,
    cfg: Dict[str, Any],
    blank_hints: Optional[Sequence[Any]] = None,
    blank_cursor: Optional[List[int]] = None,
    size_pt: Optional[float] = None,
    bold: bool = False,
    italic: bool = False,
    icon_mode: str = "unicode",
    icon_map: Optional[Dict[str, str]] = None,
    png_map: Optional[Dict[str, Any]] = None,
    icon_overrides: Optional[Dict[str, Any]] = None,
) -> None:
    """Append rich text handling inline LaTeX, sized blanks, boxes, and icons."""
    umap: Dict[str, str] = dict(icon_map or {})
    pmap: Dict[str, Any] = dict(png_map or {})
    if icon_overrides:
        for k, v in icon_overrides.items():
            if isinstance(v, str) and icon_mode != "png":
                umap[k] = v
            else:
                pmap[k] = v

    cursor = blank_cursor if blank_cursor is not None else [0]
    hints = list(blank_hints or [])

    def next_hint() -> Tuple[float, str, str]:
        if cursor[0] < len(hints):
            h = hints[cursor[0]]
            cursor[0] += 1
            return blank_width_cm(h, cfg)
        return blank_width_cm("number", cfg)

    def render_blank(w: float, style: str) -> None:
        if style == "box":
            add_inline_blank(paragraph, w, cfg, kind="box", size_pt=size_pt)
        elif style in ("underline", "line"):
            add_inline_blank(paragraph, w, cfg, kind="line", size_pt=size_pt)
        else:
            r1 = paragraph.add_run("（")
            apply_run_style(r1, cfg, size_pt=size_pt, bold=bold)
            add_inline_blank(paragraph, w, cfg, kind="fill", size_pt=size_pt)
            r2 = paragraph.add_run("）")
            apply_run_style(r2, cfg, size_pt=size_pt, bold=bold)

    def emit_tokens(s: str, from_math: bool = False) -> None:
        if from_math:
            s = re.sub(r"\\xrightarrow\s*\{([^{}]*)\}", lambda m: f" ──{normalize_math_text(m.group(1))}──→ ", s)
        for tok in TOKEN_SPLIT_RE.split(s):
            if not tok:
                continue
            m = re.fullmatch(r"\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}", tok)
            if m:
                if not append_omml_fraction(paragraph, m.group(1), m.group(2), cfg, size_pt):
                    emit_tokens("(" + m.group(1) + ")/(" + m.group(2) + ")", True)
                continue
            m = BOX_TOKEN_RE.fullmatch(tok) if tok.startswith("\\boxed") else None
            if m:
                content = re.sub(r"\\phantom\s*\{[^}]*\}", "", m.group(1)).strip()
                w, _, _ = blank_width_cm("box_1", cfg)
                add_inline_blank(paragraph, max(w, len(content) * 0.42 + 0.35), cfg, kind="box", size_pt=size_pt)
                continue
            if tok.startswith("[[blank:"):
                spec = tok[len("[[blank:"):-2]
                segs = spec.split(":")
                h: Any = segs[0]
                if len(segs) > 1 and segs[1].isdigit():
                    h = {"type": segs[0], "len": int(segs[1])}
                w, style, _ = blank_width_cm(h, cfg)
                render_blank(w, style)
                continue
            if re.fullmatch(r"[（\(]\s*[）\)]", tok):
                w, style, _ = next_hint()
                render_blank(w, style)
                continue
            if re.fullmatch(r"_{3,}|＿{3,}", tok):
                w, _, _ = next_hint()
                add_inline_blank(paragraph, w, cfg, kind="line", size_pt=size_pt)
                continue
            if tok.startswith("$"):
                inner = tok[2:-2] if tok.startswith("$$") else tok[1:-1]
                emit_tokens(inner, True)
                continue
            if tok.startswith("\\("):
                emit_tokens(tok[2:-2], True)
                continue
            _emit_plain_with_icons(paragraph, normalize_math_text(tok), cfg, size_pt, bold, italic, icon_mode, umap, pmap)

    clean_in = (text or "").replace("\u200b", "").replace("\ufeff", "")
    lines_in = re.split(r"\n", clean_in)
    for idx, ln in enumerate(lines_in):
        if idx > 0:
            br = paragraph.add_run()
            apply_run_style(br, cfg, size_pt=size_pt)
            br.add_break()
        emit_tokens(ln)


def add_rich_text(paragraph, text, cfg, size_pt=None, bold=False, icon_mode="unicode", icon_overrides=None, icon_map=None, png_map=None, blank_hints=None, blank_cursor=None, italic=False):
    """Public convenience wrapper around append_styled_text."""
    append_styled_text(
        paragraph, text, cfg, blank_hints=blank_hints, blank_cursor=blank_cursor,
        size_pt=size_pt, bold=bold, italic=italic, icon_mode=icon_mode,
        icon_map=icon_map, png_map=png_map, icon_overrides=icon_overrides,
    )


def set_table_borders_none(table) -> None:
    tblPr = table._tbl.tblPr
    old = tblPr.find(qn("w:tblBorders"))
    if old is not None:
        tblPr.remove(old)
    borders = parse_xml(
        f'<w:tblBorders {nsdecls("w")}>'
        '  <w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
        '  <w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
        '  <w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
        '  <w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
        '  <w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
        '  <w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>'
        "</w:tblBorders>"
    )
    tblPr.append(borders)


def set_cell_borders(cell, top=None, bottom=None, left=None, right=None) -> None:
    """Set per-cell borders. Tuple format: (val, sz_eighths_pt, hex_color)."""
    tcPr = cell._tc.get_or_add_tcPr()
    old = tcPr.find(qn("w:tcBorders"))
    if old is not None:
        tcPr.remove(old)
    tcBorders = OxmlElement("w:tcBorders")
    for side, spec in (("top", top), ("left", left), ("bottom", bottom), ("right", right)):
        if spec is None:
            continue
        val, sz, color = spec
        el = OxmlElement(f"w:{side}")
        el.set(qn("w:val"), val)
        el.set(qn("w:sz"), str(sz))
        el.set(qn("w:space"), "0")
        el.set(qn("w:color"), color if val not in ("none", "nil") else "auto")
        tcBorders.append(el)
    tcPr.append(tcBorders)


def set_cell_margins(cell, top_tw: int = 60, bottom_tw: int = 60, left_tw: int = 90, right_tw: int = 90) -> None:
    tcPr = cell._tc.get_or_add_tcPr()
    old = tcPr.find(qn("w:tcMar"))
    if old is not None:
        tcPr.remove(old)
    tcMar = parse_xml(
        f'<w:tcMar {nsdecls("w")}>'
        f'  <w:top w:w="{top_tw}" w:type="dxa"/>'
        f'  <w:bottom w:w="{bottom_tw}" w:type="dxa"/>'
        f'  <w:left w:w="{left_tw}" w:type="dxa"/>'
        f'  <w:right w:w="{right_tw}" w:type="dxa"/>'
        "</w:tcMar>"
    )
    tcPr.append(tcMar)


def set_table_fixed_widths(table, col_widths_cm: Sequence[float], total_w_cm: Optional[float] = None) -> None:
    table.autofit = False
    tblPr = table._tbl.tblPr
    tw_values = [cm_to_twips(w) for w in col_widths_cm]
    total_tw = cm_to_twips(total_w_cm) if total_w_cm else sum(tw_values)
    old_w = tblPr.find(qn("w:tblW"))
    if old_w is not None:
        tblPr.remove(old_w)
    tblW = OxmlElement("w:tblW")
    tblW.set(qn("w:w"), str(total_tw))
    tblW.set(qn("w:type"), "dxa")
    tblPr.append(tblW)

    old_layout = tblPr.find(qn("w:tblLayout"))
    if old_layout is not None:
        tblPr.remove(old_layout)
    tblLayout = OxmlElement("w:tblLayout")
    tblLayout.set(qn("w:type"), "fixed")
    tblPr.append(tblLayout)

    tblGrid = table._tbl.tblGrid
    if tblGrid is not None:
        for child in list(tblGrid):
            tblGrid.remove(child)
        for w in tw_values:
            gc = OxmlElement("w:gridCol")
            gc.set(qn("w:w"), str(w))
            tblGrid.append(gc)

    for row in table.rows:
        for idx, w in enumerate(col_widths_cm):
            if idx < len(row.cells):
                tcPr = row.cells[idx]._tc.get_or_add_tcPr()
                old_tcW = tcPr.find(qn("w:tcW"))
                if old_tcW is not None:
                    tcPr.remove(old_tcW)
                tcW = OxmlElement("w:tcW")
                tcW.set(qn("w:w"), str(cm_to_twips(w)))
                tcW.set(qn("w:type"), "dxa")
                tcPr.append(tcW)


def set_row_cant_split(row) -> None:
    trPr = row._tr.get_or_add_trPr()
    if trPr.find(qn("w:cantSplit")) is None:
        trPr.append(OxmlElement("w:cantSplit"))


def set_row_header(row) -> None:
    trPr = row._tr.get_or_add_trPr()
    if trPr.find(qn("w:tblHeader")) is None:
        trPr.append(OxmlElement("w:tblHeader"))


def set_row_height(row, height_cm: float, rule: str = "atLeast") -> None:
    trPr = row._tr.get_or_add_trPr()
    old = trPr.find(qn("w:trHeight"))
    if old is not None:
        trPr.remove(old)
    el = OxmlElement("w:trHeight")
    el.set(qn("w:val"), str(cm_to_twips(height_cm)))
    el.set(qn("w:hRule"), rule)
    trPr.append(el)


def _ensure_trailing_paragraph(container) -> None:
    """Word requires a <w:p> after a nested <w:tbl> inside a <w:tc>."""
    if hasattr(container, "_tc") and container._tc[-1].tag != qn("w:p"):
        p = container.add_paragraph()
        _set_exact_line_p(p._p, 2.0)


def set_para_flag(paragraph, tag: str, enabled: bool = True) -> None:
    pPr = paragraph._p.get_or_add_pPr()
    el = pPr.find(qn(tag))
    if enabled and el is None:
        el = OxmlElement(tag)
        pPr.append(el)
    elif not enabled and el is not None:
        pPr.remove(el)


def _set_exact_line_p(p_el, line_pt: float) -> None:
    pPr = p_el.find(qn("w:pPr"))
    if pPr is None:
        pPr = OxmlElement("w:pPr")
        p_el.insert(0, pPr)
    for child in list(pPr):
        if child.tag in (qn("w:spacing"), qn("w:rPr"), qn("w:keepNext"), qn("w:keepLines"), qn("w:widowControl")):
            pPr.remove(child)
    sp = OxmlElement("w:spacing")
    sp.set(qn("w:before"), "0")
    sp.set(qn("w:after"), "0")
    sp.set(qn("w:line"), str(int(round(line_pt * 20))))
    sp.set(qn("w:lineRule"), "exact")
    pPr.append(sp)
    wc = OxmlElement("w:widowControl")
    wc.set(qn("w:val"), "0")
    pPr.append(wc)
    rPr = OxmlElement("w:rPr")
    sz = OxmlElement("w:sz")
    sz.set(qn("w:val"), str(max(2, int(round(line_pt * 2)))))
    rPr.append(sz)
    pPr.append(rPr)


def _set_exact_line_paragraph(p, line_pt: float) -> None:
    _set_exact_line_p(p._p, line_pt)


def finalize_question_cell(cell) -> None:
    """Chain paragraphs within a question and keep lines together; release at end."""
    _ensure_trailing_paragraph(cell)
    paras = list(cell._tc.iter(qn("w:p")))
    last = paras[-1]
    last_txt = "".join(t.text or "" for t in last.iter(qn("w:t")))
    is_filler = (not last_txt.strip()) and last.getparent().getparent().tag == qn("w:tc") and cell._tc[-1] is last and len(cell._tc) >= 2 and cell._tc[-2].tag == qn("w:tbl")
    for idx, p_el in enumerate(paras):
        pPr = p_el.find(qn("w:pPr"))
        if pPr is None:
            pPr = OxmlElement("w:pPr")
            p_el.insert(0, pPr)
        if pPr.find(qn("w:keepLines")) is None:
            pPr.append(OxmlElement("w:keepLines"))
        keep = pPr.find(qn("w:keepNext"))
        should_keep = idx < len(paras) - 1 if not is_filler else idx < len(paras) - 2
        # If trailing filler paragraph follows a nested table, chain content into it so tail never splits from table.
        if is_filler and idx == len(paras) - 2:
            should_keep = True
        if should_keep and keep is None:
            pPr.append(OxmlElement("w:keepNext"))
        elif not should_keep and keep is not None:
            pPr.remove(keep)


def _add_xml_field(paragraph, field_name: str, cfg: Dict[str, Any], size_pt: float = 9.0) -> None:
    r_begin = paragraph.add_run()
    apply_run_style(r_begin, cfg, size_pt=size_pt)
    fc1 = OxmlElement("w:fldChar")
    fc1.set(qn("w:fldCharType"), "begin")
    r_begin._r.append(fc1)
    r_instr = paragraph.add_run()
    apply_run_style(r_instr, cfg, size_pt=size_pt)
    it = OxmlElement("w:instrText")
    it.set(qn("xml:space"), "preserve")
    it.text = f" {field_name} "
    r_instr._r.append(it)
    r_sep = paragraph.add_run()
    apply_run_style(r_sep, cfg, size_pt=size_pt)
    fc2 = OxmlElement("w:fldChar")
    fc2.set(qn("w:fldCharType"), "separate")
    r_sep._r.append(fc2)
    r_txt = paragraph.add_run("1")
    apply_run_style(r_txt, cfg, size_pt=size_pt)
    r_end = paragraph.add_run()
    apply_run_style(r_end, cfg, size_pt=size_pt)
    fc3 = OxmlElement("w:fldChar")
    fc3.set(qn("w:fldCharType"), "end")
    r_end._r.append(fc3)


def get_content_width_cm(cfg: Dict[str, Any]) -> float:
    return round(21.0 - (float(cfg["margin_left_mm"]) + float(cfg["margin_right_mm"])) / 10.0, 2)


def apply_section_page_setup(sec, cfg: Dict[str, Any]) -> None:
    sec.page_width = Mm(210)
    sec.page_height = Mm(297)
    sec.top_margin = Mm(float(cfg["margin_top_mm"]))
    sec.bottom_margin = Mm(float(cfg["margin_bottom_mm"]))
    sec.left_margin = Mm(float(cfg["margin_left_mm"]))
    sec.right_margin = Mm(float(cfg["margin_right_mm"]))
    sec.header_distance = Mm(7)
    sec.footer_distance = Mm(7)


def create_exam_doc(
    profile: str = "primary_lower",
    compact: bool = False,
    binding_margin: bool = False,
    cjk_font: Optional[str] = None,
    latin_font: Optional[str] = None,
    show_footer: bool = True,
    overrides: Optional[Dict[str, Any]] = None,
) -> Tuple[Document, Dict[str, Any]]:
    """Create a pure-black A4 portrait Word document configured for printing."""
    if profile not in PROFILES:
        raise ValueError(f"Unknown profile: {profile}. Choose from {list(PROFILES.keys())}")
    cfg: Dict[str, Any] = dict(PROFILES[profile])
    cfg["profile_name"] = profile
    if binding_margin:
        cfg["margin_left_mm"] = 22.0
        cfg["margin_right_mm"] = 14.0
    if compact:
        cfg["margin_top_mm"] = 12.0
        cfg["margin_bottom_mm"] = 12.0
        cfg["q_gap_pt"] = round(float(cfg["q_gap_pt"]) * 0.75, 1)
        cfg["line_spacing"] = round(max(1.22, float(cfg["line_spacing"]) - 0.12), 2)
    if overrides:
        for k, v in overrides.items():
            if k in cfg and v is not None:
                cfg[k] = v
    if cjk_font:
        cfg["cjk_font"] = cjk_font
    if latin_font:
        cfg["latin_font"] = latin_font

    doc = Document()
    apply_section_page_setup(doc.sections[0], cfg)
    for style_name in ("Normal", "Heading 1", "Heading 2", "Heading 3", "Title"):
        if style_name in doc.styles:
            st = doc.styles[style_name]
            st.font.color.rgb = PURE_BLACK
            rPr = st.element.get_or_add_rPr()
            set_rfonts(rPr, str(cfg["latin_font"]), str(cfg["cjk_font"]))
            force_pure_black_rpr(rPr)
    normal = doc.styles["Normal"]
    normal.font.size = Pt(float(cfg["body_pt"]))
    normal.paragraph_format.space_before = Pt(0)
    normal.paragraph_format.space_after = Pt(0)
    normal.paragraph_format.line_spacing = float(cfg["line_spacing"])

    if show_footer:
        fp = doc.sections[0].footer.paragraphs[0]
        fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
        fp.paragraph_format.space_before = Pt(0)
        fp.paragraph_format.space_after = Pt(0)
        r1 = fp.add_run("第 ")
        apply_run_style(r1, cfg, size_pt=9.0)
        _add_xml_field(fp, "PAGE", cfg, size_pt=9.0)
        r2 = fp.add_run(" 页")
        apply_run_style(r2, cfg, size_pt=9.0)
    return doc, cfg


def add_exam_header(
    doc: Document,
    cfg: Dict[str, Any],
    title: str,
    subtitle: Optional[str] = None,
    show_student_bar: bool = True,
    student_fields: Optional[Sequence[str]] = None,
) -> None:
    pt = doc.add_paragraph()
    pt.alignment = WD_ALIGN_PARAGRAPH.CENTER
    pt.paragraph_format.space_before = Pt(0)
    pt.paragraph_format.space_after = Pt(4 if (subtitle or show_student_bar) else 8)
    pt.paragraph_format.keep_with_next = True
    append_styled_text(pt, title, cfg, size_pt=float(cfg["title_pt"]), bold=True)

    if subtitle:
        ps = doc.add_paragraph()
        ps.alignment = WD_ALIGN_PARAGRAPH.CENTER
        ps.paragraph_format.space_before = Pt(0)
        ps.paragraph_format.space_after = Pt(5)
        ps.paragraph_format.keep_with_next = True
        append_styled_text(ps, subtitle, cfg, size_pt=float(cfg["subtitle_pt"]))

    if show_student_bar:
        fields = list(student_fields or ["姓名", "班级", "日期", "用时", "得分"])
        cw = get_content_width_cm(cfg)
        tbl = doc.add_table(rows=1, cols=1)
        tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
        set_table_borders_none(tbl)
        set_table_fixed_widths(tbl, [cw])
        set_row_cant_split(tbl.rows[0])
        c = tbl.cell(0, 0)
        set_cell_margins(c, top_tw=40, bottom_tw=70, left_tw=30, right_tw=30)
        set_cell_borders(c, bottom=("single", 8, PURE_BLACK_HEX))
        p = c.paragraphs[0]
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.line_spacing = 1.2
        for idx, label in enumerate(fields):
            if idx:
                sp = p.add_run("    ")
                apply_run_style(sp, cfg, size_pt=float(cfg["subtitle_pt"]))
            rl = p.add_run(f"{label}：")
            apply_run_style(rl, cfg, size_pt=float(cfg["subtitle_pt"]))
            w = (cw - len(fields) * 1.9 - (len(fields) - 1) * 1.2) / max(1, len(fields))
            add_inline_blank(p, max(1.3, w), cfg, kind="line", size_pt=float(cfg["subtitle_pt"]))
        sp = doc.add_paragraph()
        _set_exact_line_paragraph(sp, 6.0)
        sp.paragraph_format.keep_with_next = True


def add_section_heading(doc: Document, cfg: Dict[str, Any], text: str, space_before_pt: float = 8.0):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(space_before_pt)
    p.paragraph_format.space_after = Pt(4)
    p.paragraph_format.keep_with_next = True
    p.paragraph_format.keep_together = True
    append_styled_text(p, text, cfg, size_pt=float(cfg["body_pt"]) + 1.0, bold=True)
    return p


def add_question_spacer(doc: Document, cfg: Dict[str, Any], height_pt: Optional[float] = None) -> None:
    gap = float(height_pt if height_pt is not None else cfg["q_gap_pt"])
    p = doc.add_paragraph()
    _set_exact_line_paragraph(p, max(3.0, gap))


def start_question_block(
    doc: Document,
    cfg: Dict[str, Any],
    number: Optional[Union[int, str]] = None,
    stem: str = "",
    force_page_break: bool = False,
    icon_mode: str = "unicode",
    icon_overrides: Optional[Dict[str, Any]] = None,
    blank_hints: Optional[Sequence[Any]] = None,
    source_id: Optional[str] = None,
):
    if force_page_break:
        pb = doc.add_paragraph()
        _set_exact_line_paragraph(pb, 2.0)
        set_para_flag(pb, "w:pageBreakBefore", True)

    cw = get_content_width_cm(cfg)
    wrap = doc.add_table(rows=1, cols=1)
    wrap.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders_none(wrap)
    set_table_fixed_widths(wrap, [cw])
    set_row_cant_split(wrap.rows[0])

    cell = wrap.cell(0, 0)
    set_cell_margins(cell, top_tw=20, bottom_tw=20, left_tw=0, right_tw=0)
    p = cell.paragraphs[0]
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(3)
    p.paragraph_format.line_spacing = float(cfg["line_spacing"])
    if number is not None:
        rn = p.add_run(f"{number}. ")
        apply_run_style(rn, cfg, bold=True)
    if stem:
        add_rich_text(p, stem, cfg, icon_mode=icon_mode, icon_overrides=icon_overrides, blank_hints=blank_hints, blank_cursor=[0])
    if source_id:
        rs = p.add_run(f"   （来源 {source_id}）")
        apply_run_style(rs, cfg, size_pt=max(8.5, float(cfg["body_pt"]) - 2.5))
    return cell


def _add_first_paragraph_with_text(cell, cfg, text, bold=False, align=None, space_after=3, size_pt=None, blank_hints=None, blank_cursor=None, icon_mode="unicode", icon_map=None, png_map=None, number=None, source_id=None):
    p = cell.paragraphs[0] if len(cell.paragraphs) == 1 and not cell.paragraphs[0].text and len(cell._tc) <= 2 else cell.add_paragraph()
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(space_after)
    p.paragraph_format.line_spacing = float(cfg["line_spacing"])
    if align is not None:
        p.alignment = align
    if number is not None:
        rn = p.add_run(f"{number}. ")
        apply_run_style(rn, cfg, size_pt=size_pt, bold=True)
    if text:
        add_rich_text(p, text, cfg, size_pt=size_pt, bold=bold, icon_mode=icon_mode, icon_map=icon_map, png_map=png_map, blank_hints=blank_hints, blank_cursor=blank_cursor)
    if source_id:
        rs = p.add_run(f"   （来源 {source_id}）")
        apply_run_style(rs, cfg, size_pt=max(8.5, float(cfg["body_pt"]) - 2.5))
    return p


def add_data_table(
    cell,
    cfg: Dict[str, Any],
    headers: Sequence[str],
    rows: Sequence[Sequence[str]],
    col_widths_cm: Optional[Sequence[float]] = None,
    align: str = "center",
    max_width_cm: Optional[float] = None,
    icon_mode: str = "unicode",
    icon_map: Optional[Dict[str, str]] = None,
    png_map: Optional[Dict[str, Any]] = None,
    blank_hints: Optional[Sequence[Any]] = None,
    blank_cursor: Optional[List[int]] = None,
    allow_blanks: bool = False,
):
    ncols = max(len(headers), max((len(r) for r in rows), default=0))
    if ncols == 0:
        return None
    cw_avail = max_width_cm or (get_content_width_cm(cfg) - 0.8)
    if col_widths_cm is None:
        col_widths_cm = [round(cw_avail / ncols, 2)] * ncols
    total_w = sum(col_widths_cm)
    max_w = get_content_width_cm(cfg) - 0.2
    if total_w > max_w:
        scale = max_w / total_w
        col_widths_cm = [w * scale for w in col_widths_cm]
        total_w = sum(col_widths_cm)

    align_enum = {"left": WD_ALIGN_PARAGRAPH.LEFT, "center": WD_ALIGN_PARAGRAPH.CENTER, "right": WD_ALIGN_PARAGRAPH.RIGHT}.get(align, WD_ALIGN_PARAGRAPH.CENTER)
    tbl = cell.add_table(rows=1 + len(rows), cols=ncols)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders_none(tbl)
    set_table_fixed_widths(tbl, col_widths_cm, total_w_cm=total_w)

    hdr_row = tbl.rows[0]
    set_row_header(hdr_row)
    set_row_cant_split(hdr_row)
    set_row_height(hdr_row, 0.85, rule="atLeast")
    for j in range(ncols):
        htext = str(headers[j]) if j < len(headers) else ""
        c = hdr_row.cells[j]
        c.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
        set_cell_margins(c, top_tw=65, bottom_tw=65, left_tw=90, right_tw=90)
        set_cell_borders(c, top=("single", 12, PURE_BLACK_HEX), bottom=("single", 8, PURE_BLACK_HEX), left=("single", 4, PURE_BLACK_HEX), right=("single", 4, PURE_BLACK_HEX))
        p = c.paragraphs[0]
        p.alignment = align_enum
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.line_spacing = 1.15
        if allow_blanks:
            add_rich_text(p, htext, cfg, bold=True, icon_mode=icon_mode, icon_map=icon_map, png_map=png_map, blank_hints=blank_hints, blank_cursor=blank_cursor)
        else:
            _emit_plain_with_icons(p, normalize_math_text(htext), cfg, None, True, False, icon_mode, icon_map or {}, png_map or {})

    for i, rdata in enumerate(rows):
        row = tbl.rows[1 + i]
        set_row_cant_split(row)
        set_row_height(row, 0.82, rule="atLeast")
        is_last = i == len(rows) - 1
        for j in range(ncols):
            val = str(rdata[j]) if j < len(rdata) else ""
            c = row.cells[j]
            c.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            set_cell_margins(c, top_tw=65, bottom_tw=65, left_tw=90, right_tw=90)
            set_cell_borders(
                c,
                top=("single", 4, PURE_BLACK_HEX),
                bottom=("single", 12 if is_last else 4, PURE_BLACK_HEX),
                left=("single", 4, PURE_BLACK_HEX),
                right=("single", 4, PURE_BLACK_HEX),
            )
            p = c.paragraphs[0]
            p.alignment = align_enum
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.15
            if allow_blanks:
                add_rich_text(p, val, cfg, icon_mode=icon_mode, icon_map=icon_map, png_map=png_map, blank_hints=blank_hints, blank_cursor=blank_cursor)
            else:
                _emit_plain_with_icons(p, normalize_math_text(val), cfg, None, False, False, icon_mode, icon_map or {}, png_map or {})
    _ensure_trailing_paragraph(cell)
    return tbl


_ARROW_PNG_CACHE: Optional[io.BytesIO] = None


def render_arrow_png() -> io.BytesIO:
    """Draw a continuous pure-black right arrow PNG (font-independent, never broken)."""
    global _ARROW_PNG_CACHE
    if _ARROW_PNG_CACHE is not None:
        _ARROW_PNG_CACHE.seek(0)
        return _ARROW_PNG_CACHE
    from PIL import Image, ImageDraw
    W, H = 1200, 260
    img = Image.new("L", (W, H), 255)
    draw = ImageDraw.Draw(img)
    cy = H // 2
    lw = 24
    head_w = 210
    head_h = 130
    draw.line([(20, cy), (W - head_w + 40, cy)], fill=0, width=lw)
    draw.polygon([(W - head_w, cy - head_h), (W - 20, cy), (W - head_w, cy + head_h)], fill=0)
    final = img.resize((W // 3, H // 3), Image.Resampling.LANCZOS)
    bw = final.point(lambda v: 0 if v < 150 else 255, mode="1")
    buf = io.BytesIO()
    bw.save(buf, format="PNG", optimize=True)
    _ARROW_PNG_CACHE = buf
    buf.seek(0)
    return buf


def add_chain_calc(cell, cfg: Dict[str, Any], start_val: str, steps: Sequence[Tuple[str, str]], label: Optional[str] = None, icon_mode: str = "unicode", icon_map=None, png_map=None, col_template: Optional[Sequence[float]] = None):
    """Render one chain calculation with operator label above crisp arrow."""
    max_steps = len(steps)
    label_w = max(1.2, len(str(label)) * 0.36 + 0.3) if label else 0.0
    start_w = max(1.15, 0.4 * len(start_val) + 0.4)
    widths: List[float] = ([label_w] if label else []) + [start_w]
    for _ in range(max_steps):
        widths.extend([1.85, 1.12])
    total_w = min(get_content_width_cm(cfg) - 0.3, sum(widths))
    scale = total_w / sum(widths)
    widths = [round(w * scale, 2) for w in widths]

    tbl = cell.add_table(rows=2, cols=len(widths))
    tbl.alignment = WD_TABLE_ALIGNMENT.LEFT
    set_table_borders_none(tbl)
    set_table_fixed_widths(tbl, widths, total_w_cm=total_w)
    for r in tbl.rows:
        set_row_cant_split(r)
    set_row_height(tbl.rows[0], 0.5, rule="atLeast")
    set_row_height(tbl.rows[1], 0.82, rule="atLeast")

    col_idx = 0
    if label:
        lc = tbl.cell(0, col_idx)
        lc2 = tbl.cell(1, col_idx)
        lc.merge(lc2)
        lc.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
        set_cell_margins(lc, top_tw=10, bottom_tw=10, left_tw=0, right_tw=30)
        lp = lc.paragraphs[0]
        lp.alignment = WD_ALIGN_PARAGRAPH.LEFT
        _emit_plain_with_icons(lp, label, cfg, None, False, False, icon_mode, icon_map or {}, png_map or {})
        col_idx += 1

    sc = tbl.cell(1, col_idx)
    sc.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
    set_cell_margins(sc, top_tw=10, bottom_tw=10, left_tw=20, right_tw=20)
    sp = sc.paragraphs[0]
    sp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    _emit_plain_with_icons(sp, start_val, cfg, float(cfg["body_pt"]) + 0.5, False, False, icon_mode, icon_map or {}, png_map or {})
    col_idx += 1

    for op_text, target in steps:
        op_cell = tbl.cell(0, col_idx)
        op_cell.vertical_alignment = WD_ALIGN_VERTICAL.BOTTOM
        set_cell_margins(op_cell, top_tw=0, bottom_tw=0, left_tw=10, right_tw=10)
        op_p = op_cell.paragraphs[0]
        op_p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        op_p.paragraph_format.space_after = Pt(0)
        op_p.paragraph_format.line_spacing = 1.0
        _emit_plain_with_icons(op_p, normalize_math_text(op_text), cfg, max(9.0, float(cfg["body_pt"]) - 1.0), False, False, icon_mode, icon_map or {}, png_map or {})

        ar_cell = tbl.cell(1, col_idx)
        ar_cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
        set_cell_margins(ar_cell, top_tw=0, bottom_tw=20, left_tw=5, right_tw=5)
        ar_p = ar_cell.paragraphs[0]
        ar_p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        ar_p.paragraph_format.space_before = Pt(0)
        ar_p.paragraph_format.space_after = Pt(0)
        ar_p.paragraph_format.line_spacing = 1.0
        r = ar_p.add_run()
        apply_run_style(r, cfg, size_pt=float(cfg["body_pt"]))
        arrow_w = max(1.0, widths[col_idx] - 0.3)
        r.add_picture(render_arrow_png(), width=Cm(arrow_w), height=Cm(0.34))
        col_idx += 1

        tc = tbl.cell(1, col_idx)
        tc.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
        set_cell_margins(tc, top_tw=20, bottom_tw=20, left_tw=20, right_tw=20)
        clean_target = "" if target.strip() in ("", "□") else target.strip()
        b = ("single", 8, PURE_BLACK_HEX)
        set_cell_borders(tc, top=b, bottom=b, left=b, right=b)
        tp = tc.paragraphs[0]
        tp.alignment = WD_ALIGN_PARAGRAPH.CENTER
        if clean_target:
            _emit_plain_with_icons(tp, clean_target, cfg, None, False, False, icon_mode, icon_map or {}, png_map or {})
        col_idx += 1

    _ensure_trailing_paragraph(cell)
    return tbl


def add_vertical_calc_group(cell, cfg: Dict[str, Any], items: Sequence[Tuple[Sequence[str], Union[str, Sequence[str]], Sequence[str]]], digit_col_cm: float = 0.92, spacer_cm: float = 1.8):
    max_cols = max(max(len(top), len(res)) for top, _, res in items)
    for _, b, _ in items:
        if isinstance(b, (list, tuple)):
            max_cols = max(max_cols, len(b))
        else:
            bb = re.sub(r"\s+", "", b)
            if bb[:1] in ("+", "-", "−", "×"):
                bb = bb[1:]
            max_cols = max(max_cols, len(bb))
    widths: List[float] = []
    for idx in range(len(items)):
        if idx > 0:
            widths.append(spacer_cm)
        widths.append(0.78)
        widths.extend([digit_col_cm] * max_cols)

    tbl = cell.add_table(rows=3, cols=len(widths))
    tbl.alignment = WD_TABLE_ALIGNMENT.LEFT
    set_table_borders_none(tbl)
    set_table_fixed_widths(tbl, widths, total_w_cm=min(sum(widths), get_content_width_cm(cfg) - 0.3))
    for r in tbl.rows:
        set_row_cant_split(r)
        set_row_height(r, 0.92, rule="atLeast")

    cur_col = 0
    for idx, (top_vals, bottom_val, res_vals) in enumerate(items):
        if idx > 0:
            cur_col += 1
        op_char = ""
        if isinstance(bottom_val, str):
            bot_body = re.sub(r"\s+", "", bottom_val)
            if bot_body and bot_body[0] in ("+", "-", "−", "×"):
                op_char = "−" if bot_body[0] == "-" else bot_body[0]
                bot_body = bot_body[1:]
            bot_digits = list(bot_body)
        else:
            bot_digits = [str(x).strip() for x in bottom_val]
            if bot_digits and bot_digits[0] in ("+", "-", "−", "×"):
                op_char = "−" if bot_digits[0] == "-" else bot_digits[0]
                bot_digits = bot_digits[1:]

        top_padded = [""] * (max_cols - len(top_vals)) + list(top_vals)
        bot_padded = [""] * (max_cols - len(bot_digits)) + bot_digits
        res_padded = [""] * (max_cols - len(res_vals)) + list(res_vals)

        def _write_digit_cell(r_idx: int, c_idx: int, val: str, bottom_bar: bool = False) -> None:
            dc = tbl.cell(r_idx, c_idx)
            dc.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            set_cell_margins(dc, top_tw=20, bottom_tw=20, left_tw=20, right_tw=20)
            p = dc.paragraphs[0]
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = 1.0
            if val.strip() == "□":
                b = ("single", 6, PURE_BLACK_HEX)
                set_cell_borders(dc, top=b, bottom=(("single", 12, PURE_BLACK_HEX) if bottom_bar else b), left=b, right=b)
            else:
                if bottom_bar:
                    set_cell_borders(dc, bottom=("single", 12, PURE_BLACK_HEX))
                if val.strip():
                    _emit_plain_with_icons(p, val.strip(), cfg, float(cfg["body_pt"]) + 1.0, False, False, "unicode", {}, {})

        op_cell = tbl.cell(1, cur_col)
        op_cell.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
        set_cell_borders(op_cell, bottom=("single", 12, PURE_BLACK_HEX))
        op_p = op_cell.paragraphs[0]
        op_p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        if op_char:
            _emit_plain_with_icons(op_p, op_char, cfg, float(cfg["body_pt"]) + 1.0, False, False, "unicode", {}, {})
        for d in range(max_cols):
            _write_digit_cell(0, cur_col + 1 + d, top_padded[d], bottom_bar=False)
            _write_digit_cell(1, cur_col + 1 + d, bot_padded[d], bottom_bar=True)
            _write_digit_cell(2, cur_col + 1 + d, res_padded[d], bottom_bar=False)
        cur_col += 1 + max_cols
    _ensure_trailing_paragraph(cell)
    return tbl


def add_aligned_columns(cell, cfg: Dict[str, Any], columns_lines: Sequence[Sequence[str]], icon_mode: str = "unicode", icon_map=None, png_map=None, blank_hints=None, blank_cursor=None, row_heights_cm: Optional[Sequence[float]] = None):
    ncols = len(columns_lines)
    cw = get_content_width_cm(cfg) - 0.3
    widths = [round(cw / ncols, 2)] * ncols
    nrows = max(len(col) for col in columns_lines)
    tbl = cell.add_table(rows=nrows, cols=ncols)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders_none(tbl)
    set_table_fixed_widths(tbl, widths, total_w_cm=cw)
    for r in range(nrows):
        set_row_cant_split(tbl.rows[r])
        if row_heights_cm and r < len(row_heights_cm):
            set_row_height(tbl.rows[r], float(row_heights_cm[r]), rule="atLeast")
        for c in range(ncols):
            tc = tbl.cell(r, c)
            tc.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            set_cell_margins(tc, top_tw=35, bottom_tw=35, left_tw=20, right_tw=60)
            p = tc.paragraphs[0]
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = float(cfg["line_spacing"])
            if r < len(columns_lines[c]) and columns_lines[c][r]:
                add_rich_text(p, columns_lines[c][r], cfg, icon_mode=icon_mode, icon_map=icon_map, png_map=png_map, blank_hints=blank_hints, blank_cursor=blank_cursor)
    _ensure_trailing_paragraph(cell)
    return tbl


def add_options_grid(cell, cfg: Dict[str, Any], options: Sequence[str], icon_mode: str = "unicode", icon_map=None, png_map=None, cols: Optional[int] = None, blank_hints=None, blank_cursor=None):
    if not options:
        return

    def _disp_w(s: str) -> float:
        return sum(1.0 if ord(ch) > 127 else 0.55 for ch in s)

    max_w = max(_disp_w(o) for o in options)
    if cols:
        ncols = max(1, min(int(cols), len(options)))
    elif len(options) <= 4 and max_w <= 9.0:
        ncols = min(4, len(options))
    elif max_w <= 20.0:
        ncols = 2
    else:
        ncols = 1

    if ncols == 1:
        for opt in options:
            p = cell.add_paragraph()
            p.paragraph_format.left_indent = Cm(0.7)
            p.paragraph_format.first_line_indent = Cm(-0.7)
            p.paragraph_format.space_before = Pt(1.5)
            p.paragraph_format.space_after = Pt(2)
            p.paragraph_format.line_spacing = float(cfg["line_spacing"])
            add_rich_text(p, opt, cfg, icon_mode=icon_mode, icon_map=icon_map, png_map=png_map, blank_hints=blank_hints, blank_cursor=blank_cursor)
        return

    nrows = int(math.ceil(len(options) / ncols))
    cw = get_content_width_cm(cfg) - 0.4
    col_w = round(cw / ncols, 2)
    tbl = cell.add_table(rows=nrows, cols=ncols)
    tbl.alignment = WD_TABLE_ALIGNMENT.LEFT
    set_table_borders_none(tbl)
    set_table_fixed_widths(tbl, [col_w] * ncols, total_w_cm=cw)
    idx = 0
    for r in range(nrows):
        set_row_cant_split(tbl.rows[r])
        for c in range(ncols):
            tc = tbl.cell(r, c)
            tc.vertical_alignment = WD_ALIGN_VERTICAL.CENTER
            set_cell_margins(tc, top_tw=25, bottom_tw=25, left_tw=30, right_tw=40)
            p = tc.paragraphs[0]
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            p.paragraph_format.line_spacing = float(cfg["line_spacing"])
            if idx < len(options):
                add_rich_text(p, options[idx], cfg, icon_mode=icon_mode, icon_map=icon_map, png_map=png_map, blank_hints=blank_hints, blank_cursor=blank_cursor)
                idx += 1
    _ensure_trailing_paragraph(cell)


def add_drawing_box(cell, cfg: Dict[str, Any], height_cm: Optional[float] = None, label: str = "", dashed: bool = True, width_cm: Optional[float] = None):
    h = float(height_cm if height_cm is not None else cfg["default_draw_height_cm"])
    cw = width_cm or (get_content_width_cm(cfg) - 0.2)
    tbl = cell.add_table(rows=1, cols=1)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders_none(tbl)
    set_table_fixed_widths(tbl, [cw])
    set_row_cant_split(tbl.rows[0])
    set_row_height(tbl.rows[0], h, rule="atLeast")
    tc = tbl.cell(0, 0)
    bstyle = "dashed" if dashed else "single"
    b = (bstyle, 4, PURE_BLACK_HEX)
    set_cell_borders(tc, top=b, bottom=b, left=b, right=b)
    set_cell_margins(tc, top_tw=45, bottom_tw=45, left_tw=80, right_tw=80)
    p = tc.paragraphs[0]
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(0)
    if label:
        append_styled_text(p, label, cfg, size_pt=9.0)
    _ensure_trailing_paragraph(cell)


def add_drawing_panels(cell, cfg: Dict[str, Any], panels: Sequence[Dict[str, Any]]) -> None:
    """Render 1-3 side-by-side labeled drawing canvases in a single non-splitting row."""
    if not panels:
        return
    n = len(panels)
    cw = get_content_width_cm(cfg) - 0.3
    widths = [round(cw / n, 2)] * n
    tbl = cell.add_table(rows=2, cols=n)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders_none(tbl)
    set_table_fixed_widths(tbl, widths, total_w_cm=cw)
    set_row_cant_split(tbl.rows[0])
    set_row_cant_split(tbl.rows[1])
    set_row_height(tbl.rows[1], max(float(p.get("height_cm") or cfg["default_draw_height_cm"]) for p in panels), rule="atLeast")
    for j, pnl in enumerate(panels):
        hc = tbl.cell(0, j)
        set_cell_margins(hc, top_tw=20, bottom_tw=20, left_tw=20, right_tw=40)
        hp = hc.paragraphs[0]
        hp.paragraph_format.space_after = Pt(0)
        append_styled_text(hp, str(pnl.get("label") or f"（{j+1}）"), cfg, size_pt=float(cfg["body_pt"]) - 1.0, bold=True)

        bc = tbl.cell(1, j)
        b = ("dashed" if pnl.get("dashed", True) else "single", 4, PURE_BLACK_HEX)
        set_cell_borders(bc, top=b, bottom=b, left=b, right=b)
        set_cell_margins(bc, top_tw=40, bottom_tw=40, left_tw=50, right_tw=50)
        bp = bc.paragraphs[0]
        bp.paragraph_format.space_after = Pt(0)
        lbl = str(pnl.get("inner_label") or "")
        if lbl:
            append_styled_text(bp, lbl, cfg, size_pt=9.0)
    _ensure_trailing_paragraph(cell)


def add_writing_lines(cell, cfg: Dict[str, Any], num_lines: Optional[int] = None, line_height_cm: Optional[float] = None, prompt: Optional[str] = None) -> None:
    n = int(num_lines if num_lines is not None else cfg["default_answer_lines"])
    if n <= 0:
        return
    cw = get_content_width_cm(cfg) - 0.2
    lh = float(line_height_cm if line_height_cm is not None else cfg["default_line_height_cm"])
    if prompt:
        p = cell.add_paragraph()
        p.paragraph_format.space_before = Pt(2)
        p.paragraph_format.space_after = Pt(2)
        append_styled_text(p, prompt, cfg)
    tbl = cell.add_table(rows=n, cols=1)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders_none(tbl)
    set_table_fixed_widths(tbl, [cw])
    for r in tbl.rows:
        set_row_cant_split(r)
        set_row_height(r, lh, rule="exact")
        tc = r.cells[0]
        set_cell_margins(tc, top_tw=0, bottom_tw=0, left_tw=0, right_tw=0)
        set_cell_borders(tc, bottom=("single", 4, PURE_BLACK_HEX))
    _ensure_trailing_paragraph(cell)


def add_step_lines(cell, cfg: Dict[str, Any], steps: Sequence[str], line_width_ratio: float = 0.86) -> None:
    """Render 先算：____ / 再算：____ rows with crisp bottom-border writing lines."""
    cw = get_content_width_cm(cfg) - 0.4
    max_label = max((len(str(s).rstrip(":：")) for s in steps), default=2)
    label_w = max(1.6, min(3.2, max_label * 0.44 + 0.65))
    body_w = cw - label_w
    tbl = cell.add_table(rows=len(steps), cols=2)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders_none(tbl)
    set_table_fixed_widths(tbl, [label_w, body_w], total_w_cm=cw)
    for i, label in enumerate(steps):
        row = tbl.rows[i]
        set_row_cant_split(row)
        set_row_height(row, 1.08, rule="atLeast")
        lc = row.cells[0]
        bc = row.cells[1]
        lc.vertical_alignment = WD_ALIGN_VERTICAL.BOTTOM
        bc.vertical_alignment = WD_ALIGN_VERTICAL.BOTTOM
        set_cell_margins(lc, top_tw=20, bottom_tw=30, left_tw=0, right_tw=20)
        set_cell_margins(bc, top_tw=20, bottom_tw=0, left_tw=0, right_tw=0)
        set_cell_borders(bc, bottom=("single", 6, PURE_BLACK_HEX))
        p = lc.paragraphs[0]
        p.paragraph_format.space_after = Pt(0)
        p.paragraph_format.space_before = Pt(0)
        clean_label = str(label) if str(label).endswith("：") else str(label).rstrip(":：") + "："
        rl = p.add_run(clean_label)
        apply_run_style(rl, cfg, bold=False)
        bp = bc.paragraphs[0]
        bp.paragraph_format.space_after = Pt(0)
        bp.paragraph_format.space_before = Pt(0)
    _ensure_trailing_paragraph(cell)


def add_english_four_lines(cell, cfg: Dict[str, Any], num_groups: int = 2, band_height_cm: float = 0.35) -> None:
    cw = get_content_width_cm(cfg) - 0.2
    total_rows = num_groups * 4
    tbl = cell.add_table(rows=total_rows, cols=1)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders_none(tbl)
    set_table_fixed_widths(tbl, [cw])
    for g in range(num_groups):
        base = g * 4
        for offset in range(3):
            row = tbl.rows[base + offset]
            set_row_cant_split(row)
            set_row_height(row, band_height_cm, rule="exact")
            tc = row.cells[0]
            set_cell_margins(tc, top_tw=0, bottom_tw=0, left_tw=0, right_tw=0)
            if offset == 0:
                set_cell_borders(tc, top=("single", 6, PURE_BLACK_HEX), bottom=("dashed", 4, PURE_BLACK_HEX))
            elif offset == 1:
                set_cell_borders(tc, bottom=("single", 8, PURE_BLACK_HEX))
            else:
                set_cell_borders(tc, bottom=("single", 6, PURE_BLACK_HEX))
        sp = tbl.rows[base + 3]
        set_row_cant_split(sp)
        set_row_height(sp, 0.28, rule="exact")
    _ensure_trailing_paragraph(cell)


def add_composition_grid(cell, cfg: Dict[str, Any], cols: int = 20, rows: int = 20) -> None:
    cw = get_content_width_cm(cfg) - 0.2
    sq_cm = round(cw / cols, 3)
    tbl = cell.add_table(rows=rows, cols=cols)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders_none(tbl)
    set_table_fixed_widths(tbl, [sq_cm] * cols, total_w_cm=sq_cm * cols)
    for r_idx in range(rows):
        row = tbl.rows[r_idx]
        set_row_cant_split(row)
        set_row_height(row, sq_cm, rule="exact")
        for c_idx in range(cols):
            tc = row.cells[c_idx]
            set_cell_margins(tc, top_tw=0, bottom_tw=0, left_tw=0, right_tw=0)
            b = ("single", 4, PURE_BLACK_HEX)
            set_cell_borders(tc, top=b, bottom=b, left=b, right=b)
    _ensure_trailing_paragraph(cell)


def prepare_image_stream(image_path: str, max_width_cm: float, max_height_cm: float, grayscale: bool = True, dpi_target: int = 220) -> Tuple[io.BytesIO, float, float]:
    """Load an approved image, fit within both bounds, and return an optimized PNG stream."""
    from PIL import Image

    with Image.open(image_path) as im:
        im.load()
        w_px, h_px = im.size
        aspect = w_px / max(1, h_px)
        w_cm = min(max_width_cm, max_height_cm * aspect)
        h_cm = w_cm / aspect
        if im.mode in ("RGBA", "LA"):
            bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
            bg.alpha_composite(im.convert("RGBA"))
            im = bg.convert("RGB")
        elif im.mode != "RGB":
            im = im.convert("RGB")
        max_side = max(1200, int(max(w_cm, h_cm) / 2.54 * dpi_target * 1.4))
        if max(w_px, h_px) > max_side:
            s = max_side / max(w_px, h_px)
            im = im.resize((max(1, int(w_px * s)), max(1, int(h_px * s))), Image.Resampling.LANCZOS)
        if grayscale:
            im = im.convert("L")
        buf = io.BytesIO()
        im.save(buf, format="PNG", optimize=True)
        buf.seek(0)
    return buf, round(w_cm, 2), round(h_cm, 2)


def add_image_or_placeholder(
    cell,
    cfg: Dict[str, Any],
    image_path: str,
    max_width_cm: float = 9.0,
    max_height_cm: float = 6.5,
    caption: Optional[str] = None,
    grayscale: bool = True,
    missing_note: Optional[str] = None,
) -> bool:
    """Insert a clean image fitted to width+height, or a dashed placeholder if missing."""
    if image_path and os.path.isfile(image_path):
        stream, w_cm, h_cm = prepare_image_stream(image_path, max_width_cm, max_height_cm, grayscale=grayscale)
        p = cell.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_before = Pt(3)
        p.paragraph_format.space_after = Pt(2)
        r = p.add_run()
        r.add_picture(stream, width=Cm(w_cm), height=Cm(h_cm))
        if caption:
            cp = cell.add_paragraph()
            cp.alignment = WD_ALIGN_PARAGRAPH.CENTER
            cp.paragraph_format.space_after = Pt(2)
            add_rich_text(cp, caption, cfg, size_pt=9.5)
        return True

    label = missing_note or f"[插图位置：未找到文件 {os.path.basename(image_path) if image_path else '未命名'}，请核对]"
    add_drawing_box(cell, cfg, height_cm=2.6, label=label, dashed=True)
    return False


def _load_cjk_pil_font(size_px: int):
    from PIL import ImageFont
    windir = os.environ.get("WINDIR") or r"C:\Windows"
    candidates = [
        Path(windir) / "Fonts" / "msyh.ttc",
        Path(windir) / "Fonts" / "simsun.ttc",
        Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"),
        Path("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc"),
    ]
    for p in candidates:
        if p.is_file():
            try:
                return ImageFont.truetype(str(p), size_px)
            except Exception:
                continue
    return ImageFont.load_default()


def render_segment_diagram_png(spec: Dict[str, Any]) -> Tuple[io.BytesIO, float, float]:
    """Draw a clean pure-black primary-school line-segment diagram (no handwriting)."""
    from PIL import Image, ImageDraw

    scale = 4
    W = 3600
    row_h = 300
    margin_l = 40
    margin_r = 80
    top_pad = 140
    rows = spec.get("rows") or []
    nrows = max(1, len(rows))
    H = top_pad * 2 + nrows * row_h
    img = Image.new("L", (W, H), 255)
    draw = ImageDraw.Draw(img)
    font = _load_cjk_pil_font(68)
    small_font = _load_cjk_pil_font(56)

    label_col_w = int(W * 0.25)
    bar_max_w = W - margin_l - label_col_w - margin_r - 240
    bar_h = 88
    lw = 8
    ratios = [max(0.15, float(r.get("ratio", 1.0))) for r in rows] or [1.0]
    rmax = max(max(ratios), 1.0)

    bar_boxes: List[Tuple[int, int, int, int]] = []
    for i, row in enumerate(rows):
        y_top = top_pad + i * row_h + (row_h - bar_h) // 2
        y_bot = y_top + bar_h
        x0 = margin_l + label_col_w
        bar_w = int(bar_max_w * ratios[i] / rmax)
        x1 = x0 + bar_w
        bar_boxes.append((x0, y_top, x1, y_bot))
        draw.rectangle([x0, y_top, x1, y_bot], outline=0, width=lw)

        label = str(row.get("label") or "")
        if label:
            bbox = draw.textbbox((0, 0), label, font=font)
            tw = bbox[2] - bbox[0]
            th = bbox[3] - bbox[1]
            draw.text((x0 - tw - 28, y_top + (bar_h - th) // 2 - bbox[1]), label, fill=0, font=font)
        above = str(row.get("above_label") or "")
        if above:
            draw.text((x0 + 10, y_top - 74), above, fill=0, font=small_font)
        below = str(row.get("below_label") or "")
        if below:
            draw.text((x0 + 10, y_bot + 14), below, fill=0, font=small_font)

    if len(bar_boxes) >= 2 and spec.get("dashed_connector", True):
        x_ref = bar_boxes[0][2]
        y_start = bar_boxes[0][3]
        y_end = bar_boxes[-1][1]
        y = y_start
        while y < y_end:
            draw.line([x_ref, y, x_ref, min(y_end, y + 28)], fill=0, width=5)
            y += 48

    if len(bar_boxes) >= 2 and spec.get("diff_label") is not None:
        x_diff_start = bar_boxes[0][2]
        x_diff_end = bar_boxes[-1][2]
        y_top_last = bar_boxes[-1][1]
        by = y_top_last - 36
        # Clean horizontal bracket over the difference segment with white-halo label.
        draw.line([x_diff_start, by, x_diff_end, by], fill=0, width=5)
        draw.line([x_diff_start, by, x_diff_start, by + 18], fill=0, width=5)
        draw.line([x_diff_end, by, x_diff_end, by + 18], fill=0, width=5)
        dlabel = str(spec.get("diff_label") or "（  ）个")
        dlabel = dlabel.replace(" ", "\u00a0")
        bbox = draw.textbbox((0, 0), dlabel, font=font)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        tx = (x_diff_start + x_diff_end) / 2 - tw / 2
        ty = by - th - 14 - bbox[1]
        draw.rectangle([tx - 10, ty - 6, tx + tw + 10, ty + th + 12], fill=255)
        draw.text((tx, ty), dlabel, fill=0, font=font)

    bbox = img.point(lambda v: 255 if v < 240 else 0).getbbox()
    if bbox:
        pad = 30
        img = img.crop((max(0, bbox[0] - pad), max(0, bbox[1] - pad), min(W, bbox[2] + pad), min(H, bbox[3] + pad)))
    final = img.resize((max(1, img.width // 2), max(1, img.height // 2)), Image.Resampling.LANCZOS)
    w_px, h_px = final.size
    max_w_cm = float(spec.get("max_width_cm") or 11.5)
    max_h_cm = float(spec.get("max_height_cm") or 5.2)
    w_cm = min(max_w_cm, max_h_cm * (w_px / max(1, h_px)))
    h_cm = w_cm * (h_px / max(1, w_px))
    buf = io.BytesIO()
    final.save(buf, format="PNG", optimize=True)
    buf.seek(0)
    return buf, round(w_cm, 2), round(h_cm, 2)


def add_segment_diagram(cell, cfg: Dict[str, Any], spec: Dict[str, Any]) -> None:
    buf, w_cm, h_cm = render_segment_diagram_png(spec)
    p = cell.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.paragraph_format.space_before = Pt(3)
    p.paragraph_format.space_after = Pt(3)
    r = p.add_run()
    r.add_picture(buf, width=Cm(w_cm), height=Cm(h_cm))


def add_answer_section(
    doc: Document,
    cfg: Dict[str, Any],
    answers: Sequence[Tuple[Union[int, str], Union[str, Dict[str, Any]]]],
    columns: Union[int, str] = "auto",
    title: str = "参考答案",
    icon_mode: str = "unicode",
    icon_map: Optional[Dict[str, str]] = None,
    png_map: Optional[Dict[str, Any]] = None,
    icon_overrides: Optional[Dict[str, Any]] = None,
    show_parent_note: bool = True,
    include_solutions: bool = True,
) -> None:
    """Start a new A4 section for reference answers (never mixed into student pages)."""
    sec = doc.add_section(WD_SECTION.NEW_PAGE)
    apply_section_page_setup(sec, cfg)
    sectPr = sec._sectPr
    pgNum = sectPr.find(qn("w:pgNumType"))
    if pgNum is None:
        pgNum = OxmlElement("w:pgNumType")
        sectPr.append(pgNum)
    pgNum.set(qn("w:start"), "1")

    sec.footer.is_linked_to_previous = False
    fp = sec.footer.paragraphs[0]
    fp.text = ""
    fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r0 = fp.add_run("参考答案  ·  第 ")
    apply_run_style(r0, cfg, size_pt=9.0)
    _add_xml_field(fp, "PAGE", cfg, size_pt=9.0)
    r1 = fp.add_run(" 页")
    apply_run_style(r1, cfg, size_pt=9.0)
    sec.header.is_linked_to_previous = False

    pt = doc.add_paragraph()
    pt.alignment = WD_ALIGN_PARAGRAPH.CENTER
    pt.paragraph_format.space_before = Pt(0)
    pt.paragraph_format.space_after = Pt(4)
    pt.paragraph_format.keep_with_next = True
    append_styled_text(pt, title, cfg, size_pt=float(cfg["title_pt"]) - 2.0, bold=True)

    if show_parent_note:
        pn = doc.add_paragraph()
        pn.alignment = WD_ALIGN_PARAGRAPH.CENTER
        pn.paragraph_format.space_before = Pt(0)
        pn.paragraph_format.space_after = Pt(8)
        pn.paragraph_format.keep_with_next = True
        rn = pn.add_run("（家长留存核对用；打印学生练习时只打印前面的题目页即可）")
        apply_run_style(rn, cfg, size_pt=float(cfg["subtitle_pt"]))

    if not answers:
        p = doc.add_paragraph("（本卷未提供参考答案）")
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        apply_run_style(p.runs[0], cfg)
        return

    def _item_parts(val: Union[str, Dict[str, Any]]) -> Tuple[str, str]:
        if isinstance(val, dict):
            a = str(val.get("answer") or "").strip() or "（略）"
            sol = str(val.get("solution") or "").strip() if include_solutions else ""
            return a, sol
        return (str(val).strip() or "（略）"), ""

    items = [_item_parts(v) for _, v in answers]
    if columns == "auto":
        short_ratio = sum(1 for a, s in items if len(a) <= 24 and not s) / max(1, len(items))
        cols = 2 if short_ratio >= 0.65 else 1
    else:
        cols = max(1, min(int(columns), 3))

    cw = get_content_width_cm(cfg)
    nrows = int(math.ceil(len(answers) / cols))
    tbl = doc.add_table(rows=nrows, cols=cols)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders_none(tbl)
    set_table_fixed_widths(tbl, [round(cw / cols, 2)] * cols, total_w_cm=cw)

    for idx, (num, _) in enumerate(answers):
        r_idx = idx // cols if cols == 1 else idx % nrows
        c_idx = 0 if cols == 1 else idx // nrows
        row = tbl.rows[r_idx]
        set_row_cant_split(row)
        tc = row.cells[c_idx]
        set_cell_margins(tc, top_tw=50, bottom_tw=50, left_tw=50, right_tw=110)
        p = tc.paragraphs[0]
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(1)
        p.paragraph_format.line_spacing = 1.3
        p.paragraph_format.keep_together = True
        rn = p.add_run(f"{num}. ")
        apply_run_style(rn, cfg, size_pt=max(9.5, float(cfg["body_pt"]) - 1.0), bold=True)
        ans_text, sol_text = items[idx]
        ans_render = clean_bare_latex_for_text(ans_text)
        lines_a = [ln for ln in ans_render.split("\n") if ln.strip()] or ["（略）"]
        for li, ln_txt in enumerate(lines_a):
            if li > 0:
                br = p.add_run()
                apply_run_style(br, cfg, size_pt=max(9.5, float(cfg["body_pt"]) - 1.0))
                br.add_break()
            add_rich_text(p, ln_txt, cfg, size_pt=max(9.5, float(cfg["body_pt"]) - 1.0), icon_mode=icon_mode, icon_map=icon_map, png_map=png_map, icon_overrides=icon_overrides)
        if sol_text:
            sp = tc.add_paragraph()
            sp.paragraph_format.space_before = Pt(1)
            sp.paragraph_format.space_after = Pt(0)
            sp.paragraph_format.line_spacing = 1.28
            add_rich_text(sp, "解析：" + clean_bare_latex_for_text(sol_text), cfg, size_pt=max(9.0, float(cfg["body_pt"]) - 1.5), icon_mode=icon_mode, icon_map=icon_map, png_map=png_map)
    for row in tbl.rows:
        set_row_cant_split(row)


# Official ECMA-376 child sequences for property containers. Appending raw
# OxmlElement children in arbitrary order can make desktop Word prompt to repair
# the file; sorting once on save keeps the document strictly valid.
_SCHEMA_CHILD_ORDER: Dict[str, Sequence[str]] = {
    "tblPr": [
        "tblStyle", "tblpPr", "tblOverlap", "bidiVisual", "tblStyleRowBandSize",
        "tblStyleColBandSize", "tblW", "jc", "tblCellSpacing", "tblInd",
        "tblBorders", "shd", "tblLayout", "tblCellMar", "tblLook", "tblCaption", "tblDescription",
    ],
    "trPr": [
        "cnfStyle", "divId", "gridBefore", "gridAfter", "wBefore", "wAfter",
        "cantSplit", "trHeight", "tblHeader", "tblCellSpacing", "jc", "hidden", "ins", "del", "trPrChange",
    ],
    "tcPr": [
        "cnfStyle", "tcW", "gridSpan", "hMerge", "vMerge", "tcBorders", "shd",
        "noWrap", "tcMar", "textDirection", "tcFitText", "vAlign", "hideMark", "tcPrChange",
    ],
    "pPr": [
        "pStyle", "keepNext", "keepLines", "pageBreakBefore", "framePr", "widowControl",
        "numPr", "suppressLineNumbers", "pBdr", "shd", "tabs", "suppressAutoHyphens",
        "kinsoku", "wordWrap", "overflowPunct", "topLinePunct", "autoSpaceDE", "autoSpaceDN",
        "bidi", "adjustRightInd", "snapToGrid", "spacing", "ind", "contextualSpacing",
        "mirrorIndents", "suppressOverlap", "jc", "textDirection", "textAlignment",
        "textboxTightWrap", "outlineLvl", "divId", "cnfStyle", "rPr", "sectPr", "pPrChange",
    ],
    "rPr": [
        "rStyle", "rFonts", "b", "bCs", "i", "iCs", "caps", "smallCaps", "strike", "dstrike",
        "outline", "shadow", "emboss", "imprint", "noProof", "snapToGrid", "vanish", "webHidden",
        "color", "spacing", "w", "kern", "position", "sz", "szCs", "highlight", "u", "effect",
        "bdr", "shd", "fitText", "vertAlign", "rtl", "cs", "em", "lang", "eastAsianLayout",
        "specVanish", "oMath", "rPrChange",
    ],
    "sectPr": [
        "headerReference", "footerReference", "footnotePr", "endnotePr", "type", "pgSz",
        "pgMar", "paperSrc", "pgBorders", "lnNumType", "pgNumType", "cols", "formProt",
        "vAlign", "noEndnote", "titlePg", "textDirection", "bidi", "rtlGutter", "docGrid", "printerSettings",
    ],
    "tblBorders": ["top", "left", "bottom", "right", "insideH", "insideV"],
    "tcBorders": ["top", "left", "bottom", "right", "insideH", "insideV", "tl2br", "tr2bl"],
    "pBdr": ["top", "left", "bottom", "right", "between", "bar"],
}


def _sort_schema_children(root) -> None:
    for parent_name, order in _SCHEMA_CHILD_ORDER.items():
        rank = {name: i for i, name in enumerate(order)}
        for parent in root.iter(f"{{http://schemas.openxmlformats.org/wordprocessingml/2006/main}}{parent_name}"):
            kids = list(parent)
            # Stable sort preserves relative order of repeated elements (e.g. headerReference).
            kids.sort(key=lambda el: rank.get(etree_localname(el), len(order) + 1))
            for k in kids:
                parent.remove(k)
            for k in kids:
                parent.append(k)


def etree_localname(el) -> str:
    tag = el.tag
    return tag.rsplit("}", 1)[-1] if isinstance(tag, str) else ""


def enforce_pure_black_docx(docx_path: Union[str, Path]) -> None:
    """Post-process all word/*.xml parts to guarantee pure black text and borders."""
    from lxml import etree

    W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    p = Path(docx_path)
    tmp = p.with_suffix(".tmp.docx")
    border_sides = {"top", "left", "bottom", "right", "insideH", "insideV", "between", "bar", "tl2br", "tr2bl"}

    with zipfile.ZipFile(p, "r") as zin, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
        for info in zin.infolist():
            data = zin.read(info.filename)
            if info.filename.startswith("word/") and info.filename.endswith(".xml"):
                root = etree.fromstring(data)
                for el in root.iter(f"{{{W}}}color"):
                    el.set(f"{{{W}}}val", "000000")
                    for attr in ("themeColor", "themeTint", "themeShade"):
                        el.attrib.pop(f"{{{W}}}{attr}", None)
                for el in root.iter(f"{{{W}}}u"):
                    if el.get(f"{{{W}}}color") is not None:
                        el.set(f"{{{W}}}color", "000000")
                        el.attrib.pop(f"{{{W}}}themeColor", None)
                for parent_tag in ("tblBorders", "tcBorders", "pBdr", "bdr"):
                    for holder in root.iter(f"{{{W}}}{parent_tag}"):
                        for side in holder:
                            if etree_localname(side) not in border_sides:
                                continue
                            val = side.get(f"{{{W}}}val", "none")
                            side.set(f"{{{W}}}color", "auto" if val in ("none", "nil") else "000000")
                            for attr in ("themeColor", "themeTint", "themeShade"):
                                side.attrib.pop(f"{{{W}}}{attr}", None)
                for shd in root.iter(f"{{{W}}}shd"):
                    shd.set(f"{{{W}}}val", "clear")
                    shd.set(f"{{{W}}}color", "auto")
                    shd.set(f"{{{W}}}fill", "FFFFFF")
                    for attr in ("themeFill", "themeFillTint", "themeFillShade"):
                        shd.attrib.pop(f"{{{W}}}{attr}", None)
                for hl in list(root.iter(f"{{{W}}}highlight")):
                    hl.getparent().remove(hl)
                _sort_schema_children(root)
                if info.filename == "word/settings.xml":
                    if root.find(f"{{{W}}}updateFields") is None:
                        uf = etree.Element(f"{{{W}}}updateFields")
                        uf.set(f"{{{W}}}val", "true")
                        # Insert before defaultTableStyle/compat/rsids if present (valid CT_Settings order).
                        anchor = None
                        for cand in ("defaultTableStyle", "evenAndOddHeaders", "bookFoldRevPrinting", "bookFoldPrinting", "bookFoldPrintingSheets", "drawingGridHorizontalSpacing", "compat", "rsids"):
                            anchor = root.find(f"{{{W}}}{cand}")
                            if anchor is not None:
                                break
                        if anchor is not None:
                            anchor.addprevious(uf)
                        else:
                            root.append(uf)
                data = etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)
            zout.writestr(info, data)
    tmp.replace(p)
