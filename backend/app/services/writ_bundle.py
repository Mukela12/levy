"""A writ action, ready to file: the papers Order VI rule 1 asks for, in one bundle.

Since 19 June 2020 (SI 58 of 2020, substituting Order VI r.1 of the High Court
Rules, Cap. 27) an action in the High Court begins by a writ of summons
"endorsed and accompanied by":

    (a) a statement of claim;
    (b) list and description of documents to be relied on at trial;
    (c) list of witnesses to be called by the plaintiff at trial; and
    (d) letter of demand whose receipt shall be acknowledged by the defendant
        or an affidavit of service attesting to the service of the letter of
        demand, which shall set out the claim and circumstances surrounding
        the claim in detail.

and r.1(2): "A writ of summons which is not accompanied by the documents under
sub-rule (1) shall not be accepted." Judgments in Levy's library show actions
dismissed over (d) alone. So the bundle is built around that list, and its
index says which paragraph each paper answers.

The writ follows the prescribed forms in the First Schedule to Cap. 27 (H.C.
Civ. 2 for the Principal Registry, H.C. Civ. 3 for a District Registry), read
from the Act in the library. What the registry writes at issue (the date, the
seal, the Chief Justice's name) is left as a line, not as a blank for the
advocate. What only the advocate knows is a [BLANK], so the tool can list it.

The number of days for appearance is printed on the writ. Levy's library does
not hold the rule that fixes it by distance (see deadlines.py), so it is a
blank unless the advocate gives it.

These functions return HTML for pdf_tools.pdf_generate_legal. The handler in
tools.py supplies the pieces shared with the other drafting tools (the
caption, the signing block) so every court paper is set the same way.
"""
from __future__ import annotations

import html
import re

LINE = '<span class="rule" style="width:13em"></span>'
DOTS = "................................"        # what the registry writes at issue
SHORT_DOTS = "............"

RULE = "Order VI r.1(1), High Court Rules (Cap. 27), as substituted by SI 58 of 2020"

DEMAND_STATES = ("acknowledged", "served", "not_sent")


def _e(s) -> str:
    return html.escape(str(s or "").strip(), quote=False)


def _num_words(n: int) -> str:
    words = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
             "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen",
             "nineteen", "twenty", "twenty-one", "twenty-two", "twenty-three", "twenty-four", "twenty-five",
             "twenty-six", "twenty-seven", "twenty-eight", "twenty-nine", "thirty"]
    return f"{words[n]} ({n})" if 0 <= n < len(words) else str(n)


def _sentence(t: str) -> str:
    t = re.sub(r"\s+", " ", str(t or "")).strip()
    if t and not t.endswith((".", ":", ";", "?", "!")):
        t += "."
    return t[:1].upper() + t[1:] if t else t


def _in_prose(names: str) -> str:
    parts = [p.strip() for p in re.split(r"\s*(?:\n|;)\s*", names or "") if p.strip()]
    if len(parts) <= 1:
        return (names or "").strip()
    return ", ".join(parts[:-1]) + " and " + parts[-1]


def is_district(court_division: str | None) -> bool:
    from .pdf_tools import court_lines
    return any(ln == "AT THE DISTRICT REGISTRY" for ln in court_lines(court_division)[0])


def part(inner: str) -> str:
    """One paper of the bundle, starting on a page of its own."""
    return f'<div class="doc-part">{inner}</div>'


# ─── the writ (First Schedule, H.C. Civ. 2 and 3) ────────────────────────────

def writ(*, heading: str, court_division: str, defendant: str, defendant_address: str | None,
         plaintiff: str, plaintiff_address: str | None, claims: list[str], appearance_days: int | None,
         issued_by: str, issued_by_address: str | None, in_person: bool) -> str:
    district = is_district(court_division)
    days = _num_words(appearance_days) if appearance_days else "[NUMBER OF DAYS FOR APPEARANCE]"
    where = ("at the above-mentioned District Registry of the High Court for Zambia" if district
             else "at the Principal Registry, High Court for Zambia, Lusaka")
    claim_items = "".join(f"<li>{_e(_sentence(c))}</li>" for c in claims)
    if in_person:
        issued = (f"<p>This writ was issued by <strong>{_e(_in_prose(plaintiff))}</strong>, the Plaintiff in person, "
                  f"whose address for service is {_e(plaintiff_address) or '[PLAINTIFF ADDRESS FOR SERVICE]'}.</p>")
    else:
        issued = (f"<p>This writ was issued by <strong>{_e(issued_by) or '[FIRM NAME]'}</strong> of "
                  f"{_e(issued_by_address) or '[FIRM ADDRESS FOR SERVICE]'}, Advocates for the said Plaintiff, "
                  f"who resides at {_e(plaintiff_address) or '[PLAINTIFF RESIDENTIAL ADDRESS]'}.</p>")
    return part("".join([
        heading,
        '<div class="doc-title">WRIT OF SUMMONS</div>',
        f'<p class="pursuant">(For issue from {"a District Registry" if district else "the Principal Registry"})</p>',
        f"<p><strong>To:</strong> {_e(_in_prose(defendant))}<br/>of {_e(defendant_address) or '[DEFENDANT ADDRESS]'}</p>",
        "<p>You are commanded in the President's name that within "
        f"{days} days after the service of this writ on you, inclusive of the day of such service, you do cause "
        f"an appearance to be entered for you in an action at the suit of <strong>{_e(_in_prose(plaintiff))}</strong>; "
        "and take notice that in default of your so doing the plaintiff may proceed therein, and judgment may be "
        "given in your absence.</p>",
        f"<p>Witness the Honourable {DOTS}, Chief Justice of Zambia.</p>",
        f"<p>Dated the {SHORT_DOTS} day of {DOTS} 20{SHORT_DOTS}.</p>",
        '<p class="re-line"><strong>MEMORANDUM TO BE SUBSCRIBED ON THE WRIT</strong></p>',
        '<ol>',
        "<li>This writ is to be served within twelve calendar months from the date thereof, or, if renewed, within "
        "six calendar months from the date of the last renewal, including the day of such date, and not afterwards.</li>",
        "<li>The defendant (or defendants) may appear hereto by entering an appearance (or appearances) either "
        f"personally or by Advocate {where}.</li>",
        "</ol>",
        '<p class="re-line"><strong>ENDORSEMENTS TO BE MADE ON THE WRIT BEFORE ISSUE THEREOF</strong></p>',
        "<p>The Plaintiff's claim is for:</p>",
        f"<ol>{claim_items}</ol>",
        "<p>Particulars of the claim are set out in the Statement of Claim filed herewith.</p>",
        issued,
        '<p class="re-line"><strong>ENDORSEMENTS TO BE MADE WITHIN THREE DAYS AFTER SERVICE</strong></p>',
        f"<p>This writ was served by me at {DOTS} on the Defendant on the {SHORT_DOTS} day of {DOTS} 20{SHORT_DOTS}.</p>",
        f"<p>Signed: {DOTS}<br/>Address: {DOTS}</p>",
    ]))


# ─── statement of claim ──────────────────────────────────────────────────────

def statement_of_claim(*, heading: str, plaintiff_description: str | None, defendant_description: str | None,
                       plaintiff: str, defendant: str, facts: list[str], claims: list[str], demand_date: str | None,
                       dated: str, signing: str, served: str) -> str:
    who_p = _sentence(plaintiff_description) if plaintiff_description else (
        f"The Plaintiff, {_in_prose(plaintiff)}, is [DESCRIPTION OF THE PLAINTIFF] of [PLAINTIFF ADDRESS].")
    who_d = _sentence(defendant_description) if defendant_description else (
        f"The Defendant, {_in_prose(defendant)}, is [DESCRIPTION OF THE DEFENDANT] of [DEFENDANT ADDRESS].")
    paras = [who_p, who_d] + [_sentence(f) for f in facts if str(f or "").strip()]
    paras += demand_paragraph(facts, demand_date)
    return part("".join([
        heading,
        '<div class="doc-title">STATEMENT OF CLAIM</div>',
        '<ol class="facts">' + "".join(f"<li>{_e(p)}</li>" for p in paras) + "</ol>",
        "<p><strong>WHEREFORE</strong> the Plaintiff claims against the Defendant:</p>",
        '<ol type="i">' + "".join(f"<li>{_e(_sentence(c))}</li>" for c in claims) + "</ol>",
        f'<div class="keep">{dated}{signing}</div>', served,
    ]))


# ─── the two lists ───────────────────────────────────────────────────────────

def list_of_documents(*, heading: str, documents: list[dict], dated: str, signing: str, served: str) -> str:
    rows = "".join(
        f"<tr><td>{i}</td><td>{_e(d.get('description')) or '[DESCRIPTION OF DOCUMENT]'}</td>"
        f"<td>{_e(d.get('date')) or ''}</td></tr>"
        for i, d in enumerate(documents, start=1))
    if not rows:
        rows = "<tr><td>1</td><td>[DESCRIPTION OF DOCUMENT]</td><td>[DATE]</td></tr>"
    return part("".join([
        heading,
        '<div class="doc-title">LIST AND DESCRIPTION OF DOCUMENTS TO BE RELIED ON AT TRIAL</div>',
        "<p>The following is the list and description of the documents the Plaintiff intends to rely on at the trial "
        "of this action:</p>",
        "<table><tr><th>No.</th><th>Description of document</th><th>Date</th></tr>" + rows + "</table>",
        f'<div class="keep">{dated}{signing}</div>', served,
    ]))


def list_of_witnesses(*, heading: str, witnesses: list[dict], dated: str, signing: str, served: str) -> str:
    items = []
    for w in witnesses:
        name = _e(w.get("name")) or "[NAME OF WITNESS]"
        about = _e(w.get("about"))
        items.append(f"<li><strong>{name}</strong>{', ' + about if about else ''}</li>")
    if not items:
        items = ["<li><strong>[NAME OF WITNESS]</strong></li>"]
    return part("".join([
        heading,
        '<div class="doc-title">LIST OF WITNESSES TO BE CALLED BY THE PLAINTIFF AT TRIAL</div>',
        "<p>The Plaintiff intends to call the following witnesses at the trial of this action:</p>",
        "<ol>" + "".join(items) + "</ol>",
        f'<div class="keep">{dated}{signing}</div>', served,
    ]))


# ─── the letter of demand: proof that it was received ────────────────────────

def demand_sheet(*, short_title: str, demand_date: str | None, acknowledged_on: str | None) -> str:
    """Stands in front of the acknowledged copy of the letter in the bundle."""
    return part("".join([
        '<div class="exhibit-sheet">',
        f'<p class="short-title">{_e(short_title)}</p>' if short_title else "",
        '<div class="mark">LETTER OF DEMAND</div>',
        f"<p>Copy of the Plaintiff's letter of demand dated {_e(demand_date) or '[DATE OF LETTER OF DEMAND]'}, "
        f"receipt of which was acknowledged by the Defendant on {_e(acknowledged_on) or '[DATE OF ACKNOWLEDGMENT]'}.</p>",
        f'<p class="exhibit-note">Filed under {RULE}, paragraph (d). Place the acknowledged copy behind this sheet.</p>',
        "</div>",
    ]))


def affidavit_of_service(*, heading: str, plaintiff: str, defendant: str, demand_date: str | None,
                         server_name: str | None, server_address: str | None, server_occupation: str | None,
                         served_on: str | None, served_how: str | None, served_where: str | None,
                         sworn_at: str, year: int, short_title: str) -> str:
    name = _e(server_name) or "[NAME OF PERSON WHO SERVED THE LETTER]"
    facts = [
        f"THAT I am the person who served the letter of demand referred to below, and the facts deposed to herein are "
        f"within my personal knowledge.",
        f"THAT on {_e(served_on) or '[DATE OF SERVICE]'} I served the letter of demand dated "
        f"{_e(demand_date) or '[DATE OF LETTER OF DEMAND]'}, written on behalf of {_e(_in_prose(plaintiff))}, on "
        f"{_e(_in_prose(defendant))} by {_e(served_how) or '[HOW IT WAS SERVED, E.G. DELIVERING IT PERSONALLY TO THE DEFENDANT]'} "
        f"at {_e(served_where) or '[PLACE OF SERVICE]'}.",
        'THAT now produced and shown to me marked "LD1" is a copy of the said letter of demand.',
        f"THAT I make this Affidavit to attest to the service of the letter of demand under {RULE}, paragraph (d).",
    ]
    jurat = (
        '<div class="keep jurat-block"><table class="jurat"><tr>'
        f'<td class="sworn"><strong>SWORN</strong> by the said<br/><strong>{name.upper()}</strong><br/>'
        f'at {_e(sworn_at)} this ............ day<br/>of ................................ {year}</td>'
        '<td class="brace">)<br/>)<br/>)<br/>)</td>'
        f'<td class="deponent">{LINE}<br/><strong>DEPONENT</strong></td>'
        '</tr></table>'
        '<p class="before-me">BEFORE ME:</p>'
        f'<p class="commissioner">{LINE}<br/><strong>COMMISSIONER FOR OATHS</strong></p></div>'
    )
    exhibit = (
        '<div class="exhibit-sheet">'
        + (f'<p class="short-title">{_e(short_title)}</p>' if short_title else "")
        + '<div class="mark">"LD1"</div>'
        f'<p>This is the exhibit marked "LD1" referred to in the Affidavit of <strong>{name.upper()}</strong> sworn '
        f'before me this ............ day of ................................ {year}.</p>'
        f'<p>{LINE}<br/><strong>COMMISSIONER FOR OATHS</strong></p>'
        "</div>"
    )
    return part("".join([
        heading,
        '<div class="doc-title">AFFIDAVIT OF SERVICE OF LETTER OF DEMAND</div>',
        f"<p>I, <strong>{name.upper()}</strong>, of {_e(server_address) or '[ADDRESS OF PERSON WHO SERVED]'}, "
        f"{_e(server_occupation) or '[OCCUPATION]'}, make oath and say as follows:</p>",
        '<ol class="facts">' + "".join(f"<li>{f}</li>" for f in facts) + "</ol>",
        jurat, exhibit,
    ]))


# ─── the cover and index ─────────────────────────────────────────────────────

def cover(*, heading: str, papers: list[tuple[str, str]]) -> str:
    rows = "".join(f"<tr><td>{i}</td><td>{_e(name)}</td><td>{_e(basis)}</td></tr>"
                   for i, (name, basis) in enumerate(papers, start=1))
    return "".join([
        heading,
        '<div class="doc-title">WRIT ACTION BUNDLE</div>',
        "<p>Commencement of this action under Order VI rule 1(1) of the High Court Rules, Chapter 27 of the Laws of "
        "Zambia, as substituted by the High Court (Amendment) Rules, 2020 (Statutory Instrument No. 58 of 2020). "
        "A writ of summons not accompanied by these documents shall not be accepted (rule 1(2)).</p>",
        "<table><tr><th>No.</th><th>Document</th><th>Order VI r.1(1)</th></tr>" + rows + "</table>",
    ])


# ─── the letter of demand itself (when it has not been sent) ─────────────────

def _to_letter(text: str, plaintiff: str, defendant: str, in_person: bool) -> str:
    """A statement of claim's paragraph as the letter says it. The parties are
    named (the Plaintiff as "our client" when an advocate writes), never "you":
    third person keeps every verb right ("Kafue Estates Limited has not")."""
    client = _in_prose(plaintiff) if in_person else "our client"
    other = _in_prose(defendant)

    def sub(pattern: str, word: str, t: str) -> str:
        return re.sub(pattern, lambda m: word[:1].upper() + word[1:] if m.start() == 0 else word, t)
    t = sub(r"\b[Tt]he Defendant's\b", f"{other}'s", text)
    t = sub(r"\b[Tt]he Defendant\b", other, t)
    t = sub(r"\b[Tt]he Plaintiff's\b", f"{client}'s", t)
    t = sub(r"\b[Tt]he Plaintiff\b", client, t)
    return t


_NOT_YET = re.compile(r"^\s*(?:the\s+)?(?:costs?\b.*|any (?:other|further) relief.*|such (?:other|further) relief.*)$", re.I)
_ABOUT_DEMAND = re.compile(r"\b(?:letter of demand|demand letter|letters? demanding)\b", re.I)
_SMALL = {"AND": "and", "OF": "of", "THE": "the", "FOR": "for", "T/A": "t/a", "TRADING": "trading", "AS": "as"}


def plain_name(name: str) -> str:
    """ "MUTALE PHIRI" -> "Mutale Phiri" for the body of a paper; the heading
    sets names in capitals itself. Short all-capital words (PLC, ZRA) stay."""
    if not name or any(ch.islower() for ch in name):
        return (name or "").strip()
    words = []
    for i, w in enumerate(name.split(" ")):
        if w in _SMALL and i:
            words.append(_SMALL[w])
        elif len(re.sub(r"[^A-Z]", "", w)) <= 3:
            words.append(w)
        else:
            words.append(re.sub(r"[A-Z][A-Z']*", lambda m: m.group(0)[0] + m.group(0)[1:].lower(), w))
    return " ".join(words).strip()


def demand_paragraph(facts: list[str], demand_date: str | None) -> list[str]:
    """The statement of claim says the demand was made and not met, once,
    unless the facts already do."""
    if any(_ABOUT_DEMAND.search(f or "") for f in facts):
        return []
    return [f"By a letter of demand dated {demand_date or '[DATE OF LETTER OF DEMAND]'} the Plaintiff demanded "
            "that the Defendant satisfy the claim set out in this Statement of Claim, but the Defendant has failed "
            "to do so."]


def letter_of_demand(*, letterhead: str, date_line: str, plaintiff: str, defendant: str,
                     defendant_address: str | None, subject: str | None, facts: list[str], claims: list[str],
                     demand_days: int | None, signer: str, in_person: bool) -> str:
    days = _num_words(demand_days) if demand_days else "[NUMBER OF DAYS TO COMPLY]"
    opening = ("I write to set out my claim against you and the circumstances in which it arises."
               if in_person else
               f"We act for {_e(_in_prose(plaintiff))} (our client) and write to set out our client's claim "
               "against you and the circumstances in which it arises.")
    who = "I will" if in_person else "we have instructions to"
    return "".join([
        letterhead,
        f"<p>{date_line}</p>",
        f"<p>{_e(_in_prose(defendant))}<br/>{_e(defendant_address) or '[DEFENDANT ADDRESS]'}</p>",
        "<p>Dear Sir or Madam,</p>",
        f'<p class="re-line"><strong>RE: LETTER OF DEMAND: {_e(subject).upper() or "[SUBJECT OF THE CLAIM]"}</strong></p>',
        f"<p>{opening}</p>",
        "<ol>" + "".join(f"<li>{_e(_sentence(_to_letter(f, plaintiff, defendant, in_person)))}</li>"
                         for f in facts if str(f or "").strip() and not _ABOUT_DEMAND.search(f)) + "</ol>",
        f"<p>{'I' if in_person else 'Our client'} therefore demand{'' if in_person else 's'}:</p>",
        "<ol type=\"i\">" + "".join(f"<li>{_e(_sentence(_to_letter(c, plaintiff, defendant, in_person)))}</li>"
                                    for c in claims if not _NOT_YET.match(c)) + "</ol>",
        f"<p>Take notice that unless the above is satisfied within {days} days of your receipt of this letter, "
        f"{who} commence proceedings against you in the High Court without further notice, and to claim the costs "
        "of those proceedings.</p>",
        "<p>Please acknowledge receipt of this letter by signing and dating the copy below and returning it to "
        f"{'me' if in_person else 'us'}.</p>",
        '<p class="valediction">Yours faithfully,</p>',
        f"<p><strong>{_e(signer).upper() or '[FIRM NAME]'}</strong></p>",
        '<div class="keep"><p class="re-line"><strong>ACKNOWLEDGMENT OF RECEIPT</strong></p>',
        f"<p>Received by: {LINE}</p><p>Signature: {LINE}</p><p>Date: {LINE}</p>",
        f"<p>For and on behalf of: {_e(_in_prose(defendant))}</p></div>",
    ])


# ─── what the bundle still needs ─────────────────────────────────────────────

def papers_for(demand_status: str) -> list[tuple[str, str]]:
    papers = [("Writ of Summons", "endorsed writ"),
              ("Statement of Claim", "(a)"),
              ("List and Description of Documents", "(b)"),
              ("List of Witnesses", "(c)")]
    if demand_status == "acknowledged":
        papers.append(("Letter of demand, receipt acknowledged by the Defendant", "(d)"))
    else:
        papers.append(("Affidavit of Service of the Letter of Demand", "(d)"))
    return papers


def next_steps(demand_status: str, appearance_days: int | None) -> list[str]:
    steps = []
    if demand_status == "not_sent":
        steps.append("Serve the letter of demand first and wait out the time it gives. Rule 1(1)(d) wants the "
                     "Defendant's acknowledgment of receipt or an affidavit of service filed with the writ; "
                     "use the affidavit in this bundle if receipt is not acknowledged.")
    if not appearance_days:
        steps.append("Fill in the number of days for appearance printed on the writ.")
    steps += [
        "Have the writ sealed and the other papers stamped at the registry (Order VI r.1(4)).",
        "Serve the writ within twelve calendar months of its date (memorandum on the writ), and endorse service "
        "on it within three days after serving.",
        "The Defendant enters appearance and files the defence, with its own lists of documents and witnesses, "
        "together (Order XI r.1, as substituted in 2020). Ask Levy to calculate that date from the day of service.",
    ]
    return steps

