"""Read one Order of a set of court rules by its number.

Practitioners ask about "Order 47" or "Order XLIV r.1", and meaning-based
search kept missing them: the parser filed the High Court Rules under
made-up Part numbers, and "47" never matches "XLVII". Twelve December 2026
answers said they could not read the Order the question was about. This
finds the Order's heading in the library text, returns the Order whole with
its pages, and lists every later amendment Rules passage that names it.
"""
from __future__ import annotations

import re
import time

RULES = {
    "high_court": {
        "name": "High Court Rules (Cap. 27)",
        "title": "REPUBLIC OF ZAMBIA THE HIGH COURT ACT",
        "amendments": "The High Court (Amendment) Rules, %",
    },
    "subordinate_court": {
        "name": "Subordinate Court Rules (Cap. 28)",
        "title": "REPUBLIC OF ZAMBIA THE SUBORDINATE COURTS ACT",
        "amendments": "The Subordinate Court%(Amendment) Rules, %",
    },
    "court_of_appeal": {
        "name": "Court of Appeal Rules, 2016",
        "title": "The Court of Appeal Rules, 2016",
        "amendments": None,
    },
    "constitutional_court": {
        "name": "Constitutional Court Rules, 2016",
        "title": "The Constitutional Court Rules, 2016",
        "amendments": "The Constitutional Court (Amendment) Rules, %",
    },
}

MAX_ORDER_CHARS = 16_000
MAX_RULE_CHARS = 7_000
SNIPPET = 700
CACHE_SECONDS = 6 * 3600
_cache: dict[str, tuple[float, object]] = {}

_ROMAN = [(1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"),
          (50, "L"), (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I")]
# Uppercase ORDER: headings. Body text says "Order". Scanned rules (Court of
# Appeal) run headings inline, so no start-of-line anchor.
# Forms in the schedules are headed "ORDER VI, RULES 2 AND 6": not Orders.
_HEADING = re.compile(r"(?<!UNDER )\bORDER[ \t]+([IVXLC]+|\d{1,3})\b(?![ \t]*(?:,|of\b|rule|r\.))")
_BOUNDARY = re.compile(r"\b(?:FIRST|SECOND|THIRD|FOURTH|FIFTH) SCHEDULE\b|\bAPPENDIX\b|\bH\.C\. Civ\. \d")


def to_roman(n: int) -> str:
    out = ""
    for value, letters in _ROMAN:
        while n >= value:
            out, n = out + letters, n - value
    return out


def from_roman(s: str) -> int | None:
    s = (s or "").upper().strip()
    if not s or not re.fullmatch(r"[IVXLC]+", s):
        return None
    vals = {"I": 1, "V": 5, "X": 10, "L": 50, "C": 100}
    total = 0
    for i, ch in enumerate(s):
        v = vals[ch]
        total += -v if i + 1 < len(s) and vals[s[i + 1]] > v else v
    return total if to_roman(total) == s else None


def order_number(value) -> int | None:
    """47, "47", "XLVII", "Order 47", "O.47 r.3" -> 47."""
    if isinstance(value, int):
        return value if 0 < value < 200 else None
    s = re.sub(r"(?i)^\s*(?:order|ord\.?|o\.)\s*", "", str(value or "")).strip()
    s = re.split(r"[\s,(]|(?i:r\.)|(?i:rule)", s)[0] if s else s
    if s.isdigit():
        n = int(s)
        return n if 0 < n < 200 else None
    return from_roman(s)


def _cached(key: str, load):
    hit = _cache.get(key)
    if hit and time.time() - hit[0] < CACHE_SECONDS:
        return hit[1]
    value = load()
    _cache[key] = (time.time(), value)
    return value


def _doc(db, title: str) -> dict | None:
    rows = (db.table("legal_documents").select("id,title").eq("title", title).eq("is_global", True)
            .limit(1).execute().data)
    return rows[0] if rows else None


def _chunks(db, document_id: str) -> list[dict]:
    rows, off = [], 0
    while True:
        batch = (db.table("legal_chunks").select("content,page_start,page_end,chunk_index")
                 .eq("document_id", document_id).order("chunk_index").range(off, off + 199).execute().data) or []
        rows += batch
        off += 200
        if len(batch) < 200:
            return rows


_HEADER = re.compile(r"^[^\n]{0,200}? - (?:Part [^\n]{0,40}? - )?Section [\w().\-]+\.\s*")


def _strip_header(text: str, title: str) -> str:
    """Chunks start with a generated "<Act> - Part IX - Section 1." line."""
    return _HEADER.sub("", text, count=1)


def _text(db, document_id: str, title: str) -> tuple[str, list[tuple[int, int, int]]]:
    """The document as one text, with (offset, page_start, page_end) marks."""
    def load():
        parts, marks, at = [], [], 0
        for c in _chunks(db, document_id):
            t = _strip_header(c.get("content") or "", title).strip()
            if not t:
                continue
            marks.append((at, c.get("page_start") or 0, c.get("page_end") or c.get("page_start") or 0))
            parts.append(t)
            at += len(t) + 1
        return "\n".join(parts), marks
    return _cached(f"text:{document_id}", load)


def _pages(marks, start: int, end: int) -> tuple[int, int]:
    first = last = None
    for off, p0, p1 in marks:
        if off <= start:
            first = p0
        if off < end:
            last = p1
    return first or 0, last or first or 0


def _find_order(text: str, n: int) -> tuple[int, int] | None:
    """The span of Order n. Of several headings (a table of contents also
    lists them), the one followed by the most text before the next is it."""
    heads = sorted([(m.start(), m.group(1)) for m in _HEADING.finditer(text)]
                   + [(m.start(), "") for m in _BOUNDARY.finditer(text)])
    best = None
    for i, (pos, label) in enumerate(heads):
        num = (int(label) if label.isdigit() else from_roman(label)) if label else None
        if num != n:
            continue
        end = heads[i + 1][0] if i + 1 < len(heads) else len(text)
        if best is None or end - pos > best[1] - best[0]:
            best = (pos, end)
    return best


def _narrow_to_rule(body: str, rule: str) -> str:
    m = re.search(rf"(?m)^\s*{re.escape(rule)}\.\s", body) or re.search(rf"(?<![\w(]){re.escape(rule)}\.\s+[A-Z(]", body)
    if not m:
        return body[:MAX_RULE_CHARS]
    head = body[: min(body.find("\n", 0) + 1 or 200, 200)]
    start = max(0, m.start() - 80)
    return (head + "\n…\n" if start > len(head) else "") + body[start:start + MAX_RULE_CHARS]


def _amendments(db, pattern: str, n: int) -> list[dict]:
    docs = (db.table("legal_documents").select("id,title").ilike("title", pattern).eq("is_global", True)
            .execute().data) or []
    found = []
    ref = re.compile(rf"\bOrder\s+(?:{to_roman(n)}|{n})\b(?![IVXLC\d])", re.I)
    for d in docs:
        text, marks = _text(db, d["id"], d["title"])
        hits = [m.start() for m in ref.finditer(text)]
        if not hits:
            continue
        start = max(0, hits[0] - 150)
        end = min(len(text), start + SNIPPET * 3)
        p0, p1 = _pages(marks, start, end)
        year = re.search(r"(19|20)\d\d", d["title"])
        found.append({"title": d["title"], "document_id": d["id"], "year": int(year.group(0)) if year else None,
                      "page_start": p0, "page_end": p1, "mentions": len(hits), "text": text[start:end].strip()})
    found.sort(key=lambda a: a["year"] or 0)
    return found


def read(db, rules: str, order, rule: str | None = None) -> dict:
    spec = RULES.get((rules or "").strip().lower().replace(" ", "_"))
    if not spec:
        return {"error": f"Unknown rules '{rules}'. Use one of: {', '.join(RULES)}."}
    n = order_number(order)
    if not n:
        return {"error": f"'{order}' is not an Order number. Give it as 47 or XLVII."}
    doc = _cached(f"doc:{spec['title']}", lambda: _doc(db, spec["title"]))
    if not doc:
        return {"error": f"The {spec['name']} are not in the library."}
    text, marks = _text(db, doc["id"], doc["title"])
    span = _find_order(text, n)
    amendments = _amendments(db, spec["amendments"], n) if spec["amendments"] else []
    label = f"Order {to_roman(n)} ({n})"
    if not span:
        out = {"rules": spec["name"], "order": label, "found": False,
               "note": (f"Levy's copy of the {spec['name']} has no Order {to_roman(n)}. It may have been "
                        "added by a later amendment (see amendments), or the question may be about the "
                        "English Rules of the Supreme Court (the White Book), which Levy does not hold.")}
        if amendments:
            out["amendments"] = amendments
        return out
    body = text[span[0]:span[1]].strip()
    truncated = False
    if rule:
        body = _narrow_to_rule(body, str(rule).strip())
    elif len(body) > MAX_ORDER_CHARS:
        body, truncated = body[:MAX_ORDER_CHARS], True
    p0, p1 = _pages(marks, span[0], span[1])
    out = {
        "rules": spec["name"], "order": label, "found": True, "document_id": doc["id"],
        "page_start": p0, "page_end": p1, "text": body,
        "note": ("This is the text in Levy's copy of the rules, with the amendments it records inline. "
                 + ("Later amendment Rules also name this Order (see amendments): read them and say what they "
                    "changed before relying on the text above." if amendments else
                    "No amendment Rules in the library name this Order.")),
    }
    if truncated:
        out["truncated"] = f"The Order is long: this is its first {MAX_ORDER_CHARS} characters. Ask for a rule by number to read the rest."
    if amendments:
        out["amendments"] = amendments
    return out
