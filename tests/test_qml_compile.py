#!/usr/bin/env python3
"""Qt6 QML compiler validation gate for the plugin.

qmllint is an available Qt6 QML compiler/linter on this host. Quickshell module
types remain unresolved without a live shell, so warnings are reported but only
real Error lines or a nonzero exit fail this gate. The duplicate-handler gate
is separate because qmllint does not catch duplicate Component.onCompleted.
"""
from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
QMLLINT = shutil.which("qmllint") or "/usr/lib/qt6/bin/qmllint"


def main() -> int:
    files = sorted((ROOT / "plugin").glob("*.qml"))
    if not files:
        print("QML_COMPILE_FAIL no plugin qml files", file=sys.stderr)
        return 1
    if not Path(QMLLINT).exists():
        print(f"QML_COMPILE_FAIL qmllint not found: {QMLLINT}", file=sys.stderr)
        return 1
    cmd = [QMLLINT, "--unqualified", "disable", "-I", "/usr/lib/qt6/qml"] + [str(p) for p in files]
    proc = subprocess.run(cmd, text=True, capture_output=True)
    errors = [line for line in (proc.stdout + proc.stderr).splitlines() if line.startswith("Error:")]
    if proc.returncode != 0 or errors:
        print(proc.stdout, file=sys.stderr)
        print(proc.stderr, file=sys.stderr)
        print(f"QML_COMPILE_FAIL exit={proc.returncode} errors={len(errors)}", file=sys.stderr)
        return 1
    print(f"QML_COMPILE_OK files={len(files)} exit={proc.returncode} warnings={sum(1 for l in (proc.stdout + proc.stderr).splitlines() if l.startswith('Warning:'))}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
