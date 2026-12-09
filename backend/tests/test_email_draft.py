"""Email drafts: written for the user's own mail app, never sent by Levy."""
import sys
import types
import unittest
from unittest import mock

sys.modules.setdefault("weasyprint", types.SimpleNamespace(HTML=None, CSS=None))

from app.services import email_draft as ed  # noqa: E402


class Rows:
    def __init__(self, data): self.data = data
    def table(self, _): return self
    def select(self, _): return self
    def eq(self, *_): return self
    def limit(self, _): return self
    def execute(self): return self


class Email(unittest.TestCase):
    def make(self, rows=(), **kw):
        saved = {}
        def insert(**row):
            saved.update(row)
            return {"id": "art-1", **row}
        with mock.patch("app.services.pdf_tools._insert_artifact_row", side_effect=insert):
            out = ed.make(Rows(list(rows)), owner_id="u1", session_id="s1", **kw)
        return out, saved

    def test_only_real_addresses_go_on_the_draft_and_the_rest_are_reported(self):
        out, saved = self.make(subject="Notice", body="Dear Sir,\n\nPlease find attached.",
                               to=["clerk@firm.co.zm", "[CLIENT EMAIL]", "Mr Banda"], cc="a@b.zm; a@b.zm")
        email = saved["meta"]["email"]
        self.assertEqual(email["to"], ["clerk@firm.co.zm"])
        self.assertEqual(email["cc"], ["a@b.zm"])
        self.assertEqual(out["result"]["not_addresses"], ["[CLIENT EMAIL]", "Mr Banda", "a@b.zm"])
        self.assertEqual(saved["kind"], "email")
        self.assertEqual(saved["storage_path"], ed.NO_FILE)

    def test_markdown_marks_are_taken_out_of_the_body(self):
        _, saved = self.make(subject="x", body="## Heading\n**Bold** and [the Act](https://example.org)\n\n\n\nEnd")
        self.assertEqual(saved["meta"]["email"]["body"], "Heading\nBold and the Act (https://example.org)\n\nEnd")

    def test_blanks_left_open_are_listed(self):
        out, _ = self.make(subject="Re [MATTER NAME]", body="Dear [CLIENT NAME],\n\nThanks.")
        self.assertEqual(out["result"]["blanks_open"], ["[MATTER NAME]", "[CLIENT NAME]"])

    def test_a_document_of_this_user_is_attached_and_another_users_is_refused(self):
        mine = {"id": "doc-1", "title": "Letter of demand", "kind": "pdf", "owner_id": "u1", "session_id": "s9"}
        _, saved = self.make([mine], subject="x", body="y", attach_artifact_id="doc-1")
        self.assertEqual(saved["meta"]["email"]["attachment"], {"artifact_id": "doc-1", "title": "Letter of demand"})
        theirs = dict(mine, owner_id="u2", session_id="s2")
        out, saved = self.make([theirs], subject="x", body="y", attach_artifact_id="doc-1")
        self.assertIn("error", out["result"])
        self.assertEqual(saved, {})

    def test_subject_and_body_are_required(self):
        out, saved = self.make(subject=" ", body="text")
        self.assertIn("error", out["result"])
        self.assertEqual(saved, {})

    def test_the_tool_is_a_deferred_document_tool(self):
        from app.services import tools
        self.assertIn("draft_email", tools.DOCUMENT_TOOLS)


if __name__ == "__main__":
    unittest.main()
