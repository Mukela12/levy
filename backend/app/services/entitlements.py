"""Deterministic Zambian employment entitlement calculator.

Grounded in the Employment Code Act No. 3 of 2019 (verified against the
ingested Act text):

  s.36     Annual leave — at least 2 days/month; on termination the employer
           pays wages for accrued, untaken leave (s.36(4)-(5)).
  s.37     Leave is paid by the Fifth Schedule formula: (full pay x accrued
           days) / 26, where s.3 "full pay" is basic pay plus allowances and
           the cash equivalent of allowances in kind, excluding bonus.
  s.53     Notice of termination — where the contract is silent: 24h (<=1mo),
           14 days (1-3mo), 30 days (>3mo). An employer who skips notice pays
           the wages the employee would have earned in the notice period
           (s.53(4)); s.3 "wage" is all pay fixed by the contract, so
           allowances count. Only the *employer* owes this; a resigning employee does
           not receive pay in lieu.
  s.54     Severance pay — fixed-term contract: a gratuity of >=25% of basic
           pay earned (s.54(b)-(c)); redundancy or death in service: 2 months'
           basic pay for each year served (s.54(d)-(e)).
  s.55     Redundancy — minimum 2 months' pay for every year served.
  s.73     Gratuity — end of a long-term contract: >=25% of basic pay earned
           during the contract, prorated if terminated mid-contract.
  s.38(6)  Medical discharge — lump sum of >=3 months' basic pay for each
           completed year of service, plus other accrued benefits.

And, with wage_order "domestic", SI No. 49 of 2023 (the Domestic Workers
Order): a minimum of K1,100.00 a month (para 4(1)), and on termination
separation benefits of one month's basic pay for every two completed years of
service, never together with gratuity (para 5).

The arithmetic is deterministic Python (no model maths). Every figure carries
its statutory basis and the formula used. Items that are fact-dependent or
legally contested (notably gratuity on resignation) are flagged, never
asserted as a fixed entitlement.
"""

from __future__ import annotations

from dataclasses import dataclass, field, asdict

from .payroll import (DOMESTIC, DOMESTIC_MONTHLY, DOMESTIC_PARA, DOMESTIC_TEXT, ORDER_LABEL, _k,
                      domestic_separation_terms)

DOMESTIC_ALIASES = {DOMESTIC, "domestic_worker", "domestic_workers", "household", "si_49"}

# NAPSA + NHIMA statutory contribution rates (employer share), used only to
# give an INDICATIVE figure of what an employer that never remitted may owe the
# scheme — this is not money paid to the employee.
NAPSA_EMPLOYER_RATE = 0.05  # 5% of earnings (capped in practice)
NHIMA_EMPLOYER_RATE = 0.01  # 1% of basic pay

# Termination reasons the calculator understands.
EMPLOYER_INITIATED = {
    "dismissal_with_notice",
    "summary_dismissal",
    "redundancy",
    "unfair_dismissal",
    "medical_discharge",
}


@dataclass
class LineItem:
    item: str
    status: str  # owed | conditional | contested | not_applicable | compliance | needs_input
    basis: str   # statutory citation
    amount: float | None = None  # ZMW, None when it can't be computed yet
    formula: str = ""
    note: str = ""


@dataclass
class EntitlementResult:
    currency: str = "ZMW"
    monthly_basic_pay: float = 0.0
    years_of_service: float = 0.0
    termination_reason: str = ""
    contract_type: str = ""
    daily_rate: float = 0.0
    line_items: list[dict] = field(default_factory=list)
    total_clearly_owed: float = 0.0
    needs_input: list[str] = field(default_factory=list)
    contested: list[str] = field(default_factory=list)
    assumptions: list[str] = field(default_factory=list)
    disclaimer: str = ""


def _money(x: float) -> float:
    return round(float(x), 2)


def calculate_entitlements(
    *,
    monthly_basic_pay: float,
    years_of_service: float,
    monthly_allowances: float | None = None,
    termination_reason: str,
    contract_type: str = "unspecified",
    notice_given_by_employer: bool | None = None,
    accrued_leave_days: float | None = None,
    unpaid_salary_amount: float | None = None,
    napsa_contributed: bool | None = None,
    nhima_contributed: bool | None = None,
    wage_order: str | None = None,
    completed_years_of_service: int | None = None,
) -> dict:
    """Compute an itemized Zambian employment-exit entitlement estimate.

    Returns a plain dict (see EntitlementResult) ready to serialize to the
    frontend card and to feed back to the model as a tool result.

    completed_years_of_service: whole years counted from the dates, when the
    caller has them; otherwise taken from years_of_service.
    """
    reason = (termination_reason or "").strip().lower().replace(" ", "_")
    ctype = (contract_type or "unspecified").strip().lower().replace(" ", "_")
    pay = given_pay = max(0.0, float(monthly_basic_pay or 0))
    years = max(0.0, float(years_of_service or 0))
    domestic = (wage_order or "").strip().lower().replace(" ", "_").replace("-", "_") in DOMESTIC_ALIASES
    if domestic and 0 < pay < DOMESTIC_MONTHLY:
        pay = DOMESTIC_MONTHLY   # every figure below rests on the lawful basic

    allowances = max(0.0, float(monthly_allowances or 0))
    full_pay = pay + allowances
    # Leave: the Fifth Schedule formula (s.37), full pay / 26 a day. Notice:
    # the wages for the notice days (s.53(4)), all contractual pay, at annual
    # wages / 365 a day. Gratuity and severance stay on basic pay (s.54, s.73).
    leave_daily = _money(full_pay / 26) if full_pay else 0.0
    daily_rate = _money(full_pay * 12 / 365) if full_pay else 0.0

    items: list[LineItem] = []
    assumptions: list[str] = [
        (f"Leave is paid by the Fifth Schedule formula (s.37): full pay of {_k(full_pay)} / 26 = "
         f"{_k(leave_daily)} a day. Full pay (s.3) is basic pay plus allowances, excluding bonus."),
        (f"Notice pay uses the wages for the notice days (s.53(4)): {_k(full_pay)} x 12 / 365 = "
         f"{_k(daily_rate)} a day."),
        "Gratuity, severance and redundancy figures use basic pay only, as ss.54, 55 and 73 provide.",
    ]
    if not allowances:
        assumptions.append("No allowances were given, so leave and notice pay use basic pay alone; "
                           "give the monthly allowances (housing, transport, lunch) to include them.")
    if pay > given_pay:
        minimum = f"{ORDER_LABEL[DOMESTIC]}, {DOMESTIC_PARA['basic']}"
        assumptions.insert(0, (
            f"Basic pay of {_k(given_pay)} is below the domestic worker's minimum of {_k(DOMESTIC_MONTHLY)} a month "
            f"({minimum}), so every figure here uses {_k(DOMESTIC_MONTHLY)}."))
        items.append(LineItem(
            item="Minimum wage shortfall",
            status="needs_input",
            basis=minimum,
            formula=(f"{_k(DOMESTIC_MONTHLY - given_pay)} a month x each month paid below the minimum since "
                     "1 January 2024"),
            note=(f'Para 4(1): "{DOMESTIC_TEXT["minimum"]}" Give the number of months paid below it to total the '
                  "arrears."),
        ))

    # 1) Salary arrears — always owed if any wages are outstanding.
    if unpaid_salary_amount and unpaid_salary_amount > 0:
        items.append(LineItem(
            item="Outstanding salary / wage arrears",
            status="owed",
            basis="Wages due under the contract; Employment Code Act 2019, Part IV",
            amount=_money(unpaid_salary_amount),
            formula="As provided",
        ))
    else:
        items.append(LineItem(
            item="Outstanding salary / wage arrears",
            status="needs_input",
            basis="Wages due under the contract",
            note="Provide any unpaid salary up to the last day worked.",
        ))

    # 2) Accrued leave pay (s.36) — owed on exit regardless of how it ended.
    if accrued_leave_days is not None and accrued_leave_days > 0:
        items.append(LineItem(
            item="Accrued (untaken) leave pay",
            status="owed",
            basis="Employment Code Act 2019, s.36(5), s.37 and the Fifth Schedule",
            amount=_money(full_pay * accrued_leave_days / 26),
            formula=f"(full pay K{full_pay:,.2f} x {accrued_leave_days:g} days) / 26",
        ))
    else:
        items.append(LineItem(
            item="Accrued (untaken) leave pay",
            status="needs_input",
            basis="Employment Code Act 2019, s.36(4)-(5)",
            note=(
                "Owed on exit for any untaken leave (accrues at 2 days/month). "
                "Provide the number of untaken leave days to compute this."
            ),
        ))

    # 3) Notice / pay in lieu of notice (s.53) — only the employer owes this.
    notice_days = 30 if years * 12 > 3 else (14 if years * 12 > 1 else 1)
    if reason == "resignation":
        items.append(LineItem(
            item="Pay in lieu of notice",
            status="not_applicable",
            basis="Employment Code Act 2019, s.53",
            note="On resignation the employee gives notice; no pay in lieu is owed to the employee.",
        ))
    elif reason == "summary_dismissal":
        items.append(LineItem(
            item="Pay in lieu of notice",
            status="not_applicable",
            basis="Employment Code Act 2019, s.53(1)",
            note="Summary dismissal for gross misconduct does not attract notice or pay in lieu (if the misconduct is proven).",
        ))
    elif reason in EMPLOYER_INITIATED or reason in {"end_of_fixed_term", "mutual_agreement"}:
        if notice_given_by_employer is False:
            items.append(LineItem(
                item="Pay in lieu of notice",
                status="owed",
                basis="Employment Code Act 2019, s.53(2),(4)",
                amount=_money(notice_days * daily_rate),
                formula=f"{notice_days} days notice x K{daily_rate:,.2f}/day",
            ))
        else:
            items.append(LineItem(
                item="Pay in lieu of notice",
                status="conditional",
                basis="Employment Code Act 2019, s.53(2),(4)",
                amount=_money(notice_days * daily_rate),
                formula=f"{notice_days} days x K{daily_rate:,.2f}/day (only if proper notice was NOT given)",
                note="Owed only if the employer failed to give the required notice period.",
            ))

    # 4) Severance pay (s.54) + redundancy (s.55) + medical (s.38(6)).
    if reason == "redundancy":
        # Under one completed year the statute is genuinely open: s.55(3) says
        # "for every year served", and whether that pro-rates a part-year or
        # requires a completed year is not settled. Employers ask this exact
        # question, so give the pro-rated figure but never assert it as fixed.
        if 0 < years < 1:
            items.append(LineItem(
                item="Redundancy / severance pay",
                status="contested",
                basis="Employment Code Act 2019, s.54(d) & s.55(3)",
                amount=_money(2 * pay * years),
                formula=f"2 months x K{pay:,.2f} x {years:g} years served (pro-rated)",
                note=(
                    "The employee has served under one full year. s.55(3) sets "
                    "the minimum at two months' pay 'for every year served' and "
                    "does not say in terms whether a part-year is pro-rated or "
                    "whether a completed year is required. The pro-rated figure "
                    "is shown as the prudent basis. Check the contract and any "
                    "collective agreement first — they often settle it — and "
                    "treat this as the point to take advice on."
                ),
            ))
        else:
            items.append(LineItem(
                item="Redundancy / severance pay",
                status="owed",
                basis="Employment Code Act 2019, s.54(d) & s.55(3)",
                amount=_money(2 * pay * years),
                formula=f"2 months x K{pay:,.2f} x {years:g} years served",
            ))
    elif reason == "death":
        items.append(LineItem(
            item="Severance pay (death in service)",
            status="owed",
            basis="Employment Code Act 2019, s.54(e)",
            amount=_money(2 * pay * years),
            formula=f"2 months x K{pay:,.2f} x {years:g} years served (payable to the estate)",
        ))
    elif reason == "medical_discharge":
        items.append(LineItem(
            item="Medical discharge lump sum",
            status="owed",
            basis="Employment Code Act 2019, s.38(6)",
            amount=_money(3 * pay * int(years)),
            formula=f"3 months x K{pay:,.2f} x {int(years)} completed years",
            note="In addition to other accrued benefits.",
        ))
    elif reason in {"end_of_fixed_term"} and ctype == "fixed_term":
        # Not for a long-term contract: s.54(3) excludes it from severance pay,
        # and its gratuity is the s.73 line below. Listing both paid 25% twice.
        items.append(LineItem(
            item="Severance pay (fixed-term gratuity)",
            status="owed",
            basis="Employment Code Act 2019, s.54(b)-(c)",
            amount=_money(0.25 * pay * 12 * years),
            formula=f"25% x basic earned (K{pay:,.2f} x 12 x {years:g} years)",
            note="For a fixed-term contract this is the statutory minimum gratuity; the social-security alternative under s.54(b) may apply instead.",
        ))
    else:
        items.append(LineItem(
            item="Severance / redundancy pay",
            status="not_applicable",
            basis="Employment Code Act 2019, s.54-55",
            note="Severance and redundancy pay arise on redundancy, death, medical discharge or end of a fixed term. They do not arise on ordinary resignation or dismissal.",
        ))

    # 5) Gratuity (s.73) — long-term contracts. Contested on resignation.
    gratuity_amount = _money(0.25 * pay * 12 * years)
    if ctype == "long_term" and reason not in {"resignation", "summary_dismissal"}:
        items.append(LineItem(
            item="Gratuity (long-term contract)",
            status="owed",
            basis="Employment Code Act 2019, s.73",
            amount=gratuity_amount,
            formula=f"25% x basic earned (K{pay:,.2f} x 12 x {years:g} years), prorated",
        ))
    elif reason == "resignation":
        items.append(LineItem(
            item="Gratuity (long-term contract)",
            status="contested",
            basis="Employment Code Act 2019, s.73",
            amount=gratuity_amount,
            formula=f"If payable: 25% x basic earned (~K{gratuity_amount:,.2f})",
            note="Whether gratuity is payable on resignation (rather than employer-initiated termination) is contested and turns on the contract terms and case law. Treat the figure as indicative only.",
        ))
    elif ctype in {"permanent", "indefinite"}:
        # The user has TOLD us the contract is permanent. s.73 gratuity attaches
        # to long-term contracts, so carrying a large "conditional" figure here
        # invites an employer to budget for money they do not owe — and it is
        # the biggest line in the breakdown. Say it does not apply, and show no
        # amount, while leaving the contractual route open.
        items.append(LineItem(
            item="Gratuity",
            status="not_applicable",
            basis="Employment Code Act 2019, s.73",
            note=("Statutory gratuity under s.73 attaches to long-term contracts. "
                  "On a permanent / indefinite contract it does not arise. It is "
                  "still payable if the contract of employment or a collective "
                  "agreement provides for it — check those."),
        ))
    elif ctype == "unspecified":
        items.append(LineItem(
            item="Gratuity (long-term contract)",
            status="conditional",
            basis="Employment Code Act 2019, s.73",
            amount=gratuity_amount,
            formula=f"If a long-term contract: 25% x basic earned (~K{gratuity_amount:,.2f})",
            note="s.73 gratuity attaches to long-term contracts. Confirm the contract type; a permanent/indefinite contract does not attract statutory gratuity.",
        ))

    # 5b) A domestic worker's separation benefits (SI No. 49 of 2023, para 5).
    if domestic:
        # A service length derived from dates leaves out the last day worked;
        # give it back before counting completed years.
        done = (completed_years_of_service if completed_years_of_service is not None
                else int(years + 1.5 / 365.25))
        status, amount, formula, note = domestic_separation_terms(
            pay, done, reason, [li.status for li in items if "gratuity" in li.item.lower()],
            reason in {"redundancy", "death", "medical_discharge"})
        items.append(LineItem(
            item="Separation benefits (domestic worker)",
            status=status,
            basis=f"{ORDER_LABEL[DOMESTIC]}, {DOMESTIC_PARA['separation']}",
            amount=amount,
            formula=formula,
            note=note,
        ))

    # 6) NAPSA / NHIMA — compliance, not a payout to the employee.
    if napsa_contributed is False:
        indicative = _money(NAPSA_EMPLOYER_RATE * pay * 12 * years)
        items.append(LineItem(
            item="NAPSA (unremitted contributions)",
            status="compliance",
            basis="National Pension Scheme Act",
            amount=indicative,
            formula=f"Indicative employer share ~5% x K{pay:,.2f} x 12 x {years:g} years",
            note="This is owed by the employer to NAPSA (with penalties), not paid to the employee directly. The employee can report non-remittance to NAPSA; unremitted contributions plus penalties are recoverable.",
        ))
    if nhima_contributed is False:
        items.append(LineItem(
            item="NHIMA (unremitted contributions)",
            status="compliance",
            basis="National Health Insurance Act",
            note="Employer non-remittance is a compliance breach reportable to NHIMA; not a direct payment to the employee.",
        ))

    # Roll-ups.
    total_owed = _money(sum(li.amount or 0 for li in items if li.status == "owed"))
    needs_input = [li.item for li in items if li.status == "needs_input"]
    contested = [li.item for li in items if li.status in {"contested", "conditional"}]

    result = EntitlementResult(
        monthly_basic_pay=_money(pay),
        years_of_service=years,
        termination_reason=reason,
        contract_type=ctype,
        daily_rate=daily_rate,
        line_items=[asdict(li) for li in items],
        total_clearly_owed=total_owed,
        needs_input=needs_input,
        contested=contested,
        assumptions=assumptions,
        disclaimer=(
            "Estimate based on the Employment Code Act No. 3 of 2019 statutory minimums "
            "and the inputs provided. Actual entitlements depend on the written contract, "
            "the true reason for termination, and applicable case law. This is legal "
            "information, not legal advice. Confirm with a qualified practitioner."
        ),
    )
    return asdict(result)
