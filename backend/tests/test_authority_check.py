"""The authorities check: a lawyer's own document read against the library."""
import io
import sys
import types
import unittest
import zipfile
from unittest.mock import patch

sys.modules.setdefault("weasyprint", types.SimpleNamespace(HTML=None, CSS=None))

from app.services import authority_check as ac  # noqa: E402
from app.services import citation_audit as audit  # noqa: E402

INDEX = [
    {"id": "ec", "title": "THE EMPLOYMENT CODE ACT, 2019", "short_name": "Employment Code Act", "document_type": "act", "year": 2019},
    {"id": "lim", "title": "Limitation Act 1939 (England, applied in Zambia)", "short_name": "Limitation Act", "document_type": "act", "year": 1939},
]

for _r in INDEX:   # as _load_index prepares its rows
    _t, _s = audit._with_act(_r, _r["title"]), audit._with_act(_r, _r["short_name"])
    _r["_ntitle"], _r["_nshort"], _r["_btitle"], _r["_bshort"] = audit._norm(_t), audit._norm(_s), audit._base(_t), audit._base(_s)


def texts(found):
    return [c["text"] for c in found]


class Extraction(unittest.TestCase):
    def test_cases_joined_by_and_are_each_found(self):
        t = ("We rely on Swarp Spinning Mills Plc v Chileshe and Others (2002) ZR 23 and Attorney General v "
             "Mpundu (1984) ZR 6. See also Donoghue v Stevenson [1932] AC 562 and Banda v Mwale Transport Ltd (2019) ZMSC 400.")
        self.assertEqual(texts(audit.extract_citations(t, limit=None)), [
            "Swarp Spinning Mills Plc v Chileshe and Others (2002)", "Attorney General v Mpundu (1984)",
            "Donoghue v Stevenson (1932)", "Banda v Mwale Transport Ltd (2019)"])

    def test_a_neighbours_english_report_does_not_make_a_zambian_case_foreign(self):
        t = "Attorney General v Mpundu (1984) ZR 6. See also Donoghue v Stevenson [1932] AC 562."
        by = {c["text"]: c for c in audit.extract_citations(t, limit=None)}
        self.assertFalse(by["Attorney General v Mpundu (1984)"]["foreign"])
        self.assertTrue(by["Donoghue v Stevenson (1932)"]["foreign"])

    def test_a_party_with_numbered_others_is_still_one_party(self):
        t = "In Mwanza and 29 Others v ZESCO Limited (2015) ZR 40 the court agreed."
        self.assertEqual(texts(audit.extract_citations(t, limit=None)), ["Mwanza and 29 Others v ZESCO Limited (2015)"])

    def test_one_name_under_two_years_is_two_acts(self):
        t = "Under the Limitation Act 1939 the period is six years. The Defendant relies on the Limitation Act 1980."
        self.assertEqual(texts(audit.extract_citations(t, limit=None)), ["Limitation Act 1939", "Limitation Act 1980"])

    def test_one_act_named_with_and_without_its_year_stays_one(self):
        t = "The Employment Code Act, 2019 applies. Section 52 of the Employment Code Act is clear. See the Employment Code Act, 2019."
        self.assertEqual(len(audit.extract_citations(t, limit=None)), 1)
        t = "The Employment Code Act applies. Section 52 of the Employment Code Act, 2019 is clear."
        self.assertEqual(len(audit.extract_citations(t, limit=None)), 1)


class Check(unittest.TestCase):
    def run_check(self, text):
        with patch.object(audit, "_load_index", return_value=INDEX), \
             patch.object(audit, "_index_lookups", lambda *a, **k: None), \
             patch.object(audit, "_library_named", lambda *a, **k: None), \
             patch.object(audit, "_law_status", lambda *a, **k: {}), \
             patch.object(audit, "_dead_sections", lambda *a, **k: []):
            return ac.check(text)

    def test_each_verdict_carries_the_sentence_that_cites_it(self):
        r = self.run_check("The claim is in time.\n\nThe dismissal breached section 52 of the Employment Code Act No. 3 of 2019. "
                           "It also breached natural justice. Later the Employment Code Act No. 3 of 2019 is cited again.")
        v = r["citations"][0]
        self.assertEqual(v["status"], "verified")
        self.assertEqual(v["mentions"], 2)
        self.assertTrue(v["context"].startswith("The dismissal breached section 52"))
        self.assertNotIn("The claim is in time", v["context"])
        self.assertNotIn("natural justice", v["context"])
        self.assertTrue(v["context"].endswith("2019."))
        self.assertEqual((r["found"], r["checked"], r["truncated"]), (1, 1, False))

    def test_the_later_english_act_names_the_act_zambia_applies(self):
        r = self.run_check("The Defendant relies on the Limitation Act 1980, which does not apply.")
        v = r["citations"][0]
        self.assertEqual(v["status"], "not_found")
        self.assertEqual(v["applied_instead"], {"document_id": "lim", "title": "Limitation Act 1939"})

    def test_the_applied_act_itself_is_verified_and_not_redirected(self):
        v = self.run_check("Under the Limitation Act 1939 the period is six years.")["citations"][0]
        self.assertEqual(v["status"], "verified")
        self.assertNotIn("applied_instead", v)

    def test_a_case_written_with_square_brackets_still_gets_its_context(self):
        v = self.run_check("See also Donoghue v. Stevenson [1932] AC 562 on the duty of care.")["citations"][0]
        self.assertEqual(v["mentions"], 1)
        self.assertIn("duty of care", v["context"])

    def test_a_document_may_cite_more_than_an_answer(self):
        many = " ".join(f"See Party{chr(65 + i // 26)}{chr(65 + i % 26)} Holdings Ltd v Other{chr(65 + i % 26)}{chr(65 + i // 26)} Mining Plc ({2000 + i % 20}) ZR {i + 1}." for i in range(30))
        r = self.run_check(many)
        self.assertEqual(r["found"], 30)
        self.assertEqual(r["checked"], 30)

    def test_long_text_is_cut_and_says_so(self):
        with patch.object(ac, "MAX_CHARS", 200):
            r = self.run_check("x " * 300)
        self.assertTrue(r["truncated"])
        self.assertEqual(r["chars"], 200)

    def test_the_answer_audit_keeps_its_own_limits(self):
        many = " ".join(f"See Party{chr(65 + i // 26)}{chr(65 + i % 26)} Holdings Ltd v Other{chr(65 + i % 26)}{chr(65 + i // 26)} Mining Plc ({2000 + i % 20}) ZR {i + 1}." for i in range(30))
        with patch.object(audit, "_load_index", return_value=INDEX), patch.object(audit, "_index_lookups", lambda *a, **k: None), \
             patch.object(audit, "_library_named", lambda *a, **k: None):
            self.assertEqual(len(audit.audit_answer(many)), 20)


def docx(document_xml, footnotes_xml=None):
    b = io.BytesIO()
    with zipfile.ZipFile(b, "w") as z:
        z.writestr("word/document.xml", document_xml)
        if footnotes_xml:
            z.writestr("word/footnotes.xml", footnotes_xml)
    return b.getvalue()


W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'


class Files(unittest.TestCase):
    def test_word_text_includes_footnotes_and_skips_deleted_text(self):
        body = (f'<w:document {W}><w:body><w:p><w:r><w:t>The dismissal was unfair.</w:t></w:r>'
                f'<w:del><w:r><w:delText>See the Employment Act.</w:delText></w:r></w:del></w:p></w:body></w:document>')
        notes = f'<w:footnotes {W}><w:footnote><w:p><w:r><w:t>Section 52, Employment Code Act No. 3 of 2019.</w:t></w:r></w:p></w:footnote></w:footnotes>'
        text = ac.text_from_file("Skeleton.DOCX", docx(body, notes))
        self.assertIn("The dismissal was unfair.", text)
        self.assertIn("Employment Code Act No. 3 of 2019", text)
        self.assertNotIn("Employment Act.", text)

    def test_files_levy_cannot_read_say_what_to_do(self):
        for name, data, word in (("a.doc", b"x", ".docx"), ("a.docx", b"not a zip", "Word document"),
                                 ("a.xlsx", b"x", "Word file"), ("a.pdf", b"not a pdf", "could not open"),
                                 ("big.txt", b"x" * (ac.MAX_BYTES + 1), "8 MB")):
            with self.assertRaises(ac.Unreadable) as e:
                ac.text_from_file(name, data)
            self.assertIn(word, str(e.exception))

    def test_a_zip_that_is_not_a_document_is_refused(self):
        b = io.BytesIO()
        with zipfile.ZipFile(b, "w") as z:
            z.writestr("evil.txt", "x")
        with self.assertRaises(ac.Unreadable):
            ac.text_from_file("a.docx", b.getvalue())

    def test_lines_a_pdf_broke_are_joined(self):
        self.assertEqual(ac._unwrap("In Attorney General v\nMutuna the court held.\nNext sentence here.\n\nNew para"),
                         "In Attorney General v Mutuna the court held.\nNext sentence here.\n\nNew para")


class Throttle(unittest.TestCase):
    def test_a_burst_of_checks_is_refused(self):
        from fastapi import HTTPException
        from app.routes import api
        api._AUTHORITY_HITS.pop("u-test", None)
        for _ in range(api._AUTHORITY_LIMIT):
            api._authority_throttle("u-test")
        with self.assertRaises(HTTPException) as e:
            api._authority_throttle("u-test")
        self.assertEqual(e.exception.status_code, 429)
        api._AUTHORITY_HITS.pop("u-test", None)

    def test_empty_text_is_a_400(self):
        from fastapi import HTTPException
        from app.routes import api
        with self.assertRaises(HTTPException) as e:
            api._authority_result("   ")
        self.assertEqual(e.exception.status_code, 400)


if __name__ == "__main__":
    unittest.main()
