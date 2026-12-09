"""Post-answer citation verification.

The retrieval pipeline guarantees that SOURCES shown under an answer came from
the corpus, but nothing checked the authorities NAMED IN THE PROSE. That prose
is exactly where a language model hallucinates: a confident "Zulu v The People
(1990-2) ZR 65" that was never retrieved. Courts in the region are sanctioning
lawyers for filing invented citations, so Levy's promise has to be checkable
per citation, not per answer.

After the final answer is written, this module extracts every legal citation
from the text and verifies each against the document library:

    verified   -> the cited authority IS in Levy's library; we attach the
                  document id so the client opens it in one click.
    not_found  -> we do not hold it. Shown honestly as unverified, with the
                  wording pointed at what the reader should do (verify before
                  relying), never dressed up as an error.

Design constraints:
  * Precision over recall. A false "verified" defeats the whole feature, so
    matching is conservative: exact-ish citation numbers, or both party names
    for cases, or the full statute name. Unmatched mentions that were not
    confidently parsed as citations are simply not audited.
  * One corpus title index per process, refreshed every 10 minutes, so the
    audit adds no per-citation database round trips.
"""

from __future__ import annotations

import re
import time
import unicodedata

_INDEX: list[dict] | None = None
_INDEX_AT = 0.0
_INDEX_TTL = 600.0


def _with_act(r: dict, title: str) -> str:
    """ "The Immigration and Deportation 2010" -> "... Deportation Act 2010".

    The parser cut "Act" off some library titles; without it a citation of
    the 2010 Act only matched the 1965 one.
    """
    if r.get("document_type") != "act" or not title or re.search(r"\b(?:act|code|constitution)\b", title, re.I):
        return title
    return re.sub(r"^(.*?)(\s*,?\s*(?:\((?:No|Cap)[^)]*\)|(?:19|20)\d{2}\b).*)?$", r"\1 Act\2", title.strip(), count=1)


def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "")
    s = re.sub(r"[^a-z0-9 ]+", " ", s.lower())
    return re.sub(r"\s+", " ", s).strip()


def _load_index() -> list[dict]:
    global _INDEX, _INDEX_AT
    if _INDEX is not None and time.time() - _INDEX_AT < _INDEX_TTL:
        return _INDEX
    from ..db.supabase import get_db
    db = get_db()
    rows: list[dict] = []
    off, step = 0, 1000
    while True:  # PostgREST caps a single select at 1000 rows
        # Public library only: a user's private upload must never verify, or
        # show its title under, somebody else's answer.
        page = (db.table("legal_documents")
                .select("id,title,short_name,document_type,year,act_number")
                .eq("is_global", True)
                .range(off, off + step - 1).execute().data) or []
        rows += page
        if len(page) < step:
            break
        off += step
    for r in rows:
        title, short = _with_act(r, r.get("title") or ""), _with_act(r, r.get("short_name") or "")
        r["_ntitle"] = _norm(title)
        r["_nshort"] = _norm(short)
        r["_btitle"], r["_bshort"] = _base(title), _base(short)
    _INDEX, _INDEX_AT = rows, time.time()
    return rows


# ── extraction ──────────────────────────────────────────────────────────────

# Case names are extracted by walking tokens around a " v " pivot rather than
# by regex: party names are arbitrary-length runs of capitalised words with
# connectors ("The People", "Zamtel v Felix Musonda And 29 Others"), and lazy
# regex quantifiers were measured truncating them ("Loreta" for "Loreta
# Kunda") or swallowing sentence prefixes ("In Cynthia Kunda").

_PIVOT = re.compile(r"\b(vs?\.?)\s", re.I)
_WORD = re.compile(r"[^\s]+")
_CONNECTORS = {"of", "and", "&", "the"}          # allowed inside a party name
_EDGE_STOP = {"in", "see", "eg", "e.g", "compare", "following", "applying",
              "authority", "leading", "case", "matter", "cf", "also", "under",
              "including", "cite", "cited", "held", "read", "per"}

# words that end a party name on the right: they begin the surrounding legal
# prose, not the litigant ("... v Loretta Kunda Court of Appeal Case No...")
_RIGHT_STOP = {"court", "appeal", "case", "no", "judgment", "held", "decided",
               "supra", "ibid", "the", "scz", "caz", "ccz", "app", "ruling",
               "selected", "supreme", "constitutional", "high", "industrial",
               "subordinate", "lord", "per", "in", "at", "on", "is", "was", "were",
               "that", "this", "what", "which", "where", "when"}

# Heading and prose words that never begin, or make up, a litigant's name.
# The second live week produced "FULL LEGAL ANALYSIS Kumwenda v Zimco", "1 Care
# International ... v", "The Critical Legal Question Preparation v Overt Act":
# a heading or a list number glued to a real citation, or an heading that
# merely contains " v ".
_HEADING_WORDS = {
    "analysis", "legal", "full", "question", "issue", "issues", "summary", "facts",
    "holding", "rule", "application", "conclusion", "step", "critical", "preparation",
    "overt", "key", "note", "answer", "irac", "model", "framework", "test", "principle",
    "principles", "position", "statutory", "procedure", "procedural", "requirement",
    "requirements", "element", "elements", "stage", "point", "doctrine", "distinction",
    "versus", "standard", "burden", "proof", "approach", "difference", "between",
    "comparison", "preliminary", "introduction", "background", "discussion",
    "assessment", "evaluation", "what", "why", "how", "when", "where", "which",
    # The third live week: "The Section 3 Value vs. the Current Operative
    # Value: An Important Distinction", a comparison heading shown to readers
    # as a judgment "not in the library". Words that name a provision or a
    # comparison never begin, or make up, a litigant's name.
    "section", "sections", "article", "order", "clause", "provision", "provisions",
    "regulation", "schedule", "definition", "meaning", "effect", "scope",
    "interpretation", "formula", "amount", "rate", "value", "current", "operative",
    "important", "actual", "practical", "practice", "written", "text", "wording",
    "reading", "literal", "purposive", "strict", "statute", "statutes", "default",
    "base", "former", "latter", "previous", "existing", "proposed", "amended",
    "original", "revised", "correct", "incorrect", "myth", "reality", "fact",
    "fiction", "theory", "option", "options", "scenario", "route", "remedy",
    "remedies", "liability", "damages", "consequence", "consequences", "outcome",
    "process", "before", "after",
}
_COURT_WORDS = {"court", "supreme", "appeal", "high", "constitutional", "subordinate",
                "industrial", "relations", "division", "of"}
# Reporters that place an authority outside Zambia. They are shown as foreign
# rather than as "not in the library": fairly flagged, differently worded.
_FOREIGN_CITE = re.compile(
    r"(?:\b(?:All\s?ER|A\.?C\.?|Q\.?B\.?D?|K\.?B\.?|W\.?L\.?R\.?|Ch\.?\s?D?|Cr\s?App\s?R|EWCA|EWHC|UKHL|UKSC|"
    r"H\.?L\.?|P\.?C\.?|Lloyd'?s\s?Rep|BCLC|FLR|TLR|App\s?Cas|SCR|SASR|CLR|NZLR|ALR)\b)")
_ZM_CITE = re.compile(r"\b(?:ZR|ZMSC|ZMCA|ZMHC|ZMIC|ZMCC|SCZ|CAZ|CCZ|HP[CFA]?|APP|Appeal|Zambia|Zambian)\b", re.I)

_NUMCITE = re.compile(
    r"\b(?:APP|SCZ|CAZ|CCZ|HP[CFA]?|SP|Appeal|ZR|ZMSC|ZMCA|ZMHC|ZMIC|ZMCC)\b"
    r"|\b(?:No\.?\s*)?\d{1,4}\s*(?:of|/)\s*\d{4}\b|\b\d{4}\b", re.I)

# Statutes: "<Name> Act", "<Name> Code", "the Constitution (of Zambia)",
# with optional "No. 3 of 2019" / "Cap. 87" tails.
_ACT = re.compile(
    r"\b(?P<name>"
    # A parenthesised qualifier is part of the name: "Law Reform (Miscellaneous
    # Provisions) Act", "Road Traffic (Removal of Vehicles) Regulations".
    r"(?:[A-Z][A-Za-z’'\-]+(?:\s+(?:of|and|the|[A-Z][A-Za-z’'\-]+)){0,7}"
    r"(?:\s+\([A-Z][^()]{2,60}\))?\s+(?:Act|Code|Rules|Regulations))(?![A-Za-z])"
    r"|Constitution(?:\s+of\s+Zambia)?"
    r")"
    r"(?P<tail>\s*,?\s*(?:No\.?\s*\d+\s*of\s*\d{4}|\(?Cap\.?\s*\d+\)?|\d{4}))?")

_TITLECASE_STOP = {"The", "This", "That", "These", "Those", "A", "An"}

# A statute's name never starts with these. Measured in the first live week:
# answer headings ("## What Order 14 Actually Says") and prose ("a prohibited
# act", "the key rules") were being extracted as statutes and shown to users
# as "not in the library, verify before relying on it" — "What Order",
# "Only Person Who Can Order", "Some Act". A junk NOT FOUND badge is almost as
# corrosive as a false VERIFIED: it teaches the reader to ignore the panel.
_NOT_A_STATUTE_START = {
    "what", "does", "says", "say", "actually", "only", "who", "not", "an",
    "honest", "reassessment", "now", "your", "most", "important", "although",
    "letter", "demand", "three", "modes", "commencing", "action", "contracts",
    "one", "paragraph", "key", "venue", "some", "prohibited", "part", "time",
    "employee", "correct", "which", "why", "how", "when", "where", "under",
    "per", "see", "within", "through", "beyond", "in", "any", "each", "every",
    "relevant", "applicable", "governing", "same", "other", "such", "new",
    "old", "main", "principal", "judicial", "hc", "first", "second", "third",
    "yes", "no", "however", "because", "if", "and", "or", "but", "so",
}
# Suffix words carry no identity: "Rules" alone, or "Venue Rules", say nothing
# about WHICH instrument. At least one token must be a proper content word.
_WEAK_TOKENS = {"the", "of", "and", "zambia", "zambian", "act", "code", "rules",
                "regulations", "court", "courts", "high",
                # "the 2016 Amendment Act", "the principal Act": a description
                # of an Act already named, not the name of another one
                "amendment", "amending", "principal", "parent", "repealed", "repealing"}
# An employer's own documents and everyday phrases that end in an instrument
# word. In the fortnight to 17 Nov 2026 "the Disciplinary Code" (a company's
# own code, which the user had attached) was shown as an Act missing from the
# library, twice.
_NOT_A_STATUTE = {"disciplinary code", "grievance code", "disciplinary and grievance code",
                  "code of conduct", "dress code", "conduct code", "house rules", "company rules",
                  "ground rules", "service charter"}
# "Order XLII of the High Court Rules", "the Fifth Schedule of the Code": the
# instrument is what follows the "of".
_PROVISION_PREFIX = re.compile(
    r"^(?:(?:Order|Rule|Part|Section|Regulation|Form|Schedule|Division|Chapter)\s+[IVXLCDM\d]+[A-Z]?"
    r"|(?:First|Second|Third|Fourth|Fifth|Sixth|Seventh|Eighth|Ninth|Tenth)\s+Schedule)"
    r"(?:\s*,?\s*[Rr]ule\s+\d+)?\s+(?:of|to|in)\s+(?:the\s+)?")


# An emphasised case name ("*Kalimbwe Kajoba v Attorney General*") marks its
# own edges. Dropping the asterisks threw that away, and the word before the
# name joined it: "**Leave.** In *Kalimbwe Kajoba v ...*" was audited as
# "Leave In Kalimbwe Kajoba v Attorney General" (13 Nov 2026). The edges are
# kept as guillemets, which the party walkers stop at.
# Italics only: Levy sets case names in italics, and bold is mostly headings
# ("**Legal Ownership vs. Beneficial Ownership**"), which must not be anchored.
_EMPH_CASE = re.compile(r"(?<![*_\w])([*_])(?![*_\s])([^*_\n]{2,200}?\s(?:v|vs)\.?\s[^*_\n]{2,200}?)(?<![*_\s])\1(?![*_\w])")
_NAME_OPEN, _NAME_CLOSE = "\u2039", "\u203a"


def _clean(text: str) -> str:
    text = _EMPH_CASE.sub(lambda m: f"{_NAME_OPEN}{m.group(2)}{_NAME_CLOSE}", text or "")
    # other markdown emphasis splits names ("**Employment Code Act**"); drop it
    return re.sub(r"[*_`#]+", "", text)


_QUOTES = "\"'\u201c\u201d\u2018\u2019"
_EDGES = _QUOTES + _NAME_OPEN + _NAME_CLOSE


# Heading words that open a real, frequently cited litigant's name. Without
# this "Standard Chartered Bank Zambia Plc" was shown as "Chartered Bank".
_LITIGANT_OPENERS = {("standard", "chartered"), ("standard", "bank"), ("key", "stone")}


def _litigant_opener(tokens: list[str]) -> bool:
    return len(tokens) > 1 and (tokens[0].lower(), tokens[1].lower().strip(".,")) in _LITIGANT_OPENERS


def _all_heading(tokens: list[str]) -> bool:
    return bool(tokens) and all(
        t.lower() in _HEADING_WORDS or t.lower() in _CONNECTORS or t.lower() in _COURT_WORDS
        for t in tokens)


def _party_left(text: str, end: int) -> str:
    """Walk left from the pivot collecting the capitalised run."""
    tokens = []
    anchored = False   # the name's first word is marked by emphasis
    for m in reversed(list(_WORD.finditer(text[:end]))):
        raw = m.group(0)
        # the emphasis or quotation ended at this word: it belongs to an
        # earlier name, not this one
        if raw.rstrip(".,;:?!")[-1:] in (_NAME_CLOSE, '"', "\u201d"):
            break
        # "... v Bravo Stores Ltd (2019), Charlie Farms Ltd v ..." and "... Plc
        # (2020) and Echo Motors Ltd v ...": a bracket closing on a number, or
        # followed by a comma, ends the citation before this one. Without it
        # only the first case of a list was audited; the rest read as one party
        # with a stray year and were dropped. "(Z)" in "Zambia Sugar (Z) Ltd"
        # has no digit and stays.
        if re.search(r"\)[,;.]$|\d[^()\s]*\)[,;.]?$", raw):
            break
        # "... [1897] AC 22. In Gilford Motor Co v Horne ...": a number closing
        # a sentence is the end of the citation before this one, usually its
        # report page. Without this the next case read as "AC 22 In Gilford
        # Motor Co", a party with a stray number, and was never audited.
        if re.fullmatch(r"\d+[.;,]", raw):
            break
        # "... (2002) ZR 23 and Attorney General v Mpundu": a report page
        # joined to the next case by "and". ("Mwanza and 29 Others v ..." has
        # its number after the "and", so it stays one party.)
        if raw.isdigit() and tokens and tokens[-1].lower() in ("and", "&"):
            break
        # "**Citation:** Wilson Masauso Zulu v ...": a label ends at its colon.
        if raw.endswith(":"):
            break
        w = raw.strip(".,;:()[]?!" + _EDGES)
        if not w:
            break
        if w[0].isupper() or w.isdigit() or w.lower() in _CONNECTORS:
            tokens.append(w)
            # an opening quote, emphasis or source bracket starts the name;
            # nothing before it belongs. (Round brackets are kept: "Zambia
            # Sugar (Z) Ltd" is one party.)
            if raw[:1] in _EDGES or raw[:1] == "[" or len(tokens) >= 8:
                anchored = raw[:1] == _NAME_OPEN
                break
        else:
            break
    tokens.reverse()
    if anchored:
        # "*Base Property Development Limited v ...*": the italics say where
        # the name starts, so "Base" is the litigant, not a heading word.
        return "" if _all_heading(tokens) else " ".join(tokens)
    # trim sentence-lead words off the left edge, then stray connectors
    while tokens and tokens[0].lower().strip(".") in _EDGE_STOP:
        tokens.pop(0)
    # list numbers ("1.", "2)") and heading words glued to the name
    changed = True
    while tokens and changed:
        changed = False
        if re.fullmatch(r"\d+[.)]?", tokens[0]):
            tokens.pop(0); changed = True; continue
        if tokens[0].lower() in _HEADING_WORDS and not _litigant_opener(tokens):
            tokens.pop(0); changed = True; continue
        if tokens[0] == "The" and len(tokens) > 1 and tokens[1].lower() in _HEADING_WORDS \
                and not _litigant_opener(tokens[1:]):
            tokens.pop(0); tokens.pop(0); changed = True; continue
    # "Supreme Court and <Party>": court prose ahead of the litigant
    for i in range(1, min(5, len(tokens))):
        if tokens[i].lower() in ("and", "in") and all(t.lower() in _COURT_WORDS for t in tokens[:i]):
            tokens = tokens[i + 1:]
            break
    while tokens and tokens[0].lower() in _CONNECTORS and not (
            len(tokens) > 1 and tokens[0] == "The" and tokens[1][0].isupper()):
        tokens.pop(0)
    if _all_heading(tokens):
        return ""
    return " ".join(tokens)


def _party_right(text: str, start: int) -> tuple[str, int]:
    """Walk right from the pivot; returns (party, index after it)."""
    tokens = []
    pos = start
    # Inside an italic span the name runs to the closing mark, so a full stop
    # is an initial or "Ltd.", not the end ("... v. E.M. Storti Mining Limited").
    close = text.find(_NAME_CLOSE, start, start + 240)
    inside = close if close >= 0 and _NAME_OPEN not in text[start:close] and "\n" not in text[start:close] else -1
    for m in _WORD.finditer(text, start):
        raw = m.group(0)
        # a new emphasised name begins here: the party ended before it
        if raw[:1] == _NAME_OPEN and tokens:
            break
        w = raw.strip(".,;:()[]?!" + _EDGES)
        low = w.lower()
        if low in _RIGHT_STOP and tokens:
            break
        # a bracket opens the citation tail, which is parsed separately
        if raw[:1] in "([" and tokens:
            break
        if w and (w[0].isupper() or w.isdigit() or low in _CONNECTORS or low in ("others",)):
            tokens.append(w)
            pos = m.end()
            ended = raw.endswith((",", ";", ":", ")") + tuple(_QUOTES)) or (
                raw.endswith(".") and not (0 <= m.end() <= inside))
            if len(tokens) >= 8 or _NAME_CLOSE in raw or ended:
                break
        else:
            break
    # drop a trailing connector, a stray single letter, or heading words
    while tokens and (tokens[-1].lower() in _CONNECTORS
                      or (len(tokens[-1]) == 1 and len(tokens) > 1)
                      or tokens[-1].lower() in _HEADING_WORDS):
        tokens.pop()
    if _all_heading(tokens):
        return "", pos
    return " ".join(tokens), pos


def _stray_number(party: str) -> bool:
    toks = party.split()
    for i, t in enumerate(toks):
        if t.isdigit() and not (i + 1 < len(toks) and toks[i + 1].lower() in ("others", "other", "another", "ors")):
            return True
        # A sum of money is a table of figures, not a litigant ("Original
        # K2,290.69 v Correct K2,473.40").
        if re.fullmatch(r"(?:[KR$£]|ZMW|USD)?\d[\d,]*\.\d+|(?:[KR$£]|ZMW|USD)\d[\d,]*", t):
            return True
    return False


def extract_citations(text: str, limit: int | None = 20) -> list[dict]:
    """Pull the auditable legal citations out of an answer (or, uncapped, a judgment)."""
    text = _clean(text)
    out: list[dict] = []
    seen: set[str] = set()

    for pm in _PIVOT.finditer(text):
        a = _party_left(text, pm.start())
        b, after = _party_right(text, pm.end())
        if not a or not b:
            continue
        # A bare number inside a party ("Section 3 Value", "Rule 14 Test") is
        # a provision reference, not a litigant; "and 29 Others" is the one
        # numeric form real case names take.
        if _stray_number(a) or _stray_number(b):
            continue
        # "R" (the Crown) is a real party in the English cases Zambian courts cite
        if _norm(a).split()[:1] == ["v"] or (len(_norm(a)) < 3 and a != "R") or len(_norm(b)) < 3:
            continue
        # optional "(APP No. 142 of 2019)" style tail
        tail = text[after:after + 60]
        cm = re.match(r"\s*[\(\[]\s*([^)\]]{3,58})\s*[\)\]]", tail)
        cite = (cm.group(1).strip() if cm else "")
        if not cite:
            # unbracketed tail: "... v Loretta Kunda Court of Appeal Case No.
            # 142 of 2019" still carries the number that verifies the match
            nm = re.search(r"(?:No\.?\s*)?(\d{1,4})\s*(?:of|/)\s*(\d{4})", tail)
            if nm:
                cite = f"{nm.group(1)} of {nm.group(2)}"
        # only audit things that look like real case references: either a
        # citation-ish tail exists nearby, or both parties are multiword/known
        numeric = bool(_NUMCITE.search(cite)) or bool(_NUMCITE.search(tail[:40]))
        if not numeric and (len(a.split()) + len(b.split())) < 3:
            continue
        display = f"{a} v {b}" + (f" ({cite})" if cite else "")
        key = _norm(display)
        if key in seen:
            continue
        seen.add(key)
        # English and other foreign reports: a reporter abbreviation in the
        # tail, or a pre-independence year with no Zambian marker anywhere.
        # Only this case's own tail: in "... (1984) ZR 6. See also Donoghue v
        # Stevenson [1932] AC 562" the "AC" belongs to the next case.
        near = cite + " " + re.split(r"[.;]\s|,\s|\sand\s", tail[:60], maxsplit=1)[0]
        ym = re.search(r"\b(1[89]\d\d)\b", near)
        foreign = bool(_FOREIGN_CITE.search(near)) or (
            bool(ym) and int(ym.group(1)) < 1964 and not _ZM_CITE.search(near + " " + a + " " + b))
        out.append({"kind": "case", "text": display, "a": a, "b": b, "cite": cite,
                    "foreign": foreign, "pos": pm.start(), "end": after})

    candidates = []
    act_years: dict[str, set] = {}
    for m in _ACT.finditer(text):
        nm = m.group("name").strip()
        # Two instruments conjoined ("the Wills Act and the ILRA") split only
        # where the left side already ends with an instrument word. Splitting
        # at every "and" cut the Fees and Fines Act down to "Fines Act".
        pieces = re.sub(r"\b(Act|Code|Rules|Regulations)\s+and\s+(?:the\s+)?", r"\1|", nm).split("|")
        if len(pieces) > 1:
            for pc in pieces:
                candidates.append((pc.strip(), ""))
        else:
            candidates.append((nm, m.group("tail") or ""))
    for name, tail in candidates:
        name = _PROVISION_PREFIX.sub("", name.strip())
        # "Under the Employment Code Act" -> "Employment Code Act"
        parts = name.split()
        while parts and parts[0].lower() in ("under", "per", "see", "within",
                                             "through", "beyond", "the", "in"):
            parts.pop(0)
        # A heading glued to a real name: "Discipline Under the Employment Code
        # Act", "Objection The High Court Act". The instrument is the tail after
        # the last "Under the" or mid-name capital "The", so keep only that.
        joined = " ".join(parts)
        for sep in (" Under the ", " under the ", " Under ", " The "):
            if sep in joined:
                joined = joined.rsplit(sep, 1)[-1]
        # "The Sentence the Penal Code Prescribes" (a heading, 17 Sep): a
        # lowercase "the" after anything but a connector starts the real name,
        # while "Protection of the Environment Act" keeps its "of the".
        cut = [g for g in re.finditer(r"(\S+)\s+the\s+", joined)
               if g.group(1).lower() not in ("of", "and", "for", "to", "on", "in", "by")]
        if cut:
            joined = joined[cut[-1].end():]
        parts = joined.split()
        # peel any heading/prose words off the front
        while parts and parts[0].lower().strip(".,") in (_NOT_A_STATUTE_START | {"of", "the"}):
            parts.pop(0)
        name = " ".join(parts)
        if not parts or len(parts) < 2:
            continue
        content = [w for w in parts[:-1] if w.lower() not in _WEAK_TOKENS]
        if not content and not name.lower().startswith(("high court", "subordinate court",
                                                        "supreme court", "court of appeal",
                                                        "constitutional court")):
            continue
        if name.split()[0] in _TITLECASE_STOP and len(name.split()) < 3:
            continue
        if _norm(name) in _NOT_A_STATUTE:
            continue
        display = (name + tail).strip(" ,")
        key = _norm(name)
        if len(key) < 8:
            continue
        # One entry per Act, however often it is named. The exception is the
        # same name under two different years ("the Limitation Act 1939 ...
        # the Limitation Act 1980"): those are two Acts, and the second may be
        # the wrong one.
        year = (re.search(r"\b(1[89]\d\d|20\d\d)\b", tail) or [None])[0]
        if key in seen:
            if not year or None in act_years.get(key, {None}) or year in act_years[key]:
                continue
            act_years[key].add(year)
        else:
            act_years[key] = {year}
        # "an English Act, as enacted" describes a statute; it does not name one.
        if key in ("english act", "british act", "united kingdom act", "zambian act", "english statute"):
            continue
        seen.add(key)
        # Cap. 10 and Cap. 11 are Zambian Acts with English-sounding names.
        zambian = _norm(name) in ("british acts extension act", "english law extent of application act")
        foreign = not zambian and (name.startswith(("English ", "UK ", "United Kingdom ", "British ")) or "(UK)" in display)
        out.append({"kind": "statute", "text": display, "name": name, "foreign": foreign})

    return out[:limit] if limit else out


# ── verification ────────────────────────────────────────────────────────────

def _num_tokens(s: str) -> list[str]:
    return re.findall(r"\d+", s or "")


def _tok_in(tok: str, hay: str) -> bool:
    """Token membership tolerant of one-letter spelling drift.

    The measured miss: the model cites "Loretta" while the stored title says
    "Loreta" (the judgment's own OCR). Exact membership called a case we hold
    unverified. A ratio floor of 0.86 tolerates that drift without letting
    different surnames through ("banda" vs "bandra" fails, "zulu" vs "zule"
    fails on length-4 words).
    """
    if tok in hay:
        return True
    if len(tok) < 5:
        return False
    from difflib import SequenceMatcher
    return any(SequenceMatcher(None, tok, w).ratio() >= 0.86
               for w in hay.split() if abs(len(w) - len(tok)) <= 2)


def _match_case(c: dict, index: list[dict]) -> dict | None:
    """Match a cited case to a held judgment, biased hard toward precision.

    The measured failure this guards: "Zulu v The People (1990-2) ZR 65" —
    which Levy deliberately does not hold — party-matched "Violet Zulu v The
    People (2025)", a different case, and would have worn a VERIFIED badge.
    A wrong VERIFIED is strictly worse than a wrong NOT FOUND, so:

      * if the citation names a year, the candidate must carry that year;
      * if several candidates match the parties and no number disambiguates,
        we return nothing rather than guess.
    """
    na, nb = _norm(c["a"]), _norm(c["b"])
    cite_years = [n for n in _num_tokens(c.get("cite") or "") if len(n) == 4]
    cite_nums = [n for n in _num_tokens(c.get("cite") or "") if len(n) < 4]
    hits = []
    for r in index:
        if r.get("document_type") != "judgment":
            continue
        hay = r["_ntitle"] + " " + r["_nshort"]
        a_hit = all(_tok_in(w, hay) for w in na.split()[:2])
        b_hit = all(_tok_in(w, hay) for w in nb.split()[:2])
        if not (a_hit and b_hit):
            continue
        hay_years = [n for n in _num_tokens(hay) if len(n) == 4]
        if cite_years and not any(y in hay_years for y in cite_years):
            continue  # cited year absent from the candidate: different case
        score = 0
        if cite_years and any(y in hay_years for y in cite_years):
            score += 2
        if cite_nums and any(n in _num_tokens(hay) for n in cite_nums):
            score += 2
        hits.append((score, r))
    if not hits:
        return None
    hits.sort(key=lambda x: -x[0])
    top = [r for sc, r in hits if sc == hits[0][0]]
    # several equally-plausible candidates and nothing numeric to pick one:
    # refuse to guess.
    if len(top) > 1 and hits[0][0] == 0:
        return None
    return top[0]


_STATUTE_TYPES = ("act", "bill", "court_rule", "statutory_instrument", "reference")
# The principal rules of court are printed inside their Act, so a citation of
# "the High Court Rules" is held, under the Act's name (17 Sep: readers were
# told the rules they were reading about were not in the library).
_RULES_IN_ACT = {
    "high court rules": "high court act",
    "rules of the high court": "high court act",
    "subordinate court rules": "subordinate courts act",
    "subordinate courts rules": "subordinate courts act",
    "supreme court rules": "supreme court of zambia act",
    "rules of the supreme court": "supreme court of zambia act",
}


def _statute_candidates(c: dict, index: list[dict]) -> list[dict]:
    name = _norm(c["name"])
    if name in ("constitution", "constitution of zambia"):
        name = "constitution of zambia"
    # "Citizens Economic Empowerment Act, 2006" is not the (Amendment) Act
    # that happens to be the only title holding those words.
    amend_ok = "amendment" in name
    index = [r for r in index if amend_ok or "amendment" not in r["_ntitle"]]
    cands = [r for r in index
             if r.get("document_type") in _STATUTE_TYPES
             and ((name and name in r["_ntitle"]) or (r["_nshort"] and name == r["_nshort"]))]
    if cands:
        return cands
    inside = _RULES_IN_ACT.get(re.sub(r"\s*cap(?:ter)?\.?\s*\d+|\s*(?:19|20)\d{2}", "", name).strip())
    if inside:
        return [r for r in index if r.get("document_type") == "act" and inside in r["_ntitle"]]
    # tolerate the common "Employment Code Act" vs "THE EMPLOYMENT CODE ACT, 2019"
    toks = [t for t in name.split() if t not in ("the", "of", "zambia")]
    if len(toks) >= 2:
        return [r for r in index
                if r.get("document_type") in _STATUTE_TYPES and all(t in r["_ntitle"] for t in toks)]
    return []


def _doc_year(r: dict) -> int | None:
    if r.get("year"):
        return int(r["year"])
    title = re.sub(r"\[[^\]]*\]", " ", r.get("title") or "")   # not "[repealed by ..., 2002]"
    m = re.search(r"\b((?:19|20)\d{2})\b", f"{r.get('act_number') or ''} {title}")
    return int(m.group(1)) if m else None


def _cited_year(c: dict) -> int | None:
    m = re.search(r"\b((?:19|20)\d{2})\b", c.get("text", "")[len(c.get("name", "")):])
    return int(m.group(1)) if m else None


def _base(title: str) -> str:
    """ "REPUBLIC OF ZAMBIA THE COMPANIES ACT, 2017 (No. 10 of 2017)" -> "companies act"."""
    t = re.sub(r"\[[^\]]*\]|\([^)]*\)", " ", title or "")
    t = _norm(t)
    t = re.sub(r"^(?:republic of zambia )?(?:the )?", "", t)
    t = re.sub(r"\b(?:19|20)\d{2}\b|\bno \d+ of\b|\bcap(?:ter)? \d+\b", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def _instrument(title: str) -> str:
    """Like _base, but the qualifier that names the instrument survives:
    "Law Reform (Frustrated Contracts) Act" and "Law Reform (Miscellaneous
    Provisions) Act" are different Acts, and _base collapses both."""
    t = re.sub(r"\[[^\]]*\]|\((?:no|cap)[^)]*\)", " ", title or "", flags=re.I)
    t = _norm(t)
    t = re.sub(r"^(?:republic of zambia )?(?:the )?", "", t)
    t = re.sub(r"\b(?:19|20)\d{2}\b|\bno \d+ of\b|\bcap(?:ter)? \d+\b", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def _kind_fits(name: str, r: dict) -> bool:
    last = _norm(name).split()[-1:] or [""]
    if last[0] in ("act", "code", "constitution"):
        return r.get("document_type") in ("act", "bill", "reference")
    return r.get("document_type") in ("court_rule", "statutory_instrument", "reference")


# How the library titles an English Act that is law in Zambia.
APPLIED_ENGLISH = "(England, applied in Zambia)"


def _match_statute(c: dict, index: list[dict]) -> dict | None:
    hit = _match_statute_named(c, index)
    # "the Employment Code" is how answers and users name the Employment Code
    # Act, but the bare name also fits the two Employment Code wage Orders, so
    # it matched nothing: 5 of 12 "not in library" answers in the week to
    # 12 Oct 2026 were the Employment Code. Retry as the Act when unmatched.
    if hit is None and re.search(r"\bCode$", (c.get("name") or "").strip(), re.I):
        hit = _match_statute_named(dict(c, name=c["name"].strip() + " Act"), index)
    # The library holds the English Acts Zambia applies, as enacted: the
    # Limitation Act 1939, not the Limitation Act 1980, which never reached
    # Zambia. A cited year that disagrees is a different Act, and saying
    # "verified" would bless the wrong law.
    if hit is not None and APPLIED_ENGLISH in (hit.get("title") or ""):
        year = _cited_year(c)
        if year and _doc_year(hit) and year != _doc_year(hit):
            return None
    return hit


def _match_statute_named(c: dict, index: list[dict]) -> dict | None:
    cands = _statute_candidates(c, index)
    if not cands:
        return None
    name = c["name"]
    # "Law Reform Act, Cap. 74" matched the Law Reform (Frustrated Contracts)
    # Act, because the shortest title won. A name that fits several different
    # Acts pins none of them: say not found rather than name the wrong one.
    if not any(_instrument(r.get("title") or "") == _instrument(name)
               or _instrument(r.get("short_name") or "") == _instrument(name)
               for r in cands) and len({_instrument(r.get("title") or "") for r in cands}) > 1:
        return None
    year = _cited_year(c)
    capped = bool(re.search(r"\bCap(?:ter)?\.?\s*\d+", c.get("text", ""), re.I))

    def rank(r: dict) -> tuple:
        # An exact name beats a longer title that merely contains it ("Test
        # Certificates Regulations (Roads and Road Traffic Act)"); the kind of
        # instrument must fit; a cited year must agree, and a Cap. number
        # without a year points at the old consolidated edition (undated or
        # before 1997), so "Companies Act, Cap. 388" is not the 2017 Act.
        dy = _doc_year(r)
        return (
            0 if _base(name) in (r["_bshort"], r["_btitle"]) else 1,
            0 if _kind_fits(name, r) else 1,
            0 if not year or dy == year else 1,
            0 if not capped or year or not dy or dy <= 1996 else 1,
            len(r["_ntitle"]),
        )
    return min(cands, key=rank)


# Historical framing counts too: a correct answer on Penal Code s.69 (29 Sep
# 2026) said "What Section 69 used to say" and "While it existed, Section 69
# provided", and the badge flagged it for review regardless.
_ACK = re.compile(r"repeal|no longer (?:in force|appl|govern|(?:the )?(?:governing )?law)|replaced (?:by|it)"
                  r"|superseded|abolish|used to (?:say|provide|read|be)"
                  r"|while (?:it|they|th(?:at|is|e) (?:act|section|provision)) (?:existed|w(?:as|ere) (?:in force|law))"
                  r"|formerly|before (?:the|its) repeal|prior to (?:the|its) repeal"
                  # "the 2022 Act (which replaced the older ... Act No. 11 of
                  # 1997)": the new Act doing the replacing marks the cited one
                  # as the old. A correct answer on 25 Sep was flagged for this.
                  r"|replac\w* the (?:older|earlier|former|previous|repealed)"
                  # "I can read the 2016 Act to see what replaced section 24"
                  r"|what (?:has )?replaced|replaced (?:section|s\.)", re.I)


# A sentence ends at ". " before a capital (not "Cap. 268", "No. 3 of") or a line break.
_SENT_END = re.compile(r"[.!?](?=\s+[A-Z*#>(\[])|\n")
# A mention that itself claims the provision is live ("section 69 still makes
# it a crime") is not rescued by a neighbouring sentence saying it was
# repealed: that answer contradicts itself, and the reader must see it.
# The answer already says a passed Act is not law yet ("the 2026 Act has
# been passed but has not yet commenced"), so the badge confirms, not warns.
_ACK_PENDING = re.compile(
    r"not (?:yet )?(?:in force|commenced|operational|been brought into (?:force|operation))"
    r"|not (?:yet )?(?:been )?shown to (?:be in force|have commenced)|no commencement order"
    r"|ha(?:s|ve) not (?:yet )?(?:commenced|come into (?:force|operation)|been commenced)"
    r"|awaiting (?:a |its )?commencement|commencement order|yet to (?:commence|come into)"
    r"|(?:once|when|until) it (?:commences|comes into (?:force|operation))|passed but"
    # "I could not confirm it has commenced", "may change the position if it has
    # commenced" (production answers, 7 Oct 2026)
    r"|(?:could not|cannot|can't|unable to) (?:confirm|verify) (?:that |whether )?(?:it|the act) ha(?:s|ve) (?:commenced|come into force)"
    r"|if (?:and when )?it ha(?:s|ve) (?:commenced|come into force)"
    # "provides for repeal of the 2010 Act on commencement", "will be reviewed
    # if the Immigration Control Act, 2026 ... comes into force" (10 Nov 2026:
    # a correct answer, and a drafted clause, flagged as relying on the Act)
    r"|(?:up)?on (?:its )?commencement|(?:if|when|once|until|unless)\b[^.\n]{0,120}?\bcomes? into (?:force|operation|effect)"
    r"|(?:could not|cannot|can't|unable to) (?:confirm|verify|find) (?:a |any |its |the )?commencement", re.I)

def _acknowledged_pending(answer: str, cited: str) -> bool:
    """Every mention of a not-yet-in-force Act sits in a block that says so.

    An answer explains a new Act over a few sentences under its own heading
    ("What about the new Immigration Control Act, 2026? ... It has been
    passed ... However, this Act has not been shown to be in force"), so the
    sentence rule used for repeals missed a correct answer on 6 Oct 2026.
    The scope is the block between headings or rules, which is where that
    explanation lives.
    """
    if _acknowledged(answer, cited, _ACK_PENDING):
        return True
    rx = r"\s+".join(re.escape(w) for w in cited.split())
    blocks = re.split(r"\n(?=#{1,6}\s)|\n\s*(?:-{3,}|\*{3,})\s*\n", answer)
    mentioned = [b for b in blocks if re.search(rx, b, re.I)]
    return bool(mentioned) and all(_ACK_PENDING.search(b) for b in mentioned)


_LIVE = re.compile(r"\bstill\b|\bremains?\b|\bcurrently\b|\bcontinues? to\b", re.I)
_BACK_REF = re.compile(r"^[\s*>\-]*(?:they|it|this act|these|those|both|that act|each"
                       r"|this provision|that provision|the provision|this section|that section)\b", re.I)
# A source bracket standing alone after a full stop ("... non-compliance.
# [Immigration and Deportation Act, 2010, Section 24(1)-(2)] (Page 25)")
# belongs to the sentence it cites, not to a sentence of its own.
_BRACKET_ONLY = re.compile(r"\s*\[[^\]\n]*\]\s*(?:\((?:p|pp|page|pages)\.?\s*[^)\n]*\)\s*)?[.;,]?\s*$", re.I)
# A heading can mark its whole block as old law: "## What the Juveniles Act
# said (historical only)" over a list of what the Act provided (a correct
# answer flagged on 12 Oct 2026). A line that is all bold is a heading too,
# below every # level.
_HEADING = re.compile(r"^[ \t]*(?:(#{1,6})\s+\S.*|\*\*[^*\n]+\*\*:?)[ \t]*$", re.M)
_HIST = re.compile(r"histor(?:y|ical)|as (?:originally )?enacted|old law|(?:was|were) in force", re.I)
# The past tense straight after the name is history, not reliance: "The
# Juveniles Act distinguished 'child' from 'young person'" (6 Oct 2026), "the
# business permit provision, section 24, allowed a permit of up to 30 days".
# A live use reads "provides", "allows", "under section 24 you may".
_PAST = re.compile(r"\s*,?\s*(?:\([^)\n]{0,40}\)[\s–-]*)*(?:said|provided|stated|required|allowed|permitted"
                   r"|prohibited|distinguished|defined|set out|gave|empowered|imposed|created|established"
                   r"|governed|contained|made|had)\b", re.I)


def _framed(answer: str, ack: re.Pattern) -> list[tuple[int, int]]:
    """Spans under a heading that says what follows is no longer law."""
    heads = [(h.start(), len(h.group(1)) if h.group(1) else 7, h.group()) for h in _HEADING.finditer(answer)]
    spans = []
    for i, (pos, level, text) in enumerate(heads):
        if ack.search(text) or (ack is _ACK and _HIST.search(text)):
            end = next((p for p, lv, _ in heads[i + 1:] if lv <= level), len(answer))
            spans.append((pos, end))
    return spans


def _acknowledged(answer: str, cited: str, ack: re.Pattern = _ACK, rx: str | None = None) -> bool:
    """Every mention of `cited` already says it is dead ("Cap. 268 has been
    repealed and replaced by this Act"). The flag is then a confirmation, not
    something for the reader to chase.

    The words must sit in the citation's own sentence, or in the sentence
    either side when it points back or names the same thing ("... the Mines
    and Minerals Development Act, 2015. They no longer govern this area."),
    or in a heading over the mention's block. A repeal mentioned about some
    other Act nearby does not count. `rx` replaces the pattern built from
    `cited` when the answer can write it several ways ("s.24", "section 24").
    """
    rx = rx or r"\s+".join(re.escape(w) for w in cited.split())
    hits = list(re.finditer(rx, answer, re.I))
    if not hits:
        return False
    # Sentence ends over the whole answer. Searching only up to a mention cut
    # the lookahead off before the capital that starts the mention's own
    # sentence, so the boundary was missed and "The Employment Act was
    # repealed. Section 69 still applies." read as one sentence with a repeal
    # in it: a live mention cleared by another Act's repeal.
    ends = [x.end() for x in _SENT_END.finditer(answer)]

    def sentence(pos: int) -> tuple[int, int]:
        lo = max((e for e in ends if e <= pos), default=0)
        hi = min((e for e in ends if e > pos), default=len(answer))
        return lo, hi

    def beside(lo: int, hi: int, forward: bool) -> str:
        """The next or previous sentence, past blank lines."""
        while (hi < len(answer)) if forward else (lo > 0):
            lo, hi = sentence(hi) if forward else sentence(lo - 1)
            if answer[lo:hi].strip():
                return answer[lo:hi]
        return ""

    framed = _framed(answer, ack)
    for m in hits:
        start, end = sentence(m.start())
        if _BRACKET_ONLY.match(answer[start:end]) and start > 0:
            start = sentence(start - 1)[0] if answer[start - 1] != "\n" else start
        if ack.search(answer[start:end]):
            continue
        if _LIVE.search(answer[start:end]):
            return False
        if any(lo <= m.start() < hi for lo, hi in framed):
            continue
        if ack is _ACK and _PAST.match(answer, m.end()):
            continue
        # The sentence either side can carry it ("It was abolished by Act No.
        # 23 of 2022. You cannot be prosecuted under Section 69 today."), but
        # only if it points back or names the same thing: a repeal of some
        # other Act nearby must not clear this mention.
        if any(ack.search(s) and (_BACK_REF.search(s) or re.search(rx, s, re.I))
               for s in (beside(start, end, True), beside(start, end, False))):
            continue
        return False
    return True


def _law_status(c: dict, row: dict, index: list[dict]) -> dict:
    """Repealed or pending, when that is certain for the Act the answer means.

    A wrong "repealed" on live law is worse than no flag, so the flag needs
    the matched Act to be repealed AND either the citation to pin it down (a
    year, or a Cap. number, which only the old consolidated edition carries)
    or every Act of that name in the library to be repealed. "Companies Act"
    alone is left unflagged: the Companies Act, 2017 is in force.
    """
    from . import law_map
    e = law_map.entry(row["id"])
    status = e.get("status")
    if status == "commencement pending":
        # Passed, not shown to be in force. "National Pension Scheme Act"
        # with no year also names Cap. 256, which is the law today, so an
        # undated citation that another Act of the name could answer is
        # left alone, as for repeals.
        year = _cited_year(c)
        if year and _doc_year(row) and year != _doc_year(row):
            return {}
        if not year and any(r["id"] != row["id"] and r.get("document_type") == "act"
                            and r["_btitle"] == _base(c["name"])
                            for r in _statute_candidates(c, index)):
            return {}
        return {"law_status": "not in force", "still_applies": law_map.distinct_names(e.get("will_repeal") or [])[:3]}
    if status not in ("repealed", "repeal pending"):
        return {}
    key = "repealed_by" if status == "repealed" else "repeal_pending_by"
    refs = e.get(key) or []
    text = c.get("text", "")
    year = _cited_year(c)
    if year:
        # "Arbitration Act, 2000" when only the 1933 Act is in the library:
        # the match is by name, but the answer means the newer Act.
        dy = _doc_year(row)
        newest = max((y for y in (law_map.ref_year(x) for x in refs) if y), default=None)
        if (dy and dy != year) or (newest and year >= newest):
            return {}
    pinned = bool(year) or bool(re.search(r"\bCap(?:ter)?\.?\s*\d+", text, re.I))
    if not pinned:
        # Only an Act of exactly this name can make the citation ambiguous;
        # "Employment Act" is not the Minimum Wages and Conditions of
        # Employment Act.
        live = [r for r in _statute_candidates(c, index)
                if r.get("document_type") == "act" and r["id"] != row["id"]
                and r["_btitle"] == _base(c["name"])
                and law_map.entry(r["id"]).get("status") not in ("repealed",)]
        if live and status == "repealed":
            return {}
    by = [law_map.ref_name(x) for x in refs if x.get("title")]
    out = {"law_status": status, "replaced_by": list(dict.fromkeys(b for b in by if b))[:3]}
    # Replaced on a commencement the administering body reports but whose
    # order is not verified (Cap. 256 and the National Pension Scheme Act,
    # 2026): the badge says so instead of a flat "Repealed".
    if status == "repealed" and refs and all(x.get("reported") for x in refs):
        out["reported"] = True
    return out


# "section 24 of the Immigration and Deportation Act" and Levy's own
# "[Employment Code Act No. 3 of 2019, Section 77]".
_SEC_BEFORE = re.compile(r"(?:section|s\.)\s*(\d{1,3}[A-Z]{0,2})(?:\s*\([^)]*\))*\s+of\s+(?:the\s+)?$", re.I)
_SEC_AFTER = re.compile(r"^[\s,\]\)]{0,3}(?:section|s\.)\s*(\d{1,3}[A-Z]{0,2})", re.I)


def _cited_sections(answer: str, cited: str) -> list[str]:
    """Section numbers the answer attaches to this Act citation."""
    out: list[str] = []
    for m in re.finditer(re.escape(cited), answer):
        for rx, window in ((_SEC_BEFORE, answer[max(0, m.start() - 60):m.start()]),
                           (_SEC_AFTER, answer[m.end():m.end() + 30])):
            hit = rx.search(window)
            if hit and hit.group(1).upper() not in out:
                out.append(hit.group(1).upper())
    return out


def _dead_sections(answer: str, cited: str, row: dict) -> list[dict]:
    """Cited sections of this Act that have been repealed or replaced.

    Amended sections are left out: a badge on every amended section would be
    noise, and the model is told about those before it writes.
    """
    from . import law_map
    out = []
    for sec in _cited_sections(answer, cited):
        st = law_map.section_state(row["id"], sec)
        if not st or st.get("current") not in ("repealed", "replaced"):
            continue
        last = [h for h in st.get("history") or [] if h["op"] == st["current"]][-1]
        sec_rx = rf"(?:\bsections?|\bsec\.|(?<![\w'’])s\.?)\s*{re.escape(st['section'])}(?![\dA-Za-z])"
        # A replaced section is still on the books in new words. An answer
        # that says "section 14, as amended by the 2022 Act" is working from
        # the new wording, and flagging it sent correct answers back for a
        # second round.
        year = str(last.get("by_year") or "")
        current_named = st["current"] == "replaced" and (
            _acknowledged(answer, f"section {st['section']}", ack=_AMEND_ACK, rx=sec_rx)
            or bool(year and re.search(rf"Amendment\)?\s+Act[^\n]{{0,40}}\b{year}\b", answer)))
        out.append({
            "section": st["section"],
            "status": st["current"],
            "by": law_map._amender(last),
            # "section 24 ... was repealed in 2016" is the answer getting it
            # right; the flag then confirms rather than contradicts. Every way
            # of writing the section counts as a mention ("s.24", "Section
            # 24(1)"): an answer that wrote only "s.24" was flagged on 12 Oct
            # 2026 because "section 24" never appeared in it.
            "acknowledged": current_named or _acknowledged(answer, f"section {st['section']}", rx=sec_rx),
        })
    return out


# The answer says the section was changed: it is working from the amendment.
_AMEND_ACK = re.compile(r"amend|substitut|as (?:it )?now (?:reads|stands|provides)|inserted by|current wording|"
                        r"since \d{4}|with effect from", re.I)


def _amended_sections(answer: str, cited: str, row: dict, read_ids: set[str]) -> list[dict]:
    """Cited sections of this Act that a later Act amended.

    The section is still law, so this is not a "dead section". The risk is the
    old wording: on 8 December 2026 an answer gave the age of criminal
    responsibility from section 14 of the Penal Code as it stood before the
    2022 amendment. Each entry says whether the answer names the amendment
    (`acknowledged`) and whether the amending Act was read in this turn
    (`read`); only a section that is neither goes back for a check.
    """
    from . import law_map
    out = []
    for sec in _cited_sections(answer, cited):
        st = law_map.section_state(row["id"], sec)
        if not st or st.get("current") != "amended":
            continue
        hist = [h for h in st.get("history") or [] if h.get("op") == "amended"]
        if not hist:
            continue
        last = hist[-1]
        by = law_map._amender(last)
        year = str(last.get("by_year") or "")
        rx = rf"(?:\bsections?|\bsec\.|(?<![\w'’])s\.?)\s*{re.escape(st['section'])}(?![\dA-Za-z])"
        named = _acknowledged(answer, f"section {st['section']}", ack=_AMEND_ACK, rx=rx)
        if not named and year and re.search(rf"Amendment\)?\s+Act[^\n]{{0,40}}\b{year}\b", answer):
            named = True       # the amending Act itself is cited in the answer
        out.append({"section": st["section"], "by": by, "year": last.get("by_year"),
                    "acknowledged": named, "read": any(h.get("by_id") in read_ids for h in hist if h.get("by_id"))})
    return out


# The answer itself says the case was reversed or departed from.
_NEG_ACK = re.compile(r"revers|overrul|depart|per incuriam|bad law|no longer (?:good )?law|not (?:be )?followed", re.I)


def _case_treatment(answer: str, c: dict, case: dict) -> dict:
    """What the citator knows about a cited case, as verdict fields."""
    from . import citator
    out: dict = {"cited_by": case.get("n", 0)}
    neg = citator.describe(case, limit=0)["negative_treatment"]
    if neg:
        out["treatment"] = [{k: n.get(k) for k in ("treatment", "judgment", "court", "year", "extent", "document_id")}
                            for n in neg]
        near = answer[max(0, c.get("pos", 0) - 300):c.get("end", c.get("pos", 0)) + 400]
        if _NEG_ACK.search(near):
            out["treatment_acknowledged"] = True
    return out


# English statutes Zambian courts apply, usually cited without a year. Those
# the library holds (scripts/ingest_applied_english_acts.py) match by name
# before this list is reached; it still covers the ones not yet held, and a
# citation of the wrong year's Act.
_RECEIVED = {"limitation act", "fatal accidents act", "sale of goods act", "contempt of court act",
             "law reform miscellaneous provisions act 1934"}


# How answers and users shorten an Act's name. The library's titles use the
# long form, so the short one read as "not in the library".
_ALIASES = {
    "anti gbv act": "Anti-Gender-Based Violence Act",
    "gbv act": "Anti-Gender-Based Violence Act",
    "anti gender based violence act": "Anti-Gender-Based Violence Act",
}


# ── what Levy read while answering ──────────────────────────────────────────
#
# The library index can only say whether a document is held under a name it
# recognises. But the answer was written from what the tools returned in this
# turn: judgments read page by page, search matches, official web pages. A
# case that a held judgment quotes, or an instrument read on parliament.gov.zm,
# is not "unverified": Levy read it, and can say where. `evidence` carries that
# text so each not-found citation can be traced to the source it came from.

# "index" is ZambiaLII's judgment index through Laws.Africa: it proves a case
# exists and gives its citation, but holds a summary, not the judgment.
# "leading" is the hand-checked list of leading English and international
# cases (services/leading_cases.py): the case exists and is cited that way.
_SEEN_RANK = {"library": 0, "official": 1, "index": 2, "leading": 3, "institutional": 4, "news": 5, "unofficial": 6}
INDEX_TOOL = "search_case_index"
# Was 3. Over 17 Nov to 8 Dec 2026 the busiest day spent 14 of the 100 daily
# calls, while answers citing five or more unheld cases left some unchecked.
INDEX_LOOKUPS_PER_ANSWER = 6
LIBRARY_LOOKUPS_PER_ANSWER = 8
_PARTY_NOISE = {"the", "and", "of", "ltd", "limited", "plc", "others", "another", "anor", "ors",
                "company", "co", "inc", "zambia", "t", "a", "in", "re", "ex", "parte"}


def evidence_from_tool_calls(tool_calls: list) -> list[dict]:
    """Flatten a turn's tool results into pieces of source text. Never raises.

    Each piece is one thing Levy read: a search match, a page range of one
    document, a fetched web page. A piece knows where it came from (a library
    document id, or a URL and its trust tier), so a citation found in it can
    be shown with its source.
    """
    import json
    from .source_trust import trust_of
    pieces: list[dict] = []

    def add(text: str, tool: str, doc_id=None, title=None, url=None) -> None:
        if not text or len(text) < 20:
            return
        where = "index" if tool == INDEX_TOOL else trust_of(url) if url else "library"
        pieces.append({"tool": tool, "text": _norm(text[:400_000]), "where": where,
                       "document_id": doc_id if not url else None, "title": title, "url": url})

    for tc in tool_calls or []:
        try:
            name = getattr(tc, "name", None) or (tc.get("name") if isinstance(tc, dict) else "") or ""
            result = getattr(tc, "result", None) if not isinstance(tc, dict) else tc.get("result")
            db = (getattr(tc, "db_sources", None) if not isinstance(tc, dict) else tc.get("db_sources")) or []
            web = (getattr(tc, "web_sources", None) if not isinstance(tc, dict) else tc.get("web_sources")) or []
            if not isinstance(result, dict) or "error" in result:
                continue
            rest = dict(result)
            for key, val in list(result.items()):
                if isinstance(val, list) and val and all(isinstance(v, dict) for v in val):
                    rest.pop(key, None)
                    for item in val:
                        add(json.dumps(item, ensure_ascii=False, default=str), name,
                            doc_id=item.get("document_id") or item.get("doc_id"),
                            title=item.get("title") or item.get("act_name") or item.get("case_name")
                            or item.get("judgment") or item.get("name"),
                            url=item.get("url"))
            one_db = db[0] if len(db) == 1 and isinstance(db[0], dict) else {}
            one_web = web[0] if len(web) == 1 and isinstance(web[0], dict) else {}
            add(json.dumps(rest, ensure_ascii=False, default=str), name,
                doc_id=rest.get("document_id") or one_db.get("document_id") or one_db.get("id"),
                title=rest.get("title") or one_db.get("title") or one_web.get("title"),
                url=rest.get("url") or one_web.get("url"))
        except Exception:  # noqa: BLE001
            continue
    return pieces


def _party_tokens(party: str) -> list[str]:
    toks = [t for t in _norm(party).split() if t not in _PARTY_NOISE and not t.isdigit()]
    return toks[:2] or _norm(party).split()[:2]


def _word_at(tok: str, hay: str, start: int = 0) -> int:
    m = re.search(r"(?<![a-z0-9])" + re.escape(tok) + r"(?![a-z0-9])", hay[start:])
    return start + m.start() if m else -1


def _case_in(a: list[str], b: list[str], hay: str) -> bool:
    """Both parties named close together, the first before the second."""
    if not a or not b:
        return False
    at = 0
    while True:
        i = _word_at(a[0], hay, at)
        if i < 0:
            return False
        win = hay[i:i + 260]
        if all(_word_at(t, win[:110]) >= 0 for t in a):
            j = _word_at(b[0], win, len(a[0]))
            if j > 0 and all(_word_at(t, win, max(0, j - 40)) >= 0 for t in b):
                return True
        at = i + len(a[0])


_GENERIC_SIDE = {"people", "attorney", "general", "dpp", "state", "republic", "director", "public", "prosecutions"}


_CAUSE_NO = re.compile(r"\b0*(\d{1,4})\s*(?:of|/)\s*((?:19|20)\d{2})\b")


def _numbers_conflict(cite: str, title: str) -> bool:
    """Both carry a cause number ("116 of 2018") and none of them agree."""
    a, b = set(_CAUSE_NO.findall(cite or "")), set(_CAUSE_NO.findall(title or ""))
    return bool(a and b and not (a & b))


def _too_generic(a: list[str], b: list[str]) -> bool:
    """A generic side ("The People", "Attorney General") needs a full name on
    the other, or "Zulu v The People" is found in every appeal by a Zulu."""
    for side, other in ((a, b), (b, a)):
        if not (set(side) - _GENERIC_SIDE) and len([t for t in other if t not in _GENERIC_SIDE]) < 2:
            return True
    return False


def _library_named(c: dict, index: list[dict]) -> dict | None:
    """A held document whose text names this case, found by keyword search.

    Covers what the turn's own evidence cannot: a case quoted inside a held
    judgment and cited again later in the chat, or a judgment the library
    files under a bare cause number. One search per citation, so the caller
    rations it. A generic side ("The People", "Attorney General") needs a
    full name on the other, or "Zulu v The People" would be found in every
    criminal appeal by a Zulu.
    """
    try:
        a, b = _party_tokens(c["a"]), _party_tokens(c["b"])
        if _too_generic(a, b) or len(a) + len(b) < 3:
            return None
        from ..config import get_settings
        from ..db.supabase import search_keyword
        rpc = getattr(get_settings(), "hybrid_keyword_rpc", None) or "search_legal_chunks_keyword_v2"
        rows = search_keyword(" ".join(a + b), None, 8, rpc_name=rpc)
        for r in rows:
            if _case_in(a, b, _norm(r.get("content") or "")):
                doc = r.get("document_id")
                held = next((x for x in index if x["id"] == doc), None)
                if not held:   # not a public library document
                    continue
                out = {"in": "library", "tool": "library_text", "document_id": doc,
                       "title": held.get("short_name") or held.get("title")}
                if r.get("page_start"):
                    out["page"] = r["page_start"]
                return out
    except Exception:  # noqa: BLE001
        return None
    return None


def _seen_in_index_title(c: dict, tokens: list[str], evidence: list[dict]) -> dict | None:
    cited_years = set(re.findall(r"\b((?:19|20)\d{2})\b", c.get("cite") or ""))
    for e in evidence:
        if e.get("where") != "index" or not e.get("title"):
            continue
        title = _norm(e["title"])
        listed_years = set(re.findall(r"\b((?:19|20)\d{2})\b", e["title"]))
        if all(_word_at(t, title) >= 0 for t in tokens) and not (cited_years and listed_years
                                                                 and not (cited_years & listed_years)):
            out = {"in": "index", "tool": e["tool"], "title": e["title"]}
            if e.get("url"):
                out["url"] = e["url"]
            return out
    return None


def _seen(c: dict, evidence: list[dict]) -> dict | None:
    """Where, in what Levy read this turn, the cited authority is named."""
    if not evidence:
        return None
    if c["kind"] == "case":
        a, b = _party_tokens(c["a"]), _party_tokens(c["b"])
        if len(a) + len(b) < 2:
            return None
        if _too_generic(a, b):
            # "Attorney-General v Gandala (1971)" proves nothing by its words
            # turning up near each other in a judgment. A ZambiaLII index
            # entry is different: it is one case's own title, so the names in
            # it, with the year agreeing, are that case.
            return _seen_in_index_title(c, a + b, evidence)
        hit = lambda hay: _case_in(a, b, hay)  # noqa: E731
    else:
        name = _norm(re.sub(r"\b(?:19|20)\d{2}\b", " ", _ALIASES.get(_norm(c["name"]), c["name"])))
        if len([t for t in name.split() if t not in _WEAK_TOKENS]) < 2:
            return None
        hit = lambda hay: name in hay  # noqa: E731
    best = None
    for e in evidence:
        if not hit(e["text"]):
            continue
        if best is None or _SEEN_RANK.get(e["where"], 9) < _SEEN_RANK.get(best["where"], 9):
            best = e
    if not best:
        return None
    out = {"in": best["where"], "tool": best["tool"]}
    for k in ("document_id", "title", "url"):
        if best.get(k):
            out[k] = best[k]
    return out


# The answer itself says it could not stand behind this authority. That is the
# behaviour we want, so the panel confirms it instead of warning about it.
_DISCLAIM = re.compile(
    r"unverified|not (?:been )?(?:able to )?verif(?:y|ied)|ha(?:ve|s) not (?:read|verified|seen|checked)"
    r"|(?:could not|couldn't|cannot|can't|unable to|did not|didn't) (?:find|verify|confirm|locate|trace|open|read|retrieve|access|obtain)"
    r"|not (?:in|held in|part of) (?:my|the|levy'?s) (?:case[- ]law )?library|(?:do|does) not hold|not held|holds no"
    r"|found no\b|nothing (?:came back|on point|under that name)|no (?:such )?(?:judgment|case|act|record|report)"
    r"[^.\n]{0,40}(?:under|by|with) that (?:name|title)"
    r"|only seen (?:it|them|these|this)?\s*named|(?:not|never) (?:rely|cite|drop)|do not (?:rely|cite|drop)"
    r"|check (?:it|them|this|these|the original|the citation)[^.\n]{0,40}before|verify (?:it|them|this|these|each)?"
    r"\s*(?:against|before)|may be styled|won'?t describe|will not describe|cannot describe|as i described them",
    re.I)


def _disclaimed(clean: str, c: dict) -> bool:
    """The sentence naming the authority, or the one after it, disowns it."""
    any_mention = c["kind"] == "case"
    if any_mention:
        # Any mention disowning the case counts: the correction that follows a
        # failed source check names it a second time, further down.
        words = lambda t: r"[\s\u2039\u203a]+".join(re.escape(w) for w in t.split())  # noqa: E731
        rx = words(c["a"]) + r"[\s\u2039\u203a]+vs?\.?\s+" + words(c["b"])
        spans = [(m.start(), m.end()) for m in re.finditer(rx, clean, re.I)] \
            or [(c.get("pos", 0), c.get("end", c.get("pos", 0)))]
    else:
        rx = r"\s+".join(re.escape(w) for w in c["name"].split())
        spans = [(m.start(), m.end()) for m in re.finditer(rx, clean, re.I)]
    if not spans:
        return False
    verdicts = []
    for start, end in spans:
        left = max(clean.rfind("\n", 0, start), clean.rfind(". ", 0, start)) + 1
        nl = clean.find("\n", end)
        line_end = nl if nl >= 0 else len(clean)
        # The rest of this line, then the sentence that follows. A list of
        # doubtful cases is disowned by the line before or after the list, so
        # sibling list items are skipped in both directions.
        item = re.compile(r"\s*(?:[-•]|\d+[.)])\s")
        after = [ln for ln in clean[line_end:line_end + 1500].split("\n") if ln.strip()]
        nxt = next((ln for ln in after if not item.match(ln)), "")
        ls = clean.rfind("\n", 0, start) + 1
        lead = ""
        if item.match(clean[ls:line_end]):
            before = [ln for ln in clean[max(0, ls - 1500):ls].split("\n") if ln.strip()]
            lead = next((ln for ln in reversed(before) if not item.match(ln)), "")
        window = lead + " " + clean[max(0, left - 120):line_end] + " " + nxt
        verdicts.append(bool(_DISCLAIM.search(window)))
    return any(verdicts) if any_mention else all(verdicts)


_CHECK_HEADING = re.compile(r"^[ \t]*(?:#{1,6}\s*)?\**\s*Source check\s*\**:?[ \t]*$", re.I | re.M)


def mark_checked(verdicts: list[dict], text: str) -> list[dict]:
    """Flag the citations the closing "Source check" section went back to.

    The draft above that section still reads as it was written, so a badge on
    it would keep warning about something the answer has since corrected. The
    panel shows these as checked again, and points at the section.
    """
    heads = list(_CHECK_HEADING.finditer(text or ""))
    if not heads:
        return verdicts
    section = _norm((text or "")[heads[-1].end():])
    for v in verdicts or []:
        name = re.sub(r"[\(\[].*$", "", v.get("text") or "")
        toks = [t for t in _norm(name).split() if t not in _PARTY_NOISE | _WEAK_TOKENS | {"v", "vs"} and not t.isdigit()][:3]
        if toks and all(_word_at(t, section) >= 0 for t in toks):
            v["checked"] = True
    return verdicts


# ── the source check ────────────────────────────────────────────────────────
#
# What a finished draft still owes the reader. Each problem is something a
# careful lawyer would stop on: an authority nothing stands behind, dead law
# stated as live, a quotation the source does not contain, a case later
# overturned. The agent sends these back to the model once, to check in the
# library and on the official web and then correct the answer.

def gate_problems(verdicts: list[dict]) -> list[dict]:
    out: list[dict] = []
    for v in verdicts or []:
        text = v.get("text") or ""
        if v.get("status") == "not_found":
            seen = v.get("seen") or {}
            if seen.get("conflict") and not v.get("disclaimed"):
                # The case is real, but not under the number or year the answer gave.
                out.append({"text": text, "kind": v["kind"], "problem": "citation_differs",
                            "detail": (f"The law reports cite this case as {seen.get('title')}, {seen.get('citation')}"
                                       if seen.get("in") == "leading" else
                                       f"ZambiaLII lists this case as {seen.get('title')}")})
                continue
            if v.get("foreign") or v.get("disclaimed") or seen:
                continue
            known = v.get("known")
            if known and not known.get("year_conflict"):
                continue
            if known:
                out.append({"text": text, "kind": v["kind"], "problem": "citation_differs",
                            "detail": f"Courts cite this case as {known.get('name')}"
                                      + (f", {known['citation']}" if known.get("citation") else "")})
            else:
                out.append({"text": text, "kind": v["kind"], "problem": "unverified",
                            "detail": ("ZambiaLII's index does not list a case under these names"
                                       if v.get("index_checked") else "")})
            continue
        if v.get("law_status") in ("repealed", "not in force") and not v.get("acknowledged"):
            by = ", ".join(v.get("replaced_by") or [])
            out.append({"text": text, "kind": "statute",
                        "problem": "repealed" if v["law_status"] == "repealed" else "not_in_force",
                        "detail": (f"replaced by {by}" if by else "")})
        for d in v.get("section_status") or []:
            if not d.get("acknowledged"):
                out.append({"text": f"{text}, section {d.get('section')}", "kind": "statute", "problem": "dead_section",
                            "detail": f"{d.get('status') or 'repealed'} by {d.get('by') or 'a later Act'}"})
        for d in v.get("section_amended") or []:
            if not d.get("acknowledged") and not d.get("read"):
                out.append({"text": f"{text}, section {d.get('section')}", "kind": "statute", "problem": "amended_section",
                            "detail": f"amended by {d.get('by') or 'a later Act'}"})
        if v.get("treatment") and not v.get("treatment_acknowledged"):
            t = v["treatment"][0]
            out.append({"text": text, "kind": "case", "problem": "treatment",
                        "detail": f"{t.get('treatment')} in {t.get('judgment')}"})
        for q in v.get("quotes") or []:
            if q.get("status") in ("not_found", "elsewhere"):
                out.append({"text": text, "kind": v.get("kind"), "problem": "quote",
                            "detail": (q.get("quote") or "")[:160]})
    return out


# A named source Levy does not hold: its text may be on an official site.
_MISS_SOURCE = re.compile(
    r"(?:is|are|was|were) not (?:in|held in|part of) (?:my|the|levy'?s) (?:case[- ]law )?library"
    r"|library (?:does not|doesn't) (?:hold|have|contain)\b|i (?:do|did) not hold\b"
    r"|(?:did not|didn't|could not|couldn't|cannot|can't|unable to) (?:find|retrieve|locate|open|read) "
    r"(?:the |a |any )?(?:text|wording|statutory instrument|instrument|judgment|order|rules?|regulations?|act|gazette"
    r"|commencement order|law report)\b", re.I)
# No authority found at all. Only when it is the answer's headline: a caveat
# deep in a full answer ("I found no case on this exact point") is honesty,
# not a failed search.
_MISS_AUTHORITY = re.compile(
    r"(?:did not|didn't|could not|couldn't|cannot|can't|unable to) (?:find|locate|trace) "
    r"(?:an? |any )?(?:zambian )?(?:authority|case|judgment|decision|precedent)"
    r"|i (?:found|have) no (?:authority|case|judgment|precedent)|holds no judgment", re.I)
WEB_TOOLS = frozenset({"gov_search", "web_search", "web_fetch", "fetch_web_pdf", "web_crawl", "news_search"})


def missed_without_web(text: str, tool_names: list[str]) -> bool:
    """The answer reports a library miss, and nothing online was tried.

    10 Nov 2026: a law-firm user asked for authority on garnishee proceedings,
    the library held none, and the answer said so and stopped. The official
    web was never searched, and the user asked twice more.
    """
    if WEB_TOOLS & set(tool_names or []):
        return False
    clean = _clean(text or "")
    return bool(_MISS_SOURCE.search(clean) or _MISS_AUTHORITY.search(clean[:500]))


def source_check_message(problems: list[dict], missed: bool) -> str:
    """The instruction sent back to the model after a draft fails the check."""
    lines = ["AUTOMATIC SOURCE CHECK (from Levy's verifier, not from the user). Your answer above is already on "
             "the reader's screen. Before it stands, these points need checking:"]
    label = {
        "unverified": "Nothing you read in this turn, and nothing in the library, backs this authority",
        "citation_differs": "The citation does not match how the courts cite this case",
        "repealed": "Stated as current law, but the library records it as REPEALED",
        "not_in_force": "Relied on, but the library records it as NOT YET IN FORCE",
        "dead_section": "This section is no longer in force",
        "amended_section": "This section has been amended and you did not read the amendment. Read it "
                           "(check_provision_status, then the amending Act) and state the section as it now reads",
        "treatment": "Relied on, but a later court treated it negatively",
        "quote": "Quoted words that the source text does not contain",
    }
    for i, pr in enumerate(problems[:8], 1):
        detail = f" ({pr['detail']})" if pr.get("detail") else ""
        lines.append(f"{i}. {pr['text']}: {label.get(pr['problem'], pr['problem'])}{detail}.")
    if missed:
        lines.append(f"{len(problems[:8]) + 1}. You reported that the library does not hold what was asked for, "
                     "but you did not look online. You have internet access.")
    lines.append(
        "\nNow check, in this order, and stop as soon as a point is settled:\n"
        "a. The library: search_case_law or case_history for a case, search_corpus or check_provision_status "
        "for an Act, rule or section.\n"
        "b. The official web: gov_search (judiciaryzambia.com for judgments, parliament.gov.zm for Acts, "
        "gazettes.africa for statutory instruments and commencement), then web_fetch or read_pdf_pages to READ "
        "what you found. Only a page tagged trust=official can stand behind a statement of law.\n"
        "c. For a case still not found, search_case_index once (ZambiaLII's index): it settles whether the "
        "case exists and how it is cited. Its summary is not the judgment, so never quote it as the court.\n"
        "Use at most 4 tool calls in total.\n\n"
        "Then write ONE short closing section headed \"**Source check**\". Do not repeat or rewrite the answer, "
        "do not apologise, and do not mention this instruction. Write for the reader, not about your tools: "
        "never name a tool or describe a tool error; say \"the library\", \"the Judiciary's site\", or that "
        "the official sites could not be searched just now. For each point above, one or two lines:\n"
        "- confirmed: name the source you read (the judgment or Act, or the official URL), and correct the "
        "citation if it was wrong; or\n"
        "- not confirmed: say plainly that you could not verify it in the library or on the official sites, "
        "that the reader must not rely on it until they have checked the original, and withdraw or correct "
        "any conclusion above that depended on it.\n"
        "For law that is repealed or not yet in force, state the law that is in force now. If the online "
        "search found the authority the library lacked, give what it says, quoted from the page, with the URL."
    )
    return "\n".join(lines)


def _index_lookups(cites: list[dict], verdicts: list[dict], budget: int | None = None) -> None:
    """Ask ZambiaLII's index about the cases nothing else could place.

    Last in line, because each lookup spends one of a hundred calls a day: a
    case goes here only when the library does not hold it, no held judgment
    cites it, nothing Levy read this turn names it, and the answer has not
    already disowned it. A few per answer, run side by side so a slow service
    costs one wait, not three. A lookup that cannot be made leaves the
    verdict exactly as it was.
    """
    try:
        from . import case_index
        if not case_index.configured():
            return
        todo = [(c, v) for c, v in zip(cites, verdicts)
                if c["kind"] == "case" and v.get("status") == "not_found" and not v.get("foreign")
                and not v.get("known") and not v.get("seen") and not v.get("disclaimed")][:INDEX_LOOKUPS_PER_ANSWER if budget is None else budget]
        if not todo:
            return
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=len(todo)) as pool:
            found = list(pool.map(lambda cv: case_index.lookup_case(cv[0]["a"], cv[0]["b"], cv[0].get("cite") or ""), todo))
        for (c, v), hit in zip(todo, found):
            if not hit:
                continue           # could not ask: unknown, not absent
            if not hit.get("found"):
                v["index_checked"] = True   # asked, and ZambiaLII does not list it
                continue
            seen = {"in": "index", "tool": "case_index", "title": hit["title"], "url": hit.get("url") or ""}
            for k in ("citation", "court", "date"):
                if hit.get(k):
                    seen[k] = hit[k]
            if hit.get("conflict"):
                seen["conflict"] = True
            v["seen"] = seen
    except Exception:  # noqa: BLE001 — the index is a bonus check, never a dependency
        return


def audit_answer(text: str, evidence: list[dict] | None = None, *, limit: int | None = 20,
                 library_lookups: int | None = None, index_lookups: int | None = None) -> list[dict]:
    """Return per-citation verdicts for an answer. Never raises.

    `limit` and the two lookup budgets are an answer's by default. A lawyer's
    own document (see authority_check) cites far more than an answer does.

    `evidence` is what the tools returned while the answer was written (see
    evidence_from_tool_calls). With it, an authority the library does not hold
    under that name can still be traced to the source Levy read.
    """
    try:
        from . import citator, leading_cases
        from .quote_check import check_quotes
        cites = extract_citations(text or "", limit=limit)
        if not cites:
            return []
        clean = _clean(text or "")
        index = _load_index()
        out, rows = [], []
        read_ids = {str(e["document_id"]) for e in evidence or [] if isinstance(e, dict) and e.get("document_id")}
        # library text searches this answer may still spend
        lookups = LIBRARY_LOOKUPS_PER_ANSWER if library_lookups is None else library_lookups
        for c in cites:
            foreign = bool(c.get("foreign"))
            row = None
            held_case = None
            if foreign and c["kind"] == "statute":
                # "the Limitation Act 1939 (UK)" is foreign by its label, but
                # the library holds it as an English Act applied in Zambia.
                bare = re.sub(r"^(?:English|UK|United Kingdom|British)\s+", "", c["name"])
                row = _match_statute(dict(c, name=bare, text=c["text"].replace(c["name"], bare, 1)),
                                     [r for r in index if APPLIED_ENGLISH in (r.get("title") or "")])
                foreign = row is None
            elif not foreign:
                if c["kind"] == "case":
                    row = _match_case(c, index)
                    if row is None:
                        # Library titles are often a bare cause number ("APP No.
                        # 13 of 2025"), so the parties are not in the index. The
                        # citator read every held judgment's own heading.
                        hit = citator.lookup(c["a"], c["b"], c.get("cite") or "")
                        doc = hit and not hit["year_conflict"] and hit["case"].get("doc")
                        if doc:
                            cand = next((r for r in index if r["id"] == doc), None) or {
                                "id": doc, "title": citator.judgment(doc).get("t") or hit["case"].get("name")}
                            # "Appeal No. 116/2018" is not the held "APP No. 268
                            # of 2020" between the same parties: a cause number
                            # that disagrees means another judgment.
                            if not _numbers_conflict(c.get("cite") or "", cand.get("title") or ""):
                                held_case, row = hit["case"], cand
                else:
                    alias = _ALIASES.get(_norm(c["name"]))
                    row = _match_statute(dict(c, name=alias) if alias else c, index)
            rows.append(row)
            if row:
                verdict = {"text": c["text"], "kind": c["kind"], "status": "verified",
                           "document_id": row["id"], "title": row.get("title")}
                if c["kind"] == "statute":
                    # The badge says the Act is in the library; this says
                    # whether it is still law.
                    verdict.update(_law_status(c, row, index))
                    if verdict.get("law_status") == "repealed" and _acknowledged(text, c["text"]):
                        verdict["acknowledged"] = True
                    elif verdict.get("law_status") == "not in force" and _acknowledged_pending(text, c["text"]):
                        verdict["acknowledged"] = True
                    # The Act can be in force while the section cited from it
                    # is not.
                    dead = _dead_sections(text, c["text"], row)
                    if dead:
                        verdict["section_status"] = dead
                    amended = _amended_sections(text, c["text"], row, read_ids)
                    if amended:
                        verdict["section_amended"] = amended
                else:
                    case = citator.for_document(row["id"])
                    if case:
                        verdict.update(_case_treatment(clean, c, case))
                out.append(verdict)
            else:
                verdict = {"text": c["text"], "kind": c["kind"], "status": "not_found"}
                if c["kind"] == "statute" and not foreign:
                    # English Acts Zambia applies as received law: the Sale of
                    # Goods Act 1893 under the English Law (Extent of
                    # Application) Act, the Limitation Act 1939 through Cap. 72.
                    # Shown as outside the Zambian library, not as missing.
                    year = _cited_year(c)
                    foreign = bool(year and year < 1964) or _norm(c["name"]) in _RECEIVED
                if c["kind"] == "statute":
                    # "the Limitation Act 1980": Zambia applies the 1939 Act of
                    # that name, and the library holds it. Say which, so the
                    # reader is told more than "foreign".
                    applied = _match_statute_named(
                        {k: v for k, v in dict(c, text=c["name"]).items()},
                        [r for r in index if APPLIED_ENGLISH in (r.get("title") or "")])
                    if applied and _cited_year(c) and _doc_year(applied) and _cited_year(c) != _doc_year(applied):
                        verdict["applied_instead"] = {
                            "document_id": applied["id"],
                            "title": (applied.get("title") or "").replace(" " + APPLIED_ENGLISH, "")}
                if foreign:
                    verdict["foreign"] = True
                else:
                    seen = _seen(c, evidence or [])
                    if seen:
                        verdict["seen"] = seen
                    if _disclaimed(clean, c):
                        verdict["disclaimed"] = True
                if c["kind"] == "case":
                    # Not held, but perhaps cited by judgments Levy does hold:
                    # then it is real, and they say how it is cited and used.
                    hit = citator.lookup(c["a"], c["b"], c.get("cite") or "")
                    if hit:
                        case = hit["case"]
                        known = {"name": case["name"], "cited_by": case.get("n", 0),
                                 "citation": (case.get("cites") or [None])[0]}
                        if hit["year_conflict"]:
                            known["year_conflict"] = True
                        verdict["known"] = known
                        verdict.update({k: v for k, v in _case_treatment(clean, c, case).items() if k != "cited_by"})
                    elif not foreign and lookups > 0 and not verdict.get("seen") and not verdict.get("disclaimed"):
                        lookups -= 1
                        named = _library_named(c, index)
                        if named:
                            verdict["seen"] = named
                    # A leading English or international case: not held and not
                    # on ZambiaLII, but real, with a citation checked by hand.
                    # A page Levy read this turn, or held judgments citing it,
                    # say more, so they keep their place.
                    if not verdict.get("seen") and not verdict.get("known"):
                        lead = leading_cases.find(c["a"], c["b"], c["text"])
                        if lead:
                            verdict["seen"] = leading_cases.seen(lead)
                out.append(verdict)
        _index_lookups(cites, out, index_lookups)
        # Quotations checked against the section or judgment they are attributed
        # to. Every citation in the answer takes part in attribution, so a
        # quotation from the 21st authority is not pinned on an earlier one.
        everything = extract_citations(text or "", limit=None)
        keys = {(c["kind"], c["text"]): i for i, c in enumerate(cites)}
        all_rows = [rows[keys[(c["kind"], c["text"])]] if (c["kind"], c["text"]) in keys else None for c in everything]
        # An Act matched despite a different year ("Cyber Crimes Act, 2025" to
        # the 2021 Act) is not the text the answer quoted.
        all_rows = [None if (r and c["kind"] == "statute" and _cited_year(c) and _doc_year(r)
                             and _cited_year(c) != _doc_year(r)) else r for c, r in zip(everything, all_rows)]
        for j, quotes in check_quotes(clean, everything, all_rows).items():
            i = keys.get((everything[j]["kind"], everything[j]["text"]))
            if i is not None:
                out[i].setdefault("quotes", []).extend(quotes)
        return out
    except Exception:  # noqa: BLE001 — the audit must never break an answer
        return []
