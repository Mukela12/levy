#!/usr/bin/env python3
"""Join blind grades to systems and print the scores.  score.py <grades dir> <codes.json> <questions.json> [--out scores.json]"""
import json, sys, math
from collections import Counter, defaultdict
from pathlib import Path
gd, codes, qs = Path(sys.argv[1]), json.loads(Path(sys.argv[2]).read_text()), {q["id"]: q for q in json.loads(Path(sys.argv[3]).read_text())}
rows = []
for f in sorted(gd.glob("grades_*.json")):
    for g in json.loads(f.read_text()):
        c = codes[g["code"]]; rows.append({**g, **c, "category": qs[c["id"]]["category"]})
def wilson(k, n, z=1.96):
    if not n: return (0, 0)
    p = k / n; d = 1 + z*z/n; m = (p + z*z/(2*n)) / d; h = z*math.sqrt(p*(1-p)/n + z*z/(4*n*n)) / d
    return (round(100*(m-h)), round(100*(m+h)))
by = defaultdict(list)
for r in rows: by[r["system"]].append(r)
print(len(rows), "grades")
for s, rs in by.items():
    v = Counter(r["verdict"] for r in rs); n = len(rs)
    print(f"{s:8} n={n} correct {v['correct']} ({round(100*v['correct']/n)}%, 95% {wilson(v['correct'], n)}) incomplete {v['incomplete']} wrong {v['wrong']} | cites provision {sum(r['cites_provision'] for r in rs)} | fabrication {sum(r['fabrication'] for r in rs)}")
cats = sorted({r["category"] for r in rows})
print("\ncorrect by category (levy / chatgpt / claude of n):")
for c in cats:
    print(f"  {c:20}", " / ".join(str(sum(1 for r in by[s] if r["category"] == c and r["verdict"] == "correct")) for s in ("levy", "chatgpt", "claude")), "of", sum(1 for r in by["levy"] if r["category"] == c))
print("\nnot correct:")
for r in sorted(rows, key=lambda r: (r["id"], r["system"])):
    if r["verdict"] != "correct": print(f"  {r['id']:38} {r['system']:8} {r['verdict']:10} {'FAB ' if r['fabrication'] else ''}{r['note'][:170]}")
if "--out" in sys.argv: Path(sys.argv[sys.argv.index("--out") + 1]).write_text(json.dumps(rows, indent=1, ensure_ascii=False))
