"""A finished answer waits here for a reader whose connection dropped.

A signed-in reader's answer is saved to their thread, and the client fetches
it from there when the stream dies. A guest has no thread: until now a guest
whose connection dropped lost the answer outright, after the run had finished
and been paid for. About 30% of long streams drop from Lusaka, and guests are
the people the ads bring in.

So every run gets an id, sent as the stream's first event, and a guest's
finished answer is kept here for a quarter of an hour, collectable by that id.
The id is 128 random bits, which is what stands between one guest's answer and
anyone else.

Kept in memory on purpose, like run_registry: the API is a single uvicorn
process, and this only needs to outlive a dropped connection, not a restart.

It also counts what happened to streams since the process started, so a drop
that was recovered and one that was not can be told apart (GET /health/streams).
"""
from __future__ import annotations

import secrets
import threading
import time
from collections import Counter

TTL_S = 15 * 60
MAX_RUNS = 400

_lock = threading.Lock()
_runs: dict[str, dict] = {}
counts: Counter = Counter()


def new_id() -> str:
    return secrets.token_hex(16)


def _prune(now: float) -> None:
    for k in [k for k, v in _runs.items() if now - v["t"] > TTL_S]:
        if _runs[k]["status"] == "done" and not _runs[k]["collected"] and _runs[k]["dropped"]:
            counts["lost"] += 1          # finished, dropped, and nobody came back for it
        del _runs[k]
    while len(_runs) > MAX_RUNS:
        del _runs[next(iter(_runs))]


def begin(run_id: str) -> None:
    now = time.time()
    with _lock:
        _runs[run_id] = {"status": "running", "t": now, "message": None, "collected": False, "dropped": False}
        _prune(now)


def finish(run_id: str, message: dict | None) -> None:
    with _lock:
        r = _runs.get(run_id)
        if r:
            r.update(status="done", message=message, t=time.time())


def dropped(run_id: str) -> None:
    """The reader's connection closed before the end of the stream."""
    with _lock:
        r = _runs.get(run_id)
        if r and not r["dropped"]:
            r["dropped"] = True
            counts["dropped"] += 1


def delivered() -> None:
    with _lock:
        counts["delivered"] += 1


def collect(run_id: str) -> tuple[str, dict | None]:
    """("running", None), ("done", message) or ("unknown", None)."""
    now = time.time()
    with _lock:
        _prune(now)
        r = _runs.get(run_id)
        if not r:
            return "unknown", None
        if r["status"] != "done":
            return "running", None
        if not r["collected"]:
            r["collected"] = True
            counts["recovered"] += 1
        return "done", r["message"]


def forget(run_id: str) -> None:
    """A signed-in run: its answer is in the thread, nothing to hold."""
    with _lock:
        _runs.pop(run_id, None)


def snapshot() -> dict:
    with _lock:
        return dict(counts) | {"held": sum(1 for v in _runs.values() if v["status"] == "done")}
