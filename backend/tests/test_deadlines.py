import unittest
from datetime import date

from app.services.deadlines import RULES, calculate_deadlines, easter, statutory_holidays


def one(rule, start, today="1 Jan 2026", **kw):
    r = calculate_deadlines(items=[{"rule": rule, "start_date": start, **kw}], today=today)
    return r["items"][0]


class Holidays(unittest.TestCase):
    def test_easter(self):
        self.assertEqual(easter(2026), date(2026, 4, 5))
        self.assertEqual(easter(2027), date(2027, 3, 28))

    def test_schedule_and_sunday_monday(self):
        h = statutory_holidays(2026)
        self.assertIn(date(2026, 4, 3), h)          # Good Friday
        self.assertIn(date(2026, 4, 4), h)          # Holy Saturday
        self.assertEqual(h[date(2026, 7, 6)], "Heroes Day")
        self.assertEqual(h[date(2026, 7, 7)], "Unity Day")
        self.assertEqual(h[date(2026, 8, 3)], "Farmers Day")
        # 24 Oct 2027 is a Sunday: Monday 25 Oct observed under s.2(2)
        self.assertIn(date(2027, 10, 25), statutory_holidays(2027))
        # Women's Day is not in the Act text: never a statutory holiday here
        self.assertNotIn(date(2026, 3, 9), h)


class Counting(unittest.TestCase):
    def test_coa_notice_plain(self):
        r = one("coa_notice_of_appeal", "3 November 2026")
        self.assertEqual(r["last_day"], "2026-12-03")   # Thursday
        self.assertEqual(r["file_by"], "2026-12-03")

    def test_coa_rolls_saturday_and_christmas(self):
        # 30 days after 25 Nov 2026 = Fri 25 Dec (Christmas) -> Sat, Sun -> Mon 28 Dec
        r = one("coa_notice_of_appeal", "25 Nov 2026")
        self.assertEqual(r["plain_end"], "2026-12-25")
        self.assertEqual(r["last_day"], "2026-12-28")
        self.assertEqual(r["file_by"], "2026-12-24")

    def test_igpa_saturday_not_moved(self):
        # 14 days after Sat 21 Nov 2026 = Sat 5 Dec: s.35 does not move a Saturday
        r = one("sc_leave_to_appeal", "21 Nov 2026")
        self.assertEqual(r["last_day"], "2026-12-05")
        self.assertEqual(r["file_by"], "2026-12-04")

    def test_igpa_sunday_moves(self):
        r = one("subordinate_appeal_interlocutory", "22 Nov 2026")  # +14 = Sun 6 Dec
        self.assertEqual(r["last_day"], "2026-12-07")
        self.assertEqual(r["file_by"], "2026-12-04")

    def test_presidential_strict(self):
        # declared Sat 15 Aug 2026 -> 7 days = Sat 22 Aug; never moved
        r = one("presidential_petition", "15 August 2026")
        self.assertEqual(r["last_day"], "2026-08-22")
        self.assertEqual(r["file_by"], "2026-08-21")

    def test_short_period_skips_sundays_and_holidays(self):
        calc = calculate_deadlines(items=[{"rule": "writ_appearance", "start_date": "1 Dec 2026", "days": 14}], today="1 Dec 2026")
        self.assertEqual(calc["items"][0]["last_day"], "2026-12-14")  # inclusive of service day
        # an unconfirmed holiday never extends: 8 Mar 2027 (Women's Day, Monday)
        r = one("coa_record_of_appeal", "7 Jan 2027")   # +60 = Mon 8 Mar 2027
        self.assertEqual(r["last_day"], "2027-03-08")
        self.assertEqual(r["file_by"], "2027-03-05")
        self.assertTrue(any("Women's Day" in n for n in r["notes"]))

    def test_limitation_anniversary_and_leap_day(self):
        r = one("limitation_contract_tort", "10 Jan 2020")
        self.assertEqual(r["last_day"], "2026-01-10")   # Saturday, strict
        self.assertEqual(r["file_by"], "2026-01-09")
        r = one("limitation_personal_injury", "29 Feb 2024")
        self.assertEqual(r["plain_end"], "2027-02-28")

    def test_window(self):
        r = one("business_premises_application", "31 Oct 2026", today="1 Dec 2026")
        self.assertEqual(r["earliest"], "2026-12-31")
        self.assertEqual(r["plain_end"], "2027-02-28")
        self.assertEqual(r["status"], "not_yet_open")

    def test_declared_holiday_extends(self):
        r = calculate_deadlines(items=[{"rule": "sc_leave_to_appeal", "start_date": "23 Nov 2026"}],
                                extra_holidays=[{"date": "7 Dec 2026", "name": "Election day"}], today="1 Dec 2026")["items"][0]
        self.assertEqual(r["last_day"], "2026-12-08")
        self.assertEqual(r["file_by"], "2026-12-04")

    def test_status_and_errors(self):
        r = calculate_deadlines(items=[{"rule": "coa_notice_of_appeal", "start_date": "1 Jan 2026"},
                                       {"rule": "nonsense", "start_date": "1 Jan 2026"},
                                       {"rule": "writ_appearance", "start_date": "1 Jan 2026"}], today="1 Dec 2026")
        self.assertEqual(r["items"][0]["status"], "passed")
        self.assertTrue(r["flags"])
        self.assertIn("error", r["items"][1])
        self.assertIn("error", r["items"][2])
        self.assertEqual(len(r["needs_input"]), 2)

    def test_every_rule_has_a_source_and_runs(self):
        for key, spec in RULES.items():
            r = one(key, "2 Feb 2026", days=10)
            self.assertNotIn("error", r, key)
            self.assertEqual(len(r["source_document_id"]), 36, key)
            self.assertNotIn("—", spec["basis"] + spec["label"] + "".join(spec["notes"]), key)



class Tool(unittest.TestCase):
    def test_tool_runs_through_registry(self):
        import asyncio
        import sys
        import types
        sys.modules.setdefault("weasyprint", types.SimpleNamespace(HTML=None, CSS=None))
        from app.services import tools
        reg = tools.build_tool_registry(owner_id=None, session_id=None)
        t = reg["calculate_deadline"]
        self.assertEqual(set(t.input_schema["properties"]["items"]["items"]["properties"]["rule"]["enum"]), set(RULES))
        out = asyncio.run(t.handler(items=[{"rule": "coa_notice_of_appeal", "start_date": "3 Nov 2026"}]))
        self.assertEqual(out["entitlement_breakdown"]["kind"], "deadline")
        self.assertEqual(out["entitlement_breakdown"]["items"][0]["last_day"], "2026-12-03")
        self.assertTrue(out["result"]["ok"])



class Chaining(unittest.TestCase):
    def test_record_counts_from_notice_file_by(self):
        r = calculate_deadlines(items=[{"rule": "coa_notice_of_appeal", "start_date": "25 Nov 2026"},
                                       {"rule": "coa_record_of_appeal", "start_date": "25 Nov 2026"}], today="10 Dec 2026")
        rec = r["items"][1]
        self.assertEqual(rec["start_date"], "2026-12-24")      # notice file-by
        self.assertEqual(rec["plain_end"], "2027-02-22")       # 24 Dec + 60
        self.assertIn("file-by date of the notice", rec["notes"][0])

    def test_record_alone_uses_given_filing_date(self):
        rec = calculate_deadlines(items=[{"rule": "coa_record_of_appeal", "start_date": "4 Dec 2026"}], today="10 Dec 2026")["items"][0]
        self.assertEqual(rec["start_date"], "2026-12-04")


if __name__ == "__main__":
    unittest.main()
