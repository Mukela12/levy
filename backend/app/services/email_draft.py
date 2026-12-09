"""Email drafts that open in the lawyer's own mail app.

No mailbox is connected (Google and Microsoft review, and the Data Protection
Act, stand in the way of that; see levy-research/requirements). Levy writes
the email, and the card offers Open in mail app, Copy and a .eml download
with a document Levy made attached. Sending is always the lawyer's tap.

Saved as an artifact of kind "email" with no stored file: everything is in
meta.email, so it files into the Matter and lists with the other documents.
"""
from __future__ import annotations

import re

_ADDRESS = re.compile(r"^[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")
# A storage path the archive sweep leaves alone: there is no object to remove.
NO_FILE = "none/email"


def addresses(value) -> tuple[list[str], list[str]]:
    """Valid addresses, and what was given that is not one (a name, a [BLANK])."""
    items = value if isinstance(value, list) else re.split(r"[,;\s]+", value or "")
    good, bad = [], []
    for raw in items:
        a = str(raw or "").strip().strip("<>").strip()
        if not a:
            continue
        (good if _ADDRESS.match(a) and a.lower() not in [g.lower() for g in good] else bad).append(a)
    return good[:20], bad[:20]


def plain(body: str) -> str:
    """Mail apps show a mailto body as plain text: drop markdown marks."""
    text = re.sub(r"\*\*(.+?)\*\*|__(.+?)__", lambda m: m.group(1) or m.group(2), body or "")
    text = re.sub(r"^#{1,6}\s*", "", text, flags=re.M)
    text = re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r"\1 (\2)", text)
    text = text.replace("\r\n", "\n")
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def open_blanks(*parts: str) -> list[str]:
    seen: list[str] = []
    for p in parts:
        for b in re.findall(r"\[[A-Z][A-Z0-9 ,'/&()-]{2,60}\]", p or ""):
            if b not in seen:
                seen.append(b)
    return seen


def make(db, *, subject: str, body: str, to=None, cc=None, attach_artifact_id: str | None = None,
         owner_id: str | None, session_id: str | None) -> dict:
    subject = re.sub(r"\s+", " ", subject or "").strip()[:200]
    text = plain(body)
    if not subject or not text:
        return {"result": {"error": "subject and body are required"}, "db_sources": [], "web_sources": []}
    to_ok, to_bad = addresses(to)
    cc_ok, cc_bad = addresses(cc)
    attachment = None
    if attach_artifact_id:
        rows = (db.table("artifacts").select("id,title,kind,owner_id,session_id")
                .eq("id", attach_artifact_id).limit(1).execute().data) or []
        row = rows[0] if rows else None
        mine = row and ((owner_id and row.get("owner_id") == owner_id) or (session_id and row.get("session_id") == session_id))
        if not mine or row.get("kind") == "email":
            return {"result": {"error": "That document is not one of this user's. Pass the artifact_id of a document Levy made in this conversation."},
                    "db_sources": [], "web_sources": []}
        attachment = {"artifact_id": row["id"], "title": row.get("title") or "Document"}
    email = {"to": to_ok, "cc": cc_ok, "subject": subject, "body": text, "attachment": attachment}
    from .pdf_tools import _insert_artifact_row
    row = _insert_artifact_row(kind="email", title=subject, storage_path=NO_FILE, source="generated",
                               size_bytes=len(text.encode()), page_count=None,
                               meta={"email": email, "tool": "draft_email", "source_markdown": text},
                               owner_id=owner_id, session_id=session_id)
    result = {"artifact_id": row["id"], "subject": subject, "to": to_ok, "cc": cc_ok,
              "attached": attachment["title"] if attachment else None,
              "note": "The card offers Open in mail app, Copy and Download .eml. Nothing is sent: the user sends it from their own mail app."}
    left = to_bad + cc_bad
    if left:
        result["not_addresses"] = left
        result["note"] += " These are not email addresses and were left off; the user adds them in the mail app: " + ", ".join(left) + "."
    blanks = open_blanks(subject, text)
    if blanks:
        result["blanks_open"] = blanks
    return {"result": result, "artifact": row, "db_sources": [], "web_sources": []}
