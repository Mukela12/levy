"""A guest's question is never stored. What their answer could not find is
kept as legal references only, so the library can grow from guest use."""
import unittest

from app.services import run_log as rl

LOG = {
    "stop": "end_turn",
    "misses": [{"tool": "search_corpus", "q": "Lands Act section 13 consent to assign", "why": "empty"},
               {"tool": "read_pdf_pages", "q": "https://example.gov.uk/a.pdf", "why": "error"},
               {"tool": "gov_search", "q": "my landlord Mr Phiri at Plot 12", "why": "empty"}],
    "said_missing": [
        "I could not retrieve the text of Order 49 of the High Court Rules on service.",
        "I did not read Sakachoma v Mwale Holdings or section 52 of the Employment Code Act.",
        "Your employer Banda Trading owes K45,000 and I did not find the rule.",
    ],
}


class GuestGaps(unittest.TestCase):
    def test_only_acts_and_orders(self):
        gaps = rl.guest_gaps(LOG)
        self.assertIn("Lands Act s.13", gaps)
        self.assertIn("High Court Rules Order 49", gaps)
        self.assertIn("Employment Code Act s.52", gaps)
        self.assertNotIn("High Court Rules", gaps)                 # its Order is already listed
        joined = " ".join(gaps)
        for private in ("Sakachoma", "Mwale", "Banda", "45,000", "Phiri", "Plot", "http"):
            self.assertNotIn(private, joined)

    def test_kept_in_the_guest_record_with_the_counts(self):
        out = rl.for_guest(LOG)
        self.assertEqual(out["misses"], 3)
        self.assertEqual(out["said_missing"], 3)
        self.assertEqual(out["gaps"], rl.guest_gaps(LOG))

    def test_capped_and_empty(self):
        many = {"said_missing": [f"I did not read section {i} of the Lands Act or the Act No. {i} Act." for i in range(20)]}
        self.assertLessEqual(len(rl.guest_gaps(many)), rl.MAX_GAPS)
        self.assertEqual(rl.guest_gaps({}), [])
        self.assertNotIn("gaps", rl.for_guest({"stop": "end_turn"}))


if __name__ == "__main__":
    unittest.main()
