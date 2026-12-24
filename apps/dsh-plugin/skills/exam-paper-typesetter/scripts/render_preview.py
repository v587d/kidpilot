"""Render a .docx into page PNGs using DSH's bundled LibreOffice Kit (no installs).

Uses only Python's standard library. Never downloads LibreOffice, never searches
for a system soffice binary, and never automates Microsoft Word via COM.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional


def _registry_dsh_install_dirs() -> List[Path]:
    if sys.platform != "win32":
        return []
    out: List[Path] = []
    try:
        import winreg  # type: ignore
    except Exception:
        return []
    roots = [
        (winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"),
        (winreg.HKEY_LOCAL_MACHINE, r"Software\Microsoft\Windows\CurrentVersion\Uninstall"),
        (winreg.HKEY_LOCAL_MACHINE, r"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
    ]
    for hive, sub in roots:
        try:
            with winreg.OpenKey(hive, sub) as key:
                idx = 0
                while True:
                    try:
                        name = winreg.EnumKey(key, idx)
                        idx += 1
                    except OSError:
                        break
                    try:
                        with winreg.OpenKey(hive, sub + "\\" + name) as sk:
                            disp = str(winreg.QueryValueEx(sk, "DisplayName")[0])
                            if "DeepSeek" not in disp and disp.strip() != "DSH":
                                continue
                            for field in ("InstallLocation", "DisplayIcon"):
                                try:
                                    val = str(winreg.QueryValueEx(sk, field)[0]).strip('"').split(",")[0]
                                except OSError:
                                    continue
                                p = Path(val)
                                if p.suffix.lower() == ".exe":
                                    p = p.parent
                                if p not in out:
                                    out.append(p)
                    except OSError:
                        continue
        except OSError:
            continue
    return out


def _read_runtime_local() -> Dict[str, Any]:
    p = Path(__file__).resolve().parent.parent / "runtime.local.json"
    if p.is_file():
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def _primary_runtime_roots() -> List[Path]:
    """DSH bundled primary-runtime directories (desktop payload or installed copy)."""
    roots: List[Path] = []
    if os.environ.get("DSH_PRIMARY_RUNTIME"):
        roots.append(Path(os.environ["DSH_PRIMARY_RUNTIME"]))
    dsh_home = Path(os.environ.get("DSH_HOME") or (Path.home() / ".dsh"))
    runtimes = dsh_home / "dsh-runtimes"
    if runtimes.is_dir():
        try:
            roots.extend(sorted((p for p in runtimes.iterdir() if p.is_dir()), reverse=True))
        except OSError:
            pass
    roots.append(runtimes / "dsh-primary-runtime")
    if os.environ.get("DSH_INSTALL_DIR"):
        roots.append(Path(os.environ["DSH_INSTALL_DIR"]) / "resources" / "runtime" / "primary-runtime")
    for base in _registry_dsh_install_dirs():
        roots.append(base / "resources" / "runtime" / "primary-runtime")
    return roots


def _node_in_runtime(root: Path) -> Path:
    if sys.platform == "win32":
        return root / "dependencies" / "node" / "bin" / "node.exe"
    return root / "dependencies" / "node" / "bin" / "node"


def find_node() -> str:
    local = _read_runtime_local()
    candidates: List[Path] = []
    for val in (os.environ.get("KIDPILOT_NODE"), local.get("nodePath")):
        if val:
            candidates.append(Path(str(val)))
    for root in _primary_runtime_roots():
        candidates.append(_node_in_runtime(root))
    for cand in candidates:
        try:
            if cand.is_file():
                return str(cand.resolve())
        except OSError:
            continue
    for cmd in ("node", "node.exe"):
        found = shutil.which(cmd)
        if found:
            return found
    raise RuntimeError(
        "Node.js executable not found. In DSH Desktop call `load_workspace_dependencies` and set "
        "KIDPILOT_NODE to its returned `node` path (or run through `node scripts/exam.mjs`); "
        "on DSH web/npm `node` is on PATH. Set KIDPILOT_NODE to an existing node binary; "
        "do not install anything without explicit user consent."
    )


def _npm_dsh_libreoffice_candidates() -> List[Path]:
    """npm-installed `dsh` carries @deepseek-ai/libreoffice-kit in its own node_modules."""
    out: List[Path] = []
    which = shutil.which("dsh")
    bases: List[Path] = []
    if which:
        p = Path(which)
        bases.append(p.parent)
        bases.append(p.parent.parent)
    for base in bases:
        for prefix in (Path("node_modules"), Path("lib") / "node_modules"):
            out.append(base / prefix / "@deepseek-ai" / "dsh" / "node_modules" / "@deepseek-ai" / "libreoffice-kit" / "lib" / "cli.js")
    appdata = os.environ.get("APPDATA")
    if sys.platform == "win32" and appdata:
        out.append(Path(appdata) / "npm" / "node_modules" / "@deepseek-ai" / "dsh" / "node_modules" / "@deepseek-ai" / "libreoffice-kit" / "lib" / "cli.js")
    return out


def find_libreoffice_kit_cli() -> Path:
    """Locate @deepseek-ai/libreoffice-kit/lib/cli.js from the local DSH install."""
    local = _read_runtime_local()
    candidates: List[Path] = []
    for val in (os.environ.get("KIDPILOT_LIBREOFFICE_CLI"), local.get("libreofficeKitCli")):
        if val:
            candidates.append(Path(str(val)))
    bases: List[Path] = []
    if os.environ.get("DSH_INSTALL_DIR"):
        bases.append(Path(os.environ["DSH_INSTALL_DIR"]))
    bases.extend(_registry_dsh_install_dirs())
    bases.append(Path(r"C:\Program Files\DSH"))
    bases.append(Path(r"C:\Program Files\DeepSeek Harness"))
    for base in bases:
        candidates.append(base / "resources" / "app.asar.unpacked" / "dsh" / "node_modules" / "@deepseek-ai" / "libreoffice-kit" / "lib" / "cli.js")
        candidates.append(base / "resources" / "app.asar.unpacked" / "node_modules" / "@deepseek-ai" / "libreoffice-kit" / "lib" / "cli.js")
    # Also allow resolution from an npm-installed dsh or a local node_modules.
    candidates.extend(_npm_dsh_libreoffice_candidates())
    for base in (Path.cwd(), Path(__file__).resolve().parent):
        candidates.append(base / "node_modules" / "@deepseek-ai" / "libreoffice-kit" / "lib" / "cli.js")
    for c in candidates:
        if c.is_file():
            return c.resolve()
    raise RuntimeError(
        "DSH bundled LibreOffice Kit CLI (@deepseek-ai/libreoffice-kit/lib/cli.js) was not found. "
        "Set KIDPILOT_LIBREOFFICE_CLI to an existing DSH installation's cli.js path. "
        "Do not download or install LibreOffice without explicit user consent."
    )


def next_output_dir(parent: Path) -> Path:
    """LibreOffice Kit requires --output-dir to NOT pre-exist (EEXIST otherwise)."""
    parent.mkdir(parents=True, exist_ok=True)
    idx = 1
    while True:
        cand = parent / f"preview_v{idx}"
        if not cand.exists():
            return cand
        idx += 1


def render_docx(docx_path: str | Path, out_parent: str | Path | None = None, dpi: int = 120, timeout: int = 360) -> Dict[str, Any]:
    """Render via LibreOffice 'convert' (layout+PDF) -> PDFium 'render' (PNG pages).

    Why two steps: LibreOffice Kit's direct docx native raster path can apply the
    Windows display scale (e.g. 125%) twice on high-DPI hosts, enlarging text and
    clipping the right margin. PDF export coordinates are exact (A4 595x842pt),
    and PDFium rasterization is pixel-faithful with clean margins.
    """
    docx = Path(docx_path).resolve()
    if not docx.is_file():
        raise FileNotFoundError(f"docx not found: {docx}")
    node = find_node()
    cli = find_libreoffice_kit_cli()
    parent = Path(out_parent).resolve() if out_parent else docx.parent / "preview"
    parent.mkdir(parents=True, exist_ok=True)
    outdir = next_output_dir(parent)
    tmp_pdf = parent / f".pdf-src-{os.getpid()}-{outdir.name}.pdf"

    conv_cmd = [node, str(cli), "convert", "--input", str(docx), "--output", str(tmp_pdf)]
    conv_proc = subprocess.run(conv_cmd, capture_output=True, text=True, timeout=timeout, encoding="utf-8", errors="replace")
    if conv_proc.returncode != 0 or not tmp_pdf.is_file():
        raise RuntimeError(
            f"LibreOffice Kit convert-to-PDF failed (exit={conv_proc.returncode}).\n"
            f"stdout: {conv_proc.stdout[-1500:]}\nstderr: {conv_proc.stderr[-1500:]}"
        )

    try:
        cmd = [node, str(cli), "render", "--input", str(tmp_pdf), "--output-dir", str(outdir), "--pages", "all", "--dpi", str(int(dpi))]
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout, encoding="utf-8", errors="replace")
    finally:
        try:
            tmp_pdf.unlink()
        except OSError:
            pass

    manifest: Dict[str, Any] = {}
    manifest_path = outdir / "manifest.json"
    if manifest_path.is_file():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except Exception:
            manifest = {}
    if not manifest and proc.stdout.strip():
        for line in reversed(proc.stdout.strip().splitlines()):
            line = line.strip()
            if line.startswith("{"):
                try:
                    manifest = json.loads(line)
                    break
                except Exception:
                    continue

    pages = sorted(str(p) for p in outdir.glob("page-*.png"))
    if proc.returncode != 0 or not pages:
        raise RuntimeError(
            f"LibreOffice Kit PDFium render failed (exit={proc.returncode}, outdir={outdir}).\n"
            f"stdout: {proc.stdout[-1500:]}\nstderr: {proc.stderr[-1500:]}"
        )
    return {
        "ok": True,
        "docx": str(docx),
        "output_dir": str(outdir),
        "page_count": int(manifest.get("pageCount") or len(pages)),
        "pages": pages,
        "missing_fonts": manifest.get("missingFonts") or [],
        "manifest": manifest,
    }


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="Render .docx pages via DSH LibreOffice Kit (zero installs).")
    ap.add_argument("docx", help="Input .docx file")
    ap.add_argument("--out-dir", default=None, help="Parent directory under which a fresh preview_vN dir is created")
    ap.add_argument("--dpi", type=int, default=120)
    args = ap.parse_args(argv)
    result = render_docx(args.docx, args.out_dir, args.dpi)
    print(json.dumps({k: v for k, v in result.items() if k != "manifest"}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
