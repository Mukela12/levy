"""Levy's suggestions on a lawyer's own draft, as tracked changes in Word.

Review mode used to answer with a critique and, if asked, a clean redraft.
A lawyer cannot accept half of a redraft. Lawyers also beat every AI tool at
redlining in the one independent test (79.7% against Harvey's 65.0%), and
Harvey flagged changes that were not there, so each suggestion has to be
something the lawyer can see, judge and accept or reject on its own. Word's
tracked changes and comments do exactly that, on a phone or a computer.

The model sends a list of edits. Each names text QUOTED from the draft and
says what to do with it:
  * replace it:  {"find": "...", "replace": "...", "note": "..."}
  * delete it:   {"find": "...", "replace": "", "note": "..."}
  * comment:     {"find": "...", "note": "..."}
  * add a new paragraph after the one holding a quote:
                 {"after": "...", "insert": "...", "note": "..."}
The note becomes a Word comment on the change, where the authority goes.

Nothing is guessed. A quote must match one place in the draft (curly and
straight quotes, spacing and non-breaking spaces are treated alike); a quote
found nowhere, found twice, running across paragraphs or overlapping an
earlier change is reported back unapplied, so the model can quote again and
the lawyer is never told a change was made that was not.

The document is edited as OOXML with lxml, so the lawyer's own file keeps
its styles, numbering, headers and existing comments. A draft that came as a
PDF or pasted text is first written into a plain Word file.
"""
from __future__ import annotations

import copy
import re
import html
import io
import zipfile
from dataclasses import dataclass, field
from datetime import datetime, timezone

from lxml import etree

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships"
CT_NS = "http://schemas.openxmlformats.org/package/2006/content-types"
XML_NS = "http://www.w3.org/XML/1998/namespace"
COMMENTS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments"
COMMENTS_CT = "application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"

AUTHOR = "Levy"
INITIALS = "LV"
MAX_EDITS = 60


def w(tag: str) -> str:
    return f"{{{W_NS}}}{tag}"


# ─── quotes: compare the way a reader would ─────────────────────────────────

_FOLD = {
    "‘": "'", "’": "'", "‚": "'", "‛": "'", "′": "'",
    "“": '"', "”": '"', "„": '"', "‟": '"', "″": '"',
    "–": "-", "—": "-", "‑": "-", "‐": "-",
    " ": " ", " ": " ", " ": " ", "\t": " ", "\n": " ",
    "…": "...",
}


def _fold(text: str) -> tuple[str, list[int]]:
    """Text folded for matching, and for each folded char its index in `text`.

    Whitespace runs become one space; typographic quotes, dashes and the
    ellipsis become their plain forms. Case is kept: "the Tenant" and "the
    tenant" can be different defined terms.
    """
    out: list[str] = []
    idx: list[int] = []
    for i, ch in enumerate(text):
        rep = _FOLD.get(ch, ch)
        for r in rep:
            if r == " " and out and out[-1] == " ":
                continue
            out.append(r)
            idx.append(i)
    return "".join(out), idx


def _fold_needle(text: str) -> str:
    return _fold((text or "").strip())[0].strip()


# ─── the paragraph as a string over its runs ─────────────────────────────────

@dataclass
class _Piece:
    run: etree._Element          # a run holding exactly one content element
    text: str                    # what it reads as ("" for a drawing, a field mark)
    levy: bool = False           # inside a change Levy already made


@dataclass
class _Para:
    p: etree._Element
    pieces: list[_Piece] = field(default_factory=list)

    @property
    def text(self) -> str:
        return "".join(pc.text for pc in self.pieces)


def _inside(el: etree._Element, stop: etree._Element, tag: str) -> etree._Element | None:
    node = el.getparent()
    while node is not None and node is not stop:
        if node.tag == tag:
            return node
        node = node.getparent()
    return None


def _explode_run(run: etree._Element) -> list[etree._Element]:
    """Split a run into runs that each hold one content element.

    Runs are cut at a quote's edges; a run with one element is cut by
    dividing its text, which is simple and keeps the formatting.
    """
    rpr = run.find(w("rPr"))
    content = [c for c in run if c.tag != w("rPr")]
    if len(content) <= 1:
        return [run]
    parent = run.getparent()
    pos = parent.index(run)
    out = []
    for c in content:
        nr = etree.Element(w("r"), nsmap=run.nsmap)
        for k, v in run.attrib.items():
            nr.set(k, v)
        if rpr is not None:
            nr.append(copy.deepcopy(rpr))
        nr.append(c)               # moves c out of the old run
        out.append(nr)
    parent.remove(run)
    for i, nr in enumerate(out):
        parent.insert(pos + i, nr)
    return out


def _piece_text(run: etree._Element) -> str:
    for c in run:
        if c.tag == w("t"):
            return c.text or ""
        if c.tag == w("tab"):
            return "\t"
        if c.tag in (w("br"), w("cr")):
            return "\n"
        if c.tag == w("noBreakHyphen"):
            return "-"
        if c.tag == w("sym"):
            return " "
    return ""


def _read_para(p: etree._Element) -> _Para:
    para = _Para(p)
    for run in list(p.iter(w("r"))):
        if _own_para(run) is not p:              # a text box's own paragraph
            continue
        if _inside(run, p, w("del")) is not None:
            continue
        if run.getparent() is None:
            continue
        for r in _explode_run(run):
            ins = _inside(r, p, w("ins"))
            levy = ins is not None and ins.get(w("author")) == AUTHOR
            # Text Levy inserted is not part of the lawyer's draft: it is never
            # matched, but marks the place so an overlapping edit is refused.
            para.pieces.append(_Piece(r, "" if levy else _piece_text(r), levy))
    return para


def _split_piece(para: _Para, k: int, offset: int) -> None:
    """Cut piece k at `offset` characters, so a boundary falls between pieces."""
    pc = para.pieces[k]
    t = pc.run.find(w("t"))
    if t is None or offset <= 0 or offset >= len(pc.text):
        return
    left, right = pc.text[:offset], pc.text[offset:]
    nr = copy.deepcopy(pc.run)
    _set_text(t, left)
    _set_text(nr.find(w("t")), right)
    pc.run.addnext(nr)
    pc.text = left
    para.pieces.insert(k + 1, _Piece(nr, right, pc.levy))


def _set_text(t: etree._Element, text: str) -> None:
    t.text = text
    if text != text.strip() or "  " in text:
        t.set(f"{{{XML_NS}}}space", "preserve")


def _bounds(para: _Para, start: int, end: int) -> tuple[int, int]:
    """Piece indexes [i, j) covering characters [start, end) exactly."""
    pos = 0
    k = 0
    while k < len(para.pieces):
        n = len(para.pieces[k].text)
        if pos < start < pos + n:
            _split_piece(para, k, start - pos)
            n = len(para.pieces[k].text)
        if pos < end < pos + n:
            _split_piece(para, k, end - pos)
            n = len(para.pieces[k].text)
        pos += n
        k += 1
    pos = 0
    i = j = None
    for k, pc in enumerate(para.pieces):
        if i is None and pos == start and (pc.text or start == end):
            i = k
        pos += len(pc.text)
        if pos == end and j is None and i is not None:
            j = k + 1
    if i is None:          # a quote that starts at the very end (pure insertion point)
        i = len(para.pieces)
    if j is None:
        j = i
    return i, j


# ─── the document ────────────────────────────────────────────────────────────

class _Doc:
    def __init__(self, data: bytes):
        self.zin = zipfile.ZipFile(io.BytesIO(data))
        self.files = {n: self.zin.read(n) for n in self.zin.namelist()}
        self.root = etree.fromstring(self.files["word/document.xml"])
        self.body = self.root.find(w("body"))
        self.next_id = 1 + max(
            [int(v) for el in self.root.iter() for k, v in el.attrib.items()
             if k == w("id") and v.lstrip("-").isdigit()] + [0])
        self.comments_root, self.comments_name = self._load_comments()
        if self.comments_root is not None:
            ids = [int(c.get(w("id"))) for c in self.comments_root.findall(w("comment"))
                   if (c.get(w("id")) or "").isdigit()]
            self.next_id = max([self.next_id] + [i + 1 for i in ids])
        self.date = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    def _load_comments(self):
        rels = etree.fromstring(self.files["word/_rels/document.xml.rels"])
        for rel in rels:
            if rel.get("Type") == COMMENTS_REL:
                target = rel.get("Target").lstrip("/")
                name = target if target.startswith("word/") else f"word/{target}"
                if name in self.files:
                    return etree.fromstring(self.files[name]), name
        return None, None

    def new_id(self) -> str:
        i = self.next_id
        self.next_id += 1
        return str(i)

    def paragraphs(self) -> list[etree._Element]:
        return [p for p in self.body.iter(w("p"))]

    def add_comment(self, text: str) -> str:
        if self.comments_root is None:
            self.comments_root = etree.Element(w("comments"), nsmap={"w": W_NS})
            self.comments_name = "word/comments.xml"
        cid = self.new_id()
        c = etree.SubElement(self.comments_root, w("comment"))
        c.set(w("id"), cid)
        c.set(w("author"), AUTHOR)
        c.set(w("initials"), INITIALS)
        c.set(w("date"), self.date)
        for line in [ln for ln in (text or "").split("\n") if ln.strip()] or [""]:
            p = etree.SubElement(c, w("p"))
            r = etree.SubElement(p, w("r"))
            t = etree.SubElement(r, w("t"))
            _set_text(t, line.strip())
        return cid

    def save(self) -> bytes:
        self.files["word/document.xml"] = etree.tostring(
            self.root, xml_declaration=True, encoding="UTF-8", standalone=True)
        if self.comments_root is not None:
            self.files[self.comments_name] = etree.tostring(
                self.comments_root, xml_declaration=True, encoding="UTF-8", standalone=True)
            self._register_comments()
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
            names = list(self.files)
            if "[Content_Types].xml" in names:          # Word likes it first
                names.remove("[Content_Types].xml")
                names.insert(0, "[Content_Types].xml")
            for n in names:
                z.writestr(n, self.files[n])
        return out.getvalue()

    def _register_comments(self) -> None:
        rels_name = "word/_rels/document.xml.rels"
        rels = etree.fromstring(self.files[rels_name])
        target = self.comments_name.removeprefix("word/")
        if not any(r.get("Type") == COMMENTS_REL for r in rels):
            ids = {r.get("Id") for r in rels}
            n = 1
            while f"rId{n}" in ids:
                n += 1
            rel = etree.SubElement(rels, f"{{{PKG_REL_NS}}}Relationship")
            rel.set("Id", f"rId{n}")
            rel.set("Type", COMMENTS_REL)
            rel.set("Target", target)
            self.files[rels_name] = etree.tostring(rels, xml_declaration=True, encoding="UTF-8", standalone=True)
        ct = etree.fromstring(self.files["[Content_Types].xml"])
        part = "/" + self.comments_name
        if not any(o.get("PartName") == part for o in ct.findall(f"{{{CT_NS}}}Override")):
            o = etree.SubElement(ct, f"{{{CT_NS}}}Override")
            o.set("PartName", part)
            o.set("ContentType", COMMENTS_CT)
            self.files["[Content_Types].xml"] = etree.tostring(ct, xml_declaration=True, encoding="UTF-8", standalone=True)


# ─── making the changes ──────────────────────────────────────────────────────

def _find(doc: _Doc, quote: str) -> tuple[str, object]:
    """('ok', (para, start, end)) or (error code, detail)."""
    needle = _fold_needle(quote)
    if len(needle) < 3:
        return "too_short", None
    hits = []
    for p in doc.paragraphs():
        para = _read_para(p)
        folded, idx = _fold(para.text)
        start = folded.find(needle)
        while start != -1:
            end_f = start + len(needle) - 1
            hits.append((para, idx[start], idx[end_f] + 1))
            start = folded.find(needle, start + 1)
    if len(hits) == 1:
        return "ok", hits[0]
    if len(hits) > 1:
        return "ambiguous", len(hits)
    # Not in any one paragraph: is it across two? Tell the model which.
    whole = _fold(" ".join(_read_para(p).text for p in doc.paragraphs()))[0]
    if needle in whole:
        return "spans_paragraphs", None
    return "not_found", None


def _rpr_of(pieces: list[_Piece]) -> etree._Element | None:
    for pc in pieces:
        rpr = pc.run.find(w("rPr"))
        if rpr is not None:
            return copy.deepcopy(rpr)
    return None


def _new_run(text: str, rpr: etree._Element | None) -> etree._Element:
    r = etree.Element(w("r"))
    if rpr is not None:
        r.append(copy.deepcopy(rpr))
    t = etree.SubElement(r, w("t"))
    _set_text(t, text)
    return r


def _ins_wrap(doc: _Doc, runs: list[etree._Element]) -> etree._Element:
    ins = etree.Element(w("ins"))
    ins.set(w("id"), doc.new_id())
    ins.set(w("author"), AUTHOR)
    ins.set(w("date"), doc.date)
    for r in runs:
        ins.append(r)
    return ins


def _delete(doc: _Doc, run: etree._Element) -> etree._Element:
    """Wrap one run in w:del, its text turned into deleted text."""
    for t in run.findall(w("t")):
        t.tag = w("delText")
    for t in run.findall(w("instrText")):
        t.tag = w("delInstrText")
    d = etree.Element(w("del"))
    d.set(w("id"), doc.new_id())
    d.set(w("author"), AUTHOR)
    d.set(w("date"), doc.date)
    run.addprevious(d)
    d.append(run)
    return d


def _comment_around(doc: _Doc, first: etree._Element, last: etree._Element, note: str) -> None:
    cid = doc.add_comment(note)
    s = etree.Element(w("commentRangeStart"))
    s.set(w("id"), cid)
    e = etree.Element(w("commentRangeEnd"))
    e.set(w("id"), cid)
    first.addprevious(s)
    last.addnext(e)
    ref = etree.Element(w("r"))
    rpr = etree.SubElement(ref, w("rPr"))
    style = etree.SubElement(rpr, w("rStyle"))
    style.set(w("val"), "CommentReference")
    cr = etree.SubElement(ref, w("commentReference"))
    cr.set(w("id"), cid)
    e.addnext(ref)


def _replace(doc: _Doc, para: _Para, start: int, end: int, new: str | None, note: str) -> str | None:
    i, j = _bounds(para, start, end)
    span = para.pieces[i:j]
    if any(pc.levy for pc in span):
        return "overlaps"
    # A change already made touching this span from the inside also counts.
    if new is None:                              # a comment only
        if not span:
            return "not_found"
        _comment_around(doc, span[0].run, span[-1].run, note)
        return None
    rpr = _rpr_of(span)
    if rpr is None:
        rpr = _rpr_of(para.pieces[max(0, i - 1):i])
    dels = [_delete(doc, pc.run) for pc in span]
    if new:
        ins = _ins_wrap(doc, [_new_run(new, rpr)])
        if dels:
            dels[-1].addnext(ins)
        elif i < len(para.pieces):
            para.pieces[i].run.addprevious(ins)
        else:
            para.p.append(ins)
        last = ins
    else:
        last = dels[-1]
    first = dels[0] if dels else last
    if note:
        _comment_around(doc, first, last, note)
    return None


def _insert_after(doc: _Doc, para: _Para, text: str, note: str) -> None:
    anchor = para.p
    ppr = anchor.find(w("pPr"))
    rpr = _rpr_of([pc for pc in para.pieces if pc.text.strip()])
    for line in [ln.strip() for ln in text.split("\n") if ln.strip()]:
        np = etree.Element(w("p"))
        if ppr is not None:
            npr = copy.deepcopy(ppr)
            for sect in npr.findall(w("sectPr")):
                npr.remove(sect)
            np.append(npr)
        else:
            npr = etree.SubElement(np, w("pPr"))
        # The paragraph mark is inserted too, so rejecting the change removes
        # the whole paragraph, not just its words.
        mark = npr.find(w("rPr"))
        if mark is None:
            mark = etree.SubElement(npr, w("rPr"))
        mi = etree.SubElement(mark, w("ins"))
        mi.set(w("id"), doc.new_id())
        mi.set(w("author"), AUTHOR)
        mi.set(w("date"), doc.date)
        ins = _ins_wrap(doc, [_new_run(line, rpr)])
        np.append(ins)
        anchor.addnext(np)
        if note:
            _comment_around(doc, ins, ins, note)
            note = ""                            # one comment per insertion
        anchor = np


def _clean(edit: dict) -> dict:
    return {k: (v if isinstance(v, str) else ("" if v is None else str(v)))
            for k, v in (edit or {}).items() if k in ("find", "replace", "after", "insert", "note")}


_REASONS = {
    "too_short": "quote at least a few words from the draft",
    "not_found": "this text is not in the draft; quote it exactly as written",
    "ambiguous": "this text appears {n} times; quote more words so it matches one place",
    "spans_paragraphs": "the quote runs across two paragraphs; quote within one paragraph",
    "overlaps": "it overlaps an earlier change; combine the two into one edit",
    "nothing_to_do": "give replace, insert or a note",
}


_TOKEN = re.compile(r"\s+|[\w'\u2019\-]+|[^\w\s]")


def _cut_ok(t: list[str], k: int) -> bool:
    """Is position k (between tokens) a place a change may start or end?
    At either end, next to a space, or before trailing / after leading
    punctuation, never inside "(12)" or between a word and its bracket."""
    if k <= 0 or k >= len(t):
        return True
    if t[k - 1].isspace() or t[k].isspace():
        return True
    punct = lambda x: not x.isspace() and not re.match(r"[\w'\u2019\-]", x)  # noqa: E731
    return all(punct(x) for x in t[k:]) or all(punct(x) for x in t[:k])


def _narrow(text: str, start: int, end: int, new: str) -> tuple[int, int, str]:
    """Mark only the words that change.

    The first live review replaced whole sentences to change three words
    ("...the laws of England and Wales." to "...the laws of the Republic of
    Zambia."), and Word showed the whole sentence struck out and typed again.
    Whole words the old and new text share at either end are left alone.
    """
    old_t = _TOKEN.findall(text[start:end])
    new_t = _TOKEN.findall(new or "")
    a = 0
    while a < len(old_t) and a < len(new_t) and old_t[a] == new_t[a]:
        a += 1
    while a and not (_cut_ok(old_t, a) and _cut_ok(new_t, a)):
        a -= 1
    b = 0
    while (b < len(old_t) - a and b < len(new_t) - a
           and old_t[len(old_t) - 1 - b] == new_t[len(new_t) - 1 - b]):
        b += 1
    while b and not (_cut_ok(old_t, len(old_t) - b) and _cut_ok(new_t, len(new_t) - b)):
        b -= 1
    if a == 0 and b == 0:
        return start, end, new
    lead = sum(len(t) for t in old_t[:a])
    trail = sum(len(t) for t in old_t[len(old_t) - b:]) if b else 0
    return start + lead, end - trail, "".join(new_t[a:len(new_t) - b])


def apply_edits(docx: bytes, edits: list[dict]) -> tuple[bytes, list[dict]]:
    """Apply `edits` as tracked changes. Returns (new .docx, one result per edit)."""
    doc = _Doc(docx)
    results = []
    for n, raw in enumerate((edits or [])[:MAX_EDITS], start=1):
        e = _clean(raw)
        note = (e.get("note") or "").strip()
        kind = ("insert" if e.get("after") and "insert" in e and e["insert"].strip()
                else "replace" if "replace" in e and e.get("find")
                else "comment" if e.get("find") and note else None)
        res = {"n": n, "kind": kind or "unknown", "applied": False}
        if kind is None:
            res["reason"] = _REASONS["nothing_to_do"]
            results.append(res)
            continue
        quote = e["after"] if kind == "insert" else e["find"]
        status, hit = _find(doc, quote)
        if status != "ok":
            res["reason"] = _REASONS[status].format(n=hit)
            res["quote"] = quote[:120]
            results.append(res)
            continue
        para, start, end = hit
        if kind == "replace":
            start, end, e["replace"] = _narrow(para.text, start, end, e.get("replace", ""))
        if kind == "insert":
            _insert_after(doc, para, e["insert"], note)
            err = None
        else:
            new = None if kind == "comment" else e.get("replace", "")
            if kind == "replace" and new == para.text[start:end]:
                err = "nothing_to_do"
            else:
                err = _replace(doc, para, start, end, new, note)
        if err:
            res["reason"] = _REASONS[err]
            res["quote"] = quote[:120]
        else:
            res["applied"] = True
        results.append(res)
    for raw in (edits or [])[MAX_EDITS:]:
        results.append({"n": len(results) + 1, "applied": False,
                        "reason": f"only {MAX_EDITS} changes are made in one file"})
    return doc.save(), results


# ─── reading a draft, and making one from text ───────────────────────────────

def docx_text(docx: bytes) -> str:
    """The draft as plain text, one paragraph a line, tables cell by cell."""
    doc = _Doc(docx)
    lines = []
    for p in doc.paragraphs():
        # As it reads with every change accepted: Levy's insertions in, all
        # deletions out.
        lines.append("".join(_run_text(r) for r in p.iter(w("r"))
                             if _inside(r, p, w("del")) is None and _own_para(r) is p))
    return "\n".join(lines).strip()


def _run_text(run: etree._Element) -> str:
    out = []
    for c in run:
        if c.tag == w("rPr"):
            continue
        holder = etree.Element(w("r"))
        holder.append(copy.deepcopy(c))
        out.append(_piece_text(holder))
    return "".join(out)


def _own_para(run: etree._Element) -> etree._Element | None:
    node = run.getparent()
    while node is not None and node.tag != w("p"):
        node = node.getparent()
    return node


def docx_from_text(text: str, title: str = "") -> bytes:
    """A plain Word file holding `text`, a paragraph a line, in Times New Roman 12."""
    from docx import Document
    from docx.shared import Pt

    d = Document()
    st = d.styles["Normal"]
    st.font.name = "Times New Roman"
    st.font.size = Pt(12)
    for line in (text or "").replace("\r\n", "\n").split("\n"):
        d.add_paragraph(line.rstrip())
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


# ─── a readable view of the result, for the PDF and the chat card ────────────

def docx_preview_pdf(filename: str, text: str) -> bytes:
    """A plain PDF of a Word draft's text, for the document viewer and the
    page count. The Word file itself is kept for the markup."""
    from weasyprint import CSS, HTML
    from . import doc_design

    title = (filename or "Document").rsplit(".", 1)[0]
    paras = "".join(f"<p>{html.escape(ln)}</p>" for ln in (text or "").split("\n") if ln.strip())
    page = (f'<!doctype html><html><head><meta charset="utf-8"><title>{html.escape(title)}</title></head>'
            f"<body>{paras or '<p></p>'}</body></html>")
    return HTML(string=page).write_pdf(stylesheets=[CSS(string=doc_design.MEMO_CSS)]) or b""


def redline_html(docx: bytes) -> str:
    """The edited draft as HTML: deletions struck, insertions underlined, and
    Levy's comments as numbered notes at the end."""
    doc = _Doc(docx)
    notes: dict[str, str] = {}
    if doc.comments_root is not None:
        for c in doc.comments_root.findall(w("comment")):
            if c.get(w("author")) == AUTHOR:
                notes[c.get(w("id"))] = "\n".join(
                    "".join(t.text or "" for t in p.iter(w("t"))) for p in c.findall(w("p")))
    order: list[str] = []
    out = []
    for p in doc.paragraphs():
        bits = []
        mark = p.find(f"{w('pPr')}/{w('rPr')}/{w('ins')}")
        new_para = mark is not None and mark.get(w("author")) == AUTHOR
        for el in p.iter(w("r"), w("commentReference")):
            if el.tag == w("commentReference"):
                cid = el.get(w("id"))
                if cid in notes:
                    if cid not in order:
                        order.append(cid)
                    bits.append(f'<sup class="note-ref">[{order.index(cid) + 1}]</sup>')
                continue
            txt = "".join((c.text or "") if c.tag in (w("t"), w("delText")) else
                          "\t" if c.tag == w("tab") else "\n" if c.tag == w("br") else ""
                          for c in el)
            if not txt:
                continue
            esc = html.escape(txt).replace("\n", "<br>")
            d = _inside(el, p, w("del"))
            i = _inside(el, p, w("ins"))
            if d is not None and d.get(w("author")) == AUTHOR:
                bits.append(f"<del>{esc}</del>")
            elif d is not None:
                continue                         # someone else's deletion: not in the text
            elif i is not None and i.get(w("author")) == AUTHOR:
                bits.append(f"<ins>{esc}</ins>")
            else:
                bits.append(esc)
        line = "".join(bits).strip()
        if new_para:
            out.append(f'<p class="new">{line}</p>')
        elif line:
            out.append(f"<p>{line}</p>")
    body = "\n".join(out)
    if order:
        body += '\n<section class="notes"><h2>Levy’s notes</h2><ol>' + "".join(
            f"<li>{html.escape(notes[cid]).replace(chr(10), '<br>')}</li>" for cid in order) + "</ol></section>"
    return body


REDLINE_CSS = """
del { text-decoration: line-through; text-decoration-thickness: 1px; }
ins { text-decoration: underline; text-decoration-thickness: 1px; }
p.new { border-left: 1.5pt solid #000; padding-left: 6pt; }
p.new ins { text-decoration: underline; }
sup.note-ref { font-size: 8pt; }
body p { text-align: left; }
del + ins { margin-left: 0.2em; }
section.notes { margin-top: 18pt; border-top: 0.75pt solid #000; padding-top: 6pt; }
section.notes h2 { font-size: 12pt; margin: 0 0 6pt; }
section.notes li { margin-bottom: 4pt; }
"""


def render_redline_pdf(title: str, docx: bytes) -> bytes:
    from weasyprint import CSS, HTML
    from . import doc_design

    body = redline_html(docx)
    page = (f'<!doctype html><html><head><meta charset="utf-8"><title>{html.escape(title)}</title></head>'
            f"<body><h1>{html.escape(title)}</h1>{body}</body></html>")
    pdf = HTML(string=page).write_pdf(stylesheets=[CSS(string=doc_design.MEMO_CSS), CSS(string=REDLINE_CSS)])
    return pdf or b""


# ─── the tool: find the draft, mark it up, store both files ─────────────────

def _source_docx(*, document_id: str | None, artifact_id: str | None, text: str | None,
                 owner_id: str | None) -> tuple[bytes, str, str]:
    """(docx bytes, title, where it came from) for the draft to mark up."""
    from ..db.supabase import get_db
    from . import pdf_tools

    db = get_db()
    if document_id:
        if pdf_tools._someone_elses_upload(document_id, owner_id):
            raise ValueError("that document belongs to another account")
        rows = (db.table("legal_documents").select("id,title").eq("id", document_id)
                .limit(1).execute().data or [])
        if not rows:
            raise ValueError("no document with that document_id")
        title = rows[0].get("title") or "Draft"
        store = db.storage.from_("legal-docs")
        try:                                       # the lawyer's own Word file
            blob = store.download(f"{document_id}.docx")
            if isinstance(blob, (bytes, bytearray)) and blob[:2] == b"PK":
                return bytes(blob), title, "word"
        except Exception:  # noqa: BLE001 — a PDF upload has no .docx beside it
            pass
        try:
            blob = store.download(f"{document_id}.txt")
            body = bytes(blob).decode("utf-8", "replace") if isinstance(blob, (bytes, bytearray)) else ""
        except Exception:  # noqa: BLE001
            body = ""
        if not body.strip():
            raise ValueError("that document has no text Levy can mark up (a scan or a photo); "
                             "ask the user for the Word file or the text")
        return docx_from_text(body), title, "pdf"
    if artifact_id:
        rows = (db.table("artifacts").select("id,title,meta,owner_id").eq("id", artifact_id)
                .limit(1).execute().data or [])
        if not rows:
            raise ValueError("no document with that artifact_id")
        row = rows[0]
        if row.get("owner_id") and owner_id and row["owner_id"] != owner_id:
            raise ValueError("that document belongs to another account")
        meta = row.get("meta") or {}
        if meta.get("tool") == "redline_document":
            raise ValueError("that is already a marked-up copy; mark up the original draft")
        if not meta.get("source_markdown"):
            raise ValueError("that document has no text Levy can mark up")
        from .docx_tools import render_docx_bytes
        data = render_docx_bytes(
            title=row.get("title") or "Document", body_md=meta["source_markdown"],
            legal=(meta.get("layout") == "legal"), layout=meta.get("format"),
            owner_id=row.get("owner_id"), title_hint=str(meta.get("doc_title") or ""))
        return data, row.get("title") or "Draft", "levy"
    if text and text.strip():
        return docx_from_text(text), "Draft", "text"
    raise ValueError("give the draft: document_id of the attached file, artifact_id of a Levy draft, or text")


def changes_markdown(edits: list[dict], results: list[dict]) -> str:
    """The changes as a numbered list, for the card's View text and Copy."""
    lines = []
    for e, r in zip(edits, results):
        if not r.get("applied"):
            continue
        e = _clean(e)
        if r["kind"] == "insert":
            head = f"Add after “{e['after']}”: “{e['insert']}”"
        elif r["kind"] == "comment":
            head = f"On “{e['find']}”"
        elif e.get("replace"):
            head = f"Replace “{e['find']}” with “{e['replace']}”"
        else:
            head = f"Delete “{e['find']}”"
        note = (e.get("note") or "").strip()
        lines.append(f"{len(lines) + 1}. {head}." + (f" {note}" if note else ""))
    return "\n".join(lines)


def make_redline(*, edits: list[dict], document_id: str | None = None, artifact_id: str | None = None,
                 text: str | None = None, title: str | None = None,
                 owner_id: str | None = None, session_id: str | None = None) -> dict:
    """The tool's work, run in a thread. Returns the tool envelope."""
    from ..db.supabase import get_db
    from . import pdf_tools
    from .docx_tools import _upload_artifact_docx

    if not isinstance(edits, list) or not edits:
        return {"result": {"error": "give at least one edit"}}
    try:
        src, src_title, origin = _source_docx(document_id=document_id, artifact_id=artifact_id,
                                              text=text, owner_id=owner_id)
    except ValueError as e:
        return {"result": {"error": str(e)}}
    out, results = apply_edits(src, edits)
    applied = [r for r in results if r["applied"]]
    missed = [r for r in results if not r["applied"]]
    if not applied:
        return {"result": {"error": "none of the changes could be placed; quote the draft exactly",
                           "not_applied": missed}}

    name = (title or "").strip() or f"{src_title} (Levy\u2019s changes)"
    try:
        pdf = render_redline_pdf(name, out)
    except Exception:  # noqa: BLE001 — the Word file is the deliverable; the PDF is a preview
        pdf = b""
    try:
        from pypdf import PdfReader
        pages = len(PdfReader(io.BytesIO(pdf)).pages) if pdf else None
    except Exception:  # noqa: BLE001
        pages = None
    meta = {
        "tool": "redline_document",
        "layout": "memo",
        "source_markdown": changes_markdown(edits, results),
        "blanks": [],
        "changes": len(applied),
        "from": origin,
        **({"document_id": document_id} if document_id else {}),
        **({"artifact_id": artifact_id} if artifact_id else {}),
        **({} if pdf else {"pdf_failed": True}),
    }
    row = pdf_tools._insert_artifact_row(
        kind="pdf", title=name, storage_path="artifacts/pending", source="generated",
        size_bytes=len(pdf), page_count=pages, meta=meta, owner_id=owner_id, session_id=session_id)
    db = get_db()
    docx_path = _upload_artifact_docx(row["id"], out)
    update = {"meta": {**meta, "docx_path": docx_path}}
    if pdf:
        update["storage_path"] = pdf_tools._upload_artifact_pdf(row["id"], pdf)
    db.table("artifacts").update(update).eq("id", row["id"]).execute()
    row.update(update)
    return {
        "result": {
            "artifact_id": row["id"],
            "title": name,
            "kind": "pdf",
            "changes_made": len(applied),
            "not_applied": missed,
            "word_file": ("the lawyer's own Word file, with every change tracked and each note as a "
                          "comment" if origin == "word" else
                          "a Word file of the draft's text with every change tracked and each note as "
                          "a comment (the original was not a Word file, so its layout is not kept)"),
            "next_step": ("Tell the user the Word download holds the tracked changes to accept or "
                          "reject one by one; the PDF shows them struck through and underlined."
                          + (" Some changes were not placed: quote those again exactly, or tell the user."
                             if missed else "")),
        },
        "artifact": row,
        "db_sources": [],
        "web_sources": [],
    }
