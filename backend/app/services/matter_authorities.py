"""Authorities a Matter relies on, checked each time they are asked for.

Every Act and case cited in the Matter's answers and drafts is run through
the same check as the /authorities page. Nothing is stored: the law map and
the citator change, so a repeal or a reversal shows up the next time the
lawyer opens the Matter, without anyone having to ask (Harvey list W3).
"""
from __future__ import annotations

from . import authority_check

MAX_MESSAGES = 200          # newest answers first; a long matter is cut, and says so
MAX_DRAFTS = 40


def _sources(db, matter_id: str, owner_id: str) -> list[dict]:
    """The Matter's text, newest first: drafts, then answers."""
    out: list[dict] = []
    arts = (db.table("artifacts").select("id,title,meta,created_at")
            .eq("matter_id", matter_id).eq("owner_id", owner_id)
            .order("created_at", desc=True).limit(MAX_DRAFTS).execute().data) or []
    for a in arts:
        body = ((a.get("meta") or {}).get("source_markdown") or "").strip()
        if body:
            out.append({"kind": "draft", "id": a["id"], "title": a.get("title") or "Draft", "text": body})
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
    row = (db.table("matters").select("id").eq("id", matter_id).eq("owner_id", owner_id)
           .limit(1).execute().data)
    if not row:
        return None
    sources = _sources(db, matter_id, owner_id)
    chats = len({s["id"] for s in sources if s["kind"] == "chat"})
    drafts = sum(1 for s in sources if s["kind"] == "draft")
    if not sources:
        return {"citations": [], "found": 0, "checked": 0, "chars": 0, "truncated": False,
                "chats": 0, "drafts": 0}
    result = authority_check.check("\n\n".join(s["text"] for s in sources))
    for v in result["citations"]:
        v["source"] = _first_source(sources, v.get("text") or "")
    result["chats"], result["drafts"] = chats, drafts
    return result
