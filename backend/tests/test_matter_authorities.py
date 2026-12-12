"""A Matter's authorities: gathered from its own answers and drafts only,
checked fresh, each traced to where it was cited."""
import unittest
from unittest.mock import patch

from app.services import authority_check
from app.services import matter_authorities as ma

OWNER, OTHER, MATTER = "u1", "u2", "m1"

TABLES = {
    "matters": [{"id": MATTER, "owner_id": OWNER}],
    "artifacts": [
        {"id": "a1", "title": "Writ bundle", "matter_id": MATTER, "owner_id": OWNER, "created_at": "2",
         "meta": {"source_markdown": "Order VI r.1(1), High Court Rules (Cap. 27)."}},
        {"id": "a2", "title": "Someone else's", "matter_id": MATTER, "owner_id": OTHER, "created_at": "3",
         "meta": {"source_markdown": "Penal Code (Cap. 87)."}},
    ],
    "chat_sessions": [{"id": "s1", "title": "Cement claim", "matter_id": MATTER, "user_id": OWNER}],
    "chat_messages": [
        {"session_id": "s1", "role": "assistant", "created_at": "1",
         "content": "Under the Sale of Goods Act 1893, s.51(1), the buyer may sue."},
        {"session_id": "s1", "role": "user", "created_at": "0", "content": "Employment Act 1965"},
    ],
}


class Q:
    def __init__(self, rows):
        self.rows = list(rows)

    def select(self, *_):
        return self

    def eq(self, k, v):
        self.rows = [r for r in self.rows if r.get(k) == v]
        return self

    def in_(self, k, vs):
        self.rows = [r for r in self.rows if r.get(k) in vs]
        return self

    def order(self, k, desc=False):
        self.rows.sort(key=lambda r: r.get(k) or "", reverse=desc)
        return self

    def limit(self, n):
        self.rows = self.rows[:n]
        return self

    def execute(self):
        return type("R", (), {"data": self.rows})()


class DB:
    def table(self, name):
        return Q(TABLES[name])


class MatterAuthorities(unittest.TestCase):
    def run_check(self, owner=OWNER):
        seen = {}

        def fake(text):
            seen["text"] = text
            return {"citations": [{"text": "Sale of Goods Act 1893", "status": "verified"},
                                  {"text": "High Court Rules (Cap. 27)", "status": "verified"},
                                  {"text": "Nowhere Act", "status": "not_found"}],
                    "found": 3, "checked": 3, "chars": len(text), "truncated": False}
        with patch.object(authority_check, "check", fake):
            return ma.check(DB(), MATTER, owner), seen.get("text", "")

    def test_only_the_owners_answers_and_drafts(self):
        res, text = self.run_check()
        self.assertIn("Sale of Goods Act 1893", text)
        self.assertIn("Order VI r.1(1)", text)
        self.assertNotIn("Penal Code", text)          # another owner's draft
        self.assertNotIn("Employment Act", text)      # the user's own words are not authority relied on
        self.assertEqual((res["chats"], res["drafts"]), (1, 1))

    def test_each_authority_says_where_it_was_cited(self):
        res, _ = self.run_check()
        by = {c["text"]: c["source"] for c in res["citations"]}
        self.assertEqual(by["Sale of Goods Act 1893"], {"kind": "chat", "id": "s1", "title": "Cement claim"})
        self.assertEqual(by["High Court Rules (Cap. 27)"]["kind"], "draft")
        self.assertIsNone(by["Nowhere Act"])

    def test_drafts_are_read_as_text_and_the_own_case_is_not_an_authority(self):
        self.assertEqual(ma._plain("<p>Order VI r.1(1) &amp; <strong>s.51</strong></p><li>x</li>").split(),
                         ["Order", "VI", "r.1(1)", "&", "s.51", "x"])
        names = ma._case_names(["Writ action bundle: MUTALE PHIRI v ZAMCRETE SUPPLIES LIMITED", "Phiri v Zamcrete (QA)"])
        self.assertTrue(ma._own_case("PHIRI v ZAMCRETE SUPPLIES LIMITED", names))
        self.assertTrue(ma._own_case("Mutale Phiri v Zamcrete Supplies Limited", names))
        self.assertTrue(ma._own_case("COMMISSIONER FOR OATHS MUTALE PHIRI v ZAMCRETE SUPPLIES LIMITED LD1", names))
        self.assertEqual(ma._without_own("Short title: MUTALE PHIRI v ZAMCRETE SUPPLIES LIMITED.", names).strip(), "Short title: \n.".strip())
        self.assertFalse(ma._own_case("Phiri v Attorney General", names))
        self.assertFalse(ma._own_case("Sale of Goods Act 1893", names))

    def test_someone_elses_matter_is_not_found(self):
        res, _ = self.run_check(owner=OTHER)
        self.assertIsNone(res)


if __name__ == "__main__":
    unittest.main()
