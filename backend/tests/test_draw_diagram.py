"""draw_diagram: the model describes a diagram, the app draws it. The handler
only checks and trims the description; these tests hold that contract."""
import asyncio
import sys
import types
import unittest

sys.modules.setdefault("weasyprint", types.SimpleNamespace(HTML=None, CSS=None))

from app.services import tools
from app.services.chat_persist import RunAccumulator


def run(**kw):
    reg = tools.build_tool_registry(owner_id=None, session_id=None)
    return asyncio.run(reg["draw_diagram"].handler(**kw))


class DrawDiagram(unittest.TestCase):
    def test_a_flow_goes_to_the_app_and_not_back_to_the_model(self):
        out = run(type="flow", title="Evicting a tenant",
                  nodes=[{"id": "a", "label": "Serve notice", "actor": "Landlord", "kind": "step"},
                         {"id": "b", "label": "Tenant leaves?", "kind": "decision", "highlight": True},
                         {"id": "c", "label": "Apply to court", "kind": "nonsense"}],
                  edges=[{"from": "a", "to": "b"}, {"from": "b", "to": "c", "label": "No"},
                         {"from": "b", "to": "missing"}])
        self.assertTrue(out["result"]["ok"])
        d = out["diagram"]
        self.assertEqual([n["id"] for n in d["nodes"]], ["a", "b", "c"])
        self.assertNotIn("kind", d["nodes"][2])          # an unknown kind is dropped
        self.assertEqual(len(d["edges"]), 2)             # an arrow to nowhere is dropped
        self.assertNotIn("nodes", out["result"])         # the model is told it was shown, not sent it again

    def test_timeline_and_shares(self):
        t = run(type="timeline", title="Appeal", events=[
            {"date": "2026-01-05", "label": "Judgment"}, {"date": "2026-02-04", "label": "Notice of appeal due", "kind": "deadline"}])
        self.assertEqual(t["diagram"]["events"][1]["kind"], "deadline")
        s = run(type="shares", title="Estate", shares=[
            {"label": "Spouse", "percent": "20"}, {"label": "Children", "percent": 50}, {"label": "Bad", "percent": "x"}, {"label": "Neg", "percent": -5}])
        self.assertEqual([r["percent"] for r in s["diagram"]["shares"]], [20.0, 50.0])

    def test_nothing_to_draw_is_an_error_the_model_can_act_on(self):
        for kw in ({"type": "flow", "title": "x"}, {"type": "timeline", "title": "x", "events": [{"date": "2026-01-01", "label": "one"}]},
                   {"type": "flow", "title": "x", "nodes": "not a list", "edges": 7}, {"type": 42, "title": None}):
            out = run(**kw)
            self.assertFalse(out["result"]["ok"])
            self.assertNotIn("diagram", out)

    def test_long_text_is_trimmed(self):
        out = run(type="flow", title="t" * 500, nodes=[{"id": "a", "label": "x" * 500, "note": "y" * 900}, {"id": "b", "label": "B"}])
        d = out["diagram"]
        self.assertLessEqual(len(d["title"]), 120)
        self.assertLessEqual(len(d["nodes"][0]["label"]), 90)
        self.assertLessEqual(len(d["nodes"][0]["note"]), 220)

    def test_the_schema_is_valid_for_every_provider(self):
        spec = tools.build_tool_registry(owner_id=None, session_id=None)["draw_diagram"]
        self.assertEqual(spec.input_schema["required"], ["type", "title"])
        self.assertIn("phone", spec.description)

    def test_a_reload_shows_the_same_diagram(self):
        acc = RunAccumulator()
        acc.consume({"type": "diagram", "tool_call_id": "t1", "diagram": {"type": "flow", "title": "A"}})
        acc.consume({"type": "diagram", "tool_call_id": "t1", "diagram": {"type": "flow", "title": "B"}})
        blocks = [b for b in acc.blocks if b["kind"] == "diagram"]
        self.assertEqual(len(blocks), 1)
        self.assertEqual(blocks[0]["diagram"]["title"], "B")
        self.assertTrue(acc.has_content())


if __name__ == "__main__":
    unittest.main()
