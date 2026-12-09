"""December 2026 harness changes: the run record, on-demand document tools,
the one-hour prefix cache, wider official sources, and leading cases.

The numbers behind them came from 245 saved answers (1 Nov to 8 Dec 2026):
the fixed prefix was rewritten on 73% of answers, the document tools were two
fifths of the tool text on questions that drafted nothing, and most case
citations the check could not settle were real English and ICJ authorities.
"""
import asyncio
import sys
import types
import unittest
from types import SimpleNamespace as NS
from unittest.mock import patch

sys.modules.setdefault("weasyprint", types.SimpleNamespace(HTML=None, CSS=None))

from app.services import citation_audit as ca, leading_cases as lc, pricing, run_log, source_trust, tools  # noqa: E402
from app.services.chat_persist import RunAccumulator  # noqa: E402


def call(name, result, args=None, web=None):
    return tools.ToolCallRecord(id="t", name=name, input=args or {}, result=result, web_sources=web or [])


class RunLog(unittest.TestCase):
    def test_tool_states(self):
        self.assertEqual(run_log.tool_state({"matches": [{"a": 1}], "count": 1}), "ok")
        self.assertEqual(run_log.tool_state({"matches": [], "count": 0}), "empty")
        self.assertEqual(run_log.tool_state({"matches": [{"a": 1}], "library_miss": True}), "empty")
        self.assertEqual(run_log.tool_state({"found": False}), "empty")
        self.assertEqual(run_log.tool_state({"matches": [{"a": 1}], "named_case_not_held": "A v B"}), "empty")
        self.assertEqual(run_log.tool_state({"error": "direct fetch 404"}), "error")
        self.assertEqual(run_log.tool_state({"error": "tool web_fetch timed out after 25s"}), "timeout")
        self.assertEqual(run_log.tool_state("text"), "ok")

    def test_records_misses_and_what_was_read_online_after_them(self):
        log = run_log.build(
            tool_calls=[
                call("search_corpus", {"matches": [], "count": 0}, {"query": "drivers hours of work order"}),
                call("gov_search", {"matches": [{"url": "https://www.parliament.gov.zm/node/1"}], "count": 1},
                     {"query": "SI 106 of 2020"}),
                call("web_fetch", {"url": "https://www.parliament.gov.zm/node/1", "content": "x" * 50},
                     {"url": "https://www.parliament.gov.zm/node/1"},
                     web=[{"url": "https://www.parliament.gov.zm/node/1", "title": "SI 106"}]),
                call("web_fetch", {"error": "direct fetch 403"}, {"url": "https://natlex.ilo.org/x"}),
            ],
            answer_text="The order is short. I could not find the text of SI 93 of 2021 on any official site. Ask the Printer.",
            stop="end_turn",
        )
        self.assertEqual(log["stop"], "end_turn")
        self.assertEqual(log["tools"]["search_corpus"], {"n": 1, "empty": 1})
        self.assertEqual(log["tools"]["web_fetch"], {"n": 2, "error": 1})
        self.assertEqual([(m["tool"], m["why"]) for m in log["misses"]],
                         [("search_corpus", "empty"), ("web_fetch", "error")])
        self.assertEqual(log["misses"][0]["q"], "drivers hours of work order")
        self.assertEqual(log["web_finds"], [{"url": "https://www.parliament.gov.zm/node/1", "title": "SI 106",
                                             "trust": "official", "tool": "web_fetch", "after_miss": True}])
        self.assertEqual(log["said_missing"], ["I could not find the text of SI 93 of 2021 on any official site."])

    def test_stop_reasons(self):
        self.assertEqual(run_log.build(tool_calls=[], stop="end_turn", cap_reached=True)["stop"], "cap")
        self.assertEqual(run_log.build(tool_calls=[], stop="tool_use", asked_user=True)["stop"], "asked_user")
        failed = run_log.build(tool_calls=[], error="RateLimitError: 429",
                               fallbacks=[{"model": "claude-sonnet-5-5", "why": "RateLimitError"}])
        self.assertEqual((failed["stop"], failed["fallbacks"][0]["why"]), ("error", "RateLimitError"))
        self.assertEqual(run_log.build(tool_calls=[], stop="max_tokens", continuations=2)["continuations"], 2)

    def test_unsettled_authorities_are_listed_with_the_reason(self):
        audit = [
            {"kind": "case", "text": "A v B", "status": "verified", "document_id": "d"},
            {"kind": "case", "text": "Salomon v Salomon", "status": "not_found", "seen": {"in": "leading"}},
            {"kind": "case", "text": "Phiri v Banda (2019)", "status": "not_found", "index_checked": True},
            {"kind": "statute", "text": "Flurbo Act", "status": "not_found"},
            {"kind": "case", "text": "X v Y", "status": "not_found", "disclaimed": True},
            {"kind": "case", "text": "Old v Case", "status": "not_found", "foreign": True},
        ]
        got = run_log.build(tool_calls=[], audit=audit)["unsettled"]
        self.assertEqual([(u["text"], u["why"]) for u in got],
                         [("Phiri v Banda (2019)", "not_listed"), ("Flurbo Act", "untraced"), ("X v Y", "disclaimed")])

    def test_never_raises_and_guest_record_has_counts_only(self):
        self.assertEqual(run_log.build(tool_calls=[object(), None, {"name": 3}], audit=[None, 5])["stop"], "unknown")
        log = run_log.build(tool_calls=[call("search_corpus", {"matches": []}, {"query": "a private question"})],
                            answer_text="I could not find it.", stop="end_turn")
        guest = run_log.for_guest(log)
        self.assertEqual(guest, {"stop": "end_turn", "misses": 1, "said_missing": 1})
        self.assertNotIn("private", str(guest))

    def test_saved_as_a_block_and_a_failed_run_keeps_its_message(self):
        acc = RunAccumulator()
        acc.consume({"type": "token", "content": "Answer."})
        acc.consume({"type": "run_log", "log": {"stop": "end_turn"}})
        acc.consume({"type": "usage", "usage": {"usd_est": 0.1}})
        rows = []
        db = NS(table=lambda _n: NS(insert=lambda row: NS(execute=lambda: rows.append(row) or NS(data=[{"id": "m1"}]))))
        with patch("app.services.chat_persist.get_db", return_value=db):
            self.assertEqual(acc.save("s1"), "m1")
        kinds = [b["kind"] for b in rows[0]["blocks"]]
        self.assertEqual(kinds, ["text", "usage", "run_log"])
        self.assertEqual(rows[0]["blocks"][-1]["stop"], "end_turn")

        failed = RunAccumulator()
        failed.consume({"type": "run_log", "log": {"stop": "error", "error": "RateLimitError"}})
        failed.consume({"type": "error", "message": "Levy is busy. Please try again."})
        self.assertTrue(failed.has_content())
        self.assertEqual(failed.content, "Levy is busy. Please try again.")
        # An error after an answer has streamed does not overwrite it.
        acc.consume({"type": "error", "message": "late failure"})
        self.assertEqual(acc.content, "Answer.")


class DocumentTools(unittest.TestCase):
    def setUp(self):
        self.reg = tools.build_tool_registry(owner_id=None, session_id=None)

    def test_every_document_tool_exists_and_research_tools_stay_loaded(self):
        self.assertEqual(tools.DOCUMENT_TOOLS - set(self.reg), set())
        for name in ("search_corpus", "search_case_law", "gov_search", "web_fetch", "read_pdf_pages",
                     "calculate_payroll", "calculate_entitlements", "ask_user", "check_provision_status"):
            self.assertNotIn(name, tools.DOCUMENT_TOOLS)

    def test_deferred_schema_keeps_loaded_tools_first_and_the_opener_loaded(self):
        self.reg[tools.OPEN_DOCUMENT_TOOLS] = tools.open_document_tools_definition()
        schemas = tools.to_anthropic_schema(self.reg, defer_documents=True)
        deferred = [s["name"] for s in schemas if s.get("defer_loading")]
        loaded = [s["name"] for s in schemas if not s.get("defer_loading")]
        self.assertEqual(set(deferred), set(tools.DOCUMENT_TOOLS))
        self.assertIn(tools.OPEN_DOCUMENT_TOOLS, loaded)
        self.assertEqual([s["name"] for s in schemas], loaded + deferred)
        self.assertEqual(len(schemas), len(self.reg))
        # The opener names every tool it opens, so the model knows what it will get.
        opener = next(s for s in schemas if s["name"] == tools.OPEN_DOCUMENT_TOOLS)
        for name in tools.DOCUMENT_TOOLS:
            self.assertIn(name, opener["description"])
        saved = sum(len(str(s)) for s in schemas if s.get("defer_loading"))
        self.assertGreater(saved / sum(len(str(s)) for s in schemas), 0.3)

    def test_plain_schema_for_other_vendors_has_every_tool_and_no_opener(self):
        self.reg[tools.OPEN_DOCUMENT_TOOLS] = tools.open_document_tools_definition()
        schemas = tools.to_anthropic_schema(self.reg)
        self.assertFalse(any(s.get("defer_loading") for s in schemas))
        self.assertNotIn(tools.OPEN_DOCUMENT_TOOLS, [s["name"] for s in schemas])
        self.assertIn("draft_affidavit", [s["name"] for s in schemas])

    def test_references_name_only_document_tools(self):
        refs = tools.document_tool_references(self.reg)
        self.assertEqual({r["tool_name"] for r in refs}, set(tools.DOCUMENT_TOOLS))
        self.assertTrue(all(r["type"] == "tool_reference" for r in refs))

    def test_opener_answers_in_plain_words_when_tools_are_already_loaded(self):
        env = asyncio.run(tools.execute_tool({tools.OPEN_DOCUMENT_TOOLS: tools.open_document_tools_definition()},
                                             tools.OPEN_DOCUMENT_TOOLS, {}, timeout_seconds=5))
        self.assertIn("already available", env["result"]["status"])


class CacheAndCost(unittest.TestCase):
    def test_one_hour_marker_by_default_and_five_minutes_on_request(self):
        from app.services import agent
        self.assertEqual(agent._cache_marker(NS(prompt_cache_ttl="1h")), {"type": "ephemeral", "ttl": "1h"})
        self.assertEqual(agent._cache_marker(NS()), {"type": "ephemeral", "ttl": "1h"})
        self.assertEqual(agent._cache_marker(NS(prompt_cache_ttl="5m")), {"type": "ephemeral"})

    def test_a_one_hour_write_is_priced_at_twice_input(self):
        totals: dict = {}
        pricing.add_usage(totals, "claude-sonnet-5-5", NS(
            input_tokens=1000, output_tokens=0, cache_read_input_tokens=0, cache_creation_input_tokens=50_000,
            cache_creation=NS(ephemeral_1h_input_tokens=40_000, ephemeral_5m_input_tokens=10_000)))
        row = totals["claude-sonnet-5-5"]
        self.assertEqual((row["cache_write"], row["cache_write_1h"]), (50_000, 40_000))
        # 1,000 x $2 + 10,000 x $2 x 1.25 + 40,000 x $2 x 2, per million.
        self.assertAlmostEqual(pricing.cost("claude-sonnet-5-5", row), (2000 + 25_000 + 160_000) / 1_000_000)
        self.assertEqual(pricing.summarise(totals)["cache_write_1h"], 40_000)

    def test_usage_without_the_split_is_priced_as_before(self):
        totals: dict = {}
        pricing.add_usage(totals, "claude-sonnet-5-5", NS(input_tokens=0, output_tokens=0,
                                                         cache_read_input_tokens=0, cache_creation_input_tokens=1_000_000))
        self.assertAlmostEqual(pricing.cost("claude-sonnet-5-5", totals["claude-sonnet-5-5"]), 2.5)
        old_row = {"input": 0, "output": 0, "cache_read": 0, "cache_write": 1_000_000}   # a row saved before the change
        self.assertAlmostEqual(pricing.cost("claude-sonnet-5-5", old_row), 2.5)


class WiderSources(unittest.TestCase):
    def test_trust_of_the_new_hosts(self):
        for url in ("https://faolex.fao.org/docs/pdf/zam9900.pdf", "https://www.wipo.int/wipolex/en/legislation/details/1",
                    "https://www.legislation.gov.uk/ukpga/Geo6/2-3/21/contents"):
            self.assertEqual(source_trust.trust_of(url), "official", url)
        for url in ("https://leap.unep.org/en/countries/zm", "https://www.ecolex.org/details/x",
                    "https://natlex.ilo.org/dyn/natlex2/r/natlex/fe/details?p3_isn=1"):
            self.assertEqual(source_trust.trust_of(url), "institutional", url)
        self.assertEqual(source_trust.trust_of("https://www.fao.org.evil.example/x"), "unofficial")

    def test_notes_say_how_far_a_foreign_official_copy_goes(self):
        uk = source_trust.trust_note("official", "https://www.legislation.gov.uk/ukpga/Geo6/2-3/21")
        self.assertIn("applies in Zambia only so far as", uk)
        self.assertIn("later amendments", source_trust.trust_note("official", "https://faolex.fao.org/docs/pdf/zam1.pdf"))
        plain = source_trust.trust_note("official", "https://www.parliament.gov.zm/node/1")
        self.assertEqual(plain, source_trust.trust_note("official"))

    def test_scopes_choose_the_sites_searched(self):
        seen = {}

        async def fake(query, *, max_results=5, include_domains=None, topic=None, days=None):
            seen["domains"] = include_domains
            return {"result": {"matches": [{"url": "https://faolex.fao.org/docs/pdf/zam1.pdf", "title": "t"}], "count": 1},
                    "db_sources": [], "web_sources": []}

        with patch.object(tools, "_tavily_search", fake):
            out = asyncio.run(tools._gov_search("Forests Act 2015", scope="international"))
            self.assertIs(seen["domains"], tools.INTERNATIONAL_LAW_DOMAINS)
            self.assertIn("as enacted", out["result"]["note"])
            asyncio.run(tools._gov_search("Limitation Act 1939 section 2", scope="uk"))
            self.assertEqual(seen["domains"], ["legislation.gov.uk"])
            asyncio.run(tools._gov_search("ZRA penalties"))
            self.assertIs(seen["domains"], tools.GOV_ZM_DOMAINS)
            asyncio.run(tools._gov_search("ZRA penalties", scope="nonsense"))
            self.assertIs(seen["domains"], tools.GOV_ZM_DOMAINS)
        schema = tools.build_tool_registry(owner_id=None, session_id=None)["gov_search"].input_schema
        self.assertEqual(schema["properties"]["scope"]["enum"], ["zambia", "international", "uk"])


class LeadingCases(unittest.TestCase):
    def test_list_is_well_formed(self):
        rows = lc.cases()
        self.assertGreaterEqual(len(rows), 60)
        self.assertEqual(len({r["name"] for r in rows}), len(rows))
        for r in rows:
            self.assertTrue(r["a"] and r["b"] and r["citation"] and r["court"] and r["point"], r["name"])
            self.assertNotIn("—", r["point"])
            self.assertNotIn('"', r["point"])   # a statement of the point, never a quotation
            # Each entry is found by its own name.
            a, b = r["name"].split(" v ", 1) if " v " in r["name"] else (None, None)
            if a:
                self.assertEqual((lc.find(a, b) or {}).get("name"), r["name"], r["name"])

    def test_finds_cases_the_way_answers_write_them(self):
        for a, b, want in [
            ("Salomon", "Salomon & Co Ltd", "[1897] AC 22"),
            ("Salomon", "A Salomon and Co", "[1897] AC 22"),
            ("Lee", "Lee's Air Farming", "[1961] AC 12"),
            ("Gilford Motor Co", "Horne", "[1933] Ch 935"),
            ("Gilford Motor", "Horne", "[1933] Ch 935"),
            ("Ebrahimi", "Westbourne Galleries", "[1973] AC 360"),
            ("Woolmington", "DPP", "[1935] AC 462"),
            ("Woolmington", "Director of Public Prosecutions", "[1935] AC 462"),
            ("CCSU", "Minister for the Civil Service", "[1985] AC 374"),
            ("Associated Provincial Picture Houses", "Wednesbury Corporation", "[1948] 1 KB 223"),
            ("Corfu Channel United Kingdom", "Albania (Merits)", "ICJ Reports 1949, p. 4"),
            ("Arrest Warrant DRC", "Belgium", "ICJ Reports 2002, p. 3"),
            ("Mavrommatis Palestine Concessions Greece", "Great Britain", "PCIJ Series A, No. 2 (1924)"),
        ]:
            self.assertEqual((lc.find(a, b) or {}).get("citation"), want, f"{a} v {b}")

    def test_the_order_of_the_parties_tells_two_icj_cases_apart(self):
        self.assertIn("Tehran", lc.find("Tehran United States", "Iran (Judgment)")["name"])
        self.assertIn("Oil Platforms", lc.find("Oil Platforms Islamic Republic of Iran", "United States of America")["name"])

    def test_a_wrong_year_is_a_conflict_and_between_states_no_match(self):
        self.assertTrue(lc.find("Salomon", "Salomon", "Salomon v Salomon [1987] AC 22")["conflict"])
        self.assertNotIn("conflict", lc.find("Salomon", "Salomon", "Salomon v Salomon [1897] AC 22"))
        self.assertNotIn("conflict", lc.find("Adams", "Cape Industries", "Adams v Cape Industries (1989)"))
        self.assertIsNone(lc.find("Germany", "Poland", "Germany v Poland (1939)"))
        self.assertIsNotNone(lc.find("Germany", "Poland", "Chorzów Factory (Germany v Poland) (1928)"))

    def test_zambian_and_unknown_cases_are_not_matched(self):
        for a, b in [("Zulu", "The People"), ("Attorney General", "Lewanika"), ("NAPSA", "Van Tek Valves"),
                     ("Lee", "Banda"), ("Salomon", "Phiri"), ("", "Salomon")]:
            self.assertIsNone(lc.find(a, b), f"{a} v {b}")

    def test_audit_traces_a_leading_case_and_flags_a_wrong_year(self):
        with patch.object(ca, "_load_index", return_value=[]), \
             patch("app.services.citator.lookup", return_value=None), \
             patch.object(ca, "_library_named", return_value=None), \
             patch.object(ca, "_index_lookups", lambda *_a, **_k: None):
            out = ca.audit_answer("The veil rule comes from Salomon v Salomon & Co Ltd [1897] AC 22. "
                                  "In Gilford Motor Co v Horne [1933] Ch 935 the court looked behind the company. "
                                  "The High Court applied both in Chanda v Mwewa (2019).")
            by = {v["text"].split(" [")[0].split(" (")[0]: v for v in out}
            salomon = next(v for k, v in by.items() if k.startswith("Salomon"))
            self.assertEqual(salomon["seen"]["in"], "leading")
            self.assertEqual(salomon["seen"]["citation"], "[1897] AC 22")
            self.assertEqual(next(v for k, v in by.items() if "Gilford" in k)["seen"]["court"], "Court of Appeal (England)")
            self.assertNotIn("seen", next(v for k, v in by.items() if "Chanda" in k))
            # Only the untraced Zambian-looking case is sent back for checking.
            self.assertEqual([p["text"].split(" (")[0] for p in ca.gate_problems(out)], ["Chanda v Mwewa"])

            wrong = ca.audit_answer("See Donoghue v Stevenson [1952] AC 562 on the neighbour principle.")
            self.assertTrue(wrong[0]["seen"]["conflict"])
            problem = ca.gate_problems(wrong)[0]
            self.assertEqual(problem["problem"], "citation_differs")
            self.assertIn("[1932] AC 562", problem["detail"])

    def test_a_case_after_another_cases_report_page_is_still_extracted(self):
        text = ("The rule is in Salomon v Salomon & Co Ltd [1897] AC 22. In Gilford Motor Co v Horne [1933] Ch 935 "
                "the court looked behind the company; see Lee v Lee's Air Farming [1961] AC 12. "
                "Donoghue v Stevenson [1932] AC 562 is the tort authority.")
        names = [c["a"] + " v " + c["b"] for c in ca.extract_citations(text)]
        self.assertEqual(names, ["Salomon v Salomon & Co Ltd", "Gilford Motor Co v Horne",
                                 "Lee v Lee's Air Farming", "Donoghue v Stevenson"])
        # A numbered party is still one name, and a list number is still dropped.
        self.assertEqual([c["a"] for c in ca.extract_citations("1. Care International Zambia v Misheck Tembo (2018) applies.")],
                         ["Care International Zambia"])

    def test_more_lookups_per_answer(self):
        self.assertEqual((ca.INDEX_LOOKUPS_PER_ANSWER, ca.LIBRARY_LOOKUPS_PER_ANSWER), (6, 8))

    def test_case_search_tells_the_model_before_it_writes(self):
        async def no_embedding(_q):
            return None

        with patch.object(tools, "_query_embedding_or_none", no_embedding), \
             patch.object(tools, "search_keyword", lambda *a, **k: []):
            res = asyncio.run(tools._search_case_law("Salomon v Salomon separate legal personality"))["result"]
        self.assertTrue(res["library_miss"])
        self.assertEqual(res["leading_cases"][0]["citation"], "[1897] AC 22")
        self.assertIn("persuasive in Zambia", res["leading_cases_rule"])
        with patch.object(tools, "_query_embedding_or_none", no_embedding), \
             patch.object(tools, "search_keyword", lambda *a, **k: []):
            plain = asyncio.run(tools._search_case_law("unfair dismissal reinstatement"))["result"]
        self.assertNotIn("leading_cases", plain)


if __name__ == "__main__":
    unittest.main()


class AppliedEnglishActs(unittest.TestCase):
    """The library holds the English Acts Zambia applies, as enacted."""

    def _index(self):
        from app.services import citation_audit as ca
        rows = []
        for title, short, year in [
            ("Limitation Act 1939 (England, applied in Zambia)", "Limitation Act", 1939),
            ("Sale of Goods Act 1893 (England, applied in Zambia)", "Sale of Goods Act", 1893),
            ("Partnership Act 1890 (England, applied in Zambia)", "Partnership Act", 1890),
            ("THE PUBLIC-PRIVATE PARTNERSHIP ACT, 2023", "Public-Private Partnership Act", 2023),
            ("The Law Reform (Limitation of Actions, etc.) Act", "Law Reform (Limitation of Actions, etc.) Act", None),
        ]:
            r = {"id": short, "title": title, "short_name": short, "document_type": "act", "year": year, "act_number": ""}
            t, s = ca._with_act(r, title), ca._with_act(r, short)
            r["_ntitle"], r["_nshort"], r["_btitle"], r["_bshort"] = ca._norm(t), ca._norm(s), ca._base(t), ca._base(s)
            rows.append(r)
        return rows

    def _match(self, text):
        from app.services import citation_audit as ca
        cites = [c for c in ca.extract_citations(text) if c["kind"] == "statute"]
        self.assertTrue(cites, text)
        row = ca._match_statute(cites[0], self._index())
        return row and row["id"]

    def test_the_applied_act_is_matched_with_or_without_its_year(self):
        self.assertEqual(self._match("section 2 of the Limitation Act 1939 bars the claim"), "Limitation Act")
        self.assertEqual(self._match("the Limitation Act bars the claim after six years"), "Limitation Act")
        self.assertEqual(self._match("section 14 of the Sale of Goods Act 1893"), "Sale of Goods Act")
        self.assertEqual(self._match("section 1 of the Partnership Act 1890"), "Partnership Act")
        self.assertEqual(self._match("the Partnership Act governs the firm"), "Partnership Act")

    def test_a_later_united_kingdom_act_is_not_the_one_zambia_applies(self):
        self.assertIsNone(self._match("the Limitation Act 1980 gives six years"))
        self.assertIsNone(self._match("the Sale of Goods Act 1979 implies terms"))

    def test_zambian_acts_with_similar_names_keep_their_own_match(self):
        self.assertEqual(self._match("the Public-Private Partnership Act, 2023"), "Public-Private Partnership Act")
        self.assertEqual(self._match("the Law Reform (Limitation of Actions, etc.) Act, Cap. 72"),
                         "Law Reform (Limitation of Actions, etc.) Act")

    def test_the_scan_reader_rebuilds_paragraphs_and_the_misread_letter(self):
        import importlib.util
        from pathlib import Path
        path = Path(__file__).resolve().parents[2] / "scripts" / "ingest_applied_english_acts.py"
        spec = importlib.util.spec_from_file_location("applied_acts", path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        text = mod._unwrap(["2.—(1) The following actions shall not be brought", "after six years :—",
                            "(a) actions founded on simple contract or on tort;", "(6) actions to enforce a recog-",
                            "nisance ;", "(c) actions to enforce an award,", "(6) Subsection (1) applies to wages."])
        self.assertEqual(text.split("\n"), [
            "2.—(1) The following actions shall not be brought after six years :—",
            "(a) actions founded on simple contract or on tort;", "(b) actions to enforce a recognisance ;",
            "(c) actions to enforce an award,", "(6) Subsection (1) applies to wages."])
        self.assertEqual(mod.title_of({"name": "Limitation Act", "year": 1939}),
                         "Limitation Act 1939 (England, applied in Zambia)")

    def test_zambian_acts_with_english_names_are_not_foreign(self):
        from app.services import citation_audit as ca
        for text in ("under the British Acts Extension Act, Cap. 10", "the English Law (Extent of Application) Act, Cap. 11"):
            cites = [c for c in ca.extract_citations(text) if c["kind"] == "statute"]
            self.assertTrue(cites and not cites[0]["foreign"], text)
        cites = [c for c in ca.extract_citations("the English Arbitration Act 1996 differs") if c["kind"] == "statute"]
        self.assertTrue(cites and cites[0]["foreign"])
        loose = ca.extract_citations("It is an English Act, as enacted in 1939, and a British Act at that.")
        self.assertEqual([c for c in loose if c["kind"] == "statute"], [])

    def test_an_applied_act_labelled_uk_is_still_the_held_one(self):
        from unittest import mock
        from app.services import citation_audit as ca
        with mock.patch.object(ca, "_load_index", return_value=self._index()):
            out = ca.audit_answer("Section 2 of the Limitation Act 1939 (UK) gives six years.")
        v = next(x for x in out if x["kind"] == "statute")
        self.assertEqual((v["status"], v.get("foreign")), ("verified", None))
        with mock.patch.object(ca, "_load_index", return_value=self._index()):
            out = ca.audit_answer("They come from section 14 of the English Sale of Goods Act 1893. "
                                  "The English Sale of Goods Act 1979 is not Zambian law.")
        got = {x["text"]: (x["status"], x.get("foreign")) for x in out if x["kind"] == "statute"}
        self.assertEqual(got.get("English Sale of Goods Act 1893"), ("verified", None), got)
