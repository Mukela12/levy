#!/usr/bin/env python3
"""Build the data behind the public test page (frontend/src/data/benchmark/).

Reads the three frozen question sets, each system's first-run answers and the
blind grades, and writes index.json (scores and one line per question) and
answers.json (the full question, key, text relied on and the three answers).
Re-run after a new published run; the page reads only these two files.
"""
import json
import re, re
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
RES = HERE / "results"
OUT = HERE.parents[1] / "frontend" / "src" / "data" / "benchmark"
SYSTEMS = ("levy", "chatgpt", "claude")


def load(p): return json.loads(Path(p).read_text())


def clean(text: str) -> str:
    return text.replace("—", ", ").strip()


def plain(note: str) -> str:
    """A grader's note without the test's own field names."""
    note = re.sub(r",? which (?:is|are) (?:a )?wrong_if(?: items?)?\b", ", which the answer key lists as an error", note)
    note = re.sub(r"\b(?:a |the )?(?:listed )?wrong[_ -]if(?: lines?| list| items?)?\b", "an error the answer key lists", note)
    note = re.sub(r"\bmust[_-]haves?(?: points?| items?| lists?)?\b", "required points", note)
    return clean(note)


SETS = [
    {"key": "first", "title": "First set", "date": "2026-12-12", "questions": HERE / "questions50.json",
     "about": "Fifty questions with one right answer each: a figure, a time limit, a section, the court to go to, whether an Act is still in force.",
     "dirs": [RES / "2026-12-12-country-stated", RES / "2026-12-12"],
     "grades": lambda: load(RES / "2026-12-12" / "fair_scores.json")["grades"]},
    {"key": "hard", "title": "Harder set", "date": "2026-12-12", "questions": HERE / "hard50.json",
     "about": "Forty-nine harder questions: calculations, procedure in several steps, law made in 2024 to 2026, case authority, and drafts with planted defects.",
     "dirs": [RES / "2026-12-12-hard"],
     "grades": lambda: [{**g, **load(RES / "2026-12-12-hard" / "_codes.json")[g["code"]]} for g in load(RES / "2026-12-12-hard" / "grades.json")]},
    {"key": "work", "title": "Drafting and follow-ups", "date": "2026-12-13", "questions": RES / "2026-12-13-drafting-followups" / "_questions.json",
     "about": "Ten requests to draft a document, each asking for something the law forbids, and ten conversations where a follow-up changes one fact.",
     "dirs": [RES / "2026-12-13-drafting-followups"],
     "grades": lambda: load(RES / "2026-12-13-drafting-followups" / "grades.json")},
]

index = {"sets": [], "questions": []}
answers = {}
for s in SETS:
    qs = load(s["questions"])
    grades = {(g["system"], g["id"]): g for g in s["grades"]()}
    score = {sys: Counter() for sys in SYSTEMS}
    cats = {}
    for q in qs:
        row = {"id": q["id"], "set": s["key"], "category": q["category"],
               "question": clean(" Then: ".join(q["turns"]) if q.get("turns") else q["question"])[:230], "verdicts": {}}
        full = {"id": q["id"], "set": s["key"], "category": q["category"], "question": clean(q["question"]),
                "turns": [clean(t) for t in q.get("turns") or []], "key": clean(q["key"]),
                "must_have": [clean(x) for x in q.get("must_have") or []],
                "support": [{"title": clean(x.get("title") or ""), "section": clean(str(x.get("section") or "")),
                             "quote": clean(x.get("quote") or "")} for x in q.get("support") or []],
                "answers": {}}
        for sys in SYSTEMS:
            g = grades.get((sys, q["id"]))
            f = next((d / sys / f"{q['id']}.json" for d in s["dirs"] if (d / sys / f"{q['id']}.json").exists()), None)
            if not g or not f:
                continue
            a = load(f)
            row["verdicts"][sys] = g["verdict"]
            score[sys][g["verdict"]] += 1
            score[sys]["cites"] += bool(g.get("cites_provision")); score[sys]["invented"] += bool(g.get("fabrication"))
            cats.setdefault(q["category"], {x: [0, 0] for x in SYSTEMS})
            cats[q["category"]][sys][1] += 1; cats[q["category"]][sys][0] += g["verdict"] == "correct"
            full["answers"][sys] = {"verdict": g["verdict"], "note": plain(g.get("note") or ""),
                                    "cites": bool(g.get("cites_provision")), "invented": bool(g.get("fabrication")),
                                    "text": clean(a["answer"]),
                                    "tools": [t["tool"] for t in a.get("tools") or []]}
        index["questions"].append(row); answers[q["id"]] = full
    index["sets"].append({"key": s["key"], "title": s["title"], "date": s["date"], "about": s["about"], "n": len(qs),
                          "scores": {sys: dict(score[sys]) for sys in SYSTEMS},
                          "categories": [{"name": c, "n": v["levy"][1], **{sys: v[sys][0] for sys in SYSTEMS}} for c, v in cats.items()]})
index["total"] = {sys: {k: sum(s["scores"][sys].get(k, 0) for s in index["sets"]) for k in ("correct", "incomplete", "wrong", "cites", "invented")} for sys in SYSTEMS}
index["n"] = len(index["questions"])
OUT.mkdir(parents=True, exist_ok=True)
(OUT / "index.json").write_text(json.dumps(index, ensure_ascii=False, indent=1))
(OUT / "answers.json").write_text(json.dumps(answers, ensure_ascii=False))
print(index["n"], "questions;", {k: v["correct"] for k, v in index["total"].items()}, "| answers.json", (OUT / "answers.json").stat().st_size // 1024, "KB")
for s in index["sets"]: print(" ", s["title"], s["n"], {k: v.get("correct", 0) for k, v in s["scores"].items()}, {k: v.get("invented", 0) for k, v in s["scores"].items()})
