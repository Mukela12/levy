#!/usr/bin/env python3
"""Check every supporting quote in a question file against the stored document text."""
import json, subprocess, sys
from pathlib import Path
PY = str(Path(__file__).resolve().parents[2] / "backend/.venv/bin/python"); T = str(Path(__file__).with_name("tool.py"))
bad = 0
for f in sys.argv[1:]:
    for q in json.loads(Path(f).read_text()):
        for s in q.get("support") or []:
            r = subprocess.run([PY, T, "--quote", s["document_id"], s["quote"]], capture_output=True, text=True,
                               env={"DYLD_FALLBACK_LIBRARY_PATH": "/opt/homebrew/lib", "PATH": "/usr/bin:/bin"})
            ok = '"found": true' in r.stdout
            bad += not ok
            print("OK " if ok else "BAD", q["id"], "|", s.get("section"), "|", s["quote"][:70])
print("bad quotes:", bad)
