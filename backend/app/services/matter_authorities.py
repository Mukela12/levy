"""Authorities a Matter relies on, checked each time they are asked for.

Every Act and case cited in the Matter's answers and drafts is run through
the same check as the /authorities page. Nothing is stored: the law map and
the citator change, so a repeal or a reversal shows up the next time the
lawyer opens the Matter, without anyone having to ask (Harvey list W3).
"""
from __future__ import annotations

import html
import re

from . import authority_check

MAX_MESSAGES = 200          # newest answers first; a long matter is cut, and says so
MAX_DRAFTS = 40


_BLOCK = re.compile(r"</?(?:p|div|li|ol|ul|tr|table|h[1-6]|br|blockquote)\b[^>]*>", re.I)
_TAG = re.compile(r"<[^>]+>")
_V = re.compile(r"^(.+?)\s+v\.?\s+(.+)$", re.I)


def _plain(body: str) -> str:
    """A draft's stored source as the reader sees it: drafts are HTML, and the
    check quotes the sentence around each authority."""
    if "<" not in body:
        return body
    text = _TAG.sub("", _BLOCK.sub("\n", body))
    return re.sub(r"[ \t]+", " ", html.unescape(text))


def _key(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (s or "").lower())


def _surname_pairs(names: list[tuple[str, str]]) -> list[tuple[str, str]]:
    """Each side by its last word for a person ("phiri") and its first for a
    company ("zamcrete"), so "Phiri v Zamcrete" and the full names both match."""
    out = []
    for a, b in names:
        out.append((a.split()[-1] if a else "", b.split()[0] if b else ""))
        out.append((a.split()[0] if a else "", b.split()[0] if b else ""))
    return [(x, y) for x, y in out if len(x) > 2 and len(y) > 2]


def _own_case(text: str, names: list[tuple[str, str]]) -> bool:
    """The Matter's own case ("Phiri v Zamcrete Supplies Limited") is its
    heading, not an authority it relies on, however the extractor clipped it."""
    low = " ".join((text or "").lower().split())
    for x, y in _surname_pairs(names):
        if re.search(rf"\b{re.escape(x)}\b.*\bv\.?\s.*\b{re.escape(y)}\b", low):
            return True
    return False


def _case_names(titles: list[str]) -> list[tuple[str, str]]:
    """("mutale phiri", "zamcrete supplies limited") from "Writ action bundle: MUTALE PHIRI v ...". """
    out = []
    for t in titles:
        t = re.sub(r"\(.*?\)", "", (t or "").split(":", 1)[-1])
        m = _V.match(t.strip())
        if m:
            out.append((" ".join(m.group(1).lower().split()), " ".join(m.group(2).lower().split())))
    return out


def _without_own(text: str, names: list[tuple[str, str]]) -> str:
    """Take the Matter's own title out of its papers before the check reads them."""
    for a, b in names:
        if a and b:
            text = re.sub(rf"{re.escape(a)}\s+v\.?\s+{re.escape(b)}", "\n", text, flags=re.I)
    return text


def _sources(db, matter_id: str, owner_id: str) -> list[dict]:
    """The Matter's text, newest first: drafts, then answers."""
    out: list[dict] = []
    arts = (db.table("artifacts").select("id,title,meta,created_at")
            .eq("matter_id", matter_id).eq("owner_id", owner_id)
            .order("created_at", desc=True).limit(MAX_DRAFTS).execute().data) or []
    for a in arts:
        body = ((a.get("meta") or {}).get("source_markdown") or "").strip()
        if body:
            out.append({"kind": "draft", "id": a["id"], "title": a.get("title") or "Draft", "text": _plain(body)})
    sessions = (db.table("chat_sessions").select("id,title")
                .eq("matter_id", matter_id).eq("user_id", owner_id).execute().data) or []
    titles = {s["id"]: s.get("title") or "Chat" for s in sessions}
    if titles:
        msgs = (db.table("chat_messages").select("session_id,content,created_at")
                .in_("session_id", list(titles)).eq("role", "assistant")
                .order("created_at", desc=True).limit(MAX_MESSAGES).execute().data) or []
        for m in msgs:
            body = (m.get("content") or "").strip()
            if body:
                out.append({"kind": "chat", "id": m["session_id"], "title": titles[m["session_id"]], "text": body})
    return out


def _first_source(sources: list[dict], cited: str) -> dict | None:
    needle = " ".join((cited or "").split()).lower()
    if not needle:
        return None
    for s in sources:
        if needle in " ".join(s["text"].split()).lower():
            return {"kind": s["kind"], "id": s["id"], "title": s["title"]}
    return None


def check(db, matter_id: str, owner_id: str) -> dict | None:
    """None when the Matter is not the owner's."""
    row = (db.table("matters").select("id,title").eq("id", matter_id).eq("owner_id", owner_id)
           .limit(1).execute().data)
    if not row:
        return None
    sources = _sources(db, matter_id, owner_id)
    chats = len({s["id"] for s in sources if s["kind"] == "chat"})
    drafts = sum(1 for s in sources if s["kind"] == "draft")
    if not sources:
        return {"citations": [], "found": 0, "checked": 0, "chars": 0, "truncated": False,
                "chats": 0, "drafts": 0}
    own = _case_names([row[0].get("title") or ""] + [s["title"] for s in sources if s["kind"] == "draft"])
    for s in sources:
        if s["kind"] == "draft":
            s["text"] = _without_own(s["text"], own)
    result = authority_check.check("\n\n".join(s["text"] for s in sources))
    kept = [v for v in result["citations"] if not (v.get("kind") == "case" and _own_case(v.get("text") or "", own))]
    result["found"] -= len(result["citations"]) - len(kept)
    result["checked"] -= len(result["citations"]) - len(kept)
    result["citations"] = kept
    for v in result["citations"]:
        v["source"] = _first_source(sources, v.get("text") or "")
    result["chats"], result["drafts"] = chats, drafts
    return result
