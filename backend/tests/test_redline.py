"""Review mode's tracked changes: each suggestion lands as a change Word can
accept or reject, or is reported back unplaced. Nothing is guessed."""
import io
import unittest
import zipfile

import docx
from lxml import etree

from app.services import redline

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _draft() -> bytes:
    d = docx.Document()
    p = d.add_paragraph("1. The Employee shall work ")
    p.add_run("forty-eight (48)").bold = True
    p.add_run(" hours per week.")
    d.add_paragraph("2. The Employee’s probation shall last twelve (12) months.")
    d.add_paragraph("3. Either party may end this contract without notice.")
    d.add_paragraph("4. Rent is K5,000. Interest is K5,000.")
    b = io.BytesIO()
    d.save(b)
    return b.getvalue()


def _xml(data: bytes, name: str = "word/document.xml"):
    return etree.fromstring(zipfile.ZipFile(io.BytesIO(data)).read(name))


class Edits(unittest.TestCase):
    def test_replace_across_runs_is_tracked(self):
        out, res = redline.apply_edits(_draft(), [
            {"find": "forty-eight (48) hours", "replace": "forty-five (45) hours", "note": "Employment Code Act 2019"}])
        self.assertTrue(res[0]["applied"])
        root = _xml(out)
        deleted = "".join(t.text for t in root.iter(W + "delText"))
        inserted = "".join(t.text for i in root.iter(W + "ins") for t in i.iter(W + "t"))
        self.assertEqual(deleted, "forty-eight (48)")       # " hours" is the same, so not marked
        self.assertEqual(inserted, "forty-five (45)")
        for el in list(root.iter(W + "ins")) + list(root.iter(W + "del")):
            self.assertEqual(el.get(W + "author"), "Levy")
        # The rest of the paragraph is untouched.
        self.assertIn("1. The Employee shall work ", redline.docx_text(out))
        self.assertIn(" per week.", redline.docx_text(out))

    def test_note_becomes_a_registered_comment(self):
        out, _ = redline.apply_edits(_draft(), [{"find": "without notice", "note": "Notice is required: s.53"}])
        z = zipfile.ZipFile(io.BytesIO(out))
        self.assertIn("word/comments.xml", z.namelist())
        self.assertIn(b"comments.xml", z.read("word/_rels/document.xml.rels"))
        self.assertIn(b"/word/comments.xml", z.read("[Content_Types].xml"))
        comments = _xml(out, "word/comments.xml")
        self.assertIn("Notice is required: s.53", "".join(t.text for t in comments.iter(W + "t")))
        root = _xml(out)
        self.assertEqual(len(list(root.iter(W + "commentRangeStart"))), 1)
        self.assertEqual(len(list(root.iter(W + "commentReference"))), 1)
        self.assertEqual(len(list(root.iter(W + "del"))), 0)      # a comment changes nothing

    def test_curly_quotes_and_spacing_still_match(self):
        out, res = redline.apply_edits(_draft(), [
            {"find": "Employee's  probation shall last twelve (12) months", "replace": "Employee's probation shall last three (3) months"}])
        self.assertTrue(res[0]["applied"], res)

    def test_delete_and_insert_paragraph(self):
        out, res = redline.apply_edits(_draft(), [
            {"find": " without notice", "replace": ""},
            {"after": "may end this contract", "insert": "3A. Notice shall be one month.", "note": "s.53"}])
        self.assertTrue(all(r["applied"] for r in res), res)
        paras = redline.docx_text(out).split("\n")
        self.assertEqual(paras[3], "3A. Notice shall be one month.")
        new = _xml(out).findall(f".//{W}body/{W}p")[3]
        self.assertIsNotNone(new.find(f"{W}pPr/{W}rPr/{W}ins"))   # rejecting removes the paragraph

    def test_unplaceable_edits_are_reported_not_guessed(self):
        out, res = redline.apply_edits(_draft(), [
            {"find": "K5,000", "replace": "K6,000"},                       # twice in the draft
            {"find": "no such words anywhere", "replace": "x"},
            {"find": "per week. 2. The Employee", "replace": "x"},          # across paragraphs
            {"find": "probation shall last", "replace": "probation lasts"},
            {"find": "shall last twelve", "replace": "lasts twelve"},       # overlaps the change above
        ])
        self.assertEqual([r["applied"] for r in res], [False, False, False, True, False])
        self.assertIn("2 times", res[0]["reason"])
        self.assertIn("not in the draft", res[1]["reason"])
        self.assertIn("two paragraphs", res[2]["reason"])

    def test_levy_text_is_never_matched_again(self):
        out, res = redline.apply_edits(_draft(), [
            {"find": "twelve (12) months", "replace": "three (3) months"},
            {"find": "three (3) months", "replace": "six (6) months"}])
        self.assertEqual([r["applied"] for r in res], [True, False])

    def test_existing_comments_keep_their_ids(self):
        first, _ = redline.apply_edits(_draft(), [{"find": "without notice", "note": "one"}])
        second, _ = redline.apply_edits(first, [{"find": "Rent is", "note": "two"}])
        ids = [c.get(W + "id") for c in _xml(second, "word/comments.xml").findall(W + "comment")]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(len(ids), 2)

    def test_text_draft_and_view(self):
        src = redline.docx_from_text("Clause one says this.\nClause two says that.")
        out, res = redline.apply_edits(src, [{"find": "says that", "replace": "says the other", "note": "Why"}])
        self.assertTrue(res[0]["applied"])
        view = redline.redline_html(out)
        self.assertIn("says <del>that</del><ins>the other</ins>", view)
        self.assertIn("<li>Why</li>", view)
        md = redline.changes_markdown([{"find": "says that", "replace": "says the other", "note": "Why"}], res)
        self.assertEqual(md, "1. Replace “says that” with “says the other”. Why")

    def test_opens_in_python_docx(self):
        out, _ = redline.apply_edits(_draft(), [
            {"find": "forty-eight (48)", "replace": "forty", "note": "a"},
            {"after": "Interest is", "insert": "5. New.\n6. Newer."}])
        d = docx.Document(io.BytesIO(out))
        self.assertEqual(len(d.paragraphs), 6)


if __name__ == "__main__":
    unittest.main()


class Reading(unittest.TestCase):
    def test_run_with_several_parts_reads_whole(self):
        d = docx.Document()
        r = d.add_paragraph().add_run("Name:")
        r.add_tab()
        r.add_text("Mary Banda")
        b = io.BytesIO()
        d.save(b)
        self.assertEqual(redline.docx_text(b.getvalue()), "Name:\tMary Banda")


class Narrow(unittest.TestCase):
    def test_only_changed_words_are_marked(self):
        d = docx.Document()
        d.add_paragraph("7. This Contract is governed by the laws of England and Wales.")
        b = io.BytesIO(); d.save(b)
        out, res = redline.apply_edits(b.getvalue(), [{
            "find": "This Contract is governed by the laws of England and Wales.",
            "replace": "This Contract is governed by the laws of the Republic of Zambia."}])
        self.assertTrue(res[0]["applied"])
        root = _xml(out)
        self.assertEqual("".join(t.text for t in root.iter(W + "delText")), "England and Wales")
        self.assertEqual("".join(t.text for i in root.iter(W + "ins") for t in i.iter(W + "t")), "the Republic of Zambia")
        self.assertEqual(redline.docx_text(out), "7. This Contract is governed by the laws of the Republic of Zambia.")

    def test_pure_insertion_inside_a_sentence(self):
        d = docx.Document()
        d.add_paragraph("Either party may end this contract.")
        b = io.BytesIO(); d.save(b)
        out, res = redline.apply_edits(b.getvalue(), [{
            "find": "Either party may end this contract.",
            "replace": "Either party may end this contract on one month's notice.", "note": "s.53"}])
        self.assertTrue(res[0]["applied"], res)
        root = _xml(out)
        self.assertEqual(list(root.iter(W + "del")), [])
        self.assertEqual(redline.docx_text(out), "Either party may end this contract on one month's notice.")

    def test_narrow_keeps_whole_words(self):
        self.assertEqual(redline._narrow("twelve (12) months", 0, 18, "three (3) months"), (0, 11, "three (3)"))
