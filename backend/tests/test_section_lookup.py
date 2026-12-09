"""A tapped citation opens at the section, not at the contents page."""
import unittest

from app.services.section_lookup import pick_page, section_page


class Rows:
    def __init__(self, data): self.data = data; self.filters = []
    def table(self, _): return self
    def select(self, _): return self
    def eq(self, k, v): self.filters.append((k, v)); return self
    def order(self, _): return self
    def limit(self, _): return self
    def execute(self): return self


class SectionPage(unittest.TestCase):
    def test_the_section_itself_wins_over_its_line_in_the_contents(self):
        rows = [{"page_start": 2, "chunk_index": 20, "metadata": {"section_title": "Establishment of general fund"},
                 "content": "Act - Part III - Section 18. Establishment of general fund  18. Establishment of general fund"},
                {"page_start": 10, "chunk_index": 64, "metadata": {"section_title": "The Corporation shall establish a general fund"},
                 "content": "Act - Section 18. The Corporation shall establish a general fund  18. The Corporation shall establish a general fund (a) into which shall be paid all moneys received by the Corporation"}]
        self.assertEqual(pick_page(rows), 10)

    def test_a_contents_line_with_a_footer_or_the_next_heading_is_still_a_contents_line(self):
        from app.services.section_lookup import _contents_line
        self.assertTrue(_contents_line({"metadata": {"section_title": "Registrars"},
                                        "content": "THE HIGH COURT ACT - Part III - Section 6. Registrars  Copyright Ministry of Legal Affairs, Government of the Republic of Zambia The Laws of Zambia 6. Registrars"}))
        self.assertTrue(_contents_line({"metadata": {"section_title": "Register of companies"},
                                        "content": "COMPANIES ACT - Section 12. Register of companies  12. Register of companies Division 2.2-Types of company"}))
        self.assertFalse(_contents_line({"metadata": {"section_title": "Short title"},
                                         "content": "Act - Section 1. Short title  1. Short title This Act may be cited as the Public Holidays Act."}))

    def test_old_edition_contents_lines_are_recognised(self):
        from app.services.section_lookup import _contents_line
        # title with a split letter, as the parser left it
        self.assertTrue(_contents_line({"metadata": {"section_title": "D ays in the Schedule to be public holidays"},
                                        "content": "Public Holidays Act - Section 2. Days in the Schedule to be public holidays\n\n2. Days in the Schedule to be public holidays"}))
        # the last entry, with the Act's cover page glued on
        self.assertTrue(_contents_line({"metadata": {"section_title": "P ower to declare additional public holidays"},
                                        "content": "Public Holidays Act - Section 3. Power to declare additional public holidays\n\n3. Power to declare additional public holidays\nSCHEDULE-Public holidays\nCHAPTER 272\nPUBLIC HOLIDAYS Acts No.\n14 of 1964\nAn Act to make provision for public holidays; and to provide for matters incidental"}))
        # the section itself, whose margin note repeats the title
        self.assertFalse(_contents_line({"metadata": {"section_title": "(1) The days mentioned in the Schedule s"},
                                         "content": "Public Holidays Act - Section 2. (1) The days mentioned\n\n2. (1) The days mentioned in the Schedule shall be observed throughout Zambia as Days in the Schedule\npublic holidays. to be public holidays"}))
        # a one-line section is still law
        self.assertFalse(_contents_line({"metadata": {"section_title": "This Act may be cited as the Public Holi"},
                                         "content": "Public Holidays Act - Section 1. This Act may be cited\n\n1. This Act may be cited as the Public Holidays Act. Short title"}))

    def test_a_schedule_paragraph_with_the_same_number_does_not_win(self):
        rows = [{"page_start": 7, "chunk_index": 51, "content": "Section 7. (1) The functions shall be " + "x" * 300},
                {"page_start": 25, "chunk_index": 115, "content": "7. (1) There shall be the following licences " + "y" * 900}]
        self.assertEqual(pick_page(rows), 7)

    def test_only_the_contents_line_still_gives_a_page(self):
        self.assertEqual(pick_page([{"page_start": 2, "chunk_index": 3, "metadata": {"section_title": "Repeal"}, "content": "Section 4. Repeal"}]), 2)

    def test_nothing_found_is_none_not_page_one(self):
        self.assertIsNone(pick_page([]))
        self.assertIsNone(pick_page([{"page_start": None, "content": "x"}]))

    def test_the_section_is_normalised_before_the_lookup(self):
        db = Rows([{"page_start": 35, "chunk_index": 1, "content": "x" * 400}])
        self.assertEqual(section_page(db, "doc", "Section 53(1)(a)"), 35)
        self.assertIn(("metadata->>section_number", "53"), db.filters)
        self.assertIsNone(section_page(Rows([]), "doc", ""))


if __name__ == "__main__":
    unittest.main()
