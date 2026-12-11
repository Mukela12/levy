"""The writ action bundle files what Order VI r.1(1) (SI 58 of 2020) lists,
in the First Schedule's words, and leaves blank only what the advocate knows."""
import io
import unittest
from unittest.mock import patch

from app.services import pdf_tools, tools
from app.services import writ_bundle as wb

ARGS = dict(
    court_division="Principal Registry, Civil", plaintiff_name="Chanda Mulenga",
    defendant_name="Kafue Estates Limited",
    plaintiff_description="The Plaintiff is a businessman of Plot 4521, Kabulonga, Lusaka.",
    defendant_description="The Defendant is a company with its registered office at Plot 9, Cairo Road, Lusaka.",
    plaintiff_address="Plot 4521, Kabulonga, Lusaka", defendant_address="Plot 9, Cairo Road, Lusaka",
    claims=["Payment of the sum of K45,000", "Interest", "Costs"],
    facts=["The Defendant agreed to let shop 4 to the Plaintiff", "The Defendant has not delivered possession"],
    documents=[{"description": "Lease agreement", "date": "3 March 2026"}],
    witnesses=[{"name": "Chanda Mulenga", "about": "the Plaintiff"}],
    counsel_firm="Mwale and Associates", firm_address="Plot 1, Addis Ababa Drive, Lusaka",
)


class Bundle(unittest.IsolatedAsyncioTestCase):
    async def draft(self, **over):
        made = []

        async def keep(*, title, body_markdown, layout=None, **kw):
            made.append({"title": title, "body": body_markdown, "layout": layout})
            return {"result": {"title": title, **pdf_tools.blanks_note(body_markdown)}, "artifact": {"id": f"a{len(made)}"}}

        with patch.object(pdf_tools, "pdf_generate_legal", keep):
            reg = tools.build_tool_registry(owner_id=None, session_id=None)
            out = await reg["draft_writ_bundle"].handler(**{**ARGS, **over})
        return out, made

    async def test_every_paper_the_rule_lists_in_the_schedule_words(self):
        out, made = await self.draft(demand_status="acknowledged", demand_date="1 May 2026",
                                     demand_acknowledged_on="2 May 2026", appearance_days=14)
        body = made[0]["body"]
        for title in ("WRIT OF SUMMONS", "STATEMENT OF CLAIM", "LIST AND DESCRIPTION OF DOCUMENTS TO BE RELIED ON AT TRIAL",
                      "LIST OF WITNESSES TO BE CALLED BY THE PLAINTIFF AT TRIAL"):
            self.assertIn(f'<div class="doc-title">{title}</div>', body)
        self.assertIn("You are commanded in the President's name that within fourteen (14) days after the service", body)
        self.assertIn("(For issue from the Principal Registry)", body)
        self.assertIn("served within twelve calendar months", body)
        self.assertIn("ENDORSEMENTS TO BE MADE WITHIN THREE DAYS AFTER SERVICE", body)
        self.assertIn("receipt of which was acknowledged by the Defendant on 2 May 2026", body)
        self.assertNotIn("AFFIDAVIT OF SERVICE", body)
        self.assertEqual(body.count('<div class="doc-part">'), 5)        # each paper on its own pages
        self.assertEqual(len(made), 1)                                  # no letter: it was sent
        self.assertNotIn("extra_artifacts", out)
        self.assertNotIn("[NUMBER OF DAYS FOR APPEARANCE]", out["result"]["blanks"])
        self.assertIn("Statement of Claim: Order VI r.1(1)(a)", out["result"]["papers"])

    async def test_days_for_appearance_are_never_guessed(self):
        out, made = await self.draft(demand_status="served")
        self.assertIn("[NUMBER OF DAYS FOR APPEARANCE]", out["result"]["blanks"])
        self.assertIn("AFFIDAVIT OF SERVICE OF LETTER OF DEMAND", made[0]["body"])
        self.assertTrue(any("days for appearance" in s for s in out["result"]["next_steps"]))

    async def test_unsent_demand_drafts_the_letter_too(self):
        out, made = await self.draft(demand_status="not_sent", demand_days=7, demand_subject="refund of rent")
        letter = made[1]
        self.assertEqual(letter["layout"], "letter")
        self.assertEqual(out["extra_artifacts"], [{"id": "a2"}])
        self.assertIn("Kafue Estates Limited agreed to let shop 4 to our client", letter["body"])
        self.assertNotIn("the Plaintiff", letter["body"])
        self.assertNotIn("<li>Costs.</li>", letter["body"])     # nothing to claim costs of yet
        self.assertIn("within seven (7) days", letter["body"])
        self.assertIn("ACKNOWLEDGMENT OF RECEIPT", letter["body"])
        self.assertTrue(out["result"]["next_steps"][0].startswith("Serve the letter of demand first"))

    async def test_district_registry_form(self):
        _, made = await self.draft(court_division="Ndola District Registry", demand_status="acknowledged")
        self.assertIn("(For issue from a District Registry)", made[0]["body"])
        self.assertIn("at the above-mentioned District Registry", made[0]["body"])

    async def test_in_person(self):
        _, made = await self.draft(in_person=True, counsel_firm=None, firm_address=None, demand_status="not_sent")
        self.assertIn("the Plaintiff in person", made[0]["body"])
        self.assertIn("agreed to let shop 4 to Chanda Mulenga", made[1]["body"])

    async def test_live_run_faults(self):
        # 11 Dec 2026, first live run: names in capitals, a fact about the
        # demand that then appeared inside the letter itself, and costs demanded.
        out, made = await self.draft(
            plaintiff_name="MUTALE PHIRI", defendant_name="ZAMCRETE SUPPLIES LIMITED", demand_status="not_sent",
            facts=["The Defendant failed to deliver the cement",
                   "Despite a letter of demand served on the Defendant, the Defendant has failed to refund the money"],
            claims=["Payment of K62,500", "Any other relief the Court may deem fit", "Costs of and incidental to this action"])
        bundle, letter = made[0]["body"], made[1]["body"]
        self.assertIn("We act for Mutale Phiri", letter)
        self.assertIn("Zamcrete Supplies Limited failed to deliver the cement", letter)
        self.assertNotIn("letter of demand served", letter)
        self.assertNotIn("Costs of and incidental", letter)
        self.assertNotIn("Any other relief", letter)
        self.assertIn("Despite a letter of demand served", bundle)          # the statement of claim keeps it
        self.assertNotIn("By a letter of demand dated", bundle)            # and does not say it twice

    async def test_statement_of_claim_pleads_the_demand(self):
        _, made = await self.draft(demand_status="acknowledged", demand_date="1 May 2026")
        self.assertIn("By a letter of demand dated 1 May 2026 the Plaintiff demanded", made[0]["body"])

    def test_plain_names(self):
        self.assertEqual(wb.plain_name("ZAMCRETE SUPPLIES LIMITED"), "Zamcrete Supplies Limited")
        self.assertEqual(wb.plain_name("BANK OF ZAMBIA PLC"), "Bank of Zambia PLC")
        self.assertEqual(wb.plain_name("Mutale Phiri"), "Mutale Phiri")

    async def test_refuses_without_claims(self):
        out, _ = await self.draft(claims=[])
        self.assertIn("error", out["result"])


class WordBreaks(unittest.TestCase):
    def test_page_breaks_between_papers(self):
        import docx
        from app.services.docx_tools import render_docx_bytes
        heading = pdf_tools.render_court_heading(court_division="Principal Registry", cause_number=None,
                                                 applicant_name="A", respondent_name="B",
                                                 applicant_role="PLAINTIFF", respondent_role="DEFENDANT")
        body = wb.cover(heading=heading, papers=wb.papers_for("served")) + "".join(
            wb.part(heading + f'<div class="doc-title">PAPER {i}</div><p>Text.</p>') for i in range(3))
        d = docx.Document(io.BytesIO(render_docx_bytes(title="t", body_md=body, legal=True)))
        xml = d.element.body.xml
        self.assertEqual(xml.count('w:type="page"'), 3)


if __name__ == "__main__":
    unittest.main()
