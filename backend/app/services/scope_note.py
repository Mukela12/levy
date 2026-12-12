"""The scope note: what Levy searched and read for a research answer, and the
known holes that bear on the question.

Built from the turn's own tool calls and the library's index, never by the
model, so it cannot claim a search that did not run or a source that was not
read. It is two short lines under the answer: the lawyer's list of what still
has to be checked by hand.

  searched      the places looked in: library, index (ZambiaLII's index of
                judgments), official (government and court sites), web
  library_docs  library documents passages were read from
  official_pages / other_pages  pages or PDFs opened and read (search hits
                are not counted as read)
  summaries     cases read only as a ZambiaLII summary
  failed_reads  pages that could not be opened
  gaps          known holes that bear on this question (data/known_gaps.json)

No note is made for a turn that searched nothing: a drafting or follow-up
turn has no scope to state.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

SEARCH_LIBRARY = frozenset({"search_corpus", "search_case_law", "check_provision_status", "case_history", "read_court_rule",
                            "get_drafting_precedent"})
INDEX_TOOLS = frozenset({"search_case_index"})
SEARCH_WEB = frozenset({"gov_search", "web_search", "news_search"})
READ_WEB = frozenset({"web_fetch", "fetch_web_pdf", "web_crawl", "read_pdf_pages"})
CASE_TOOLS = frozenset({"search_case_law", "case_history", "search_case_index"})
MAX_GAPS = 3

_DATA = Path(__file__).resolve().parent.parent / "data" / "known_gaps.json"
_GAPS: dict | None = None


def _load() -> dict:
    global _GAPS
    if _GAPS is None:
        try:
            _GAPS = json.loads(_DATA.read_text())
        except Exception:  # noqa: BLE001
            _GAPS = {"gaps": []}
    return _GAPS


def _field(tc, name):
    return tc.get(name) if isinstance(tc, dict) else getattr(tc, name, None)


def _held(rule: dict, titles: list[str]) -> bool:
    need = [w.lower() for w in rule.get("all") or []]
    bar = [w.lower() for w in rule.get("none") or []]
    return any(all(w in t for w in need) and not any(w in t for w in bar) for t in titles)


def gaps_for(text: str, titles: list[str] | None) -> list[dict]:
    """Known holes that bear on `text` and that the library still has.

    `titles` are the library's lower-cased titles. Without them nothing is
    claimed: a note that an Act is missing must be checked, not assumed.
    """
    if not titles:
        return []
    out = []
    for g in _load().get("gaps") or []:
        try:
            if re.search(g["when"], text or "", re.I) and not _held(g.get("held_if") or {}, titles):
                out.append({"id": g["id"], "text": g["text"]})
        except Exception:  # noqa: BLE001
            continue
    return out[:MAX_GAPS]


def build(*, tool_calls: list, question: str = "", answer_text: str = "", titles: list[str] | None = None) -> dict | None:
    """The scope of one turn, or None when the turn searched nothing. Never raises."""
    try:
        from .source_trust import trust_of
        searched: list[str] = []
        docs: set[str] = set()
        official: set[str] = set()
        other: set[str] = set()
        summaries: set[str] = set()
        failed = 0
        cases = False

        def mark(place: str) -> None:
            if place not in searched:
                searched.append(place)

        for tc in tool_calls or []:
            name = _field(tc, "name") or ""
            result = _field(tc, "result")
            result = result if isinstance(result, dict) else {}
            args = _field(tc, "input") if isinstance(_field(tc, "input"), dict) else {}
            ok = "error" not in result
            cases = cases or name in CASE_TOOLS
            if name in SEARCH_LIBRARY:
                mark("library")
            if name in INDEX_TOOLS:
                mark("index")
                for item in (result.get("results") or result.get("cases") or result.get("matches") or []) if ok else []:
                    if isinstance(item, dict) and (item.get("title") or item.get("url")):
                        summaries.add(str(item.get("url") or item.get("title")))
            for s in (_field(tc, "db_sources") or []) if ok else []:
                if isinstance(s, dict) and (s.get("document_id") or s.get("id")):
                    docs.add(str(s.get("document_id") or s.get("id")))
            if name in SEARCH_WEB:
                mark("official" if name == "gov_search" else "web")
            if name in READ_WEB:
                url = str(args.get("url") or args.get("start_url") or "")
                if name == "read_pdf_pages" and not url:
                    # a library document's own pages
                    mark("library")
                    if ok and args.get("document_id"):
                        docs.add(str(args["document_id"]))
                    continue
                tier = trust_of(url) if url else "unofficial"
                mark("official" if tier == "official" else "web")
                if not ok:
                    failed += 1
                elif url:
                    (official if tier == "official" else other).add(url.split("#")[0])
        if not searched:
            return None
        note: dict = {"searched": searched}
        for key, n in (("library_docs", len(docs)), ("official_pages", len(official)), ("other_pages", len(other)),
                       ("summaries", len(summaries)), ("failed_reads", failed)):
            if n:
                note[key] = n
        gaps = gaps_for(f"{question}\n{answer_text}", titles)
        if cases and (_load().get("law_reports")):
            gaps = (gaps + [{"id": "law-reports", "text": _load()["law_reports"]}])[:MAX_GAPS]
        if gaps:
            note["gaps"] = gaps
        return note
    except Exception:  # noqa: BLE001 — a note is a bonus, never a reason to fail an answer
        return None


def library_titles() -> list[str]:
    """The public library's titles, lower-cased, from the citation audit's cached index."""
    try:
        from .citation_audit import _load_index
        return [(r.get("title") or "").lower() for r in _load_index()]
    except Exception:  # noqa: BLE001
        return []
