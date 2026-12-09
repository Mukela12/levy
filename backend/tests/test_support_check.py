"""A cited passage that does not say what its sentence says is flagged, never rewritten."""
import sys
import types
import unittest

sys.modules.setdefault("weasyprint", types.SimpleNamespace(HTML=None, CSS=None))

from app.services import support_check as sc  # noqa: E402


class Rows:
    def __init__(self, data): self.data = data
    def table(self, _): return self
    def select(self, _): return self
    def eq(self, *_): return self
    def lte(self, *_): return self
    def gte(self, *_): return self
    def order(self, _): return self
    def limit(self, _): return self
    def execute(self): return self


SECTION = [
    {"chunk_index": 1, "metadata": {"section_title": "Days in the Schedule to be public holidays"},
     "content": "Public Holidays Act - Section 2. Days in the Schedule to be public holidays\n\n2. Days in the Schedule to be public holidays"},
    {"chunk_index": 4, "metadata": {"section_title": "(1) The days"},
     "content": "Public Holidays Act - Section 2. (1) The days\n\n2. (1) The days mentioned in the Schedule shall be observed throughout Zambia as public holidays."},
    {"chunk_index": 5, "metadata": {}, "content": "(2) Whenever any of the days falls on a Sunday, the following Monday shall be observed."},
    {"chunk_index": 9, "metadata": {}, "content": "Schedule paragraph 2, far away."},
]


class Reply:
    def __init__(self, text):
        self.content = [types.SimpleNamespace(type="thinking", thinking="..."), types.SimpleNamespace(type="text", text=text)]
        self.usage = types.SimpleNamespace(input_tokens=1000, output_tokens=100)


class Client:
    def __init__(self, text): self.text = text; self.seen = []; self.messages = self
    def create(self, **kw): self.seen.append(kw); return Reply(self.text)


CLAIM = {"key": "doc|[s.2]|0", "sentence": "If a holiday falls on a Sunday, the Monday is observed instead.",
         "document_id": "doc", "section": "2(2)", "cite": "[s.2(2)]", "title": "Public Holidays Act"}


class Support(unittest.TestCase):
    def test_the_passage_is_the_section_itself_and_its_continuation_not_the_contents_line(self):
        text = sc.passage(Rows(SECTION), "doc", "2(2)")
        self.assertIn("shall be observed throughout Zambia", text)
        self.assertIn("following Monday", text)
        self.assertNotIn("far away", text)

    def test_a_flag_reaches_the_reader_only_for_not_in_passage_or_contradicted(self):
        for label, flagged in (("supported", 0), ("partly", 0), ("not_a_claim", 0), ("not_in_passage", 1), ("contradicted", 1)):
            out = sc.check(Rows(SECTION), Client('{"label": "%s", "why": "x"}' % label), [CLAIM])
            self.assertEqual(len(out["flags"]), flagged, label)
            self.assertEqual(out["checks"][0]["label"], label)

    def test_the_thinking_block_is_skipped_and_cost_is_counted(self):
        out = sc.check(Rows(SECTION), Client('{"label": "supported", "why": "Section 2(2) says so."}'), [CLAIM])
        self.assertEqual(out["checks"][0]["why"], "Section 2(2) says so.")
        self.assertGreater(out["usd"], 0)

    def test_no_passage_means_no_model_call_and_no_flag(self):
        client = Client('{"label": "not_in_passage"}')
        out = sc.check(Rows([]), client, [CLAIM])
        self.assertEqual(client.seen, [])
        self.assertEqual(out["checks"][0]["label"], "no_passage")
        self.assertEqual(out["flags"], [])

    def test_a_bad_reply_is_not_a_flag_and_em_dashes_are_removed(self):
        self.assertEqual(sc._verdict("no json here")["label"], "unparsed")
        self.assertEqual(sc._verdict('{"label": "contradicted", "why": "It says Monday — not Tuesday."}')["why"], "It says Monday, not Tuesday.")

    def test_at_most_twelve_claims_are_checked(self):
        client = Client('{"label": "supported", "why": ""}')
        out = sc.check(Rows(SECTION), client, [dict(CLAIM, key=str(i)) for i in range(20)])
        self.assertEqual((out["checked"], out["offered"], len(client.seen)), (12, 20, 12))


if __name__ == "__main__":
    unittest.main()
