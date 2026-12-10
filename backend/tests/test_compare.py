"""Compare many: each cell's page comes from where its quote is found in the
document, never from the model, and a long document is read in the parts
that answer the questions plus its opening and closing pages."""
import io
import json
import unittest
from types import SimpleNamespace

from app.services import compare as c


def chunk(i, text, page):
    return {"chunk_index": i, "content": text, "page_start": page, "page_end": page}


class Passages(unittest.TestCase):
    def test_short_document_is_read_whole(self):
        chunks = [chunk(i, "word " * 100, i + 1) for i in range(5)]
        picked, whole = c.select_passages(chunks, ["anything"])
        self.assertTrue(whole)
        self.assertEqual(len(picked), 5)

    def test_long_document_keeps_ends_and_relevant_parts_in_order(self):
        filler = "the parties made submissions about costs and procedure " * 40
        chunks = [chunk(i, filler, i + 1) for i in range(60)]
        chunks[30] = chunk(30, "Section 52 of the Employment Code requires a valid reason for termination. " * 10, 31)
        picked, whole = c.select_passages(chunks, ["How was section 52 of the Employment Code applied?"])
        self.assertFalse(whole)
        idx = [p["chunk_index"] for p in picked]
        self.assertEqual(idx, sorted(idx))
        for must in (0, 1, 30, 58, 59):
            self.assertIn(must, idx)
        self.assertLessEqual(sum(len(p["content"]) for p in picked), c.BUDGET_CHARS + len(filler) * 4)


class Quotes(unittest.TestCase):
    chunks = [chunk(0, "IN THE COURT OF APPEAL\nHOLDEN AT LUSAKA", 1),
              chunk(1, "We find that the dismis-\nsal was unfair and contrary to section 52 (3) of the Employment Code.", 22),
              chunk(2, "We award a global sum of 3 months’ salary with interest.", 30)]

    def test_page_is_where_the_quote_is(self):
        hit = c.locate("the dismissal was unfair and contrary to section 52(3)", self.chunks)
        self.assertEqual(hit["page_start"], 22)
        hit = c.locate("We award a global sum of 3 months' salary", self.chunks)
        self.assertEqual(hit["page_start"], 30)

    def test_invented_or_tiny_quotes_are_not_found(self):
        self.assertIsNone(c.locate("the dismissal was fair and lawful in every respect", self.chunks))
        self.assertIsNone(c.locate("section 52", self.chunks))

    def test_scan_noise_between_words(self):
        scan = [chunk(0, "IN THE HIGH COURT OF ZAMBIA le ,-- - tkic 2023/HP/1189 AT THE PRINCIPAL REGISTRY LI HOLDEN AT LUSAKA hil 2124 (Civil Jurisdiction)", 1)]
        hit = c.locate("IN THE HIGH COURT OF ZAMBIA AT THE PRINCIPAL REGISTRY HOLDEN AT LUSAKA (Civil Jurisdiction)", scan)
        self.assertEqual(hit["page_start"], 1)
        # The same words scattered over a long passage are not a quote.
        spread = [chunk(0, " filler words here " * 3 + " ".join(f"{w} and much more text between them" for w in
                   "the court held that the dismissal was unfair".split()), 4)]
        self.assertIsNone(c.locate("the court held that the dismissal was unfair", spread))

    def test_quote_across_two_chunks(self):
        hit = c.locate("HOLDEN AT LUSAKA We find that the dismissal was unfair", self.chunks)
        self.assertEqual(hit["page_start"], 1)


class Reading(unittest.TestCase):
    def fake(self, reply: dict):
        msg = SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps(reply))],
                              usage=SimpleNamespace(input_tokens=10_000, output_tokens=500))
        return SimpleNamespace(messages=SimpleNamespace(create=lambda **k: msg))

    def test_cells_are_checked_against_the_text(self):
        reply = {"cells": [
            {"q": 1, "found": True, "answer": "Unfair — breach of s.52(3).", "quote": "the dismissal was unfair and contrary to section 52 (3)"},
            {"q": 2, "found": True, "answer": "Five years' pay.", "quote": "we award five years of salary to the appellant"},
            {"q": 3, "found": False, "answer": "Not stated in the parts read.", "quote": ""}]}
        orig = c._chunks
        c._chunks = lambda db, doc_id: Quotes.chunks
        try:
            out = c.read_document(None, self.fake(reply), {"id": "x", "title": "T"}, ["a", "b", "c"])
        finally:
            c._chunks = orig
        a, b, d = out["cells"]
        self.assertTrue(a["verified"])
        self.assertEqual(a["pages"], "p. 22")
        self.assertNotIn("—", a["answer"])
        self.assertFalse(b["verified"])
        self.assertIn("not found", b["note"])
        self.assertEqual(b["pages"], "")
        self.assertFalse(d["found"])
        self.assertNotIn("note", d)
        self.assertEqual(out["coverage"], "whole")
        self.assertGreater(out["usd"], 0)

    def test_missing_cells_are_filled(self):
        cells = c._parse('{"cells": [{"q": 2, "found": true, "answer": "B", "quote": "q"}]}', 3)
        self.assertEqual([x["answer"] for x in cells], ["No answer came back.", "B", "No answer came back."])


class Exports(unittest.TestCase):
    table = {"title": "Section 52 cases", "questions": ["Court?", "Outcome?"], "docs": [
        {"title": "A v B", "year": 2023, "coverage": "whole", "cells": [
            {"found": True, "answer": "Court of Appeal", "quote": "IN THE COURT OF APPEAL", "pages": "p. 1"},
            {"found": True, "answer": "Allowed", "quote": "appeal allowed", "pages": "", "note": "The quote was not found."}]},
        {"title": "C v D", "status": "no_text", "cells": []}]}

    def test_xlsx(self):
        from openpyxl import load_workbook
        ws = load_workbook(io.BytesIO(c.to_xlsx(self.table))).active
        self.assertEqual(ws["A2"].value, "A v B (2023)")
        self.assertEqual(ws["B1"].value, "1. Court?")
        self.assertIn("“IN THE COURT OF APPEAL” (p. 1)", ws["B2"].value)
        self.assertIn("Levy holds no text", ws["B3"].value)
        self.assertEqual(ws.freeze_panes, "B2")

    def test_docx(self):
        import docx
        d = docx.Document(io.BytesIO(c.to_docx(self.table)))
        text = "\n".join(p.text for p in d.paragraphs)
        self.assertIn("A v B (2023)", text)
        self.assertIn("“IN THE COURT OF APPEAL” (p. 1)", text)
        self.assertIn("The quote was not found.", text)


class Inputs(unittest.TestCase):
    def test_questions(self):
        qs = c.clean_questions(["  Who won? ", "Who won?", "", "x" * 400] + [f"q{i}" for i in range(10)])
        self.assertEqual(qs[0], "Who won?")
        self.assertEqual(len(qs[1]), c.MAX_QUESTION_CHARS)
        self.assertEqual(len(qs), c.MAX_QUESTIONS)

    def test_view_marks_a_stalled_run(self):
        v = c.view({"id": "1", "title": "T", "meta": {"status": "running", "started_at": "2026-01-01T00:00:00+00:00",
                                                       "questions": ["q"], "docs": [{"id": "d", "usd": 1, "cells": []}]}})
        self.assertEqual(v["status"], "stopped")
        self.assertNotIn("usd", v["docs"][0])


if __name__ == "__main__":
    unittest.main()
