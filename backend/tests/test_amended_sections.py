"""A cited section that a later Act amended: checked on every answer."""
import sys
import types
import unittest
from unittest.mock import patch

sys.modules.setdefault("weasyprint", types.SimpleNamespace(HTML=None, CSS=None))

from app.services import citation_audit as audit  # noqa: E402
from app.services import law_map  # noqa: E402

ROW = {"id": "co", "title": "THE COMPANIES ACT, 2017", "short_name": "Companies Act", "document_type": "act", "year": 2017}
_t, _s = audit._with_act(ROW, ROW["title"]), audit._with_act(ROW, ROW["short_name"])
ROW["_ntitle"], ROW["_nshort"], ROW["_btitle"], ROW["_bshort"] = audit._norm(_t), audit._norm(_s), audit._base(_t), audit._base(_s)

AMENDED = {"section": "12", "current": "amended",
           "history": [{"op": "amended", "by_id": "am25", "by_title": "The Companies (Amendment) Act", "by_year": 2025, "by_number": "No. 23 of 2025"}]}
REPLACED = {"section": "14", "current": "replaced",
            "history": [{"op": "replaced", "by_id": "am22", "by_title": "The Penal Code (Amendment) Act", "by_year": 2022, "by_number": "No. 13 of 2022"}]}


def state(doc, sec):
    return {"12": AMENDED, "14": REPLACED}.get(str(sec)) if doc == "co" else None


class Amended(unittest.TestCase):
    def run_audit(self, text, evidence=None):
        with patch.object(audit, "_load_index", return_value=[ROW]), \
             patch.object(audit, "_index_lookups", lambda *a, **k: None), \
             patch.object(audit, "_law_status", lambda *a, **k: {}), \
             patch.object(law_map, "section_state", state):
            v = audit.audit_answer(text, evidence)
        return v, audit.gate_problems(v)

    def test_an_amended_section_cited_without_the_amendment_goes_back_for_a_check(self):
        v, probs = self.run_audit("Section 12 of the Companies Act, 2017 requires two directors.")
        self.assertEqual(v[0]["section_amended"][0]["section"], "12")
        self.assertIn("Companies (Amendment) Act", v[0]["section_amended"][0]["by"])
        self.assertEqual([p["problem"] for p in probs], ["amended_section"])
        self.assertIn("amended by", probs[0]["detail"])

    def test_naming_the_amendment_settles_it(self):
        for text in ("Section 12 of the Companies Act, 2017, as amended in 2025, requires one director.",
                     "Section 12 of the Companies Act, 2017 requires one director. See the Companies (Amendment) Act No. 23 of 2025."):
            v, probs = self.run_audit(text)
            self.assertTrue(v[0]["section_amended"][0]["acknowledged"], text)
            self.assertEqual([p for p in probs if p["problem"] == "amended_section"], [], text)

    def test_reading_the_amending_act_this_turn_settles_it(self):
        v, probs = self.run_audit("Section 12 of the Companies Act, 2017 requires two directors.",
                                  evidence=[{"document_id": "am25", "text": "x", "where": "library", "tool": "search_corpus"}])
        self.assertTrue(v[0]["section_amended"][0]["read"])
        self.assertEqual(probs, [])

    def test_an_unchanged_section_is_left_alone(self):
        v, probs = self.run_audit("Section 99 of the Companies Act, 2017 deals with shares.")
        self.assertNotIn("section_amended", v[0])
        self.assertEqual(probs, [])

    def test_a_replaced_section_is_flagged_unless_the_answer_works_from_the_new_wording(self):
        v, probs = self.run_audit("Under section 14 of the Companies Act, 2017 the age is eight.")
        self.assertEqual([p["problem"] for p in probs], ["dead_section"])
        v, probs = self.run_audit("Section 14 of the Companies Act, 2017, as amended by the Penal Code (Amendment) Act No. 13 of 2022, sets the age at twelve.")
        self.assertTrue(v[0]["section_status"][0]["acknowledged"])
        self.assertEqual([p for p in probs if p["problem"] == "dead_section"], [])

    def test_the_check_message_tells_the_model_what_to_do(self):
        _, probs = self.run_audit("Section 12 of the Companies Act, 2017 requires two directors.")
        msg = audit.source_check_message(probs, False)
        self.assertIn("has been amended", msg)
        self.assertIn("as it now reads", msg)
        self.assertNotIn("—", msg)


if __name__ == "__main__":
    unittest.main()
