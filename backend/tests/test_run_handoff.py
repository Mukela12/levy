"""A guest whose stream drops can still collect the finished answer, once,
by an id nobody else holds; and the drop is counted."""
import time
import unittest

from app.services import run_handoff as h
from app.services.chat_persist import RunAccumulator
from app.services.run_log import for_guest


class Handoff(unittest.TestCase):
    def setUp(self):
        h._runs.clear()
        h.counts.clear()

    def test_ids_are_unguessable(self):
        a, b = h.new_id(), h.new_id()
        self.assertEqual(len(a), 32)
        self.assertNotEqual(a, b)

    def test_running_then_done_then_collected(self):
        rid = h.new_id()
        h.begin(rid)
        self.assertEqual(h.collect(rid), ("running", None))
        h.dropped(rid)
        h.finish(rid, {"content": "The answer."})
        self.assertEqual(h.collect(rid), ("done", {"content": "The answer."}))
        self.assertEqual(h.collect(rid)[0], "done")        # a retry after a lost response
        self.assertEqual(h.snapshot()["recovered"], 1)
        self.assertEqual(h.snapshot()["dropped"], 1)

    def test_unknown_and_signed_in(self):
        self.assertEqual(h.collect("0" * 32), ("unknown", None))
        rid = h.new_id()
        h.begin(rid)
        h.forget(rid)
        self.assertEqual(h.collect(rid), ("unknown", None))

    def test_expired_drops_are_counted_lost(self):
        rid = h.new_id()
        h.begin(rid)
        h.dropped(rid)
        h.finish(rid, {"content": "x"})
        h._runs[rid]["t"] = time.time() - h.TTL_S - 1
        self.assertEqual(h.collect(rid), ("unknown", None))
        self.assertEqual(h.snapshot()["lost"], 1)

    def test_bounded(self):
        for _ in range(h.MAX_RUNS + 50):
            h.begin(h.new_id())
        self.assertLessEqual(len(h._runs), h.MAX_RUNS)


class Message(unittest.TestCase):
    def test_as_message_leaves_out_cost_and_log(self):
        acc = RunAccumulator()
        acc.consume({"type": "token", "content": "Hello"})
        acc.blocks.append({"kind": "usage", "usd_est": 1})
        acc.blocks.append({"kind": "run_log", "stop": "end"})
        m = acc.as_message()
        self.assertEqual(m["content"], "Hello")
        self.assertEqual([b["kind"] for b in m["blocks"]], ["text"])

    def test_guest_counts_keep_the_stream_state(self):
        self.assertEqual(for_guest({"stop": "end", "stream": "dropped"})["stream"], "dropped")


class Route(unittest.TestCase):
    def test_collect_route(self):
        from fastapi.testclient import TestClient
        from app.main import app
        c = TestClient(app)
        self.assertEqual(c.get("/api/chat/run/not-an-id").status_code, 404)
        rid = h.new_id()
        h.begin(rid)
        self.assertEqual(c.get(f"/api/chat/run/{rid}").status_code, 202)
        h.finish(rid, {"content": "Done."})
        r = c.get(f"/api/chat/run/{rid}")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["message"]["content"], "Done.")
        self.assertIn("recovered", c.get("/health/streams").json())


if __name__ == "__main__":
    unittest.main()
