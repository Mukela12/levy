"""The scope note: what was searched and read, from the turn's own tool calls."""
import unittest

from app.services import scope_note as sn


def call(name, result=None, args=None, db=None, web=None):
    return {"name": name, "result": result if result is not None else {}, "input": args or {},
            "db_sources": db or [], "web_sources": web or []}


TITLES = ["the matrimonial causes (amendment) act, 2024", "the arbitration act (cap. 40, 1933) [repealed by the arbitration act, 2000]",
          "the employment code act, 2019"]


class Build(unittest.TestCase):
    def test_a_turn_that_searched_nothing_has_no_note(self):
        self.assertIsNone(sn.build(tool_calls=[]))
        self.assertIsNone(sn.build(tool_calls=[call("draft_legal_document", {"ok": True}), call("calculate_payroll", {})]))

    def test_library_documents_are_counted_once_each(self):
        note = sn.build(tool_calls=[
            call("search_corpus", {"matches": [{}]}, db=[{"id": "c1", "document_id": "d1"}, {"id": "c2", "document_id": "d1"}, {"id": "c3", "document_id": "d2"}]),
            call("search_corpus", {"matches": [{}]}, db=[{"id": "c9", "document_id": "d2"}]),
        ])
        self.assertEqual(note, {"searched": ["library"], "library_docs": 2})

    def test_a_search_hit_is_not_a_page_read(self):
        note = sn.build(tool_calls=[call("gov_search", {"results": [{"url": "https://www.parliament.gov.zm/a"}]},
                                         web=[{"url": "https://www.parliament.gov.zm/a"}])])
        self.assertEqual(note, {"searched": ["official"]})

    def test_pages_read_are_split_by_trust_and_failures_counted(self):
        note = sn.build(tool_calls=[
            call("web_fetch", {"text": "x"}, args={"url": "https://www.parliament.gov.zm/node/1#s3"}),
            call("web_fetch", {"text": "x"}, args={"url": "https://www.parliament.gov.zm/node/1"}),
            call("fetch_web_pdf", {"text": "x"}, args={"url": "https://example-blog.com/post.pdf"}),
            call("web_fetch", {"error": "202"}, args={"url": "https://www.judiciaryzambia.com/x.pdf"}),
        ])
        self.assertEqual(note["searched"], ["official", "web"])
        self.assertEqual((note["official_pages"], note["other_pages"], note["failed_reads"]), (1, 1, 1))

    def test_reading_a_library_documents_pages_counts_as_library(self):
        note = sn.build(tool_calls=[call("read_pdf_pages", {"pages": [{"n": 1}]}, args={"document_id": "d7"})])
        self.assertEqual(note, {"searched": ["library"], "library_docs": 1})

    def test_index_cases_are_summaries_and_bring_the_law_reports_note(self):
        note = sn.build(tool_calls=[call("search_case_index", {"results": [{"title": "A v B", "url": "https://zambialii.org/a"}, {"title": "C v D", "url": "https://zambialii.org/c"}]})],
                        titles=TITLES)
        self.assertEqual(note["searched"], ["index"])
        self.assertEqual(note["summaries"], 2)
        self.assertEqual([g["id"] for g in note["gaps"]], ["law-reports"])

    def test_a_failed_tool_adds_nothing_read(self):
        note = sn.build(tool_calls=[call("search_corpus", {"error": "timed out"}, db=[{"document_id": "d1"}])])
        self.assertEqual(note, {"searched": ["library"]})

    def test_never_raises_on_odd_input(self):
        self.assertIsNone(sn.build(tool_calls=[None, 3, {"name": None}]))
        self.assertEqual(sn.build(tool_calls=[{"name": "search_corpus", "result": "text", "db_sources": "x"}]), {"searched": ["library"]})


class Gaps(unittest.TestCase):
    def test_a_gap_shows_only_when_the_question_bears_on_it(self):
        self.assertEqual([g["id"] for g in sn.gaps_for("How do I file for divorce in Lusaka?", TITLES)], ["mca-2007-unverified"])
        self.assertEqual(sn.gaps_for("What notice does an employer owe?", TITLES), [])

    def test_a_gap_retires_itself_once_the_act_is_loaded(self):
        held = TITLES + ["the matrimonial causes act, 2007 (official copy)", "the arbitration act, 2000"]
        self.assertEqual(sn.gaps_for("How do I file for divorce?", held), [])

    def test_the_amendment_or_the_repealed_act_does_not_count_as_holding_it(self):
        ids = [g["id"] for g in sn.gaps_for("Is the arbitration clause binding after divorce?", TITLES)]
        self.assertEqual(ids, ["mca-2007-unverified", "arbitration-2000-unverified"])

    def test_nothing_is_claimed_without_the_library_titles(self):
        self.assertEqual(sn.gaps_for("divorce", None), [])
        self.assertEqual(sn.gaps_for("divorce", []), [])

    def test_gap_wording_has_no_em_dash_and_is_capped(self):
        all_text = "divorce arbitration fatal accident statute of frauds"
        gaps = sn.gaps_for(all_text, TITLES)
        self.assertLessEqual(len(gaps), sn.MAX_GAPS)
        for g in sn._load()["gaps"]:
            self.assertNotIn("—", g["text"])


class Persist(unittest.TestCase):
    def test_the_note_is_saved_as_a_block(self):
        from app.services.chat_persist import RunAccumulator
        acc = RunAccumulator()
        acc.consume({"type": "scope", "scope": {"searched": ["library"], "library_docs": 2}})
        self.assertIn({"kind": "scope", "searched": ["library"], "library_docs": 2}, acc.blocks)
        acc.consume({"type": "scope", "scope": "bad"})
        self.assertEqual(sum(1 for b in acc.blocks if b.get("kind") == "scope"), 1)


class TaxAmendments(unittest.TestCase):
    def test_the_missing_tax_amendments_are_named_until_one_is_loaded(self):
        text = "Section 45 of the Income Tax Act sets the rate."
        ids = [g["id"] for g in sn.gaps_for(text, ["the income tax act", "the income tax (amendment) act, 2024"])]
        self.assertIn("tax-amendments-2012-2014", ids)
        ids = [g["id"] for g in sn.gaps_for(text, ["the income tax act", "the income tax (amendment) act 2014"])]
        self.assertNotIn("tax-amendments-2012-2014", ids)
        self.assertEqual(sn.gaps_for("How is PAYE worked out?", ["the income tax act"]), [])

    def test_a_zra_practice_note_about_the_2014_act_does_not_retire_the_note(self):
        text = "Section 45 of the Income Tax Act sets the rate."
        titles = ["the income tax act",
                  "zra practice note no. 1/2014: income tax (amendment) act no. 18 of 2013 and related 2014 changes"]
        self.assertIn("tax-amendments-2012-2014", [g["id"] for g in sn.gaps_for(text, titles)])


class LabourRelations2008(unittest.TestCase):
    def test_the_missing_2008_amendment_is_named_for_a_dismissal_complaint(self):
        titles = ["republic of zambia the industrial and labour relations act",
                  "the industrial and labour relations (amendment)"]
        ids = [g["id"] for g in sn.gaps_for("How long do I have to file an unfair dismissal complaint?", titles)]
        self.assertIn("ilra-amendment-2008", ids)
        ids = [g["id"] for g in sn.gaps_for("unfair dismissal", titles + ["the industrial and labour relations (amendment) act, 2008"])]
        self.assertNotIn("ilra-amendment-2008", ids)


if __name__ == "__main__":
    unittest.main()


class UnverifiedSourceCopy(unittest.TestCase):
    """The Arbitration Act 2000 is held from a private site: the reader and the model are both told."""

    def test_the_reader_is_told_the_copy_is_unverified_even_though_the_act_is_held(self):
        titles = ["the arbitration act, 2000", "the arbitration act (cap. 40, 1933) [repealed by the arbitration act, 2000]"]
        got = sn.gaps_for("Can the court stay proceedings for arbitration?", titles)
        self.assertEqual([g["id"] for g in got], ["arbitration-2000-unverified"])
        self.assertIn("not been checked", got[0]["text"])

    def test_the_model_reads_the_caveat_on_the_status_line(self):
        from app.services import law_map
        note = law_map.status_note("58583ee2-3563-49cb-af70-0cc42748c8e5", "The Arbitration Act, 2000")
        self.assertIn("SOURCE NOT VERIFIED", note)
        self.assertIsNone(law_map.source_note("00000000-0000-0000-0000-000000000000"))

    def test_the_matrimonial_causes_act_copy_is_flagged_too(self):
        from app.services import law_map
        got = sn.gaps_for("How do I file for divorce?", ["the matrimonial causes act, 2007"])
        self.assertEqual([g["id"] for g in got], ["mca-2007-unverified"])
        self.assertIn("SOURCE NOT VERIFIED", law_map.status_note("8486e43f-1c3f-43cf-a979-3d28590aa0e2", "The Matrimonial Causes Act, 2007"))
