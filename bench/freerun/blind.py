#!/usr/bin/env python3
"""Make blind grading packets: each answer under a random code, with its key.

    blind.py --questions questions50.json --results results/2026-12-12 --out <dir> [--per 10]

Writes packet_NN.json (code, question, key, must_have, wrong_if, answer) and
_codes.json (code -> system, id), which the grader must not be shown.
"""
import argparse, json, random
from pathlib import Path
ap = argparse.ArgumentParser()
ap.add_argument("--questions", type=Path, required=True); ap.add_argument("--results", type=Path, required=True)
ap.add_argument("--out", type=Path, required=True); ap.add_argument("--per", type=int, default=10)
a = ap.parse_args()
qs = {q["id"]: q for q in json.loads(a.questions.read_text())}
items, codes = [], {}
rnd = random.Random(20261212)
for sysdir in sorted(p for p in a.results.iterdir() if p.is_dir()):
    for f in sorted(sysdir.glob("*.json")):
        r = json.loads(f.read_text()); q = qs.get(r["id"])
        if not q or not r.get("answer"): continue
        code = "%06x" % rnd.getrandbits(24); codes[code] = {"system": sysdir.name, "id": r["id"]}
        items.append({"code": code, "question": q["question"], "category": q["category"], "key": q["key"],
                      "must_have": q.get("must_have") or [], "wrong_if": q.get("wrong_if") or [], "answer": r["answer"]})
rnd.shuffle(items)
a.out.mkdir(parents=True, exist_ok=True)
for i in range(0, len(items), a.per):
    (a.out / f"packet_{i // a.per:02d}.json").write_text(json.dumps(items[i:i + a.per], indent=1, ensure_ascii=False))
(a.out / "_codes.json").write_text(json.dumps(codes, indent=1))
print(len(items), "answers in", (len(items) + a.per - 1) // a.per, "packets")
