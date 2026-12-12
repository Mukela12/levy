"""read_court_rule finds an Order by Arabic or Roman number, skips the
table of contents and the forms, and lists the amendments that name it."""
import unittest
from unittest.mock import patch

from app.services import court_rules as cr

RULES_TEXT = "\n".join([
    "ARRANGEMENT OF ORDERS",
    "ORDER XLVI STAY ORDER XLVII CIVIL APPEALS",                     # contents: short spans
    "ORDER XLVI",
    "STAY OF EXECUTION",
    "1. An appeal shall not operate as a stay of execution. " + "Stay text. " * 30,
    "ORDER XLVII",
    "CIVIL APPEALS",
    "1. (1) Every appellant shall give security. " + "Appeal text. " * 30,
    "3. The record of appeal shall be lodged within the time. " + "More. " * 20,
    "FIRST SCHEDULE",
    "H.C. Civ. 22",
    "SUMMONS UNDER ORDER XLVII",
    "ORDER XLVII, RULE 1",
    "Form text that is not the Order.",
])


class Numbers(unittest.TestCase):
    def test_numbers(self):
        self.assertEqual(cr.to_roman(47), "XLVII")
        self.assertEqual(cr.from_roman("XLIV"), 44)
        self.assertIsNone(cr.from_roman("IIII"))
        for v in (47, "47", "XLVII", "Order 47", "O.47 r.3", "order xlvii", "Order XLVII rule 3"):
            self.assertEqual(cr.order_number(v), 47, v)
        self.assertIsNone(cr.order_number("forty"))


class Finding(unittest.TestCase):
    def test_the_body_not_the_contents_or_forms(self):
        start, end = cr._find_order(RULES_TEXT, 47)
        body = RULES_TEXT[start:end]
        self.assertTrue(body.startswith("ORDER XLVII\nCIVIL APPEALS"))
        self.assertIn("record of appeal", body)
        self.assertNotIn("Form text", body)
        self.assertNotIn("SUMMONS", body)
        s46, e46 = cr._find_order(RULES_TEXT, 46)
        self.assertIn("STAY OF EXECUTION", RULES_TEXT[s46:e46])
        self.assertIsNone(cr._find_order(RULES_TEXT, 12))

    def test_rule_narrowing(self):
        start, end = cr._find_order(RULES_TEXT, 47)
        part = cr._narrow_to_rule(RULES_TEXT[start:end], "3")
        self.assertIn("3. The record of appeal", part)

    def test_read_with_amendments(self):
        texts = {
            "rules": (RULES_TEXT, [(0, 100, 101), (len(RULES_TEXT) // 2, 102, 104)]),
            "amend": ("2. Order XLVII of the principal Rules is amended in rule 3 by ...", [(0, 1, 1)]),
        }
        docs = {"REPUBLIC OF ZAMBIA THE HIGH COURT ACT": {"id": "rules", "title": "REPUBLIC OF ZAMBIA THE HIGH COURT ACT"}}

        class Q:
            def __init__(self): self.rows = [{"id": "amend", "title": "The High Court (Amendment) Rules, 2012"}]
            def select(self, *_): return self
            def ilike(self, *_): return self
            def eq(self, *_): return self
            def execute(self): return type("R", (), {"data": self.rows})()

        class DB:
            def table(self, _): return Q()

        cr._cache.clear()
        with patch.object(cr, "_doc", lambda db, t: docs.get(t)), \
             patch.object(cr, "_text", lambda db, did, title: texts[did]):
            res = cr.read(DB(), "high_court", "47")
            self.assertTrue(res["found"])
            self.assertEqual(res["order"], "Order XLVII (47)")
            self.assertEqual([a["year"] for a in res["amendments"]], [2012])
            self.assertIn("Later amendment Rules also name this Order", res["note"])
            self.assertIn("error", cr.read(DB(), "white_book", "49"))
            self.assertFalse(cr.read(DB(), "high_court", "12")["found"])
        cr._cache.clear()


if __name__ == "__main__":
    unittest.main()
