"""Where in a document a section starts, for a citation the reader taps.

An answer cites more sections than the passages it retrieved: on 287 answers
from November and December 2026, 237 of 749 linked citations named a section
and still opened the document at page 1. This finds the page from the
library's own index of the document, so the tap lands on the section.
"""
from __future__ import annotations

import re

from .section_ops import normalise_section

_BOILERPLATE = ("Copyright Ministry of Legal Affairs, Government of the Republic of Zambia", "The Laws of Zambia")
# "Companies Act - Part II - Section 12. Register of companies" before the text
_HEADER = re.compile(r"^.{0,200}?\bSection\s+\d+[A-Za-z]?\.[^\n]*\n", re.S)
# Where a contents entry runs into the next block: the Schedule, the Act's
# cover ("CHAPTER 272"), a Part heading or a "Division" line.
_NEXT_BLOCK = re.compile(r"\n\s*(?:[A-Z]{4,}\b|Division\s+\d)")
# Words a contents entry never has: an entry is a title, the section is law.
_OPERATIVE = re.compile(r"\bshall\b|\bmeans\b|may be cited|\bis (?:hereby|not)\b|\brepealed by\b", re.I)


def _squash(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def _contents_line(row: dict) -> bool:
    """Is this chunk the section's line in the Act's "Arrangement of Sections"?

    Those entries are indexed under the section's number too, ahead of the
    section itself. In the old Laws of Zambia edition the parser split letters
    in their titles ("D ays in the Schedule") and glued the Act's cover page
    onto the last entry, so the test is what the text says, not an exact match.
    """
    text = row.get("content") or ""
    for junk in _BOILERPLATE:
        text = text.replace(junk, "\n")
    body = _HEADER.sub("", text, count=1)
    body = _NEXT_BLOCK.split(body, maxsplit=1)[0]
    body = re.sub(r"^\s*\d+[A-Za-z]?\.\s*", "", body.strip())
    if _OPERATIVE.search(body):
        return False
    title = _squash((row.get("metadata") or {}).get("section_title") or "")
    if title and _squash(body).startswith(title[:30]) and len(_squash(body)) - len(title) < 40:
        return True
    return len(body) <= 160 and not body.rstrip().endswith(".")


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
