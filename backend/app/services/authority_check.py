"""Check the authorities in a lawyer's own document.

The same checks Levy runs on its own answers (does the Act or case exist, is
the Act still law, is the cited section still law, was the case later
reversed, are quoted words in the section they are pinned on), run on text the
lawyer pastes or uploads. No model is called, so a check costs nothing, and
the document is read in memory and never stored.

What it does not do: say whether an authority supports the point it is cited
for. The page and the printed sheet say so.
"""
from __future__ import annotations

import io
import re
import zipfile

MAX_BYTES = 8 * 1024 * 1024
MAX_CHARS = 400_000
MAX_AUTHORITIES = 80
LIBRARY_LOOKUPS = 20
# ZambiaLII's index allows a hundred calls a day for every user together.
INDEX_LOOKUPS = 8

FILE_TYPES = (".docx", ".pdf", ".txt", ".md")


class Unreadable(ValueError):
    """The file cannot be checked; the message is written for the lawyer."""


_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _docx_part(z: zipfile.ZipFile, name: str) -> list[str]:
    """Paragraphs of one part of a Word file, in reading order.

    Read from the XML, because footnotes are where a lawyer's citations
    usually sit and python-docx does not expose them. Deleted tracked text
    (w:delText) is left out; inserted text is ordinary w:t.
    """
    from lxml import etree
    try:
        root = etree.fromstring(z.read(name))
    except (KeyError, etree.XMLSyntaxError):
        return []
    out = []
    for p in root.iter(_W + "p"):
        bits = []
        for node in p.iter(_W + "t", _W + "tab", _W + "br"):
            bits.append(node.text or "" if node.tag == _W + "t" else " ")
        line = "".join(bits).strip()
        if line:
            out.append(line)
    return out


def _docx_text(data: bytes) -> str:
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as e:
        raise Unreadable("That file is not a Word document Levy can open. Save it as .docx and try again.") from e
    with z:
        names = set(z.namelist())
        if "word/document.xml" not in names:
            raise Unreadable("That file is not a Word document Levy can open. Save it as .docx and try again.")
        if sum(i.file_size for i in z.infolist()) > 60 * 1024 * 1024:
            raise Unreadable("That document is too large to check. Paste the part with the authorities in it.")
        paras = _docx_part(z, "word/document.xml")
        for part in ("word/footnotes.xml", "word/endnotes.xml"):
            if part in names:
                paras += _docx_part(z, part)
    return "\n\n".join(paras)


def _unwrap(text: str) -> str:
    """Join lines a PDF broke mid-sentence, so "Attorney General v" and
    "Mutuna" on the next line are one case name again."""
    out: list[str] = []
    for para in re.split(r"\n\s*\n", text):
        lines = [l.strip() for l in para.split("\n") if l.strip()]
        buf = ""
        for l in lines:
            if buf and not re.search(r"[.:;?!]$", buf):
                buf += " " + l
            else:
                if buf:
                    out.append(buf)
                buf = l
        if buf:
            out.append(buf)
        out.append("")
    return "\n".join(out).strip()


def text_from_file(filename: str, data: bytes) -> str:
    name = (filename or "").lower()
    if len(data) > MAX_BYTES:
        raise Unreadable("That file is over 8 MB. Paste the part with the authorities in it.")
    if name.endswith(".docx"):
        return _docx_text(data)
    if name.endswith(".pdf"):
        from .attachments import extract_pdf_text, looks_scanned
        try:
            text, _complete, _read, pages = extract_pdf_text(data, max_chars=MAX_CHARS)
        except Exception as e:  # noqa: BLE001 — a damaged or locked PDF
            raise Unreadable("Levy could not open that PDF. If it has a password, remove it and try again.") from e
        if looks_scanned(text, pages):
            raise Unreadable("That PDF is a scan, so there is no text to check. Upload the Word file, or paste the text.")
        return _unwrap(text)
    if name.endswith((".txt", ".md")):
        return data.decode("utf-8", errors="replace")
    if name.endswith(".doc"):
        raise Unreadable("Levy cannot read the old .doc format. Save the file as .docx and try again.")
    raise Unreadable("Levy can check a Word file (.docx), a PDF or pasted text.")


def _where(text: str, cited: str) -> tuple[str, int]:
    """The sentence the authority first appears in, and how often it is cited."""
    hits = [m.start() for m in re.finditer(re.escape(cited), text)]
    if not hits:
        # The audit writes a case as "A v B (1932)"; the document may have
        # "A v. B [1932] AC 562". Find it by the parties.
        name = re.sub(r"\s*\([^)]*\)\s*$", "", cited)
        rx = r"\s+".join(re.escape(w) for w in name.split()).replace(r"\s+v\s+", r"\s+(?:v|vs)\.?\s+")
        hits = [m.start() for m in re.finditer(rx, text)] if len(name) > 5 else []
    if not hits:
        return "", 0
    at = hits[0]
    start = max(text.rfind("\n", 0, at) + 1, at - 170)
    m = re.search(r"(?<=[.;?!])\s+(?=[A-Z(“\"])", text[start:at])
    while m:                       # move to the start of the sentence it sits in
        start += m.end()
        m = re.search(r"(?<=[.;?!])\s+(?=[A-Z(“\"])", text[start:at])
    end_line = text.find("\n", at)
    end = min(len(text) if end_line < 0 else end_line, at + len(cited) + 220)
    # stop at the end of the sentence the authority sits in
    stop = re.search(r"[.;?!](?=\s+[A-Z(“\"])", text[at + len(cited):end])
    if stop:
        end = at + len(cited) + stop.end()
    snippet = re.sub(r"\s+", " ", text[start:end]).strip()
    if start > 0 and text[start - 1] not in "\n" and not re.search(r"[.;?!]\s*$", text[:start]):
        snippet = "… " + snippet
    if not stop and end < len(text) and text[end:end + 1] != "\n":
        snippet += " …"
    return snippet, len(hits)


def check(text: str) -> dict:
    """Verdicts for every authority in `text`, in the order they are cited."""
    from .citation_audit import audit_answer, extract_citations

    text = (text or "").replace("\r\n", "\n").replace(" ", " ")
    truncated = len(text) > MAX_CHARS
    if truncated:
        text = text[:MAX_CHARS]
    total = len(extract_citations(text, limit=None))
    verdicts = audit_answer(text, limit=MAX_AUTHORITIES, library_lookups=LIBRARY_LOOKUPS, index_lookups=INDEX_LOOKUPS)
    for v in verdicts:
        v["context"], v["mentions"] = _where(text, v.get("text") or "")
    return {
        "citations": verdicts,
        "found": total,
        "checked": len(verdicts),
        "chars": len(text),
        "truncated": truncated,
    }
