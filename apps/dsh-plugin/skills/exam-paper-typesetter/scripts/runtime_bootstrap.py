"""Locate an interpreter with python-docx/Pillow without global pip installs.

DSH desktop ships a managed Python with python-docx, Pillow, and lxml. DSH web
sessions often run `python` from PATH where those packages are absent. Import
`ensure_docx_python()` before importing `docx` in entry scripts; it re-executes
the current script with a verified interpreter when needed.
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


def candidate_python_paths() -> List[Path]:
    local = read_runtime_local()
    paths: List[Path] = []
    for val in (os.environ.get("KIDPILOT_EXAM_PYTHON"), local.get("pythonPath")):
        if val:
            paths.append(Path(str(val)))
    if os.environ.get("DSH_PRIMARY_RUNTIME"):
        paths.append(Path(os.environ["DSH_PRIMARY_RUNTIME"]) / "dependencies" / "python" / "python.exe")
    dsh_home = _dsh_home()
    paths.append(dsh_home / "dsh-runtimes" / "dsh-primary-runtime" / "dependencies" / "python" / "python.exe")
    for pattern in (
        str(dsh_home / "dsh-runtimes" / "*" / "dependencies" / "python" / "python.exe"),
        str(dsh_home / "dsh-runtimes" / "*" / "dependencies" / "python" / "bin" / "python3"),
    ):
        for match in sorted(glob.glob(pattern), reverse=True):
            paths.append(Path(match))
    for base in _registry_dsh_install_dirs():
        paths.append(base / "resources" / "runtime" / "primary-runtime" / "dependencies" / "python" / "python.exe")
        paths.append(base / "resources" / "runtime" / "primary-runtime" / "dependencies" / "python" / "bin" / "python3")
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
            "No local Python with python-docx/Pillow found. In DSH, load the `office` skill "
            "or call `load_workspace_dependencies`; otherwise set KIDPILOT_EXAM_PYTHON "
            "to an interpreter that already has python-docx and Pillow. Do not pip-install "
            "globally without explicit user consent."
        )
    env = dict(os.environ, **{_REEXEC_FLAG: "1"})
    proc = subprocess.run([str(found), str(Path(sys.argv[0]).resolve()), *sys.argv[1:]], env=env)
    sys.exit(proc.returncode)
