"""Locate an interpreter with python-docx/Pillow/lxml without global pip installs.

This module is a secondary safety net, not the outer bootstrap: a `.py` file can
only run after *some* Python already started it. The outer entry point is
`scripts/exam.mjs` (Node.js), because DSH web/npm always has Node while only DSH
Desktop / SDK / container deployments bundle Python.

What this module covers: a Python exists (e.g. system `python` on PATH) but
lacks `python-docx`/`Pillow`/`lxml`; import `ensure_docx_python()` before
importing `docx` in entry scripts and it re-executes the script with a verified
interpreter (DSH bundled runtime, registry-located desktop payload, or
`KIDPILOT_EXAM_PYTHON`). If no usable interpreter exists it raises a clear
error — it never installs anything.
"""

from __future__ import annotations

import glob
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import List, Optional

_REEXEC_FLAG = "_KIDPILOT_EXAM_REEXEC"
_CHECK_CODE = "import docx, PIL, lxml; print('ok')"


def _skill_root() -> Path:
    return Path(__file__).resolve().parent.parent


def _dsh_home() -> Path:
    return Path(os.environ.get("DSH_HOME") or (Path.home() / ".dsh"))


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
                            disp = winreg.QueryValueEx(sk, "DisplayName")[0]
                            if "DeepSeek" not in str(disp) and str(disp).strip() != "DSH":
                                continue
                            for field in ("InstallLocation", "DisplayIcon"):
                                try:
                                    val = str(winreg.QueryValueEx(sk, field)[0])
                                except OSError:
                                    continue
                                val = val.strip('"').split(",")[0]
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


def runtime_local_path() -> Path:
    return _skill_root() / "runtime.local.json"


def read_runtime_local() -> dict:
    p = runtime_local_path()
    if p.is_file():
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def _python_in_runtime(root: Path) -> List[Path]:
    base = root / "dependencies" / "python"
    if sys.platform == "win32":
        return [base / "python.exe"]
    return [base / "bin" / "python3", base / "bin" / "python"]


def _desktop_runtime_roots() -> List[Path]:
    roots: List[Path] = []
    if os.environ.get("DSH_INSTALL_DIR"):
        roots.append(Path(os.environ["DSH_INSTALL_DIR"]) / "resources" / "runtime" / "primary-runtime")
    for base in _registry_dsh_install_dirs():
        roots.append(base / "resources" / "runtime" / "primary-runtime")
    if sys.platform == "darwin":
        for app in ("/Applications/DSH.app/Contents/Resources", "/Applications/DeepSeek Harness.app/Contents/Resources"):
            roots.append(Path(app) / "runtime" / "primary-runtime")
    elif sys.platform.startswith("linux"):
        for base in ("/opt/DSH/resources", "/usr/lib/dsh/resources"):
            roots.append(Path(base) / "runtime" / "primary-runtime")
    return roots


def _python_in_cached_runtime(root: Path) -> List[Path]:
    base = root / "python"
    if sys.platform == "win32":
        return [base / "python.exe"]
    return [base / "bin" / "python3", base / "bin" / "python"]


def _runtime_cache_roots() -> List[Path]:
    roots: List[Path] = []
    if os.environ.get("KIDPILOT_RUNTIME_CACHE"):
        roots.append(Path(os.environ["KIDPILOT_RUNTIME_CACHE"]))
    if sys.platform == "win32":
        local = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
        roots.append(Path(local) / "kidpilot" / "runtimes")
    elif sys.platform == "darwin":
        roots.append(Path.home() / "Library" / "Caches" / "kidpilot" / "runtimes")
    else:
        roots.append(Path(os.environ.get("XDG_CACHE_HOME") or (Path.home() / ".cache")) / "kidpilot" / "runtimes")
    return roots


def candidate_python_paths() -> List[Path]:
    local = read_runtime_local()
    paths: List[Path] = []
    for val in (os.environ.get("KIDPILOT_EXAM_PYTHON"), local.get("pythonPath")):
        if val:
            paths.append(Path(str(val)))
    if os.environ.get("DSH_PRIMARY_RUNTIME"):
        paths.extend(_python_in_runtime(Path(os.environ["DSH_PRIMARY_RUNTIME"])))
    dsh_home = _dsh_home()
    paths.extend(_python_in_runtime(dsh_home / "dsh-runtimes" / "dsh-primary-runtime"))
    for pattern in (
        str(dsh_home / "dsh-runtimes" / "*" / "dependencies" / "python" / "python.exe"),
        str(dsh_home / "dsh-runtimes" / "*" / "dependencies" / "python" / "bin" / "python3"),
    ):
        for match in sorted(glob.glob(pattern), reverse=True):
            paths.append(Path(match))
    for root in _desktop_runtime_roots():
        paths.extend(_python_in_runtime(root))
    for cache_root in _runtime_cache_roots():
        if not cache_root.is_dir():
            continue
        try:
            for child in sorted((p for p in cache_root.iterdir() if p.is_dir()), reverse=True):
                paths.extend(_python_in_cached_runtime(child))
        except OSError:
            pass
    paths.append(Path(sys.executable))
    uniq: List[Path] = []
    seen = set()
    for p in paths:
        key = str(p).lower()
        if key not in seen and p.is_file():
            seen.add(key)
            uniq.append(p)
    return uniq


def find_working_python() -> Optional[Path]:
    current = Path(sys.executable).resolve()
    for p in candidate_python_paths():
        try:
            if p.resolve() == current:
                continue
        except OSError:
            pass
        try:
            r = subprocess.run(
                [str(p), "-c", _CHECK_CODE],
                capture_output=True,
                text=True,
                timeout=20,
            )
            if r.returncode == 0 and "ok" in r.stdout:
                return p
        except Exception:
            continue
    return None


def has_docx_deps() -> bool:
    try:
        import docx  # noqa: F401
        import PIL  # noqa: F401
        import lxml  # noqa: F401
        return True
    except Exception:
        return False


def ensure_docx_python() -> None:
    """Re-exec current script with a Python containing docx/Pillow if missing."""
    if has_docx_deps():
        return
    if os.environ.get(_REEXEC_FLAG) == "1":
        raise RuntimeError(
            "Re-executed Python still lacks python-docx/Pillow/lxml. "
            "Set KIDPILOT_EXAM_PYTHON to a Python with these libraries."
        )
    found = find_working_python()
    if found is None:
        raise RuntimeError(
            "No local Python with python-docx/Pillow/lxml found. "
            "DSH Desktop bundles one: call the `load_workspace_dependencies` tool and run its `python` path directly, "
            "or set KIDPILOT_EXAM_PYTHON to that path. "
            "DSH web/npm does not bundle Python; if the machine has none, report this to the user and ask before "
            "installing anything. Only after explicit user consent, run `node scripts/setup_runtime.mjs --yes` "
            "to download a portable runtime into the user cache (requirements.txt lists the three packages). "
            "Run `node scripts/exam.mjs doctor` to see every checked candidate. Never pip-install automatically."
        )
    env = dict(os.environ, **{_REEXEC_FLAG: "1"})
    proc = subprocess.run([str(found), str(Path(sys.argv[0]).resolve()), *sys.argv[1:]], env=env)
    sys.exit(proc.returncode)
