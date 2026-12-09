#!/usr/bin/env python3
"""English Acts that are law in Zambia, from legislation.gov.uk.

Zambia never re-enacted some of the statutes its courts apply every week. The
Limitation Act 1939 is in force through the Schedule to the British Acts
Extension Act (Cap. 10); the Sale of Goods Act 1893 and the Partnership Act
1890 through section 2(c) of the English Law (Extent of Application) Act
(Cap. 11), as statutes in force in England on 17 August 1911. No Zambian
government site publishes them, so Levy answered limitation and sale of goods
questions from memory.

The text here is the Act AS ENACTED, from The National Archives'
legislation.gov.uk (Open Government Licence v3.0): later United Kingdom
amendments do not reach Zambia, so the current UK text would be wrong.

  stage    fetch and build the sections into a review file (no key, no writes)
  ingest   embed and write to the library; run through with_harvest_key.py:

    backend/.venv/bin/python scripts/ingest_applied_english_acts.py stage --out DIR
    backend/.venv/bin/python scripts/with_harvest_key.py \
        scripts/ingest_applied_english_acts.py ingest --out DIR --execute

Six Acts come as clean official text (XML). Three exist only as scans of the
King's or Queen's Printer copy and are read by Tesseract; their chunks say so.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import re
import subprocess
import sys
import time
import uuid
import xml.etree.ElementTree as ET
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
BASE = "https://www.legislation.gov.uk"
UA = {"User-Agent": "LegalResearchLibrary/1.0"}
# The marker the citation check and the reader both see in the title.
MARK = "(England, applied in Zambia)"
RUN = "applied-english-acts-2026-12-09"

CAP10 = ("the Schedule to the British Acts Extension Act, Cap. 10, which gives it full force and effect in Zambia")
CAP11 = ("section 2(c) of the English Law (Extent of Application) Act, Cap. 11, as a statute in force in England "
         "on 17 August 1911")

ACTS = [
    {"key": "limitation-1939", "path": "ukpga/Geo6/2-3/21", "name": "Limitation Act", "year": 1939, "chapter": "1939 c. 21",
     "source": "pdf", "pdf": "ukpga/Geo6/2-3/21/pdfs/ukpga_19390021_en.pdf", "basis": CAP10,
     "also": "Read it with the Law Reform (Limitation of Actions, etc.) Act, Cap. 72, which changes it for Zambia.",
     # The side notes, read from the scan by eye: OCR broke most of them.
     "titles": {
         1: "Part I to be subject to provisions of Part II relating to disability, acknowledgment, fraud, &c.",
         2: "Limitation of actions of contract and tort, and certain other actions",
         3: "Limitation in case of successive conversions and extinction of title of owner of converted goods",
         4: "Limitation of actions to recover land",
         5: "Accrual of right of action in case of present interests in land",
         6: "Accrual of right of action in case of future interests",
         7: "Provisions in case of settled land and land held on trust",
         8: "Accrual of right of action in case of forfeiture or breach of condition",
         9: "Accrual of right of action in case of certain tenancies",
         10: "Right of action not to accrue or continue unless there is adverse possession",
         11: "Cure of defective disentailing assurance",
         12: "Limitation of redemption actions",
         13: "No right of action to be preserved by formal entry or continual claim",
         14: "Limitation of actions to enforce advowsons",
         15: "Administration to date back to death",
         16: "Extinction of title after expiration of period",
         17: "Limitation of actions to recover rent or dower",
         18: "Limitation of actions to recover money secured by a mortgage or charge or to recover proceeds of the sale of land",
         19: "Limitation of actions in respect of trust property",
         20: "Limitation of actions claiming personal estate of a deceased person",
         21: "Limitation of actions against public authorities",
         22: "Extension of limitation period in case of disability",
         23: "Fresh accrual of action on acknowledgment or part payment",
         24: "Formal provisions as to acknowledgments and part payments",
         25: "Effect of acknowledgment or part payment on persons other than the maker or recipient",
         26: "Postponement of limitation period in case of fraud or mistake",
         27: "Application of Act and other limitation enactments to arbitrations",
         28: "Provisions as to set-off or counterclaim",
         29: "Acquiescence",
         30: "Application to the Crown and the Duke of Cornwall",
         31: "Interpretation",
         32: "Saving for other limitation enactments",
         33: "Provisions as to actions already barred and pending actions",
         34: "Short title, commencement, extent and repeal",
     }},
    {"key": "enforcement-contracts-1954", "path": "ukpga/Eliz2/2-3/34", "name": "Law Reform (Enforcement of Contracts) Act",
     "year": 1954, "chapter": "1954 c. 34", "source": "pdf", "pdf": "ukpga/Eliz2/2-3/34/pdfs/ukpga_19540034_en.pdf", "basis": CAP10},
    {"key": "sale-of-goods-1893", "path": "ukpga/Vict/56-57/71", "name": "Sale of Goods Act", "year": 1893,
     "chapter": "1893 c. 71", "source": "xml", "basis": CAP11},
    {"key": "partnership-1890", "path": "ukpga/Vict/53-54/39", "name": "Partnership Act", "year": 1890,
     "chapter": "1890 c. 39", "source": "xml", "basis": CAP11},
    {"key": "bills-of-exchange-1882", "path": "ukpga/Vict/45-46/61", "name": "Bills of Exchange Act", "year": 1882,
     "chapter": "1882 c. 61", "source": "xml", "basis": CAP11,
     "also": "Section 4 of the British Acts Extension Act, Cap. 10, reads \"public holiday\" for \"bank holiday\"; "
             "see also the Cheques Act, Cap. 424."},
    {"key": "married-womens-property-1882", "path": "ukpga/Vict/45-46/75", "name": "Married Women's Property Act",
     "year": 1882, "chapter": "1882 c. 75", "source": "xml", "basis": CAP11},
    {"key": "factors-1889", "path": "ukpga/Vict/52-53/45", "name": "Factors Act", "year": 1889, "chapter": "1889 c. 45",
     "source": "xml", "basis": CAP11},
    {"key": "infants-relief-1874", "path": "ukpga/Vict/37-38/62", "name": "Infants Relief Act", "year": 1874,
     "chapter": "1874 c. 62", "source": "xml", "basis": CAP11},
    # Not yet: the Fatal Accidents Act 1846 (ukpga/Vict/9-10/93) exists only as a scan
    # in old type that Tesseract reads badly; it needs typing out by hand first.
]


def title_of(act: dict) -> str:
    return f"{act['name']} {act['year']} {MARK}"


def note_of(act: dict) -> str:
    """One line every chunk carries, so the caveat is read with the section."""
    return (f"English Act, text as enacted in {act['year']}. It applies in Zambia under {act['basis']}, subject to the "
            "Constitution and to any Zambian Act on the same matter. Later United Kingdom amendments and repeals do not "
            "apply in Zambia." + (f" {act['also']}" if act.get("also") else ""))


# ── fetch ───────────────────────────────────────────────────────────────────

def fetch(url: str, dest: Path, tries: int = 6) -> Path:
    import httpx
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    for attempt in range(tries):
        r = httpx.get(url, headers=UA, follow_redirects=True, timeout=90)
        if r.status_code == 200 and r.content:
            dest.write_bytes(r.content)
            return dest
        if r.status_code == 202:        # the site is still building the file
            time.sleep(6 + 4 * attempt)
            continue
        raise RuntimeError(f"{url}: HTTP {r.status_code}")
    raise RuntimeError(f"{url}: not ready after {tries} tries")


# ── official XML ────────────────────────────────────────────────────────────

def _strip_ns(root: ET.Element) -> ET.Element:
    for el in root.iter():
        if isinstance(el.tag, str) and "}" in el.tag:
            el.tag = el.tag.split("}", 1)[1]
    return root


def _inline(el: ET.Element) -> str:
    out = [el.text or ""]
    for ch in el:
        if ch.tag not in ("FootnoteRef", "MarginNoteRef", "CommentaryRef"):
            out.append(_inline(ch))
        out.append(ch.tail or "")
    return re.sub(r"\s+", " ", "".join(out)).strip()


_LEVEL = {"P2": 1, "P3": 2, "P4": 3, "P5": 4}


def _render(el: ET.Element, lines: list[str], prefix: str = "") -> None:
    """Flatten a provision into lines, keeping its own numbering."""
    for ch in el:
        tag = ch.tag
        if tag in ("Pnumber", "Title", "Number", "Reference", "MarginNotes", "Footnotes", "CommentaryRef"):
            continue
        if tag in ("Text", "Para") and tag == "Text":
            text = _inline(ch)
            if text:
                lines.append((prefix + text) if prefix else text)
                prefix = ""
        elif tag in _LEVEL:
            num = (ch.findtext("Pnumber") or "").strip()
            _render(ch, lines, f"({num}) " if num else "")
        elif tag == "ListItem":
            num = (ch.get("NumberOverride") or "").strip()
            _render(ch, lines, f"{num} " if num else "- ")
        elif tag == "Tabular":
            head = ch.findtext("Title")
            if head:
                lines.append(head.strip())
            for tr in ch.iter("tr"):
                cells = [_inline(c) for c in tr if c.tag in ("td", "th")]
                if any(cells):
                    lines.append(" | ".join(cells))
        elif tag == "Footnote":
            text = _inline(ch.find("FootnoteText")) if ch.find("FootnoteText") is not None else ""
            if text:
                lines.append(f"[Note: {text}]")
        else:
            _render(ch, lines, prefix)
            prefix = ""


def sections_from_xml(path: Path) -> dict:
    root = _strip_ns(ET.parse(path).getroot())
    prelim = root.find(".//PrimaryPrelims")
    head = []
    if prelim is not None:
        for tag in ("Title", "Number", "LongTitle"):
            if prelim.findtext(tag):
                head.append(re.sub(r"\s+", " ", prelim.findtext(tag)).strip())
        date = prelim.find(".//DateText")
        if date is not None and date.text:
            head.append(date.text.strip())
        enacting = prelim.find(".//EnactingText")
        if enacting is not None:
            head.append(_inline(enacting))
    out: list[dict] = [{"number": "", "title": "Long title and enacting words", "part": "", "text": "\n".join(head), "page": 1}]
    body = root.find(".//Body")

    def walk(el: ET.Element, part: str, heading: str) -> None:
        for ch in el:
            if ch.tag == "Part":
                label = " ".join(x for x in ((ch.findtext("Number") or "").strip(), (ch.findtext("Title") or "").strip()) if x)
                walk(ch, label, "")
            elif ch.tag in ("Pblock", "PsubBlock", "Chapter"):
                walk(ch, part, (ch.findtext("Title") or "").strip() or heading)
            elif ch.tag == "P1group":
                title = _inline(ch.find("Title")) if ch.find("Title") is not None else heading
                for p1 in ch.findall("P1"):
                    one(p1, part, title)
                if not ch.findall("P1"):         # an unnumbered provision
                    lines: list[str] = []
                    _render(ch, lines)
                    if lines:
                        out.append({"number": "", "title": title, "part": part, "text": "\n".join(lines), "page": 1})
            elif ch.tag == "P1":
                one(ch, part, heading)

    def one(p1: ET.Element, part: str, title: str) -> None:
        num = (p1.findtext("Pnumber") or "").strip()
        lines: list[str] = []
        _render(p1, lines)
        if lines:
            lines[0] = f"{num}. {lines[0]}" if num else lines[0]
            out.append({"number": num, "title": title, "part": part, "text": "\n".join(lines), "page": 1})

    if body is not None:
        walk(body, "", "")
    for i, sch in enumerate(root.findall(".//Schedules/Schedule"), 1):
        label = re.sub(r"\s+", " ", (sch.findtext("Number") or f"Schedule {i}")).strip()
        sub = sch.find("TitleBlock/Title")
        lines = [x for x in (label, _inline(sub) if sub is not None else "", (sch.findtext("Reference") or "").strip()) if x]
        sbody = sch.find("ScheduleBody")
        if sbody is not None:
            _render(sbody, lines)
        out.append({"number": "", "title": label.title(), "part": "Schedules", "text": "\n".join(lines), "page": 1,
                    "schedule": True})
    return {"sections": out, "provenance": "Official text as enacted, from the legislation.gov.uk XML."}


# ── scans read by Tesseract ─────────────────────────────────────────────────

def _tsv_lines(png: Path, psm: int) -> list[dict]:
    """Tesseract's own lines, in its reading order, with where each sits."""
    raw = subprocess.run(["tesseract", str(png), "stdout", "--psm", str(psm), "--dpi", "300", "-l", "eng", "tsv"],
                         capture_output=True, text=True, check=True).stdout
    lines: dict[tuple, dict] = {}
    for r in csv.DictReader(io.StringIO(raw), delimiter="\t", quoting=csv.QUOTE_NONE):
        if r.get("level") != "5" or not (r.get("text") or "").strip():
            continue
        key = (int(r["block_num"]), int(r["par_num"]), int(r["line_num"]))
        left, top = int(r["left"]), int(r["top"])
        ln = lines.setdefault(key, {"top": top, "left": left, "right": left, "words": []})
        ln["top"], ln["left"] = min(ln["top"], top), min(ln["left"], left)
        ln["right"] = max(ln["right"], left + int(r["width"]))
        ln["words"].append(r["text"])
    out = [{"top": l["top"], "left": l["left"], "right": l["right"], "text": " ".join(l["words"])} for l in lines.values()]
    return sorted(out, key=lambda l: l["top"])


def _profile(page) -> list[int]:
    """Dark pixels in each column of the page, at 60 dpi, clear of the edges."""
    import pymupdf
    pix = page.get_pixmap(dpi=60, colorspace=pymupdf.csGRAY)
    w, h, data = pix.width, pix.height, pix.samples      # one grey byte a pixel
    top, bottom = int(0.09 * h), int(0.95 * h)           # below the running head
    ink = [0] * w
    for y in range(top, bottom):
        row = data[y * pix.stride:y * pix.stride + w]
        for x in range(w):
            if row[x] < 128:
                ink[x] += 1
    edge = int(0.035 * w)                                # the scan's dark border
    return [0] * edge + ink[edge:w - edge] + [0] * edge


def _dense_width(ink: list[int]) -> int:
    ranked = sorted(ink)
    bar = 0.5 * ranked[int(0.9 * len(ranked))]
    dense = [x for x, v in enumerate(ink) if v > bar]
    return (dense[-1] - dense[0] + 1) if dense else 0


def _columns(ink: list[int], body_width: int) -> tuple[int, int, tuple[int, int] | None]:
    """Where the body column and the side notes sit, from the ink itself.

    Statutes of this period print a note beside each section on the outer
    edge of the page: the left of even pages, the right of odd ones. Read as
    one column the notes land mid-sentence. The body column is the same width
    on every page, and the notes are far sparser than the body, so the body
    is the full-width band at the denser side."""
    inked = [x for x, v in enumerate(ink) if v > 1]
    first, last = inked[0], inked[-1]
    if (last - first + 1) - body_width < 0.06 * len(ink):
        return first, last, None                         # no side notes on this page
    # A speck at the page edge must not move the column: the body is wherever
    # a band of its width holds the most ink.
    total = sum(ink[first:first + body_width])
    best, left = total, first
    for x in range(first + 1, last - body_width + 2):
        total += ink[x + body_width - 1] - ink[x - 1]
        if total > best:
            best, left = total, x
    right = left + body_width - 1
    before, after = sum(ink[first:left]), sum(ink[right + 1:last + 1])
    if before >= after:
        start = next(x for x in range(first, left) if ink[x] > 1)
        return left, right, (start, left - 1)
    end = next(x for x in range(last, right, -1) if ink[x] > 1)
    return left, right, (right + 1, end)


def ocr_pages(pdf: Path, work: Path, margins: bool) -> list[dict]:
    """Each page as body lines and side notes."""
    import pymupdf
    doc = pymupdf.open(pdf)
    profiles = [_profile(page) for page in doc] if margins else []
    widths = sorted(w for w in (_dense_width(ink) for ink in profiles) if w)
    body_width = widths[len(widths) // 2] + 2 if widths else 0
    pages = []
    for i, page in enumerate(doc, 1):
        full = page.get_pixmap(dpi=300, colorspace=pymupdf.csGRAY)
        png = work / f"{pdf.stem}-p{i}.png"
        full.save(png)
        if not margins:
            pages.append({"page": i, "body": _tsv_lines(png, 6), "notes": []})
            continue
        left, right, note = _columns(profiles[i - 1], body_width)
        left, right = left * 5, right * 5                # 60 dpi to 300
        pad = int(0.004 * full.width)
        scale = 72 / 300

        def crop(x0: int, x1: int, name: str) -> Path:
            out = work / f"{pdf.stem}-p{i}-{name}.png"
            clip = pymupdf.Rect(max(0, x0 - pad) * scale, 0, min(full.width, x1 + pad) * scale, page.rect.height)
            page.get_pixmap(dpi=300, colorspace=pymupdf.csGRAY, clip=clip).save(out)
            return out

        body = _tsv_lines(crop(left, right, "body"), 6)
        side = _tsv_lines(crop(note[0] * 5, note[1] * 5, "note"), 6) if note else []
        pages.append({"page": i, "body": body, "notes": sorted(side, key=lambda l: l["top"]),
                      "cols": (left, right, note)})
    return pages


_RUNNING = re.compile(r"^(?:C[Hu]\.?\s*\d+\.?|[\dIl]+\s*&\s*\d+\s*G[Er][Eo]\.?\s*\d+\.?|.*Limitation Act,?\s*1939\.?.*|"
                      r".*Enforcement of Contracts\)?\s*Act,?\s*1954.*|[A-Z]?\s?\d{1,2}|[A-Z]\s?\d)$", re.I)
_SEC = re.compile(r"^(\d{1,2})\s?[.,]\s?[—–-]{0,2}\s?(\(?\W?[1Il]\)|[A-Z“\"‘'])")
_PART = re.compile(r"^P[Aa][RrNn][RrTt]\s?([IVX1lT]+)\b\.?")
_HEAD = re.compile(r"\b[A-Za-z]+\)? Act, \d{4}\b")


def _is_furniture(text: str) -> bool:
    """A folio, a printer's signature mark or a speck: not the Act's words."""
    return len(text) <= 9 and not re.search(r"[a-z]{3}", text)


def sections_from_scan(pdf: Path, work: Path, act: dict) -> dict:
    margins = act["year"] > 1900
    pages = ocr_pages(pdf, work, margins)
    sections: list[dict] = [{"number": "", "title": "Long title and enacting words", "part": "", "lines": [], "page": 1}]
    part = ""
    expected = 1
    for pg in pages:
        notes = [n for n in pg["notes"] if not re.match(r"^(?:P[Aa][Rr][Tt]|[—-]\s?cont|—|A\.?D\.?\s*1)", n["text"])
                 and not _is_furniture(n["text"])]
        # A side note runs over several short lines: join those that sit together.
        groups: list[dict] = []
        for n in notes:
            if groups and n["top"] - groups[-1]["bottom"] < 75:
                groups[-1]["text"] += " " + n["text"]
                groups[-1]["bottom"] = n["top"]
            else:
                groups.append({"top": n["top"], "bottom": n["top"], "text": n["text"]})
        body = list(pg["body"])
        while body and (_RUNNING.match(body[0]["text"].strip()) or _is_furniture(body[0]["text"].strip())
                        or (pg["page"] > 1 and len(body[0]["text"]) < 64 and _HEAD.search(body[0]["text"]))):
            body.pop(0)                       # the running head
        while body and _is_furniture(body[-1]["text"].strip()):
            body.pop()                        # the folio and signature mark
        for ln in body:
            text = ln["text"].strip()
            m = _PART.match(text)
            if m and len(text) < 70:
                roman = m.group(1).replace("1", "I").replace("l", "I").replace("T", "I")
                part = f"PART {roman}"
                sections[-1]["lines"].append(text)
                continue
            m = _SEC.match(text)
            if m and margins and int(m.group(1)) in (expected, expected + 1):
                num = int(m.group(1))
                near = min(groups, key=lambda g: abs(g["top"] - ln["top"]), default=None)
                title = ""
                if near and abs(near["top"] - ln["top"]) < 170:
                    title = re.sub(r"(?<=[a-z])-\s+(?=[a-z])", "", near["text"]).strip(" .,")
                # Side notes checked by eye against the scan, where one is given.
                title = (act.get("titles") or {}).get(num, title)
                sections.append({"number": str(num), "title": title, "part": part, "lines": [text], "page": pg["page"]})
                expected = num + 1
                continue
            sections[-1]["lines"].append(text)
            sections[-1]["page_end"] = pg["page"]
    for s in sections:
        s["text"] = _unwrap(s.pop("lines"))
    # The royal arms above the chapter number read as noise, and the printer's
    # imprint after the last section is not the Act.
    m = re.search(r"\bCHAPTER \d+", sections[0]["text"])
    if m:
        sections[0]["text"] = sections[0]["text"][m.start():]
    sections[-1]["text"] = re.split(r"\s+PRINTED (?:BY|IN)\b", sections[-1]["text"])[0]
    return {"sections": [s for s in sections if s["text"].strip()],
            "provenance": "Read by OCR (Tesseract) from the printed copy on legislation.gov.uk. The scan is the "
                          "authority: check any wording you rely on against it."}


_START = re.compile(r"^(?:\d{1,2}\s?[.,]\s?[—–-]{0,2}\s?\(1\)|\((\d{1,2}|[a-z]|[ivx]+)\)\s|Provided |P[Aa][Rr][Tt] )")


def _unwrap(lines: list[str]) -> str:
    """Printed lines back into paragraphs: a new one starts at a numbered
    subsection, a lettered paragraph or "Provided that"."""
    out: list[str] = []
    last = ""
    for ln in lines:
        ln = ln.strip()
        if not ln:
            continue
        m = _START.match(ln)
        if m and m.group(1):
            mark = m.group(1)
            # Tesseract reads the italic "(b)" as "(6)": after "(a)" it is "(b)".
            if mark == "6" and last == "a":
                ln, mark = "(b)" + ln[3:], "b"
            last = mark
        ln = re.sub(r"(?<= )@(?= )", "a", ln)            # the scan's "a" read as "@"
        if out and not m:
            prev = out[-1]
            out[-1] = (prev[:-1] + ln) if re.search(r"[a-z]-$", prev) else (prev + " " + ln)
        else:
            out.append(ln)
    return "\n".join(out)


# ── chunks ──────────────────────────────────────────────────────────────────

def split_long(text: str, limit: int = 3600) -> list[str]:
    if len(text) <= limit:
        return [text]
    parts, cur = [], ""
    for para in text.split("\n"):
        while len(para) > limit:              # one very long paragraph
            cut = para.rfind(". ", 0, limit) + 1 or limit
            parts.append((cur + "\n" + para[:cut]).strip() if cur else para[:cut])
            cur, para = "", para[cut:].strip()
        if cur and len(cur) + len(para) + 1 > limit:
            parts.append(cur)
            cur = para
        else:
            cur = (cur + "\n" + para) if cur else para
    if cur:
        parts.append(cur)
    return parts


def build_chunks(act: dict, staged: dict) -> list[dict]:
    full = f"{act['name']} {act['year']}"
    note = note_of(act)
    chunks = []
    for s in staged["sections"]:
        if s.get("schedule"):
            label = s["title"]
        elif s["number"]:
            label = f"Section {s['number']}" + (f". {s['title']}" if s["title"] else "")
        else:
            label = s["title"] or "Text"
        pieces = split_long(s["text"])
        for j, piece in enumerate(pieces):
            more = f" (part {j + 1} of {len(pieces)})" if len(pieces) > 1 else ""
            content = f"{full} (England) - {label}{more}\n\n[{note}]\n\n{piece}"
            chunks.append({
                "content": content,
                "page_start": s.get("page", 1), "page_end": s.get("page_end", s.get("page", 1)),
                "metadata": {
                    "year": act["year"], "level": "schedule" if s.get("schedule") else "section",
                    "act_name": full, "act_title": title_of(act), "act_number": act["chapter"],
                    "section_number": s["number"] or None, "section_title": s["title"] or None,
                    "part_number": s.get("part") or None, "page_start": s.get("page", 1),
                    "page_end": s.get("page_end", s.get("page", 1)), "ingestion_run": RUN,
                    "jurisdiction": "England", "applied_in_zambia": act["basis"],
                    "text_provenance": staged["provenance"], "source_url": f"{BASE}/{act['path']}/enacted",
                    "licence": "Open Government Licence v3.0", "cross_references": [],
                },
            })
    for i, c in enumerate(chunks):
        c["chunk_index"] = i
    return chunks


# ── stages ──────────────────────────────────────────────────────────────────

def stage(out: Path, only: set[str]) -> None:
    out.mkdir(parents=True, exist_ok=True)
    (out / "src").mkdir(exist_ok=True)
    (out / "ocr").mkdir(exist_ok=True)
    for act in ACTS:
        if only and act["key"] not in only:
            continue
        if act["source"] == "xml":
            src = fetch(f"{BASE}/{act['path']}/enacted/data.xml", out / "src" / f"{act['key']}.xml")
            staged = sections_from_xml(src)
            try:        # a printable copy for the reader, when the site will build one
                pdf = fetch(f"{BASE}/{act['path']}/enacted/data.pdf", out / "src" / f"{act['key']}.pdf", tries=2)
            except Exception as exc:
                print(f"  no PDF for {act['key']}: {exc}")
                pdf = None
        else:
            pdf = src = fetch(f"{BASE}/{act['pdf']}", out / "src" / f"{act['key']}.pdf")
            staged = sections_from_scan(src, out / "ocr", act)
        chunks = build_chunks(act, staged)
        doc = {"key": act["key"], "title": title_of(act), "short_name": act["name"], "year": act["year"],
               "act_number": act["chapter"], "source_url": f"{BASE}/{act['path']}/enacted",
               "sha256": hashlib.sha256(src.read_bytes()).hexdigest(), "pdf": str(pdf) if pdf else None,
               "sections": sum(1 for s in staged["sections"] if s["number"]), "chunks": chunks}
        (out / f"{act['key']}.json").write_text(json.dumps(doc, ensure_ascii=False, indent=1))
        (out / f"{act['key']}.txt").write_text("\n\n=====\n\n".join(c["content"] for c in chunks))
        nums = [s["number"] for s in staged["sections"] if s["number"]]
        print(f"{act['key']}: {len(nums)} sections ({nums[0] if nums else '-'} to {nums[-1] if nums else '-'}), "
              f"{len(chunks)} chunks, longest {max(len(c['content']) for c in chunks)} chars")


def _retry(fn, tries: int = 6):
    for i in range(tries):
        try:
            return fn()
        except Exception as exc:
            if i == tries - 1:
                raise
            print(f"    retry {i + 1}: {str(exc)[:90]}", flush=True)
            time.sleep(2 + 3 * i)


def ingest(out: Path, only: set[str], execute: bool) -> None:
    sys.path.insert(0, str(REPO / "backend"))
    from app.db.supabase import get_db
    from app.services.embedder import get_embeddings
    db = get_db()
    for act in ACTS:
        if only and act["key"] not in only:
            continue
        doc = json.loads((out / f"{act['key']}.json").read_text())
        held = _retry(lambda: db.table("legal_documents").select("id,total_chunks").eq("title", doc["title"])
                      .is_("owner_id", "null").execute().data) or []
        if held:
            print(f"{act['key']}: already held ({held[0]['total_chunks']} chunks), skipped")
            continue
        chunks = doc["chunks"]
        if not execute:
            print(f"{act['key']}: would write {len(chunks)} chunks ({sum(len(c['content']) for c in chunks)} chars)")
            continue
        embeddings = get_embeddings([c["content"] for c in chunks])   # before any row is written
        did = str(uuid.uuid4())
        storage = None
        if doc.get("pdf") and Path(doc["pdf"]).exists():
            key = f"applied-english-acts/{did}/{act['key']}.pdf"
            _retry(lambda: db.storage.from_("legal-docs").upload(key, Path(doc["pdf"]).read_bytes(),
                                                                {"content-type": "application/pdf"}))
            storage = f"legal-docs/{key}"
        row = {"id": did, "title": doc["title"], "short_name": doc["short_name"], "act_number": doc["act_number"],
               "year": doc["year"], "document_type": "act", "source_url": doc["source_url"],
               "canonical_url": doc["source_url"], "pdf_hash": doc["sha256"], "pdf_storage_path": storage,
               "total_sections": doc["sections"], "total_chunks": 0, "is_global": True, "owner_id": None}
        if storage:
            import pymupdf
            row["pdf_page_count"] = len(pymupdf.open(doc["pdf"]))
            row["pdf_size_bytes"] = Path(doc["pdf"]).stat().st_size
        _retry(lambda: db.table("legal_documents").insert(row).execute())
        rows = [{"id": str(uuid.uuid4()), "document_id": did, "content": c["content"], "embedding": e,
                 "metadata": c["metadata"], "chunk_index": c["chunk_index"], "page_start": c["page_start"],
                 "page_end": c["page_end"]} for c, e in zip(chunks, embeddings)]
        for i in range(0, len(rows), 4):      # larger inserts time out on this database
            batch = rows[i:i + 4]
            _retry(lambda: db.table("legal_chunks").upsert(batch).execute())
        count = _retry(lambda: db.table("legal_chunks").select("id", count="exact").eq("document_id", did).limit(1).execute()).count
        if count != len(rows):
            raise RuntimeError(f"{act['key']}: wrote {count} of {len(rows)} chunks; document {did} left with total_chunks 0")
        _retry(lambda: db.table("legal_documents").update({"total_chunks": count}).eq("id", did).execute())
        print(f"{act['key']}: {count} chunks written as {did}" + ("" if storage else " (text only, no PDF)"), flush=True)


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("stage", choices=["stage", "ingest"])
    ap.add_argument("--out", required=True, type=Path)
    ap.add_argument("--only", default="")
    ap.add_argument("--execute", action="store_true")
    args = ap.parse_args()
    only = {k for k in args.only.split(",") if k}
    if args.stage == "stage":
        stage(args.out, only)
    else:
        ingest(args.out, only, args.execute)
    return 0


if __name__ == "__main__":
    sys.exit(main())
