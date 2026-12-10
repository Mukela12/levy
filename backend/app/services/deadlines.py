"""Deadlines and limitation periods, counted in code with the rule each rests on.

A missed deadline is the costliest procedural error, and date arithmetic is
what a language model should not do by itself. Every period below was read
from the text in Levy's library on 10 Dec 2026; the quoted words are the
rule's own. NOT YET CHECKED BY AN ADVOCATE: the card says so until one has.

Counting (Interpretation and General Provisions Act, Cap. 2):
  s.3      "month" means a calendar month; "public holiday" means a day that is
           one under the Public Holidays Act, Cap. 272.
  s.35(a)  a period of days from an event excludes the day of the event.
  s.35(b)  if the last day is a Sunday or public holiday ("excluded days") the
           period includes the next day that is not an excluded day.
  s.35(d)  where the time does not exceed six days, excluded days are not
           reckoned.
Court of Appeal Rules 2016 (SI 65 of 2016) Order II r.5 and Constitutional
Court Rules 2016 (SI 37 of 2016) Order II r.3: an act due on a Saturday, Sunday
or public holiday is valid if done on the next day that is none of these.

Public holidays (Public Holidays Act, Cap. 272, s.2 and Schedule as amended by
Act No. 23 of 1987): New Year's Day, Youth Day (12 March), Good Friday, Holy
Saturday, Labour Day (1 May), African Freedom Day (25 May), Heroes Day (first
Monday in July), Unity Day (Tuesday after), Farmers Day (first Monday in
August), Independence Day (24 October), Christmas Day; s.2(2) a holiday on a
Sunday is also observed on the Monday. The 2026 Bill to remove the Monday was
withdrawn in May 2026. Days observed since but absent from the Act text Levy
holds (Women's Day, Easter Monday, Kenneth Kaunda Day, National Day of Prayer)
never move a deadline later here: they only pull "file by" earlier. A day the
Minister declares under s.3 counts when the user passes it in extra_holidays.

Design rule: the calculator never makes a deadline later than the plain date
unless a rule in the text gives the roll-over. "file_by" is the plain last day
moved back to the nearest working day, so a lawyer who files by it is safe on
any reading.
"""
from __future__ import annotations

import calendar
from datetime import date, timedelta

from .final_pay import parse_date

# Documents in Levy's library each rule was read from (legal_documents.id).
DOC = {
    "igpa": "62febb25-27d0-48e1-b522-3f78f397ee93",
    "holidays": "eb6bf57b-3717-4857-8047-195d39dc6e56",
    "coa_rules": "68e2bf63-5325-4a59-9f99-fde526be48f7",
    "coa_act": "544d75d8-172a-4983-8785-7f8cbbd4d32a",
    "sc": "77585d6f-2d66-4aa0-8c45-a83f3f91cd8f",
    "subordinate": "996df4ae-afbe-4148-90e0-0caf43c1ece8",
    "lands_tribunal_2024": "06c32214-614d-449e-aae8-737c4ec8fcc7",
    "constitution": "b16030d9-8ce6-4d0b-9cc0-0675543a3c35",
    "electoral": "88190d3e-cfe1-4f6c-948f-a218ec6c9f7a",
    "business_premises": "5fe8f030-caeb-4ec6-8f37-3331c0f8cc5c",
    "limitation": "96e884cf-1c28-4825-aab0-f010f8c73c2e",
    "limitation_cap72": "4d16d67c-1def-49cf-ba9e-bbf01d60975d",
    "high_court": "fb746a1d-08e7-4313-8f06-7b584ee321ee",
    "concourt_rules": "23d351fe-624a-4817-a4a0-7ce815a85c2b",
}

COUNT = "Interpretation and General Provisions Act (Cap. 2), s.35"
COA_ROLL = "Court of Appeal Rules 2016 (SI 65 of 2016), Order II r.5"

# regime: how the last day moves when it is not a working day.
#   "court_saturday": Saturday, Sunday or public holiday -> next day that is none (court rules).
#   "igpa":           Sunday or public holiday -> next day that is neither (s.35(b)).
#   "strict":         never moved (a constitutional period, or a limitation period).
RULES: dict[str, dict] = {
    "coa_notice_of_appeal": {
        "label": "Notice and memorandum of appeal to the Court of Appeal",
        "court": "Court of Appeal",
        "n": 30, "unit": "days", "from": "the date of the High Court judgment",
        "regime": "court_saturday",
        "basis": "Court of Appeal Rules 2016 (SI 65 of 2016), Order X r.3(5): filed with the Registrar "
                 "\"within thirty days after the judgment appealed against\"",
        "doc": "coa_rules",
        "notes": ["Order II r.5 lets a filing due on a Saturday, Sunday or public holiday be made on the next working day."],
    },
    "coa_record_of_appeal": {
        "label": "Lodge the record of appeal, heads of argument, fee and security (Court of Appeal)",
        "court": "Court of Appeal",
        "n": 60, "unit": "days", "from": "the date the notice of appeal was filed",
        "regime": "court_saturday",
        "basis": "Court of Appeal Rules 2016, Order X r.6: \"within sixty days after filing a notice of appeal\", "
                 "subject to an extension of time",
        "doc": "coa_rules",
        "notes": ["If it is not lodged in time the respondent may apply to dismiss the appeal for want of prosecution (Order X r.7)."],
    },
    "sc_leave_to_appeal": {
        "label": "Application for leave to appeal from the Court of Appeal to the Supreme Court",
        "court": "Court of Appeal",
        "n": 14, "unit": "days", "from": "the date of the Court of Appeal judgment",
        "regime": "igpa",
        "basis": "Court of Appeal Act No. 7 of 2016, s.13(2): \"within fourteen days of the judgment\"",
        "doc": "coa_act",
        "notes": ["An appeal from the Court of Appeal lies only with leave (s.13(1)); leave does not stay execution (s.13(4))."],
    },
    "sc_notice_of_appeal": {
        "label": "Notice of appeal to the Supreme Court",
        "court": "Supreme Court",
        "n": 30, "unit": "days", "from": "the date of the judgment appealed against",
        "regime": "igpa",
        "basis": "Supreme Court Rules (Cap. 25), notice of appeal rule (r.49(2) in the consolidated text Levy holds): "
                 "filed \"within thirty days after the judgment complained of\" and served within the same thirty days (r.49(5))",
        "doc": "sc",
        "notes": ["The rule predates the Court of Appeal and names the High Court registry; confirm the current filing registry and that leave has been granted."],
    },
    "sc_record_of_appeal": {
        "label": "Lodge the record of appeal, fee and security (Supreme Court)",
        "court": "Supreme Court",
        "n": 60, "unit": "days", "from": "the date the notice of appeal was filed",
        "regime": "igpa",
        "basis": "Supreme Court Rules (Cap. 25), lodging rule (r.54 in the consolidated text Levy holds): "
                 "\"within sixty days after filing notice of appeal\", subject to an extension of time",
        "doc": "sc",
        "notes": [],
    },
    "subordinate_appeal_final": {
        "label": "Notice of intention to appeal from a Subordinate Court (final judgment)",
        "court": "Subordinate Court to High Court",
        "n": 30, "unit": "days", "from": "the date of the final judgment or decision",
        "regime": "igpa",
        "basis": "Subordinate Courts Act (Cap. 28), appeal rules, r.3(1): \"within thirty days of the date of any final judgment or decision\"",
        "doc": "subordinate",
        "notes": ["Grounds of appeal follow within fourteen days of the day the certificate under r.3 is signed (r.5(1))."],
    },
    "subordinate_appeal_interlocutory": {
        "label": "Notice of intention to appeal from a Subordinate Court (interlocutory decision)",
        "court": "Subordinate Court to High Court",
        "n": 14, "unit": "days", "from": "the date of the interlocutory decision",
        "regime": "igpa",
        "basis": "Subordinate Courts Act (Cap. 28), appeal rules, r.3(1): \"in the case of any interlocutory decision ... within fourteen days of the same\"",
        "doc": "subordinate",
        "notes": [],
    },
    "lands_tribunal_appeal": {
        "label": "Appeal from the Lands Tribunal to the Court of Appeal",
        "court": "Court of Appeal",
        "n": 30, "unit": "days", "from": "the date the Tribunal's decision was received",
        "regime": "igpa",
        "basis": "Lands Tribunal Act No. 39 of 2010, s.16 as substituted by Act No. 7 of 2024: "
                 "\"within thirty days of the receipt of the decision, appeal to the Court of Appeal\"",
        "doc": "lands_tribunal_2024",
        "notes": ["Before 2024 the appeal went to the High Court; the 2024 Act sends it to the Court of Appeal."],
    },
    "presidential_petition": {
        "label": "Petition against the election of a President-elect",
        "court": "Constitutional Court",
        "n": 7, "unit": "days", "from": "the date of the declaration of the President-elect",
        "regime": "strict",
        "basis": "Constitution of Zambia, Art. 103(1): \"within seven days of the declaration of a President-elect\"",
        "doc": "constitution",
        "notes": [
            "The Court must hear and determine the petition within fourteen days of filing (Art. 103(2), as amended by Act No. 13 of 2025).",
            "Shown without any roll-over: whether the Constitutional Court Rules' weekend rule can extend a period fixed by the Constitution is not settled in Levy's sources. File early.",
        ],
    },
    "parliamentary_petition": {
        "label": "Election petition against a Member of Parliament",
        "court": "High Court",
        "n": 14, "unit": "days", "from": "the date the result was declared",
        "regime": "igpa",
        "basis": "Electoral Process Act No. 35 of 2016, s.100(3): presented \"not later than fourteen days after the date on which "
                 "the result of the election to which it relates is duly declared\"",
        "doc": "electoral",
        "notes": ["Filed at the Principal or a District Registry of the High Court (s.100(2)(a)); the petition must be heard within ninety days of filing (Art. 73(2))."],
    },
    "local_government_petition": {
        "label": "Election petition against a mayor, council chairperson or councillor",
        "court": "Local government elections tribunal",
        "n": 14, "unit": "days", "from": "the date the result was declared",
        "regime": "igpa",
        "basis": "Electoral Process Act No. 35 of 2016, s.100(3): presented \"not later than fourteen days after the date on which "
                 "the result of the election to which it relates is duly declared\"",
        "doc": "electoral",
        "notes": ["Lodged with the designated person for the tribunal (s.100(2)(b))."],
    },
    "business_premises_counter_notice": {
        "label": "Tenant's reply to a landlord's notice: will they give up possession? (business premises)",
        "court": "Landlord and tenant",
        "n": 2, "unit": "months", "from": "the date the landlord's notice was given",
        "regime": "igpa",
        "basis": "Landlord and Tenant (Business Premises) Act (Cap. 193), s.5(5): the tenant notifies the landlord in writing "
                 "\"within two months after the giving of the notice\"",
        "doc": "business_premises",
        "notes": ["Without this reply the court will not entertain the tenant's application for a new tenancy (s.10(2))."],
    },
    "business_premises_application": {
        "label": "Tenant's application to court for a new tenancy (business premises)",
        "court": "High Court or Subordinate Court",
        "n": 4, "min_n": 2, "unit": "months", "window": True,
        "from": "the date the landlord's notice was given (or the tenant's request made)",
        "regime": "igpa",
        "basis": "Landlord and Tenant (Business Premises) Act (Cap. 193), s.10(3): \"not less than two nor more than four months "
                 "after the giving of the landlord's notice\"",
        "doc": "business_premises",
        "notes": ["The High Court hears it where the rent exceeds K100,000 a year, otherwise a first class Subordinate Court (s.2, as amended by Act No. 5 of 2020).",
                  "The court may allow a later application for sufficient reason (s.10(4))."],
    },
    "limitation_contract_tort": {
        "label": "Limitation: claim in contract or tort",
        "court": "Any court",
        "n": 6, "unit": "years", "from": "the date the cause of action accrued",
        "regime": "strict",
        "basis": "Limitation Act 1939 (applied in Zambia), s.2(1)(a): \"six years from the date on which the cause of action accrued\"",
        "doc": "limitation",
        "limitation": True,
        "notes": [],
    },
    "limitation_personal_injury": {
        "label": "Limitation: negligence, nuisance or breach of duty with personal injuries",
        "court": "Any court",
        "n": 3, "unit": "years", "from": "the date the cause of action accrued",
        "regime": "strict",
        "basis": "Limitation Act 1939, s.2(1) as amended for Zambia by the Law Reform (Limitation of Actions, etc.) Act (Cap. 72), s.3: "
                 "\"three years\" where the damages include personal injuries",
        "doc": "limitation_cap72",
        "limitation": True,
        "notes": [],
    },
    "limitation_specialty": {
        "label": "Limitation: action on a specialty (a deed)",
        "court": "Any court",
        "n": 12, "unit": "years", "from": "the date the cause of action accrued",
        "regime": "strict",
        "basis": "Limitation Act 1939, s.2(3): \"twelve years from the date on which the cause of action accrued\"",
        "doc": "limitation",
        "limitation": True,
        "notes": [],
    },
    "limitation_recovery_of_land": {
        "label": "Limitation: action to recover land",
        "court": "Any court",
        "n": 12, "unit": "years", "from": "the date the right of action accrued",
        "regime": "strict",
        "basis": "Limitation Act 1939, s.4(3): \"twelve years from the date on which the right of action accrued\"",
        "doc": "limitation",
        "limitation": True,
        "notes": ["Thirty years for the State's predecessor (the Crown) or a corporation sole (s.4(1)-(2)); check which applies."],
    },
    "limitation_judgment": {
        "label": "Limitation: action upon a judgment",
        "court": "Any court",
        "n": 12, "unit": "years", "from": "the date the judgment became enforceable",
        "regime": "strict",
        "basis": "Limitation Act 1939, s.2(4): \"twelve years from the date on which the judgment became enforceable\"; "
                 "arrears of interest only for six years",
        "doc": "limitation",
        "limitation": True,
        "notes": [],
    },
    "writ_appearance": {
        "label": "Enter appearance and defence to a High Court writ",
        "court": "High Court",
        "n": None, "unit": "days", "inclusive": True, "from": "the date the writ was served",
        "regime": "igpa",
        "basis": "High Court Rules (Cap. 27), First Schedule writ forms: appearance \"within [the days stated on the writ] after the "
                 "service of this writ on you, inclusive of the day of such service\"; Order XI r.1(2): appearance without a defence is not accepted",
        "doc": "high_court",
        "notes": ["Pass the number of days printed on the writ. Levy's library does not hold the rule that fixes those days by distance."],
    },
}

LIMITATION_NOTES = [
    "A limitation period can be postponed or restarted: disability when the cause accrued (s.22), fraud, concealment or mistake (s.26), "
    "and a written acknowledgment or part payment (ss.23-25). Check each before relying on the date.",
    "The Public Authorities Protection Act 1893 does not apply in Zambia, so claims against public bodies follow these same periods (Cap. 72, s.2).",
]

ALIASES = {
    "appeal": "coa_notice_of_appeal", "notice_of_appeal": "coa_notice_of_appeal", "court_of_appeal": "coa_notice_of_appeal",
    "record_of_appeal": "coa_record_of_appeal", "leave_to_appeal": "sc_leave_to_appeal",
    "supreme_court_appeal": "sc_notice_of_appeal", "election_petition": "parliamentary_petition",
    "contract": "limitation_contract_tort", "tort": "limitation_contract_tort", "personal_injury": "limitation_personal_injury",
    "land": "limitation_recovery_of_land", "appearance": "writ_appearance",
}

MAX_ITEMS = 8
DISCLAIMER = ("Rules read from the text in Levy's library and not yet checked by an advocate. "
              "Confirm the rule, any order extending time and any holiday declared for that year before relying on a date.")


# ---------------------------------------------------------------- holidays

def easter(year: int) -> date:
    """Western Easter Sunday (anonymous Gregorian algorithm)."""
    a = year % 19
    b, c = divmod(year, 100)
    d, e = divmod(b, 4)
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month, day = divmod(h + l - 7 * m + 114, 31)
    return date(year, month, day + 1)


def _first_monday(year: int, month: int) -> date:
    d = date(year, month, 1)
    return d + timedelta(days=(7 - d.weekday()) % 7)


def statutory_holidays(year: int) -> dict[date, str]:
    """Cap. 272 Schedule, with the s.2(2) Monday for a holiday falling on a Sunday."""
    e = easter(year)
    heroes = _first_monday(year, 7)
    days = {
        date(year, 1, 1): "New Year's Day",
        date(year, 3, 12): "Youth Day",
        e - timedelta(days=2): "Good Friday",
        e - timedelta(days=1): "Holy Saturday",
        date(year, 5, 1): "Labour Day",
        date(year, 5, 25): "African Freedom Day",
        heroes: "Heroes Day",
        heroes + timedelta(days=1): "Unity Day",
        _first_monday(year, 8): "Farmers Day",
        date(year, 10, 24): "Independence Day",
        date(year, 12, 25): "Christmas Day",
    }
    for d, name in list(days.items()):
        if d.weekday() == 6:
            days.setdefault(d + timedelta(days=1), f"{name} (observed, s.2(2))")
    return days


def unconfirmed_holidays(year: int) -> dict[date, str]:
    """Observed in practice but not in the Act text Levy holds: they only make file_by earlier."""
    days = {
        date(year, 3, 8): "Women's Day",
        easter(year) + timedelta(days=1): "Easter Monday",
        date(year, 4, 28): "Kenneth Kaunda Day",
        date(year, 10, 18): "National Day of Prayer",
    }
    for d, name in list(days.items()):
        if d.weekday() == 6:
            days.setdefault(d + timedelta(days=1), f"{name} (Monday after)")
    return days


class Calendar:
    def __init__(self, extra: dict[date, str] | None = None):
        self.extra = extra or {}
        self._cache: dict[int, tuple[dict, dict]] = {}

    def _year(self, y: int):
        if y not in self._cache:
            self._cache[y] = (statutory_holidays(y), unconfirmed_holidays(y))
        return self._cache[y]

    def holiday(self, d: date) -> str | None:
        return self.extra.get(d) or self._year(d.year)[0].get(d)

    def maybe_holiday(self, d: date) -> str | None:
        return self._year(d.year)[1].get(d)

    def excluded(self, d: date) -> bool:
        """s.35: a Sunday or public holiday."""
        return d.weekday() == 6 or self.holiday(d) is not None

    def working(self, d: date) -> bool:
        """A day a registry is open on any reading."""
        return d.weekday() < 5 and not self.holiday(d) and not self.maybe_holiday(d)

    def why(self, d: date) -> str:
        name = self.holiday(d)
        if name:
            return name
        if d.weekday() >= 5:
            return calendar.day_name[d.weekday()]
        return self.maybe_holiday(d) or "a working day"


# ---------------------------------------------------------------- arithmetic

def add_months(d: date, months: int) -> date:
    y, m = divmod(d.month - 1 + months, 12)
    y += d.year
    m += 1
    return date(y, m, min(d.day, calendar.monthrange(y, m)[1]))


def _day(d: date) -> str:
    return f"{calendar.day_name[d.weekday()]} {d.day} {calendar.month_name[d.month]} {d.year}"


def _plain_end(start: date, n: int, unit: str, inclusive: bool, cal: Calendar, steps: list[str]) -> date:
    if unit == "years":
        end = add_months(start, 12 * n)
        steps.append(f"{n} years from {_day(start)} ends on the anniversary, {_day(end)}.")
        return end
    if unit == "months":
        end = add_months(start, n)
        steps.append(f"{n} calendar month{'s' if n != 1 else ''} after {_day(start)} is {_day(end)} (s.3: a month is a calendar month).")
        return end
    if inclusive:
        end = start + timedelta(days=n - 1)
        steps.append(f"{n} days counting the day of service itself: day 1 is {_day(start)}, day {n} is {_day(end)}.")
        return end
    if n <= 6:
        d, counted = start, 0
        while counted < n:
            d += timedelta(days=1)
            if not cal.excluded(d):
                counted += 1
        steps.append(f"A period of six days or less: Sundays and public holidays are not counted (s.35(d)); day {n} is {_day(d)}.")
        return d
    end = start + timedelta(days=n)
    steps.append(f"Day 1 is the day after {_day(start)} (s.35(a)); day {n} is {_day(end)}.")
    return end


def _last_in_law(plain: date, regime: str, cal: Calendar, steps: list[str]) -> date:
    d = plain
    if regime == "court_saturday":
        while d.weekday() >= 5 or cal.holiday(d):
            d += timedelta(days=1)
        if d != plain:
            steps.append(f"{_day(plain)} is {cal.why(plain)}; the court's rule moves it to the next working day, {_day(d)}.")
    elif regime == "igpa":
        while cal.excluded(d):
            d += timedelta(days=1)
        if d != plain:
            steps.append(f"{_day(plain)} is {cal.why(plain)}, so the period runs to the next day that is not a Sunday or public holiday, {_day(d)} (s.35(b)).")
        elif plain.weekday() == 5:
            steps.append(f"{_day(plain)} is a Saturday. s.35 does not move a Saturday, and registries are closed, so file by the Friday.")
    elif regime == "strict" and (plain.weekday() >= 5 or cal.holiday(plain)):
        steps.append(f"{_day(plain)} is {cal.why(plain)}. This period is not moved here; file on the working day before.")
    return d


def _file_by(plain: date, cal: Calendar) -> date:
    d = plain
    while not cal.working(d):
        d -= timedelta(days=1)
    return d


def _status(file_by: date, last: date, today: date) -> tuple[str, int]:
    left = (file_by - today).days
    if today > last:
        return "passed", (last - today).days
    if today > file_by:
        return "last_day_only", (last - today).days
    if left == 0:
        return "today", 0
    return "upcoming", left


def _resolve(rule: str | None) -> str | None:
    if not rule:
        return None
    key = str(rule).strip().lower().replace(" ", "_").replace("-", "_")
    key = ALIASES.get(key, key)
    return key if key in RULES else None


def _one(item: dict, cal: Calendar, today: date) -> dict:
    key = _resolve(item.get("rule"))
    if not key:
        return {"rule": item.get("rule"), "error": f"Unknown rule {item.get('rule')!r}. Known: {', '.join(RULES)}."}
    spec = RULES[key]
    start = parse_date(item.get("start_date"))
    out = {"rule": key, "label": spec["label"], "court": spec["court"], "from": spec["from"],
           "basis": spec["basis"], "source_document_id": DOC[spec["doc"]],
           "notes": list(spec["notes"]) + (LIMITATION_NOTES if spec.get("limitation") else [])}
    if start is None:
        out["error"] = f"Need {spec['from']} as a date." + (f" Could not read {item.get('start_date')!r}." if item.get("start_date") else "")
        return out
    n = spec["n"]
    if n is None:
        try:
            n = int(item.get("days") or 0)
        except (TypeError, ValueError):
            n = 0
        if not 1 <= n <= 90:
            out["error"] = "Need the number of days stated on the writ (days)."
            return out
    out["period"] = f"{'not less than ' + str(spec['min_n']) + ' nor more than ' if spec.get('window') else ''}{n} {spec['unit'] if n != 1 else spec['unit'][:-1]}"
    out["start_date"] = start.isoformat()
    steps: list[str] = []
    plain = _plain_end(start, n, spec["unit"], bool(spec.get("inclusive")), cal, steps)
    last = _last_in_law(plain, spec["regime"], cal, steps)
    file_by = _file_by(plain, cal)
    if file_by != plain and file_by not in (last,):
        steps.append(f"File by {_day(file_by)}: the last working day on or before {_day(plain)} on any reading of the holidays.")
    maybe = cal.maybe_holiday(plain)
    if maybe and not cal.holiday(plain):
        out["notes"].insert(0, f"{_day(plain)} is {maybe}, observed but not in the Public Holidays Act text Levy holds. "
                               "It is not used to extend the period; check whether it was gazetted.")
    status, days_left = _status(file_by, last, today)
    out.update({"plain_end": plain.isoformat(), "last_day": last.isoformat(), "file_by": file_by.isoformat(),
                "status": status, "days_left": days_left, "steps": steps})
    if spec.get("window"):
        earliest = add_months(start, spec["min_n"])
        out["earliest"] = earliest.isoformat()
        steps.insert(0, f"Not before {_day(earliest)} ({spec['min_n']} calendar months after {_day(start)}).")
        if today < earliest:
            out["status"] = "not_yet_open"
    return out


# A record of appeal runs from the day the notice is FILED. On 10 Dec 2026 the
# model passed the judgment date to both; when both come with the same start,
# count the record from the notice's file-by date instead.
RECORD_AFTER = {"coa_record_of_appeal": "coa_notice_of_appeal", "sc_record_of_appeal": "sc_notice_of_appeal"}


def _chain_records(items: list[dict], cal: Calendar, today: date) -> None:
    for item in items:
        notice_rule = RECORD_AFTER.get(_resolve(item.get("rule")) or "")
        start = parse_date(item.get("start_date"))
        if not notice_rule or start is None:
            continue
        for other in items:
            if _resolve(other.get("rule")) == notice_rule and parse_date(other.get("start_date")) == start:
                notice = _one(dict(other), cal, today)
                if notice.get("file_by"):
                    item["start_date"] = notice["file_by"]
                    item["_chained_from"] = notice_rule
                break


def calculate_deadlines(items: list[dict] | None = None, extra_holidays: list | None = None,
                        today: date | str | None = None, **single) -> dict:
    """Deadlines for up to MAX_ITEMS rules. Pass items=[{rule, start_date, days?}] or rule/start_date/days."""
    if not items and single.get("rule"):
        items = [{k: single.get(k) for k in ("rule", "start_date", "days")}]
    items = list(items or [])[:MAX_ITEMS]
    today_d = parse_date(today) or date.today()
    extra: dict[date, str] = {}
    unread = []
    for raw in extra_holidays or []:
        d = parse_date(raw.get("date") if isinstance(raw, dict) else raw)
        if d:
            extra[d] = (raw.get("name") if isinstance(raw, dict) else None) or "Declared public holiday (s.3)"
        else:
            unread.append(str(raw))
    cal = Calendar(extra)
    items = [dict(i or {}) for i in items]
    _chain_records(items, cal, today_d)
    results = [_one(i, cal, today_d) for i in items]
    for i, r in zip(items, results):
        if i.get("_chained_from"):
            r["notes"].insert(0, f"Counted from {_day(date.fromisoformat(i['start_date']))}, the file-by date of the notice of appeal, "
                                 "because the record runs from the day the notice is filed, not from the judgment. "
                                 "Recount from the actual filing date once the notice is filed.")
            r["from"] = "the file-by date of the notice of appeal (not yet filed)"
    needs = [r["error"] for r in results if r.get("error")]
    if not items:
        needs.append("Which deadline, and the date it runs from.")
    flags = []
    for r in results:
        if r.get("status") == "passed":
            flags.append({"severity": "breach", "message": f"{r['label']}: the last day was {_day(date.fromisoformat(r['last_day']))}. "
                          "Only an extension of time can help now, where the rule allows one."})
        elif r.get("status") == "last_day_only":
            flags.append({"severity": "check", "message": f"{r['label']}: today is after the safe date. The last day in law is "
                          f"{_day(date.fromisoformat(r['last_day']))}; file today."})
    if unread:
        needs.append("Could not read these declared holidays: " + ", ".join(unread))
    return {
        "kind": "deadline",
        "today": today_d.isoformat(),
        "items": results,
        "declared_holidays": [{"date": d.isoformat(), "name": n} for d, n in sorted(extra.items())],
        "counting_basis": f"{COUNT}; {COA_ROLL}; Public Holidays Act (Cap. 272), s.2 and Schedule",
        "flags": flags,
        "needs_input": needs,
        "assumptions": [
            "The day of the event is not counted (s.35(a)), except where the writ counts the day of service.",
            "Public holidays are those in the Public Holidays Act text Levy holds, the Monday after one on a Sunday, and any you named as declared.",
        ],
        "disclaimer": DISCLAIMER,
    }
