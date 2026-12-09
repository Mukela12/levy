"""Where in a document a section starts, for a citation the reader taps.

An answer cites more sections than the passages it retrieved: on 287 answers
from November and December 2026, 237 of 749 linked citations named a section
and still opened the document at page 1. This finds the page from the
library's own index of the document, so the tap lands on the section.
"""
from __future__ import annotations

from .section_ops import normalise_section

_BOILERPLATE = ("Copyright Ministry of Legal Affairs, Government of the Republic of Zambia", "The Laws of Zambia")


def _contents_line(row: dict) -> bool:
    """An entry in an Act's "Arrangement of Sections" is indexed under the
    section's number too. Its text stops at the section's title, give or take
    a page footer or the next heading ("Division 2.2-Types of company")."""
    text = row.get("content") or ""
    for junk in _BOILERPLATE:
        text = text.replace(junk, " ")
    text = " ".join(text.split())
    title = " ".join(((row.get("metadata") or {}).get("section_title") or "").split())
    if not title or title not in text:
        return False
    return len(text) - (text.rindex(title) + len(title)) < 40


def pick_page(rows: list[dict]) -> int | None:
    """The page of the first passage that carries the section's own words.

    A later passage with the same number is a paragraph of a Schedule.
    """
    paged = sorted((r for r in rows or [] if r.get("page_start")), key=lambda r: int(r.get("chunk_index") or 0))
    full = [r for r in paged if not _contents_line(r)]
    pick = (full or paged or [None])[0]
    return int(pick["page_start"]) if pick else None


def section_page(db, document_id: str, section: str) -> int | None:
    ref = normalise_section(section)
    if not ref or not document_id:
        return None
    rows = (
        db.table("legal_chunks")
        .select("page_start, chunk_index, content, metadata")
        .eq("document_id", document_id)
        .eq("metadata->>section_number", ref)
        .order("chunk_index")
        .limit(12)
        .execute()
    ).data or []
    return pick_page(rows)
