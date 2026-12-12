"""What happened while an answer was written, kept with the answer.

Until December 2026 a saved answer recorded what it cost and which tools ran,
but not why a run ended the way it did, what the library could not supply, or
which official pages filled the gap. Those were reconstructed by hand from
tool calls. This module turns one run into a small record:

  stop        why the model stopped (end_turn, max_tokens, cap, asked_user, error)
  tools       per tool: calls, and how many came back empty or failed
  misses      searches that found nothing, or reads that failed (capped)
  web_finds   web pages read after a library miss, with their trust tier (capped)
  said_missing  the sentences in which the answer told the reader it could
                not find something
  unsettled   authorities the citation check could not trace to any source

It is saved as a `run_log` block beside the `usage` block. The client renders
only the block kinds it knows, so nothing here reaches the reader. Search
queries are the model's own words, the same ones already saved in tool_calls.
Every function is total: a record is a bonus, never a reason to fail an answer.
"""
from __future__ import annotations

import re

MAX_MISSES = 12
MAX_FINDS = 10
MAX_SAID = 3
MAX_UNSETTLED = 8

LIBRARY_TOOLS = frozenset({"search_corpus", "search_case_law", "check_provision_status", "case_history", "read_court_rule",
                           "read_pdf_pages", "get_drafting_precedent", "search_case_index"})
WEB_TOOLS = frozenset({"gov_search", "web_search", "web_fetch", "fetch_web_pdf", "web_crawl", "news_search"})
_LIST_KEYS = ("matches", "results", "cases", "pages", "items", "hits", "articles")

# "I could not find ...", "the library does not hold ...", "is not in Levy's library".
_SAID = re.compile(
    r"(?:could ?n[o']t|cannot|can't|was unable to|were unable to|unable to|did not|didn't)\s+"
    r"(?:find|locate|confirm|verify|retrieve|access|open|read)\b"
    r"|(?:is|are|was|were)\s+not\s+(?:in|held in|available in|part of)\s+(?:levy'?s?\s+|the\s+|my\s+)?library"
    r"|library\s+(?:does not|doesn't|did not)\s+(?:hold|have|contain|include)"
    r"|not\s+(?:held|available)\s+(?:in|on)\s+(?:levy'?s?\s+|the\s+|my\s+)?library"
    r"|no\s+(?:official\s+)?(?:copy|text|source)\s+(?:of\s+\S.{0,60}?\s+)?(?:was|is|could be)\s+(?:found|available)",
    re.I,
)
_SENTENCE = re.compile(r"[^.!?\n]*[.!?]?")


def tool_state(result) -> str:
    """ok, empty, timeout or error, read off one tool's result."""
    if not isinstance(result, dict):
        return "ok"
    err = result.get("error")
    if err:
        return "timeout" if "timed out" in str(err) else "error"
    if result.get("library_miss") is True or result.get("found") is False or result.get("named_case_not_held"):
        return "empty"
    lists = [result[k] for k in _LIST_KEYS if isinstance(result.get(k), list)]
    if lists and not any(lists):
        return "empty"
    if result.get("count") == 0 and not any(lists):
        return "empty"
    return "ok"


def _query_of(args) -> str:
    if not isinstance(args, dict):
        return ""
    for k in ("query", "url", "start_url", "case", "act", "document_id", "name"):
        v = args.get(k)
        if v:
            extra = f" s.{args['section']}" if k == "act" and args.get("section") else ""
            return (str(v) + extra)[:160]
    return ""


def said_missing(text: str) -> list[str]:
    """The sentences where the answer says it could not find something."""
    out: list[str] = []
    try:
        for m in _SAID.finditer(text or ""):
            start = max((text.rfind(c, 0, m.start()) for c in ".!?\n"), default=-1) + 1
            sent = _SENTENCE.match(text, start)
            s = re.sub(r"\s+", " ", (sent.group(0) if sent else text[start:start + 240])).strip(" *#>-")
            if s and s[:240] not in out:
                out.append(s[:240])
            if len(out) >= MAX_SAID:
                break
    except Exception:  # noqa: BLE001
        return out
    return out


def _unsettled(audit: list[dict] | None) -> list[dict]:
    out = []
    for v in audit or []:
        try:
            if v.get("status") != "not_found" or v.get("foreign") or v.get("known"):
                continue
            seen = v.get("seen") or {}
            if seen and not seen.get("conflict"):
                continue
            out.append({"kind": v.get("kind"), "text": str(v.get("text") or "")[:120],
                        "why": ("conflict" if seen.get("conflict") else "disclaimed" if v.get("disclaimed")
                                else "not_listed" if v.get("index_checked") else "untraced")})
        except Exception:  # noqa: BLE001
            continue
    return out[:MAX_UNSETTLED]


def build(*, tool_calls: list, answer_text: str = "", stop: str | None = None, cap_reached: bool = False,
          asked_user: bool = False, continuations: int = 0, nudges: int = 0, source_check: dict | None = None,
          fallbacks: list[dict] | None = None, audit: list[dict] | None = None,
          opened_documents: bool = False, error: str | None = None) -> dict:
    """One run's record. Never raises."""
    log: dict = {}
    try:
        log["stop"] = ("error" if error else "asked_user" if asked_user else "cap" if cap_reached
                       else (stop or "unknown"))
        if error:
            log["error"] = str(error)[:200]
        if continuations:
            log["continuations"] = continuations
        if nudges:
            log["nudges"] = nudges
        if opened_documents:
            log["opened_documents"] = True
        if fallbacks:
            log["fallbacks"] = fallbacks[:6]
        if source_check and source_check.get("ran"):
            log["source_check"] = {k: source_check[k] for k in ("problems", "missed", "kinds") if k in source_check}

        from .source_trust import trust_of
        tools: dict[str, dict] = {}
        misses: list[dict] = []
        finds: list[dict] = []
        library_missed = False
        for tc in tool_calls or []:
            name = getattr(tc, "name", None) or (tc.get("name") if isinstance(tc, dict) else "") or "?"
            result = getattr(tc, "result", None) if not isinstance(tc, dict) else tc.get("result")
            args = getattr(tc, "input", None) if not isinstance(tc, dict) else tc.get("input")
            web = (getattr(tc, "web_sources", None) if not isinstance(tc, dict) else tc.get("web_sources")) or []
            state = tool_state(result)
            row = tools.setdefault(name, {"n": 0})
            row["n"] += 1
            if state != "ok":
                row[state] = row.get(state, 0) + 1
                if len(misses) < MAX_MISSES and (name in LIBRARY_TOOLS or name in WEB_TOOLS):
                    misses.append({"tool": name, "q": _query_of(args), "why": state})
                if name in LIBRARY_TOOLS and state == "empty":
                    library_missed = True
            elif name in WEB_TOOLS:
                # A page actually read (not a list of search hits) is a find.
                if name in ("web_fetch", "fetch_web_pdf", "web_crawl"):
                    for w in web[:3]:
                        url = (w or {}).get("url")
                        if url and len(finds) < MAX_FINDS and not any(f["url"] == url for f in finds):
                            finds.append({"url": str(url)[:300], "title": str((w or {}).get("title") or "")[:120],
                                          "trust": (w or {}).get("trust") or trust_of(url), "tool": name,
                                          "after_miss": library_missed})
        if tools:
            log["tools"] = tools
        if misses:
            log["misses"] = misses
        if finds:
            log["web_finds"] = finds
        said = said_missing(answer_text)
        if said:
            log["said_missing"] = said
        uns = _unsettled(audit)
        if uns:
            log["unsettled"] = uns
    except Exception:  # noqa: BLE001
        log.setdefault("stop", "unknown")
    return log


_ORDER = re.compile(r"\b(High Court|Subordinate Courts?|Court of Appeal|Supreme Court|Constitutional Court)"
                    r"(?: \(Amendment\))? Rules?\b[^.;\n]{0,40}?\bOrder\s+([IVXLC]+|\d{1,3})\b"
                    r"|\bOrder\s+([IVXLC]+|\d{1,3})\b[^.;\n]{0,40}?\b(High Court|Subordinate Courts?|Court of Appeal"
                    r"|Supreme Court|Constitutional Court) Rules?\b")
_SECTION = re.compile(r"\b(?:s\.|ss\.|section|sections)\s*(\d{1,3}[A-Z]?)\b", re.I)
MAX_GAPS = 8


def guest_gaps(log: dict | None) -> list[str]:
    """What a guest's answer could not find, as legal references only.

    A visitor's question is never stored (privacy page). These are the Acts
    and court-rule Orders Levy searched for and missed, or said it did not
    read: "Lands Act s.13", "High Court Rules Order XLIX". Case names are
    left out (a guest's own dispute reads like one), and so is any free text.
    """
    from .citation_audit import extract_citations
    if not log:
        return []
    texts = [m.get("q") or "" for m in log.get("misses") or []
             if m.get("tool") in LIBRARY_TOOLS and not str(m.get("q") or "").startswith("http")]
    texts += [str(x) for x in log.get("said_missing") or []]
    out: list[str] = []

    def add(ref: str) -> None:
        ref = " ".join(ref.split())[:80]
        if ref and ref.lower() not in {o.lower() for o in out} and len(out) < MAX_GAPS:
            out.append(ref)

    for t in texts:
        for m in _ORDER.finditer(t):
            court = (m.group(1) or m.group(4) or "").replace("Courts", "Court")
            add(f"{court} Rules Order {m.group(2) or m.group(3)}")
        for c in extract_citations(t, limit=6):
            if c.get("kind") != "statute":
                continue
            name = c.get("text") or ""
            at = t.find(name)
            near = t[max(0, at - 30): at + len(name) + 30] if at >= 0 else ""
            sec = _SECTION.search(near)
            if not sec and any(o.lower().startswith(name.lower() + " ") for o in out):
                continue                       # "High Court Rules" when its Order is already listed
            add(f"{name} s.{sec.group(1)}" if sec else name)
    return out


def for_guest(log: dict | None) -> dict:
    """The few content-free counts kept for a visitor who has no saved thread."""
    if not log:
        return {}
    out = {"stop": log.get("stop")}
    if log.get("stream"):
        out["stream"] = log["stream"]          # was the reader still connected at the end
    for k in ("misses", "web_finds", "said_missing", "unsettled"):
        if log.get(k):
            out[k] = len(log[k])
    if log.get("fallbacks"):
        out["fallbacks"] = len(log["fallbacks"])
    gaps = guest_gaps(log)
    if gaps:
        out["gaps"] = gaps
    return out
