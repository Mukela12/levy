"""Leading English and international cases Levy does not hold.

Zambian students and lawyers cite Salomon, Donoghue v Stevenson, Wednesbury
and the ICJ's judgments every day, and none of them is a Zambian judgment, so
none is in the library or on ZambiaLII's index. Until December 2026 the
citation check could say nothing about them: of the case citations it could
not settle in three weeks of answers, most were these, flagged by Levy itself
as "unverified" although they are real and correctly named.

`data/leading_cases.json` is a short hand-checked list: the name, the report
citation, the court, and one sentence on what the case is authority for.
It proves that a case exists and how it is cited. It is never a source for a
quotation, and it does not show that the case supports the answer.
"""
from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path

_PATH = Path(__file__).resolve().parent.parent / "data" / "leading_cases.json"

# Ways the same party is written.
_SAME = (
    (r"\bdirector of public prosecutions\b", "dpp"),
    (r"\bd\.?p\.?p\.?\b", "dpp"),
    (r"\bccsu\b", "council of civil service unions"),
    (r"\bgreat britain\b", "united kingdom"),
    (r"\bu\.?k\.?\b", "united kingdom"),
    (r"\bu\.?s\.?a?\.?\b", "united states"),
    (r"\bdrc\b", "congo"),
    (r"\bregina\b|\brex\b|\bthe queen\b|\bthe king\b", "r"),
)
_STATES = {"united", "kingdom", "states", "albania", "france", "turkey", "germany", "poland", "greece",
           "liechtenstein", "guatemala", "belgium", "spain", "iran", "nicaragua", "congo", "bosnia", "serbia",
           "croatia", "argentina", "uruguay", "georgia", "russian", "italy", "senegal"}


def _words(s: str) -> list[str]:
    s = re.sub(r"[^a-z0-9 ]+", " ", (s or "").lower().replace("’", "'").replace("'", ""))
    for rx, to in _SAME:
        s = re.sub(rx, to, s)
    return s.split()


@lru_cache(maxsize=1)
def cases() -> tuple[dict, ...]:
    try:
        rows = json.loads(_PATH.read_text(encoding="utf-8")).get("cases") or []
    except Exception:  # noqa: BLE001
        return ()
    out = []
    for r in rows:
        years = {int(y) for y in re.findall(r"\b(1[6-9]\d{2}|20\d{2})\b", r.get("citation") or "")}
        if r.get("year"):
            years.add(int(r["year"]))
        out.append({**r, "_years": frozenset(years),
                    "_states": set(r["a"]) | set(r["b"]) <= _STATES})
    return tuple(out)


def _years(text: str) -> set[int]:
    return {int(y) for y in re.findall(r"\b(1[6-9]\d{2}|20\d{2})\b", text or "")}


def find(a: str, b: str, text: str = "") -> dict | None:
    """The listed case these two parties name, or None.

    Every word of each listed party must be in the matching side, in that
    order of sides, so "Iran v United States" is Oil Platforms and "United
    States v Iran" is the Tehran hostages case. `text` is the citation as the
    answer wrote it; a year in it that the listed case does not carry marks a
    conflict, and for a case between two States (many share the same parties)
    it rules the match out.
    """
    try:
        wa, wb = _words(a), _words(b)
        if not wa or not wb:
            return None
        cited = _years(text)
        best = None
        for c in cases():
            if not (all(t in wa for t in c["a"]) and all(t in wb for t in c["b"])):
                continue
            conflict = bool(cited and not (cited & c["_years"]))
            if conflict and c["_states"]:
                continue
            hit = {k: v for k, v in c.items() if not k.startswith("_")}
            if conflict:
                hit["conflict"] = True
            # Prefer the entry that agrees on the year, then the more specific one.
            rank = (conflict, -(len(c["a"]) + len(c["b"])))
            if best is None or rank < best[0]:
                best = (rank, hit)
        return best[1] if best else None
    except Exception:  # noqa: BLE001
        return None


_PAIR = re.compile(r"([A-Z][\w'.&-]*(?:\s+(?:of|and|the|for|&|[A-Z(][\w'.&()-]*)){0,7})\s+v\.?\s+"
                   r"([A-Z][\w'.&-]*(?:\s+(?:of|and|the|for|&|[A-Z(][\w'.&()-]*)){0,7})")


def named_in(query: str, limit: int = 3) -> list[dict]:
    """Listed cases a search query names, as the model should be told them."""
    out: list[dict] = []
    try:
        for m in _PAIR.finditer(query or ""):
            hit = find(m.group(1), m.group(2), "")
            if hit and not any(h["name"] == hit["name"] for h in out):
                out.append(hit)
            if len(out) >= limit:
                break
    except Exception:  # noqa: BLE001
        return out
    return out


def seen(hit: dict) -> dict:
    """The `seen` record the citation check attaches to a verdict."""
    out = {"in": "leading", "tool": "leading_cases", "title": hit["name"], "citation": hit["citation"],
           "court": hit["court"], "date": str(hit.get("year") or "")}
    if hit.get("url"):
        out["url"] = hit["url"]
    if hit.get("conflict"):
        out["conflict"] = True
    return out


RULE = ("Not a Zambian judgment and not held in the library. It is a leading authority whose citation has been "
        "checked: cite it exactly as given, for the point stated, and say it is English (or international) "
        "authority that is persuasive in Zambia, not binding. Do not quote from it and do not describe its "
        "facts beyond the point stated. Prefer a Zambian judgment from the library that applies it.")
