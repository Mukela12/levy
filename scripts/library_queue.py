#!/usr/bin/env python3
"""What the library should add next, from what Levy actually needed.

Two signals, both from real use:
  1. official pages Levy read online (web_fetch, fetch_web_pdf, web_crawl,
     read_pdf_pages with a url), from saved answers' tool calls and run logs.
     A page read online is a page the library did not supply.
  2. the laws guests' answers could not find (anon_events meta.run.gaps,
     names of Acts and court-rule Orders only; guest questions are never kept).

Each candidate is checked against the library (same URL, or a close title), and
only official sources are listed (services/source_trust.py; zambialii.org never).
Writes a markdown review list; nothing is ingested. Check each item, stage the
ones worth keeping, and ingest them the usual way.

  backend/.venv/bin/python scripts/library_queue.py [--since 2026-05-01] [--out FILE]
"""
from __future__ import annotations

import argparse
import datetime as dt
import re
import sys
from collections import defaultdict
from pathlib import Path
from urllib.parse import urlparse

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "backend"))
from dotenv import load_dotenv  # noqa: E402

load_dotenv(REPO / "backend" / ".env")
from app.db.supabase import get_db  # noqa: E402
from app.services.source_trust import trust_of  # noqa: E402

READ_TOOLS = ("web_fetch", "fetch_web_pdf", "web_crawl", "read_pdf_pages")
NEVER = ("zambialii.org",)
# Pages that are not documents to keep: search pages, listings, home pages.
NOT_A_DOCUMENT = re.compile(r"/(search|category|tag|page/\d+|feed|bills-list|acts-of-parliament|faq|fees|registration|contributions)(/|\?|$)"
                            r"|[?&](s|q|query|page_id)=|#/|^https?://[^/]+/?$|gazettes\.africa/gazettes/", re.I)
STOP = {"the", "of", "and", "act", "acts", "no", "a", "an", "in", "for", "to", "zambia", "republic", "amendment",
        "rules", "order", "chapter", "cap", "laws", "pdf", "national", "assembly", "gov", "zm", "www", "https", "http"}


def page(db, table, cols, since, **eq):
    rows, start = [], 0
    while True:
        q = db.table(table).select(cols).gte("created_at", since).order("created_at")
        for k, v in eq.items():
            q = q.eq(k, v)
        r = q.range(start, start + 499).execute().data or []
        rows += r
        start += 500
        if len(r) < 500:
            return rows


def act_key(u: str) -> str:
    """One key per document: legislation.gov.uk serves each Act at /contents, /enacted, /body, /section/N, /pdfs/..."""
    u = u.split("#")[0].split("?")[0].rstrip("/")
    m = re.match(r"https?://(?:www\.)?legislation\.gov\.uk/(ukpga/[^/]+/[^/]+/\d+)", u)
    return f"legislation.gov.uk/{m.group(1)}" if m else u


def words(s: str) -> set[str]:
    return {w for w in re.sub(r"[^a-z0-9]+", " ", (s or "").lower()).split() if w not in STOP and len(w) > 2}


def library(db):
    docs, start = [], 0
    while True:
        r = (db.table("legal_documents").select("title,short_name,canonical_url,source_url,document_type")
             .eq("is_global", True).order("id").range(start, start + 999).execute().data or [])
        docs += r
        start += 1000
        if len(r) < 1000:
            break
    urls = {act_key(u) for d in docs for u in (d.get("canonical_url"), d.get("source_url")) if u}
    titles = [(words(d.get("title") or ""), d.get("title") or "") for d in docs]
    return urls, titles


def name_from_url(u: str) -> str:
    """'.../The%20Employment%20Code%20Act%20No.%203%20of%202019.pdf' -> 'The Employment Code Act No. 3 of 2019'."""
    from urllib.parse import unquote
    seg = unquote(urlparse(u).path.rstrip("/").rsplit("/", 1)[-1])
    seg = re.sub(r"\.(pdf|html?|aspx?|php)$", "", seg, flags=re.I)
    return re.sub(r"[-_+]+", " ", seg).strip() if re.search(r"[A-Za-z]{3}", seg) else ""


def held_by_title(name: str, titles) -> str | None:
    w = words(name)
    if len(w) < 2:
        return None
    best, score = None, 0.0
    for tw, t in titles:
        if not tw:
            continue
        s = len(w & tw) / len(w)
        if s > score:
            best, score = t, s
    return best if score >= 0.7 else None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--since", default="2026-05-01")
    ap.add_argument("--out", type=Path)
    a = ap.parse_args()
    db = get_db()
    lib_urls, titles = library(db)

    reads: dict[str, dict] = defaultdict(lambda: {"n": 0, "titles": set(), "last": "", "after_miss": 0})
    for r in page(db, "chat_messages", "tool_calls,blocks,created_at", a.since, role="assistant"):
        day = r["created_at"][:10]
        for t in r.get("tool_calls") or []:
            if t.get("name") in READ_TOOLS:
                u = (t.get("input") or {}).get("url")
                if u:
                    u = act_key(u) if "legislation.gov.uk" in u else u
                    e = reads[u]; e["n"] += 1; e["last"] = max(e["last"], day)
                    res = t.get("result") or {}
                    if isinstance(res, dict) and res.get("title"):
                        e["titles"].add(str(res["title"])[:120])
        rl = next((b for b in (r.get("blocks") or []) if isinstance(b, dict) and b.get("kind") == "run_log"), None)
        for f in (rl or {}).get("web_finds") or []:
            e = reads[act_key(f["url"]) if "legislation.gov.uk" in f["url"] else f["url"]]
            if f.get("title"):
                e["titles"].add(f["title"])
            e["after_miss"] += bool(f.get("after_miss"))

    found, held, skipped = [], 0, 0
    for u, e in reads.items():
        host = urlparse(u).netloc.lower()
        if any(n in host for n in NEVER) or trust_of(u) != "official" or NOT_A_DOCUMENT.search(u):
            skipped += 1
            continue
        title = sorted(e["titles"], key=len)[-1] if e["titles"] else name_from_url(u)
        if act_key(u) in lib_urls or (title and held_by_title(title, titles)):
            held += 1
            continue
        found.append((e["n"], e["last"], u, title, e["after_miss"]))
    found.sort(key=lambda x: (-x[0], x[1]), reverse=False)

    gaps: dict[str, dict] = defaultdict(lambda: {"n": 0, "last": ""})
    for r in page(db, "anon_events", "meta,created_at", a.since):
        run = (r.get("meta") or {}).get("run")
        for g in (run or {}).get("gaps") or [] if isinstance(run, dict) else []:
            gaps[g]["n"] += 1; gaps[g]["last"] = max(gaps[g]["last"], r["created_at"][:10])
    gap_rows = []
    for g, e in sorted(gaps.items(), key=lambda kv: -kv[1]["n"]):
        name = re.sub(r"\s+s\.\S+$|\s+Order\s+\S+$", "", g)
        gap_rows.append((e["n"], e["last"], g, held_by_title(name, titles)))

    today = dt.date.today().isoformat()
    out = [f"# Library queue, {today}", "",
           f"From answers since {a.since}. Official pages Levy read online that the library does not hold, "
           "and laws guests' answers could not find. Nothing here has been ingested. Check each item first: "
           "is it the current version, is it the right file, is it law or only commentary.", "",
           f"Pages read online: {len(reads)} distinct; already in the library: {held}; "
           f"not official or not a document: {skipped}; **to review: {len(found)}**.", "",
           "## Official pages read online, not in the library", "",
           "| Times read | Last read | Read after a library miss | Title | Address |", "|---|---|---|---|---|"]
    for n, last, u, title, miss in found:
        out.append(f"| {n} | {last} | {miss or ''} | {title.replace('|', '/')[:90]} | {u} |")
    out += ["", "## Laws guests' answers could not find", "",
            "Names only; a guest's question is never kept. 'Held as' means a library title matches the name, so "
            "the miss was a search problem, not a missing law.", "",
            "| Times | Last | Law | Held as |", "|---|---|---|---|"]
    for n, last, g, h in gap_rows:
        out.append(f"| {n} | {last} | {g} | {h or 'not held'} |")
    if not gap_rows:
        out.append("| | | none recorded yet (guest gaps are kept from 12 Dec 2026) | |")
    text = "\n".join(out) + "\n"
    dest = a.out or Path.home() / "levy-research" / "reports" / "library-queue" / f"{today}.md"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(text)
    print(f"{len(found)} pages to review, {len(gap_rows)} guest gaps -> {dest}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
