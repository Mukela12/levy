"""
API Routes — FastAPI endpoints for Levy.

Three endpoints for the baseline RAG system:
  POST /api/chat       — Full RAG: retrieve + generate answer with citations
  POST /api/search     — Retrieval only: test what chunks come back (no LLM)
  GET  /api/documents  — List ingested documents and stats
"""

import os
import io
import re
import asyncio
import logging
import tempfile
import uuid
import hmac
import hashlib
from datetime import datetime, timedelta, timezone
import httpx
from fastapi import APIRouter, HTTPException, UploadFile, File, Depends, Header, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
import json
import time
from ..services import rag
from ..services.agent import run_agent, DEFAULT_MODEL as DEFAULT_AGENT_MODEL
from ..services.chat_persist import RunAccumulator, ensure_user_turn
from ..services import run_registry
from ..services import run_handoff
from ..services.ingester import ingest_pdf
from ..services.embedder import get_query_embedding
from ..db.supabase import search_chunks, get_db
from ..prompts.legal_qa import SYSTEM_PROMPT, build_context_prompt
from ..prompts.irac_brief import IRAC_SYSTEM_PROMPT, build_irac_prompt
from ..providers.anthropic_provider import generate_response, generate_response_stream
from ..models.schemas import BriefRequest
from ..config import get_settings
from ..auth import require_user, optional_user, verify_token

router = APIRouter(prefix="/api")
logger = logging.getLogger("levy.api")

# Strong refs to detached durable-run tasks so the event loop doesn't GC them
# mid-flight; each removes itself on completion.
_INFLIGHT_RUNS: set = set()


# --- Ownership guards (backend uses service_role, which bypasses RLS, so we
#     must authorize every owner-scoped row here in code) -------------------

def _assert_owns(table: str, row_id: str, uid: str, *, owner_col: str = "owner_id") -> dict:
    """Fetch a row and assert it belongs to `uid`. 404 if missing, 403 if not theirs."""
    res = get_db().table(table).select("*").eq("id", row_id).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail=f"{table[:-1]} not found")
    row = res.data[0]
    if row.get(owner_col) != uid:
        raise HTTPException(status_code=403, detail="not authorized for this resource")
    return row


def _assert_owns_session(session_id: str, uid: str) -> dict:
    res = get_db().table("chat_sessions").select("id,user_id").eq("id", session_id).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="session not found")
    if res.data[0].get("user_id") != uid:
        raise HTTPException(status_code=403, detail="not authorized for this session")
    return res.data[0]


# --- Request/Response Models ---

class ChatRequest(BaseModel):
    query: str
    model: str | None = None
    top_k: int | None = None
    threshold: float | None = None
    web_search: bool = False
    history: list[dict] | None = None
    user_id: str | None = None
    session_id: str | None = None
    attached_doc_ids: list[str] | None = None
    # Documents attached to a recent message, sent with a follow-up so the
    # model can still read them ("I attached a PDF"). The chip stays on the
    # message that carried them.
    earlier_doc_ids: list[str] | None = None
    # Cloudflare Turnstile token, required for anonymous (signed-out) callers.
    # Ignored for authenticated requests.
    turnstile_token: str | None = None
    # Pass issued after a solved challenge; stands in for turnstile_token on
    # later questions in the same visit. See _issue_anon_pass.
    anon_pass: str | None = None
    # Why the browser has no token, when it has none: the widget's error code
    # ("300010"), "timeout" or "no_widget". Logged on a failed check only.
    turnstile_error: str | None = None
    # Signed-out visitors: where the visit came from (UTM tags, referring
    # domain, landing path; frontend lib/attribution.ts). Logged with the
    # anonymous question, so a campaign's guests can be counted.
    source: dict | None = None


_DOC_ID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)


def _usable_doc_ids(doc_ids: list[str] | None, uid: str | None) -> list[str] | None:
    """The attachment ids from a chat request that this caller may read.

    The ids come from the client, and an attachment's text now goes to the
    model whole, so an id for someone else's upload would hand its contents
    over. Library documents and the caller's own pass, as /documents/attach
    already requires; the rest are dropped. None stays None: the agent then
    reads the session's attachment list itself.
    """
    if doc_ids is None:
        return None
    from ..services.attachments import MAX_ATTACHMENTS
    ids = [d.strip() for d in dict.fromkeys(doc_ids) if isinstance(d, str) and _DOC_ID.match(d.strip())]
    ids = ids[:MAX_ATTACHMENTS]
    if not ids:
        return []
    try:
        rows = (get_db().table("legal_documents").select("id,owner_id,is_global")
                .in_("id", ids).execute().data or [])
    except Exception:  # noqa: BLE001 — refuse rather than pass ids unchecked
        logger.warning("attachment ownership check failed", exc_info=True)
        return []
    allowed = {r["id"] for r in rows if r.get("is_global") or (uid and r.get("owner_id") == uid)}
    return [d for d in ids if d in allowed]


class SearchRequest(BaseModel):
    query: str
    top_k: int | None = None
    threshold: float | None = None


# --- Endpoints ---

@router.post("/chat")
def chat(request: ChatRequest, uid: str = Depends(require_user)):
    """
    Full RAG pipeline: embed query → search → generate answer with citations.

    SIGNED-IN ONLY. This shipped completely open: no auth, no Turnstile, no
    rate limit, and every call ran an embedding plus a full Sonnet generation.
    Anyone with the URL could spend Anthropic and OpenAI credit at will. That
    is not theoretical here — the Anthropic balance ran out on 16 August and
    users mid-emergency got no reply at all, so an unmetered public drain on
    the same balance is a live risk, not a tidy-up.

    Nothing calls it. The frontend's sendQuery() has no callers; the app talks
    to /chat/stream, which has always been gated by Turnstile and a trial
    limit. It is kept (rather than deleted) because it is the documented
    non-streaming entry point and is useful for scripted evaluation, but it now
    costs a real account to use.
    """
    if not request.query.strip():
        raise HTTPException(status_code=400, detail="Query cannot be empty")

    try:
        result = rag.query(
            question=request.query,
            model=_selectable_model(request.model),
            top_k=request.top_k,
            threshold=request.threshold,
        )
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail="request could not be completed")


@router.post("/search")
def search(request: SearchRequest, uid: str = Depends(require_user)):
    """
    Retrieval only — returns matching chunks without LLM generation.

    SIGNED-IN ONLY, for the same reason as /chat: it was open and every call
    bought an embedding. Cheaper per call than generation, but the corpus is
    the asset and an open retrieval endpoint hands over an unlimited read of
    it. The one real caller, the dashboard search page, already sends a bearer
    token; the backend simply never looked at it.

    Use this endpoint to:
    - Test retrieval quality independently
    - Debug which chunks match a query
    - Evaluate Recall@K and Precision@K
    - Save LLM costs during development
    """
    if not request.query.strip():
        raise HTTPException(status_code=400, detail="Query cannot be empty")

    try:
        result = rag.search_only(
            question=request.query,
            top_k=request.top_k,
            threshold=request.threshold,
        )
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail="request could not be completed")


# Abuse guard for the public, expensive, anonymous chat endpoint. Search
# crawlers (and scripts) hitting /chat?q=... links were triggering billed agent
# runs at high volume. We block automated user-agents outright and rate-limit
# anonymous callers per client IP. Authenticated users are unaffected.
_BOT_UA = re.compile(
    r"(bot|crawler|spider|slurp|crawl|headless|preview|python-requests|httpx|aiohttp|"
    r"curl|wget|scrapy|node-fetch|axios|go-http|java/|okhttp|libwww|phantom|puppeteer|playwright)",
    re.I,
)
_ANON_HITS: dict[str, list[float]] = {}
_ANON_LIMIT = 6        # max anonymous chat requests
_ANON_WINDOW = 60.0    # per 60 seconds, per client IP

# Anonymous free-trial counter: {ip: (utc_date_str, count_used_today)}. In
# memory on purpose — this is a funnel nudge, not a security boundary, so a
# worker restart or a second replica handing out a few extra free questions is
# an acceptable trade for having no DB write on the hot path. The actual abuse
# defence is Turnstile (single-use token per request) plus the per-IP window
# and the bot-UA block below.
_ANON_TRIAL: dict[str, tuple[str, int]] = {}
_TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"


def _client_ip(req: Request) -> str:
    xff = (req.headers.get("x-forwarded-for") or "").split(",")[0].strip()
    return xff or (req.client.host if req.client else "unknown")


async def _verify_turnstile(token: str | None, ip: str) -> bool:
    """Verify a Cloudflare Turnstile token. Returns True only on a confirmed
    pass. Fails CLOSED on a missing secret, a missing token, a rejection, a
    timeout, or any transport error — a challenge we could not confirm is not
    a challenge that was passed."""
    ok, _ = await _verify_turnstile_detail(token, ip)
    return ok


async def _verify_turnstile_detail(token: str | None, ip: str) -> tuple[bool, list[str]]:
    """As _verify_turnstile, with Cloudflare's error codes for the failure log
    ("invalid-input-response", "timeout-or-duplicate", ...)."""
    settings = get_settings()
    secret = (settings.turnstile_secret_key or "").strip()
    if not secret:
        return False, ["no-secret"]
    if not (token or "").strip():
        return False, ["no-token"]
    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            resp = await client.post(
                _TURNSTILE_VERIFY_URL,
                data={"secret": secret, "response": token, "remoteip": ip},
            )
        if resp.status_code != 200:
            return False, [f"http-{resp.status_code}"]
        body = resp.json()
        codes = [str(c) for c in (body.get("error-codes") or [])][:4]
        return bool(body.get("success") is True), codes
    except Exception:  # noqa: BLE001 — network/parse failure must not open the door
        logger.warning("turnstile verification failed to complete; denying")
        return False, ["verify-error"]


# The browser families that matter for a failed challenge, coarsely: enough to
# see "Opera Mini fails every time" or "Facebook's in-app browser fails", not
# enough to fingerprint anyone. The raw user-agent is never stored.
_UA_FAMILIES = (
    ("opera_mini", r"Opera Mini|OPiOS"), ("ucbrowser", r"UCBrowser|UCWEB"), ("kaios", r"KAIOS"),
    ("facebook_app", r"FBAN|FBAV|FB_IAB"), ("instagram_app", r"Instagram"), ("whatsapp", r"WhatsApp"),
    ("samsung", r"SamsungBrowser"), ("edge", r"Edg/|EdgA/|EdgiOS"), ("opera", r"OPR/|Opera"),
    ("firefox", r"Firefox/|FxiOS"), ("chrome", r"Chrome/|CriOS"), ("safari", r"Safari/"),
)


_SOURCE_KEYS = ("utm_source", "utm_medium", "utm_campaign", "utm_content", "ref_host", "landing", "direct")


def _clean_source(source) -> dict | None:
    """A visitor's source as the browser sent it, kept to known keys and short strings."""
    if not isinstance(source, dict):
        return None
    out = {}
    for key in _SOURCE_KEYS:
        value = source.get(key)
        if isinstance(value, (str, int, float, bool)):
            text = re.sub(r"[\x00-\x1f]", "", str(value)).strip()[:100]
            if text:
                out[key] = text
    return out or None


def _ua_class(ua: str | None) -> dict:
    """{family, major, os, mobile, webview} for a user-agent; nothing more."""
    ua = ua or ""
    family = next((name for name, pat in _UA_FAMILIES if re.search(pat, ua)), "other")
    major = None
    m = re.search(r"(?:Chrome|CriOS|Firefox|FxiOS|Version|SamsungBrowser|OPR|Edg|EdgA|UCBrowser)/(\d{1,3})", ua)
    if m:
        major = int(m.group(1))
    os_name = ("android" if "Android" in ua else "ios" if re.search(r"iPhone|iPad|iPod", ua) else
               "windows" if "Windows" in ua else "mac" if "Mac OS X" in ua else
               "kaios" if "KAIOS" in ua else "linux" if "Linux" in ua else "other")
    return {
        "family": family,
        "major": major,
        "os": os_name,
        "mobile": bool(re.search(r"Mobi|Android|iPhone|iPod", ua)),
        "webview": bool(re.search(r"; wv\)|FBAN|FBAV|Instagram|Line/", ua)),
    }


# One solved challenge per visit, not per question. Spending a single-use
# Turnstile token on every question meant re-arming the widget after each one,
# and visitors Cloudflare had asked to tick the box once were asked again while
# their first answer was still streaming. The pass is an HMAC over (ip, expiry)
# keyed off the Turnstile secret, so it proves "this IP solved a challenge
# recently" and nothing more. Bound to the IP, it cannot be replayed from
# elsewhere, and the per-IP daily trial cap still decides how many questions
# anyone gets, so it buys an attacker no extra questions.
_ANON_PASS_TTL = 6 * 3600


def _anon_pass_sig(ip: str, exp: int) -> str:
    secret = (get_settings().turnstile_secret_key or "").strip()
    key = hashlib.sha256(b"levy-anon-pass:" + secret.encode()).digest()
    return hmac.new(key, f"{ip}|{exp}".encode(), hashlib.sha256).hexdigest()


def _issue_anon_pass(ip: str) -> str:
    exp = int(time.time()) + _ANON_PASS_TTL
    return f"{exp}.{_anon_pass_sig(ip, exp)}"


def _anon_pass_valid(anon_pass: str | None, ip: str) -> bool:
    if not anon_pass or not (get_settings().turnstile_secret_key or "").strip():
        return False
    exp_s, _, sig = anon_pass.partition(".")
    if not exp_s.isdigit() or int(exp_s) < time.time():
        return False
    return hmac.compare_digest(sig, _anon_pass_sig(ip, int(exp_s)))


def _anon_trial_remaining(ip: str) -> int:
    """Free questions left for this IP today (UTC day)."""
    limit = get_settings().anon_trial_questions
    today = datetime.now(timezone.utc).date().isoformat()
    day, used = _ANON_TRIAL.get(ip, (today, 0))
    if day != today:
        used = 0
    return max(0, limit - used)


def _anon_trial_consume(ip: str) -> None:
    today = datetime.now(timezone.utc).date().isoformat()
    day, used = _ANON_TRIAL.get(ip, (today, 0))
    _ANON_TRIAL[ip] = (today, (used + 1) if day == today else 1)


def _visitor_hash(ip: str) -> str:
    """A day-scoped, salted digest of the caller's IP.

    Groups one visitor's questions together within a day so we can measure the
    anonymous funnel, without storing an IP or anything that survives to the
    next day. Salted with the service key so the digest cannot be recomputed
    by anyone holding only the table.
    """
    import hashlib

    day = datetime.now(timezone.utc).date().isoformat()
    salt = (get_settings().supabase_key or "levy")[:32]
    return hashlib.sha256(f"{salt}|{day}|{ip}".encode()).hexdigest()[:32]


# The production QA suite deliberately probes the anonymous gates: it sends a
# bot user-agent and a forged Turnstile token to prove both are refused. Those
# probes were being recorded as real funnel events, and they dominated the
# table — 24 of one week's 29 events were QA runs, which made a healthy front
# door read as a 62% Turnstile failure rate. A funnel metric that counts your
# own test traffic is worse than no metric, because it hides the real visitors
# inside the noise. QA now identifies itself and is not logged.
QA_PROBE_HEADER = "x-levy-qa-probe"


# The UI never picks a model; the request field exists for QA and model
# comparisons. Unchecked, any caller could run any model id on Levy's account,
# including ones priced five to twenty-five times higher, so only models no
# dearer than the default are honoured and anything else falls back to it.
_SELECTABLE_MODELS = frozenset({"claude-sonnet-5-5", "claude-sonnet-4-6", "claude-haiku-4-5"})


def _selectable_model(model: str | None) -> str | None:
    return model if model in _SELECTABLE_MODELS else None


def _is_qa_probe(http_request: Request | None) -> bool:
    if http_request is None:
        return False
    try:
        return http_request.headers.get(QA_PROBE_HEADER, "").strip() == "1"
    except Exception:  # noqa: BLE001
        return False


def _guest_run(log: dict | None) -> dict:
    """Counts only: a visitor's question and the answer are never stored."""
    from ..services.run_log import for_guest
    return for_guest(log)


def _log_anon(outcome: str, ip: str, *, trial_number: int | None = None,
              duration_ms: int | None = None, had_sources: bool | None = None,
              http_request: Request | None = None, meta: dict | None = None) -> None:
    """Record one anonymous attempt. Content-free, and never raises.

    Anonymous runs are not persisted as chat sessions, so without this the
    free trial is invisible: we could not tell a drop in demand from people
    simply using the trial instead of signing up.

    `meta` carries the coarse browser class and, on a failed check, why it
    failed (20261012 migration adds the column). Until that column exists the
    row is written without it, so the funnel never goes dark over a detail.
    """
    if _is_qa_probe(http_request):
        return
    try:
        row = {"outcome": outcome, "visitor_hash": _visitor_hash(ip)}
        if trial_number is not None:
            row["trial_number"] = trial_number
        if duration_ms is not None:
            row["duration_ms"] = duration_ms
        if had_sources is not None:
            row["had_sources"] = had_sources
        if meta:
            logger.info("anon %s %s", outcome, json.dumps(meta, sort_keys=True))
            try:
                get_db().table("anon_events").insert({**row, "meta": meta}).execute()
                return
            except Exception:  # noqa: BLE001 — most likely the column is not there yet
                pass
        get_db().table("anon_events").insert(row).execute()
    except Exception:  # noqa: BLE001 — telemetry must never break a user's request
        # WARNING, not debug: telemetry that fails silently is worse than no
        # telemetry, because the dashboard reads "no anonymous traffic" rather
        # than "logging is broken". A wrong settings field name got this far
        # once already.
        logger.warning("anon_events insert failed", exc_info=True)


@router.post("/chat/stream")
async def chat_stream(request: ChatRequest, http_request: Request, authorization: str | None = Header(default=None)):
    """
    Agentic RAG pipeline. Server-Sent Events.

    Drives the model through a tool-use loop with `search_corpus` always
    available and Tavily-backed web tools added when `web_search=True`.

    Event types streamed (each as `data: {json}\n\n`):
      thinking, tool_call, tool_result, token, sources, done, error.

    Backwards-compat: `token` and `sources` events keep the same shape the
    pre-agent client already understands; new clients can additionally render
    `tool_call`/`tool_result`.
    """
    if not request.query.strip():
        raise HTTPException(status_code=400, detail="Query cannot be empty")

    # Identity comes from the verified bearer token, NOT the client-supplied
    # user_id. Anonymous callers (no token) get global-corpus-only answers.
    token = (authorization or "")[7:].strip() if (authorization or "").lower().startswith("bearer ") else None
    uid = verify_token(token) if token else None

    # Abuse guard: block automated user-agents, and rate-limit anonymous callers
    # per IP. This stops crawlers/scripts from draining the LLM budget via the
    # public chat endpoint. Signed-in users are exempt.
    ua = http_request.headers.get("user-agent") or ""
    if _BOT_UA.search(ua):
        if not uid:
            _log_anon("bot_blocked", _client_ip(http_request), http_request=http_request)
        raise HTTPException(status_code=403, detail="Automated access to chat is not allowed.")

    anon_trial = False
    anon_trial_number: int | None = None
    anon_pass: str | None = None
    if not uid:
        # Anonymous visitors get a short free trial so they can see what Levy
        # does before creating an account (all our /answers SEO traffic lands
        # here). Four layers guard it, because the original flood used
        # browser-like user-agents spread across many IPs:
        #   1. bot user-agent block (above)
        #   2. Cloudflare Turnstile — a single-use token per request, so each
        #      anonymous question costs one solved challenge. This is the layer
        #      that actually defeats a distributed flood; IP limits cannot.
        #   3. a per-IP sliding window (burst control)
        #   4. a small per-IP daily trial allowance
        # If Turnstile is not configured we fall back to the previous
        # behaviour and require sign-in, so a missing key fails closed.
        ip = _client_ip(http_request)
        if not (get_settings().turnstile_secret_key or "").strip():
            _log_anon("no_turnstile_key", ip, http_request=http_request)
            raise HTTPException(status_code=401, detail="Please sign in to use Levy chat.")

        # Burst control. This existed before but was orphaned when anonymous
        # chat was hard-disabled; re-wire it now that the door is open again.
        now = time.time()
        hits = [t for t in _ANON_HITS.get(ip, []) if now - t < _ANON_WINDOW]
        if len(hits) >= _ANON_LIMIT:
            _log_anon("rate_limited", ip, http_request=http_request)
            raise HTTPException(status_code=429, detail="Too many requests. Please wait a moment and try again.")
        hits.append(now)
        _ANON_HITS[ip] = hits

        browser = _ua_class(ua)
        passed = _anon_pass_valid(request.anon_pass, ip)
        if not passed:
            passed, cf_codes = await _verify_turnstile_detail(request.turnstile_token, ip)
        if not passed:
            # Two of fifteen guests in the week of 6 Oct never got past this,
            # one after four tries, and the log could not say why. Now it can:
            # the browser class, whether a token was sent, Cloudflare's reason
            # and the widget's own error code.
            _log_anon("turnstile_failed", ip, http_request=http_request, meta={
                "browser": browser,
                "had_token": bool((request.turnstile_token or "").strip()),
                "had_pass": bool(request.anon_pass),
                "cf_errors": cf_codes,
                "client_error": (request.turnstile_error or "")[:40] or None,
            })
            raise HTTPException(
                status_code=401,
                detail="We could not verify your browser. Please reload the page and try again, or sign in.",
            )
        if _anon_trial_remaining(ip) <= 0:
            _log_anon("trial_exhausted", ip, http_request=http_request)
            raise HTTPException(
                status_code=402,
                detail="You have used your free questions for today. Please sign in to keep going — it is free.",
            )
        _anon_trial_consume(ip)
        anon_trial = True
        anon_pass = _issue_anon_pass(ip)
        # 1-based: which of today's free questions this one was.
        anon_trial_number = get_settings().anon_trial_questions - _anon_trial_remaining(ip)
        _log_anon("asked", ip, trial_number=anon_trial_number, http_request=http_request,
                  meta={"browser": browser, **({"source": src} if (src := _clean_source(request.source)) else {})})

    # Only honour a session_id the caller actually owns; otherwise ignore it
    # so nobody can read another user's attached documents via the agent.
    safe_session_id = None
    if request.session_id and uid:
        s = get_db().table("chat_sessions").select("user_id").eq("id", request.session_id).limit(1).execute()
        if s.data and s.data[0].get("user_id") == uid:
            safe_session_id = request.session_id
    attached_ids = _usable_doc_ids(request.attached_doc_ids, uid)
    earlier_ids = _usable_doc_ids(request.earlier_doc_ids, uid) or []

    def _sse(event: dict) -> str:
        # The pre-agent client expects `chunks_used` on the sources event.
        if event.get("type") == "sources":
            payload = {
                "type": "sources",
                "db": event.get("db", []),
                "web": event.get("web", []),
                "chunks_used": [
                    {
                        "id": s.get("id"), "act_name": s.get("act_name"),
                        "section": s.get("section"), "part": s.get("part"),
                        "page_start": s.get("page_start"), "page_end": s.get("page_end"),
                        "similarity": s.get("similarity"), "content_preview": s.get("content_preview"),
                    }
                    for s in event.get("db", [])[:8]
                ],
            }
            return f"data: {json.dumps(payload)}\n\n"
        return f"data: {json.dumps(event)}\n\n"

    # Tier-1 durable execution: drive the agent in a DETACHED task that pushes
    # events to a queue and, on completion, persists the assistant message
    # server-side. If the client disconnects (closed tab / lost mobile signal)
    # the response generator is cancelled, but this task keeps running and still
    # saves the reply — so the thread is never left with a dangling no-reply.
    queue: asyncio.Queue = asyncio.Queue()
    acc = RunAccumulator()
    asked_at = datetime.now(timezone.utc)
    # Every run gets an id the reader can come back with (run_handoff), and a
    # note of whether the reader was still connected when the answer was ready.
    run_id = run_handoff.new_id()
    stream_state = {"dropped": False}

    async def _drive():
        run_started = time.time()
        run_failed = False
        try:
            async for event in run_agent(
                user_query=request.query,
                model=_selectable_model(request.model),
                web_enabled=bool(request.web_search),
                history=request.history,
                owner_id=uid,
                session_id=safe_session_id,
                attached_doc_ids=attached_ids,
                earlier_doc_ids=earlier_ids,
                debug_tools=_is_qa_probe(http_request),
            ):
                acc.consume(event)
                if event.get("type") not in ("usage", "run_log"):   # ours to know, not the reader's
                    await queue.put(event)
        except Exception as e:  # noqa: BLE001
            run_failed = True
            logger.exception("agent run failed")
            if acc.run_log is None:
                acc.run_log = {"stop": "error", "error": type(e).__name__}
            msg = (
                "Levy ran into a problem answering that. Please try again. If you pasted a very "
                "long document or table, try sending it in smaller parts."
            )
            # Persist a visible message so a failed run is never saved as a blank
            # reply (which made users re-send the same large paste repeatedly).
            if not acc.has_content():
                acc.content = msg
                acc.blocks.append({"kind": "text", "text": msg})
            await queue.put({"type": "error", "message": msg})
        finally:
            # Was the reader still there when the answer was ready? Kept with
            # the answer, so how often long answers outlive their connection
            # can be counted (W5 in the Harvey comparison).
            acc.run_log = (acc.run_log or {}) | {"stream": "dropped" if stream_state["dropped"] else "connected"}
            # Durable, server-owned save (signed-in threads only). Anonymous
            # callers have no session and aren't persisted.
            #
            # This runs BEFORE the stream sentinel so the saved row id can still
            # reach the client: the consumer stops reading the moment it sees
            # the sentinel, so anything queued after it is discarded. The save
            # is a single indexed insert on a worker thread, and the durability
            # guarantee is unchanged — this task is detached, so it completes
            # even when the reader has gone away.
            if safe_session_id and uid:
                try:
                    # The question first: the client's own insert can drop on a
                    # bad connection, and an answer with no question above it
                    # made people re-paste everything.
                    await asyncio.to_thread(
                        ensure_user_turn, safe_session_id, request.query, asked_at,
                        attached_ids,
                    )
                except Exception:
                    logger.exception("user turn repair failed")
                try:
                    saved_id = await asyncio.to_thread(acc.save, safe_session_id)
                    # Hand the row id to the client so it can attach feedback to
                    # this answer straight away. Votes happen while the answer is
                    # still on screen; requiring a reload first loses nearly all
                    # of them. Older clients ignore unknown event types.
                    if saved_id:
                        await queue.put({"type": "saved", "message_id": saved_id})
                        # Naming is deliberately outside the answer's critical path.
                        from ..services.chat_titles import name_first_exchange
                        naming_task = asyncio.create_task(name_first_exchange(safe_session_id, uid))
                        _INFLIGHT_RUNS.add(naming_task)
                        naming_task.add_done_callback(_INFLIGHT_RUNS.discard)
                except Exception:
                    logger.exception("durable save failed")
            if safe_session_id and uid:
                run_handoff.forget(run_id)
            else:
                # A guest's answer has no thread to wait in: hold it for them.
                run_handoff.finish(run_id, acc.as_message() if acc.has_content() else None)
            run_registry.end(safe_session_id, request.query)
            await queue.put(None)  # stream sentinel — must be last
            # Anonymous runs have no session row, so this is the only record
            # that the question was ever asked. Content-free; see _log_anon.
            if anon_trial:
                await asyncio.to_thread(
                    _log_anon,
                    "failed" if (run_failed or not acc.has_content()) else "answered",
                    _client_ip(http_request),
                    trial_number=anon_trial_number,
                    duration_ms=int((time.time() - run_started) * 1000),
                    had_sources=bool(acc.citations),
                    http_request=http_request,
                    meta=(({"usd_est": acc.usage.get("usd_est"), "rounds": acc.usage.get("rounds"),
                            "model": acc.model} if acc.usage else {})
                          | ({"run": _guest_run(acc.run_log)} if acc.run_log else {})) or None,
                )

    # A dropped stream unlocks the composer while the detached run above keeps
    # going, so the same question can arrive twice and be answered twice. Claim
    # it here, immediately before the task is created, and release it in the
    # run's finally. The client turns the 409 into a wait for the answer the
    # first run is already writing.
    if not run_registry.begin(safe_session_id, request.query):
        raise HTTPException(
            status_code=409,
            detail="Levy is still answering that question. The answer will appear shortly.",
        )
    run_handoff.begin(run_id)
    task = asyncio.create_task(_drive())
    _INFLIGHT_RUNS.add(task)
    task.add_done_callback(_INFLIGHT_RUNS.discard)

    async def event_stream():
        finished = False
        try:
            async for chunk in _events():
                yield chunk
            finished = True
        finally:
            # Cancelled when the reader's connection closes before the end.
            if finished:
                run_handoff.delivered()
            else:
                stream_state["dropped"] = True
                run_handoff.dropped(run_id)

    async def _events():
        # First, the id the reader can collect this answer with if the
        # connection drops. Unknown event types are ignored by older clients.
        yield _sse({"type": "run", "run_id": run_id})
        # Tell an anonymous visitor how much of the free trial is left, so the
        # UI can nudge them to sign up BEFORE they hit the wall mid-thought.
        # Unknown event types are ignored by older clients.
        if anon_trial:
            yield _sse({
                "type": "trial",
                "remaining": _anon_trial_remaining(_client_ip(http_request)),
                "limit": get_settings().anon_trial_questions,
                "pass": anon_pass,
            })
        while True:
            try:
                event = await asyncio.wait_for(queue.get(), timeout=10)
            except asyncio.TimeoutError:
                # Thinking, or a whole document being written into a drafting
                # tool's input, sends no tokens for a minute or more; proxies
                # and mobile networks reap a stream that silent. An SSE comment
                # keeps it open and every reader skips it.
                yield ": keepalive\n\n"
                continue
            if event is None:
                break
            yield _sse(event)
        yield "data: [DONE]\n\n"

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )


_RUN_ID = re.compile(r"^[0-9a-f]{32}$")


@router.get("/chat/run/{run_id}")
def chat_run(run_id: str):
    """A dropped guest stream's answer, once the run has finished.

    202 while it is still being written, 200 with the message when it is
    ready, 404 when the id is unknown or the answer was not kept (signed-in
    answers are in the thread; guest answers are kept 15 minutes).
    """
    from fastapi.responses import JSONResponse
    if not _RUN_ID.match(run_id or ""):
        raise HTTPException(status_code=404, detail="not found")
    status, message = run_handoff.collect(run_id)
    if status == "running":
        return JSONResponse({"status": "running"}, status_code=202)
    if status == "done" and message:
        return {"status": "done", "message": message}
    raise HTTPException(status_code=404, detail="not found")


@router.get("/law-map")
def get_law_map():
    """Which Acts are repealed, by what, and which have amendments.

    The public Legislation pages badge repealed Acts with this, so a reader
    browsing the library sees the same thing the model is told. Only documents
    with something to say are returned; everything else is simply in force.
    """
    from ..services.law_map import _entries, ref_name

    out = {}
    for doc_id, e in _entries().items():
        status = e.get("status")
        amended = e.get("amended_by") or []
        if status == "in force" and not amended:
            continue
        # A pending repeal names the Act that will do it, in the same fields;
        # an Act awaiting commencement names the Acts it will replace.
        by = (e.get("repeal_pending_by") or [] if status == "repeal pending"
              else e.get("will_repeal") or [] if status == "commencement pending"
              else e.get("repealed_by") or [])
        out[doc_id] = {
            "status": status,
            # "Urban and Regional Planning Act, 2015", not the parsed
            # "The Urban and Regional Planning" or an all-caps title.
            "repealedBy": [ref_name(x) for x in by if x.get("title")],
            "repealedById": next((x.get("id") for x in by if x.get("id")), None),
            "amendments": len(amended),
        }
    return {"documents": out, "count": len(out)}


@router.get("/documents/{document_id}/pdf")
def get_document_pdf_url(document_id: str, expires_in: int = 3600, uid: str | None = Depends(optional_user)):
    """
    Return a short-lived signed URL for the canonical PDF of a legal document.

    Global-library docs are readable by anyone; user-uploaded docs only by
    their owner. The PDF lives in the private `legal-docs` bucket; we mint a
    signed URL on demand for the PDF.js viewer.
    """
    from ..db.supabase import get_db

    db = get_db()
    res = (
        db.table("legal_documents")
        .select("id, title, short_name, pdf_storage_path, pdf_page_count, canonical_url, is_global, owner_id")
        .eq("id", document_id)
        .limit(1)
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="document not found")
    row = res.data[0]
    if not row.get("is_global") and row.get("owner_id") != uid:
        raise HTTPException(status_code=403, detail="not authorized for this document")
    storage_path = row.get("pdf_storage_path")
    if not storage_path:
        raise HTTPException(status_code=404, detail="no PDF stored for this document")

    # storage_path is "legal-docs/<file>"; the storage SDK takes bucket + key
    bucket, _, key = storage_path.partition("/")
    try:
        signed = db.storage.from_(bucket).create_signed_url(key, expires_in)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=500, detail="could not generate download link")

    return {
        "document_id": row["id"],
        "title": row.get("title"),
        "short_name": row.get("short_name"),
        "page_count": row.get("pdf_page_count"),
        "canonical_url": row.get("canonical_url"),
        "signed_url": signed.get("signedURL") or signed.get("signed_url") or signed.get("signedUrl"),
        "expires_in": expires_in,
    }


@router.get("/documents/{document_id}/section-page")
def get_section_page(document_id: str, section: str, uid: str | None = Depends(optional_user)):
    """The page a section starts on, so a tapped citation opens there.

    Same authorization as the PDF and text routes.
    """
    from ..db.supabase import get_db
    from ..services.section_lookup import section_page

    if len(section) > 24:
        raise HTTPException(status_code=400, detail="not a section number")
    db = get_db()
    res = db.table("legal_documents").select("id, is_global, owner_id").eq("id", document_id).limit(1).execute()
    if not res.data:
        raise HTTPException(status_code=404, detail="document not found")
    row = res.data[0]
    if not row.get("is_global") and row.get("owner_id") != uid:
        raise HTTPException(status_code=403, detail="not authorized for this document")
    return {"page": section_page(db, document_id, section)}


@router.get("/documents/{document_id}/text")
def get_document_text(document_id: str, uid: str | None = Depends(optional_user)):
    """Full text of a legal document, assembled from its indexed chunks.

    Not every document in the corpus has a stored PDF. Bills, the civic
    procedure guides, a handful of Acts and the OCR-backfilled judgments were
    ingested as text, so `pdf_storage_path` is NULL for 104 of 528 documents.
    The citation viewer only ever asked for a PDF, so clicking any of those
    citations showed a dead panel with the raw JSON body
    `{"detail":"no PDF stored for this document"}` printed at the user. The
    text was in `legal_chunks` the whole time.

    Same authorization as the PDF route: global library readable by anyone,
    user-uploaded documents only by their owner.
    """
    from ..db.supabase import get_db

    db = get_db()
    res = (
        db.table("legal_documents")
        .select("id, title, short_name, document_type, canonical_url, is_global, owner_id")
        .eq("id", document_id)
        .limit(1)
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="document not found")
    row = res.data[0]
    if not row.get("is_global") and row.get("owner_id") != uid:
        raise HTTPException(status_code=403, detail="not authorized for this document")

    chunks = (
        db.table("legal_chunks")
        .select("content, chunk_index")
        .eq("document_id", document_id)
        .order("chunk_index")
        .execute()
    ).data or []
    if not chunks:
        raise HTTPException(status_code=404, detail="no text stored for this document")

    # Chunk 0 is the synthetic retrieval header (title, issuer, "cite this
    # as..."), which is useful to the embedder and noise to a reader who is
    # already looking at the document. Drop it when the real text follows.
    body = [c for c in chunks if (c.get("content") or "").strip()]
    if len(body) > 1:
        body = body[1:]
    text = "\n\n".join((c.get("content") or "").strip() for c in body)

    return {
        "document_id": row["id"],
        "title": row.get("title"),
        "short_name": row.get("short_name"),
        "document_type": row.get("document_type"),
        "canonical_url": row.get("canonical_url"),
        "chunk_count": len(body),
        "text": text,
    }


@router.post("/artifacts/sweep")
def sweep_old_artifacts(
    older_than_days: int = 30,
    dry_run: bool = True,
    x_admin_token: str | None = Header(default=None),
):
    """
    Soft-archive artifacts older than `older_than_days` (default 30) by
    stamping `archived_at`. With `dry_run=false`, also deletes the underlying
    storage objects. DESTRUCTIVE — gated behind the ADMIN_API_TOKEN secret
    (send it as the X-Admin-Token header). Intended for an external cron.
    """
    settings = get_settings()
    admin_token = getattr(settings, "admin_api_token", "") or os.environ.get("ADMIN_API_TOKEN", "")
    if not admin_token or x_admin_token != admin_token:
        raise HTTPException(status_code=403, detail="admin token required")
    from ..db.supabase import get_db
    from datetime import datetime, timedelta, timezone

    db = get_db()
    cutoff = (datetime.now(timezone.utc) - timedelta(days=older_than_days)).isoformat()

    # Candidates: rows older than cutoff that haven't been archived yet.
    rows = (
        db.table("artifacts")
        .select("id, storage_path, archived_at, created_at")
        .lt("created_at", cutoff)
        .is_("archived_at", "null")
        .limit(500)
        .execute()
    ).data or []

    archived = 0
    deleted_objects = 0
    errors: list[str] = []

    for row in rows:
        if dry_run:
            archived += 1
            continue
        # Delete the storage object first; if it fails we keep the row
        # un-stamped so a later sweep retries.
        path = row.get("storage_path") or ""
        if path and path.startswith("artifacts/"):
            key = path.split("/", 1)[1]
            try:
                db.storage.from_("artifacts").remove([key])
                deleted_objects += 1
            except Exception as e:  # noqa: BLE001
                errors.append(f"{row['id']}: {e}")
                continue
        try:
            db.table("artifacts").update(
                {"archived_at": datetime.now(timezone.utc).isoformat()}
            ).eq("id", row["id"]).execute()
            archived += 1
        except Exception as e:  # noqa: BLE001
            errors.append(f"{row['id']}: row-update {e}")

    return {
        "candidates": len(rows),
        "archived": archived,
        "deleted_storage_objects": deleted_objects,
        "errors": errors[:10],
        "cutoff": cutoff,
        "dry_run": dry_run,
    }


def _require_artifact_uuid(artifact_id: str) -> None:
    """Reject a malformed artifact id with a clean 404.

    artifacts.id is a uuid column, so a non-uuid path segment makes the
    Postgres cast raise and surface as a 500. Validate the format up front so
    a bad id reads as "not found" like every other missing artifact.
    """
    try:
        uuid.UUID(str(artifact_id))
    except (ValueError, TypeError, AttributeError):
        raise HTTPException(status_code=404, detail="artifact not found")


@router.get("/artifacts/{artifact_id}/pdf")
def get_artifact_pdf_url(artifact_id: str, expires_in: int = 3600, uid: str | None = Depends(optional_user)):
    """Signed URL for an agent-generated artifact PDF.

    Owned artifacts are only served to their owner; anonymous-demo artifacts
    (owner_id NULL, addressable only by their unguessable UUID) are served by
    capability.
    """
    _require_artifact_uuid(artifact_id)
    from ..db.supabase import get_db

    db = get_db()
    res = (
        db.table("artifacts")
        .select("id, title, kind, storage_path, page_count, size_bytes, source, meta, created_at, owner_id")
        .eq("id", artifact_id)
        .limit(1)
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="artifact not found")
    row = res.data[0]
    if row.get("owner_id") and row.get("owner_id") != uid:
        raise HTTPException(status_code=403, detail="not authorized for this artifact")
    storage_path = row.get("storage_path")
    if not storage_path or storage_path == "artifacts/pending":
        raise HTTPException(status_code=409, detail="artifact upload not finalized")

    bucket, _, key = storage_path.partition("/")
    try:
        signed = db.storage.from_(bucket).create_signed_url(key, expires_in)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=500, detail="could not generate download link")

    return {
        "artifact_id": row["id"],
        "title": row.get("title"),
        "kind": row.get("kind"),
        "page_count": row.get("page_count"),
        "size_bytes": row.get("size_bytes"),
        "source": row.get("source"),
        "meta": row.get("meta"),
        "created_at": row.get("created_at"),
        "signed_url": signed.get("signedURL") or signed.get("signed_url") or signed.get("signedUrl"),
        "expires_in": expires_in,
    }


@router.get("/artifacts/{artifact_id}/text")
def get_artifact_text(artifact_id: str, uid: str | None = Depends(optional_user)):
    """Plain text of a generated document so the user can copy it directly.

    Mobile downloads of signed PDF URLs are unreliable, and users asked to just
    copy the drafted text. We return the stored source Markdown (same content
    that renders the PDF/Word), same authorization as the other artifact routes.
    """
    _require_artifact_uuid(artifact_id)
    from ..db.supabase import get_db

    db = get_db()
    res = (db.table("artifacts").select("id, title, meta, owner_id")
           .eq("id", artifact_id).limit(1).execute())
    if not res.data:
        raise HTTPException(status_code=404, detail="artifact not found")
    row = res.data[0]
    if row.get("owner_id") and row.get("owner_id") != uid:
        raise HTTPException(status_code=403, detail="not authorized for this artifact")
    source_md = (row.get("meta") or {}).get("source_markdown")
    if not source_md:
        raise HTTPException(status_code=409, detail="this document has no copyable text")
    # Legal drafts store Markdown with embedded HTML (court captions, parties
    # tables); flatten it to clean, copyable plain text rather than tag soup.
    from ..services.docx_tools import markdown_to_plaintext

    text = markdown_to_plaintext(source_md) or source_md
    return {"artifact_id": artifact_id, "title": row.get("title"), "text": text}


@router.get("/artifacts/{artifact_id}/docx")
def get_artifact_docx_url(artifact_id: str, expires_in: int = 3600, uid: str | None = Depends(optional_user)):
    """Signed URL for the Word (.docx) version of an artifact, rendered on demand.

    Same authorization as the PDF route. The Word file is rendered from the
    artifact's stored source Markdown the first time it is requested, then
    cached in the bucket so subsequent downloads are instant.
    """
    _require_artifact_uuid(artifact_id)
    from ..db.supabase import get_db
    from ..services.docx_tools import ensure_artifact_docx

    db = get_db()
    res = (
        db.table("artifacts").select("id, title, meta, owner_id")
        .eq("id", artifact_id).limit(1).execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="artifact not found")
    row = res.data[0]
    if row.get("owner_id") and row.get("owner_id") != uid:
        raise HTTPException(status_code=403, detail="not authorized for this artifact")

    try:
        out = ensure_artifact_docx(artifact_id)
    except ValueError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except Exception:
        raise HTTPException(status_code=500, detail="could not render the Word document")

    bucket, _, key = out["storage_path"].partition("/")
    try:
        signed = db.storage.from_(bucket).create_signed_url(key, expires_in)
    except Exception:
        raise HTTPException(status_code=500, detail="could not generate download link")

    return {
        "artifact_id": artifact_id,
        "title": out.get("title"),
        "kind": "docx",
        "signed_url": signed.get("signedURL") or signed.get("signed_url") or signed.get("signedUrl"),
        "expires_in": expires_in,
    }


@router.get("/documents/by-title")
def get_document_by_title(title: str):
    """
    Look up a document by exact or fuzzy title match — used by the chat UI when
    a citation snapshot only knows the act name (not the document_id).
    """
    from ..db.supabase import get_db

    db = get_db()
    # Exact match first
    res = (
        db.table("legal_documents")
        .select("id, title, short_name, pdf_storage_path, pdf_page_count")
        .eq("title", title)
        .limit(1)
        .execute()
    )
    if not res.data:
        # Fall back to ILIKE so 'REPUBLIC OF ZAMBIA THE COMPANIES ACT' still
        # resolves to the new 'Companies Act, No. 10 of 2017' row.
        res = (
            db.table("legal_documents")
            .select("id, title, short_name, pdf_storage_path, pdf_page_count")
            .ilike("title", f"%{title.split()[-2] if len(title.split()) > 1 else title}%")
            .limit(5)
            .execute()
        )
    if not res.data:
        raise HTTPException(status_code=404, detail="no document matched")
    return {"matches": res.data}


@router.get("/documents")
def list_documents(
    session_id: str | None = None,
    folder_id: str | None = None,
    user_id: str | None = None,  # ignored — kept for backward-compat
    uid: str | None = Depends(optional_user),
):
    """
    List documents visible to the caller.

    - `global`   : the curated Zambian-law library (always available, even
                   to anonymous callers)
    - `owned`    : documents the AUTHENTICATED user uploaded (identity from
                   the bearer token, never the client-supplied user_id)
    - `attached` : documents attached to a chat session the user owns
    """
    from ..db.supabase import get_db

    db = get_db()

    cols = (
        "id, title, short_name, year, document_type, total_chunks, "
        "pdf_page_count, pdf_size_bytes, pdf_storage_path, canonical_url, "
        "is_global, owner_id, folder_id, created_at"
    )

    global_docs = (
        db.table("legal_documents").select(cols).eq("is_global", True)
        .order("title").execute().data or []
    )

    owned: list[dict] = []
    if uid:
        q = db.table("legal_documents").select(cols).eq("owner_id", uid)
        if folder_id == "unfiled":
            q = q.is_("folder_id", "null")
        elif folder_id:
            q = q.eq("folder_id", folder_id)
        owned = q.order("created_at", desc=True).execute().data or []

    attached: list[dict] = []
    if session_id and uid:
        # only expose attachments for a session the caller owns
        sess = db.table("chat_sessions").select("user_id").eq("id", session_id).limit(1).execute()
        if sess.data and sess.data[0].get("user_id") == uid:
            ids_res = (
                db.table("chat_session_documents").select("document_id")
                .eq("session_id", session_id).execute()
            )
            ids = [r["document_id"] for r in (ids_res.data or [])]
            if ids:
                attached = (
                    db.table("legal_documents").select(cols).in_("id", ids)
                    .order("title").execute().data or []
                )

    return {
        "global": global_docs,
        "owned": owned,
        "attached": attached,
        "counts": {
            "global": len(global_docs),
            "owned": len(owned),
            "attached": len(attached),
        },
    }


# ─── Folders (user-created groupings of uploaded documents) ──────────────────


class CreateFolderRequest(BaseModel):
    user_id: str
    name: str


class RenameFolderRequest(BaseModel):
    name: str


class MoveDocumentRequest(BaseModel):
    folder_id: str | None = None  # null = remove from any folder


@router.get("/folders")
def list_folders(user_id: str | None = None, uid: str = Depends(require_user)):
    """Return the authenticated user's folders + a per-folder document count."""
    from ..db.supabase import get_db
    db = get_db()
    folders = (
        db.table("document_folders").select("id, name, created_at")
        .eq("owner_id", uid).order("created_at", desc=False).execute().data or []
    )
    docs = (
        db.table("legal_documents").select("id, folder_id").eq("owner_id", uid)
        .execute().data or []
    )
    counts: dict[str, int] = {}
    unfiled = 0
    for d in docs:
        fid = d.get("folder_id")
        if fid is None:
            unfiled += 1
        else:
            counts[fid] = counts.get(fid, 0) + 1
    return {
        "folders": [
            {**f, "doc_count": counts.get(f["id"], 0)} for f in folders
        ],
        "unfiled_count": unfiled,
    }


@router.post("/folders")
def create_folder(request: CreateFolderRequest, uid: str = Depends(require_user)):
    from ..db.supabase import get_db
    db = get_db()
    name = request.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="name required")
    try:
        row = db.table("document_folders").insert(
            {"owner_id": uid, "name": name}
        ).execute()
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=409, detail="request could not be completed")
    return row.data[0] if row.data else {"status": "ok"}


@router.patch("/folders/{folder_id}")
def rename_folder(folder_id: str, request: RenameFolderRequest, uid: str = Depends(require_user)):
    from ..db.supabase import get_db
    name = request.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="name required")
    _assert_owns("document_folders", folder_id, uid)
    db = get_db()
    db.table("document_folders").update(
        {"name": name, "updated_at": "now()"}
    ).eq("id", folder_id).execute()
    return {"status": "ok"}


@router.delete("/folders/{folder_id}")
def delete_folder(folder_id: str, cascade: bool = False, uid: str = Depends(require_user)):
    """Delete a folder you own. Documents inside are unfiled (folder_id=null),
    not removed, unless cascade=true (destructive)."""
    from ..db.supabase import get_db
    _assert_owns("document_folders", folder_id, uid)
    db = get_db()
    if cascade:
        # only the caller's docs in that folder
        db.table("legal_documents").delete().eq("folder_id", folder_id).eq("owner_id", uid).execute()
    else:
        db.table("legal_documents").update({"folder_id": None}).eq("folder_id", folder_id).eq("owner_id", uid).execute()
    db.table("document_folders").delete().eq("id", folder_id).execute()
    return {"status": "ok", "cascade": cascade}


@router.patch("/documents/{document_id}/folder")
def move_document_to_folder(document_id: str, request: MoveDocumentRequest, uid: str = Depends(require_user)):
    """Move a document you own into a folder you own (or clear with null)."""
    from ..db.supabase import get_db
    _assert_owns("legal_documents", document_id, uid)
    if request.folder_id:
        _assert_owns("document_folders", request.folder_id, uid)
    db = get_db()
    db.table("legal_documents").update({"folder_id": request.folder_id}).eq("id", document_id).execute()
    return {"status": "ok", "folder_id": request.folder_id}


# ─── Answer feedback ─────────────────────────────────────────────────────────


class FeedbackRequest(BaseModel):
    rating: str                    # 'up' | 'down'
    reason: str | None = None      # optional free text after a thumbs-down


class SupportClaim(BaseModel):
    key: str = Field(max_length=200)
    sentence: str = Field(min_length=20, max_length=800)
    document_id: str = Field(max_length=64)
    section: str | None = Field(default=None, max_length=24)
    page: int | None = None
    cite: str | None = Field(default=None, max_length=200)
    title: str | None = Field(default=None, max_length=300)


class SupportRequest(BaseModel):
    claims: list[SupportClaim] = Field(default_factory=list, max_length=40)


_SUPPORT_HITS: dict[str, list[float]] = {}
# Answers being checked right now, so a second tab does not pay for the same check.
_SUPPORT_RUNNING: set[str] = set()
# Answers older than this are not checked: the check is for the answer just
# given, not a sweep of old conversations each time one is opened.
_SUPPORT_MAX_AGE_HOURS = 24


@router.post("/messages/{message_id}/support-check")
def support_check(message_id: str, request: SupportRequest, uid: str = Depends(require_user)):
    """Check that each cited passage says what its sentence says. Saved on the
    message, so it runs once per answer; nothing in the answer changes."""
    from datetime import datetime, timedelta, timezone

    from ..config import get_settings
    from ..db.supabase import get_db
    from ..services import support_check as sc

    settings = get_settings()
    if not settings.support_check_enabled:
        return {"flags": [], "status": "off"}
    db = get_db()
    rows = (db.table("chat_messages").select("id,role,session_id,blocks,created_at")
            .eq("id", message_id).limit(1).execute().data)
    if not rows or rows[0].get("role") != "assistant":
        raise HTTPException(status_code=404, detail="message not found")
    msg = rows[0]
    owner = (db.table("chat_sessions").select("user_id").eq("id", msg["session_id"]).limit(1).execute().data)
    if not owner or owner[0].get("user_id") != uid:
        raise HTTPException(status_code=404, detail="message not found")
    blocks = list(msg.get("blocks") or [])
    saved = next((b for b in blocks if isinstance(b, dict) and b.get("kind") == "support"), None)
    if saved:
        return {"flags": saved.get("flags") or [], "status": saved.get("status") or "done"}
    try:
        made = datetime.fromisoformat(str(msg.get("created_at")).replace("Z", "+00:00"))
        too_old = datetime.now(timezone.utc) - made > timedelta(hours=_SUPPORT_MAX_AGE_HOURS)
    except ValueError:
        too_old = True
    claims = [c.model_dump() for c in request.claims]
    if too_old or not claims:
        block = {"kind": "support", "status": "skipped", "flags": []}
    else:
        now = time.time()
        hits = [t for t in _SUPPORT_HITS.get(uid, []) if now - t < 600]
        if len(hits) >= 30:
            raise HTTPException(status_code=429, detail="Too many checks just now.")
        _SUPPORT_HITS[uid] = hits + [now]
        if not settings.anthropic_api_key:
            return {"flags": [], "status": "unavailable"}
        if message_id in _SUPPORT_RUNNING:
            return {"flags": [], "status": "pending"}
        _SUPPORT_RUNNING.add(message_id)
        try:
            import anthropic
            client = anthropic.Anthropic(api_key=settings.anthropic_api_key, timeout=30, max_retries=1)
            result = sc.check(db, client, claims)
            block = {"kind": "support", "status": "done", **result}
            # Read the blocks again: the answer may have changed while it was checked.
            fresh = (db.table("chat_messages").select("blocks").eq("id", message_id).limit(1).execute().data or [{}])[0]
            blocks = [b for b in (fresh.get("blocks") or []) if not (isinstance(b, dict) and b.get("kind") == "support")]
            db.table("chat_messages").update({"blocks": blocks + [block]}).eq("id", message_id).execute()
        finally:
            _SUPPORT_RUNNING.discard(message_id)
        return {"flags": block.get("flags") or [], "status": block["status"]}
    db.table("chat_messages").update({"blocks": blocks + [block]}).eq("id", message_id).execute()
    return {"flags": block.get("flags") or [], "status": block["status"]}


@router.post("/messages/{message_id}/feedback")
def submit_feedback(message_id: str, request: FeedbackRequest, uid: str = Depends(require_user)):
    """Record a thumbs up/down on one of Levy's answers.

    Until now nothing in Levy recorded whether an answer was any good — every
    quality judgement came from reading conversations by hand. Voting again on
    the same message replaces the previous vote rather than stacking.
    """
    from ..db.supabase import get_db

    rating = (request.rating or "").strip().lower()
    if rating not in ("up", "down"):
        raise HTTPException(status_code=400, detail="rating must be 'up' or 'down'")

    db = get_db()
    # Only accept feedback on an assistant message in a thread the caller owns,
    # so nobody can vote on (or probe for) another user's conversations.
    row = (db.table("chat_messages").select("id,role,session_id")
           .eq("id", message_id).limit(1).execute().data)
    if not row:
        raise HTTPException(status_code=404, detail="message not found")
    msg = row[0]
    if msg.get("role") != "assistant":
        raise HTTPException(status_code=400, detail="feedback applies to Levy's answers only")
    owner = (db.table("chat_sessions").select("user_id")
             .eq("id", msg["session_id"]).limit(1).execute().data)
    if not owner or owner[0].get("user_id") != uid:
        raise HTTPException(status_code=404, detail="message not found")

    reason = (request.reason or "").strip()[:2000] or None
    db.table("message_feedback").upsert({
        "message_id": message_id,
        "session_id": msg["session_id"],
        "user_id": uid,
        "rating": rating,
        "reason": reason,
    }, on_conflict="message_id,user_id").execute()
    return {"status": "ok", "rating": rating}


@router.delete("/messages/{message_id}/feedback")
def clear_feedback(message_id: str, uid: str = Depends(require_user)):
    """Undo a vote (the user clicked the same thumb again)."""
    from ..db.supabase import get_db

    get_db().table("message_feedback").delete() \
        .eq("message_id", message_id).eq("user_id", uid).execute()
    return {"status": "ok"}


class DeleteAccountRequest(BaseModel):
    confirm: str


@router.delete("/account")
def delete_my_account(request: DeleteAccountRequest, uid: str = Depends(require_user)):
    """Delete the caller's account and everything it owns (App Store 5.1.1(v),
    Google Play account deletion). The body must say "delete" so a stray call
    can't do it. Safe to repeat: a retry after a failure finishes the job."""
    from ..services.account_deletion import delete_account

    if request.confirm.strip().lower() != "delete":
        raise HTTPException(status_code=400, detail='send {"confirm": "delete"} to delete your account')
    try:
        report = delete_account(get_db(), uid)
    except Exception:
        logger.exception("account deletion failed for %s…", uid[:8])
        raise HTTPException(
            status_code=500,
            detail="Your account could not be fully deleted. Please try again; nothing is lost by retrying.",
        )
    return {"status": "deleted", **report.as_dict()}


@router.get("/admin/feedback-stats")
def feedback_stats(days: int = 7, authorization: str | None = Header(default=None)):
    """Aggregate answer-feedback + anonymous-funnel counts, for unattended reads.

    Exists so a scheduled agent can report on the Haiku-vs-Sonnet switch
    without database credentials. Gated by ADMIN_STATS_TOKEN — unset means the
    endpoint is off entirely, so it cannot be left accidentally open.

    Deliberately returns NO free text. Thumbs-down reasons are the most
    valuable signal we have, but they are things people wrote about their own
    legal problems; they stay in the database and are read locally with
    scripts/watch_feedback.py. This endpoint reports only how many are waiting.
    """
    token = (get_settings().admin_stats_token or "").strip()
    if not token:
        raise HTTPException(status_code=404, detail="not found")
    supplied = (authorization or "").removeprefix("Bearer ").strip()
    # Constant-time compare so the token can't be recovered by timing.
    import hmac

    if not supplied or not hmac.compare_digest(supplied, token):
        raise HTTPException(status_code=401, detail="unauthorized")

    days = max(1, min(int(days or 7), 90))
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    db = get_db()

    fb = (db.table("message_feedback").select("message_id,rating,reason")
          .gte("created_at", since).execute().data or [])

    # Attribute each vote to the model that actually produced the answer.
    by_model: dict[str, dict[str, int]] = {}
    if fb:
        ids = [f["message_id"] for f in fb]
        models: dict[str, str] = {}
        for i in range(0, len(ids), 50):
            for r in (db.table("chat_messages").select("id,model")
                      .in_("id", ids[i:i + 50]).execute().data or []):
                models[r["id"]] = r.get("model") or "unrecorded"
        for f in fb:
            m = models.get(f["message_id"], "unrecorded")
            slot = by_model.setdefault(m, {"votes": 0, "up": 0, "down": 0})
            slot["votes"] += 1
            slot["up" if f["rating"] == "up" else "down"] += 1

    ev = (db.table("anon_events").select("outcome,trial_number,had_sources,visitor_hash")
          .gte("created_at", since).execute().data or [])
    outcomes: dict[str, int] = {}
    for e in ev:
        outcomes[e["outcome"]] = outcomes.get(e["outcome"], 0) + 1
    asked = outcomes.get("asked", 0)
    answered = outcomes.get("answered", 0)

    return {
        "days": days,
        "current_model": DEFAULT_AGENT_MODEL,
        "feedback": {
            "total_votes": len(fb),
            "by_model": [
                {"model": m, **v,
                 "up_rate": round(v["up"] / v["votes"], 3) if v["votes"] else None}
                for m, v in sorted(by_model.items(), key=lambda kv: -kv[1]["votes"])
            ],
            # Count only — the text stays in the database on purpose.
            "written_reasons_waiting": sum(
                1 for f in fb if f["rating"] == "down" and (f.get("reason") or "").strip()),
        },
        "anonymous_funnel": {
            "distinct_visitor_days": len({e["visitor_hash"] for e in ev if e.get("visitor_hash")}),
            "outcomes": outcomes,
            "answer_rate": round(answered / asked, 3) if asked else None,
            "answers_citing_corpus": sum(1 for e in ev if e.get("had_sources")),
        },
    }


# ─── Per-thread document attachment ──────────────────────────────────────────


class AttachDocRequest(BaseModel):
    document_id: str


@router.get("/sessions/{session_id}/documents")
def list_session_documents(session_id: str, uid: str = Depends(require_user)):
    """Documents currently attached to a chat session the caller owns."""
    from ..db.supabase import get_db
    db = get_db()
    _assert_owns_session(session_id, uid)
    ids_res = (
        db.table("chat_session_documents").select("document_id, attached_at")
        .eq("session_id", session_id).execute()
    )
    rows = ids_res.data or []
    if not rows:
        return {"documents": []}
    ids = [r["document_id"] for r in rows]
    docs = (
        db.table("legal_documents")
        .select("id, title, short_name, total_chunks, pdf_page_count, owner_id, is_global")
        .in_("id", ids).execute().data or []
    )
    by_id = {d["id"]: d for d in docs}
    return {
        "documents": [
            {**by_id[r["document_id"]], "attached_at": r["attached_at"]}
            for r in rows if r["document_id"] in by_id
        ],
    }


@router.post("/sessions/{session_id}/documents/attach")
def attach_document(session_id: str, request: AttachDocRequest, uid: str = Depends(require_user)):
    """Attach a document to a chat session the caller owns."""
    from ..db.supabase import get_db
    db = get_db()
    _assert_owns_session(session_id, uid)
    # the document must be global or owned by the caller
    doc = db.table("legal_documents").select("owner_id,is_global").eq("id", request.document_id).limit(1).execute()
    if not doc.data:
        raise HTTPException(status_code=404, detail="document not found")
    d = doc.data[0]
    if not d.get("is_global") and d.get("owner_id") != uid:
        raise HTTPException(status_code=403, detail="not authorized for this document")
    try:
        db.table("chat_session_documents").upsert(
            {"session_id": session_id, "document_id": request.document_id},
        ).execute()
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="request could not be completed")
    return {"status": "ok", "session_id": session_id, "document_id": request.document_id}


@router.delete("/sessions/{session_id}/documents/{document_id}")
def detach_document(session_id: str, document_id: str, uid: str = Depends(require_user)):
    """Remove a document attachment from a chat session the caller owns."""
    from ..db.supabase import get_db
    db = get_db()
    _assert_owns_session(session_id, uid)
    db.table("chat_session_documents").delete().eq("session_id", session_id).eq(
        "document_id", document_id
    ).execute()
    return {"status": "ok"}


INLINE_TIER_MAX_PAGES = 5


def _upload_object(db, bucket: str, key: str, content: bytes, content_type: str) -> None:
    """Upload bytes to a Supabase Storage object, replacing any existing object."""
    try:
        db.storage.from_(bucket).upload(
            path=key,
            file=content,
            file_options={"content-type": content_type, "upsert": "true"},
        )
    except Exception as e:
        # Older storage SDKs raise on duplicate even when upsert=true was sent;
        # fall back to remove + upload.
        if "exists" in str(e).lower() or "duplicate" in str(e).lower():
            try:
                db.storage.from_(bucket).remove([key])
            except Exception:
                pass
            db.storage.from_(bucket).upload(
                path=key,
                file=content,
                file_options={"content-type": content_type},
            )
        else:
            raise


_DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


@router.post("/documents/upload")
async def upload_document(
    file: UploadFile = File(...),
    user_id: str | None = None,  # ignored — identity from token
    folder_id: str | None = None,
    uid: str = Depends(require_user),
):
    """Upload + ingest a PDF.

    Two paths, picked by page count:
      * **Inline tier** (≤5 pages) — extract full text, store it alongside the
        PDF in storage, mark the document with `total_chunks=0`. No embeddings.
        At chat time the full text goes in the user's turn, before the question.
      * **RAG tier** (>5 pages) — full chunk + embed via `ingest_pdf`, and the
        full text stored beside the PDF as in the inline tier.

    In both paths the PDF itself is uploaded to the `legal-docs` bucket so the
    citation viewer can render it.
    """
    import hashlib

    from ..db.supabase import get_db
    from ..services.attachments import IMAGE_EXTS, extract_pdf_text, image_to_pdf, looks_scanned
    from ..services.pdf_tools import _pdf_page_count

    name = (file.filename or "").lower()
    is_image = name.endswith(IMAGE_EXTS)
    is_word = name.endswith(".docx")
    if not name.endswith(".pdf") and not is_image and not is_word:
        raise HTTPException(status_code=400, detail="Only PDFs, Word files (.docx) and photos (JPEG, PNG or WEBP) are supported")
    if folder_id:
        _assert_owns("document_folders", folder_id, uid)

    db = get_db()

    try:
        content = await file.read()
        if is_image:
            # A photo becomes a one-page PDF and is read as a scanned page.
            try:
                content = image_to_pdf(content, name)
            except ValueError:
                raise HTTPException(status_code=400, detail="Could not read that image. Send a JPEG or PNG photo, or a PDF.")
        # A Word draft is kept as it came, so Review can hand it back with
        # tracked changes; the viewer and the page count use a PDF of its text.
        word_bytes = word_text = None
        if is_word:
            from ..services import redline
            try:
                word_bytes = content
                word_text = redline.docx_text(content)
                content = await asyncio.to_thread(redline.docx_preview_pdf, file.filename or "Document", word_text)
            except Exception:
                raise HTTPException(status_code=400, detail="Could not read that Word file. Save it as .docx and try again, or send a PDF.")
        size_bytes = len(content)
        pdf_hash = hashlib.sha256(word_bytes or content).hexdigest()

        # Dedup by hash among the documents this user may attach: their own
        # uploads first, then the library. Another user's private copy of the
        # same file used to come back here, and the chat then refused that id
        # as someone else's, so the attachment was dropped without a word.
        same_bytes = (
            db.table("legal_documents")
            .select("id,title,total_chunks,pdf_page_count,owner_id,is_global")
            .eq("pdf_hash", pdf_hash)
            .execute()
            .data
        )
        existing = ([d for d in same_bytes if d.get("owner_id") == uid]
                    + [d for d in same_bytes if d.get("is_global") and d.get("owner_id") != uid])
        if existing:
            doc = existing[0]
            is_inline = (doc.get("total_chunks", 0) or 0) == 0
            # Hitting the dedup path with an inline-tier doc means the user
            # has uploaded this exact file before — surface a promotion hint so
            # the UI can offer "Save to Library" (chunk + embed) once.
            return {
                "status": "skipped",
                "document_id": doc["id"],
                "chunks_created": doc.get("total_chunks", 0),
                "tier": "inline" if is_inline else "rag",
                "page_count": doc.get("pdf_page_count"),
                "suggest_promotion": is_inline,
            }

        with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
            tmp.write(content)
            tmp_path = tmp.name

        # pypdf, then PyMuPDF: a PDF pypdf cannot count went to the chunked
        # tier with no page count at all.
        page_count = _pdf_page_count(content)

        # ── Inline tier ────────────────────────────────────────────────────
        if 0 < page_count <= INLINE_TIER_MAX_PAGES:
            try:
                text = word_text if word_text is not None else extract_pdf_text(content)[0]
            except Exception:
                text = ""

            title = file.filename.rsplit(".", 1)[0] or "Document"
            row = (
                db.table("legal_documents")
                .insert(
                    {
                        "title": title,
                        "short_name": title,
                        "document_type": "attachment",
                        "pdf_hash": pdf_hash,
                        "pdf_page_count": page_count,
                        "pdf_size_bytes": size_bytes,
                        "total_chunks": 0,
                        "total_sections": 0,
                        "is_global": False,
                        "owner_id": uid,
                        "folder_id": folder_id,
                    }
                )
                .execute()
                .data[0]
            )
            doc_id = row["id"]
            key_pdf = f"{doc_id}.pdf"
            try:
                _upload_object(db, "legal-docs", key_pdf, content, "application/pdf")
                if text:
                    _upload_object(
                        db,
                        "legal-docs",
                        f"{doc_id}.txt",
                        text.encode("utf-8"),
                        "text/plain; charset=utf-8",
                    )
                db.table("legal_documents").update(
                    {"pdf_storage_path": f"legal-docs/{key_pdf}"}
                ).eq("id", doc_id).execute()
                if word_bytes:
                    _upload_object(db, "legal-docs", f"{doc_id}.docx", word_bytes, _DOCX_TYPE)
            except Exception:
                pass

            os.unlink(tmp_path)
            return {
                "status": "inline",
                "document_id": doc_id,
                "chunks_created": 0,
                "tier": "inline",
                "page_count": page_count,
                # A scan or photo has no text layer. Twice a user attached one
                # and the model only admitted later that nothing had come
                # through; the client can now say so at upload.
                "text_chars": len(text),
                # A Word file's text comes from the file itself, however short.
                "needs_ocr": word_text is None and looks_scanned(text, page_count),
            }

        # ── RAG tier (>5 pages) ────────────────────────────────────────────
        title = file.filename.rsplit(".", 1)[0] or "Document"
        # force: the check above already looked for this user's copy and the
        # library's. ingest_pdf's own check matches any owner's copy, and would
        # hand back someone else's document.
        result = ingest_pdf(tmp_path, force=True, doc_fields={
            # Private from the first insert. The row used to take the column
            # default is_global=TRUE and be patched after chunking and
            # embedding, so the upload sat in everyone's search meanwhile, and
            # for good if the patch failed (its error was swallowed).
            "is_global": False,
            "owner_id": uid,
            "folder_id": folder_id,
            # The Act parser's title for a letter or a contract is junk; the
            # chip and the model show the name the user gave the file.
            "title": title,
            "short_name": title,
            "pdf_page_count": page_count or None,
            "pdf_size_bytes": size_bytes,
        })
        doc = (result or {}).get("document") or {}
        doc_id = doc.get("id")
        if doc_id:
            # Upload PDF to storage so the citation viewer can render it.
            try:
                key_pdf = f"{doc_id}.pdf"
                _upload_object(db, "legal-docs", key_pdf, content, "application/pdf")
                db.table("legal_documents").update(
                    {"pdf_storage_path": f"legal-docs/{key_pdf}"}
                ).eq("id", doc_id).execute()
            except Exception:
                pass
            # And its text, which the model is given when the document is
            # attached. The chunks are no substitute: the Act parser keeps only
            # what it takes for sections (9,300 of 15,400 characters on 23 Oct).
            try:
                if word_bytes:
                    _upload_object(db, "legal-docs", f"{doc_id}.docx", word_bytes, _DOCX_TYPE)
                full_text = word_text if word_text is not None else extract_pdf_text(content)[0]
                if full_text:
                    _upload_object(db, "legal-docs", f"{doc_id}.txt",
                                   full_text.encode("utf-8"), "text/plain; charset=utf-8")
            except Exception:
                logger.warning("upload text extraction failed", exc_info=True)

        os.unlink(tmp_path)
        return {
            "status": result.get("status", "unknown"),
            "document_id": doc_id,
            "chunks_created": result.get("chunks_created", 0),
            "tier": "rag",
            "page_count": page_count,
            "needs_ocr": not (result.get("chunks_created") or 0),
        }
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=500, detail="request could not be completed")


@router.post("/documents/{doc_id}/promote")
def promote_document_to_library(
    doc_id: str,
    uid: str = Depends(require_user),
):
    """Promote an inline-tier document to full RAG (chunk + embed).

    Inline-tier docs have `total_chunks=0` and only their full text in storage.
    Promotion runs the standard parse → chunk → embed pipeline against the
    SAME row (no new document_id), so chips already pinned to user messages
    remain valid and the doc becomes searchable across all the user's chats.
    """
    from ..db.supabase import get_db
    from ..services.ingester import chunk_existing_pdf

    db = get_db()

    # Authorise: caller must own the doc (or admin). We use the same pattern
    # as _assert_owns but allow global docs to be promoted by anyone (they
    # already are searchable, so it's a no-op anyway).
    row_res = db.table("legal_documents").select(
        "id, owner_id, is_global, total_chunks, pdf_storage_path"
    ).eq("id", doc_id).limit(1).execute()
    if not row_res.data:
        raise HTTPException(status_code=404, detail="document not found")
    row = row_res.data[0]
    if not row.get("is_global") and row.get("owner_id") != uid:
        raise HTTPException(status_code=403, detail="not authorized for this document")

    if (row.get("total_chunks") or 0) > 0:
        return {"status": "already_promoted", "document_id": doc_id, "chunks_created": row["total_chunks"]}

    storage_path = row.get("pdf_storage_path")
    if not storage_path:
        raise HTTPException(status_code=400, detail="document has no PDF in storage to promote")

    bucket, _, key = storage_path.partition("/")
    try:
        pdf_bytes = db.storage.from_(bucket).download(key)
    except Exception:
        raise HTTPException(status_code=502, detail="could not fetch PDF from storage")

    with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
        tmp.write(pdf_bytes)
        tmp_path = tmp.name
    try:
        result = chunk_existing_pdf(tmp_path, doc_id)
    finally:
        try:
            os.unlink(tmp_path)
        except Exception:
            pass

    return {
        "status": result.get("status", "unknown"),
        "document_id": doc_id,
        "chunks_created": result.get("chunks_created", 0),
    }


class AuthorityCheckText(BaseModel):
    text: str


# A check calls no model, but each one reads the library and may spend a few of
# the day's ZambiaLII lookups, so one person cannot run them in a loop.
_AUTHORITY_HITS: dict[str, list[float]] = {}
_AUTHORITY_LIMIT, _AUTHORITY_WINDOW = 12, 600.0


def _authority_throttle(uid: str) -> None:
    now = time.time()
    hits = [t for t in _AUTHORITY_HITS.get(uid, []) if now - t < _AUTHORITY_WINDOW]
    if len(hits) >= _AUTHORITY_LIMIT:
        raise HTTPException(status_code=429, detail="That is a lot of checks in a few minutes. Try again shortly.")
    hits.append(now)
    _AUTHORITY_HITS[uid] = hits


def _authority_result(text: str) -> dict:
    from ..services import authority_check
    if len((text or "").strip()) < 20:
        raise HTTPException(status_code=400, detail="There is no text to check yet.")
    return authority_check.check(text)


class CompareRequest(BaseModel):
    document_ids: list[str]
    questions: list[str]
    title: str | None = None


@router.get("/compare/find")
def compare_find(q: str, kind: str | None = None, uid: str = Depends(require_user)):
    """Library judgments and Acts to pick for a comparison."""
    from ..db.supabase import get_db
    from ..services import compare
    if kind and kind not in ("judgment", "act", "statutory_instrument"):
        kind = None
    return {"documents": compare.find(get_db(), q, kind)}


@router.post("/compare")
def compare_start(request: CompareRequest, uid: str = Depends(require_user)):
    """Start a table: the same questions asked of 2 to 20 library documents."""
    from datetime import datetime, timedelta, timezone

    from ..config import get_settings
    from ..db.supabase import get_db
    from ..services import compare

    settings = get_settings()
    if not settings.anthropic_api_key:
        raise HTTPException(status_code=503, detail="Comparisons are not available just now.")
    db = get_db()
    since = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat()
    made = (db.table("artifacts").select("id", count="exact").eq("owner_id", uid)
            .eq("meta->>tool", compare.TOOL).gte("created_at", since).limit(1).execute())
    if (made.count or 0) >= settings.compare_daily_limit:
        raise HTTPException(status_code=429, detail=f"You have run {settings.compare_daily_limit} comparisons today. Try again tomorrow.")
    try:
        row = compare.start(db, owner_id=uid, document_ids=request.document_ids,
                            questions=request.questions, title=request.title)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e)[:1].upper() + str(e)[1:] + ".")
    return compare.view(row)


def _own_table(artifact_id: str, uid: str) -> dict:
    from ..db.supabase import get_db
    from ..services import compare
    if not _DOC_ID.match(artifact_id or ""):
        raise HTTPException(status_code=404, detail="comparison not found")
    rows = (get_db().table("artifacts").select("id,title,meta,owner_id,created_at")
            .eq("id", artifact_id).limit(1).execute().data)
    if not rows or rows[0].get("owner_id") != uid or (rows[0].get("meta") or {}).get("tool") != compare.TOOL:
        raise HTTPException(status_code=404, detail="comparison not found")
    return rows[0]


@router.get("/compare")
def compare_list(uid: str = Depends(require_user)):
    """The user's comparisons, newest first, without their cells."""
    from ..db.supabase import get_db
    from ..services import compare
    rows = (get_db().table("artifacts").select("id,title,meta,created_at").eq("owner_id", uid)
            .eq("meta->>tool", compare.TOOL).order("created_at", desc=True).limit(30).execute().data) or []
    out = []
    for r in rows:
        v = compare.view(r)
        out.append({"id": v["id"], "title": v["title"], "created_at": v["created_at"], "status": v["status"],
                    "documents": len(v["docs"]), "questions": len(v["questions"])})
    return {"comparisons": out}


@router.get("/compare/{artifact_id}")
def compare_get(artifact_id: str, uid: str = Depends(require_user)):
    from ..services import compare
    return compare.view(_own_table(artifact_id, uid))


@router.get("/compare/{artifact_id}/export")
def compare_export(artifact_id: str, format: str = "xlsx", uid: str = Depends(require_user)):
    from fastapi.responses import Response

    from ..services import compare
    table = compare.view(_own_table(artifact_id, uid))
    name = re.sub(r"[^\w\- ]+", "", table.get("title") or "Comparison").strip()[:80] or "Comparison"
    if format == "docx":
        data, ct, ext = compare.to_docx(table), _DOCX_TYPE, "docx"
    elif format == "xlsx":
        data, ct, ext = compare.to_xlsx(table), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"
    else:
        raise HTTPException(status_code=400, detail="format must be xlsx or docx")
    return Response(content=data, media_type=ct, headers={"Content-Disposition": f'attachment; filename="{name}.{ext}"'})


@router.post("/authorities/check")
def check_authorities_text(request: AuthorityCheckText, uid: str = Depends(require_user)):
    """Check the Acts and cases cited in pasted text. Nothing is stored."""
    _authority_throttle(uid)
    return _authority_result(request.text)


_MATTER_ID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I)


@router.get("/matters/{matter_id}/authorities")
def matter_authorities(matter_id: str, uid: str = Depends(require_user)):
    """Every authority the Matter's answers and drafts cite, checked now."""
    from ..services import matter_authorities as ma
    if not _MATTER_ID.match(matter_id or ""):
        raise HTTPException(status_code=404, detail="Matter not found.")
    _authority_throttle(uid)
    result = ma.check(get_db(), matter_id, uid)
    if result is None:
        raise HTTPException(status_code=404, detail="Matter not found.")
    return result


@router.post("/authorities/check-file")
async def check_authorities_file(file: UploadFile = File(...), uid: str = Depends(require_user)):
    """Check the Acts and cases cited in a Word file or PDF. The file is read
    in memory and never stored."""
    from ..services import authority_check
    _authority_throttle(uid)
    data = await file.read(authority_check.MAX_BYTES + 1)
    try:
        text = await asyncio.to_thread(authority_check.text_from_file, file.filename or "", data)
    except authority_check.Unreadable as e:
        raise HTTPException(status_code=400, detail=str(e))
    result = await asyncio.to_thread(_authority_result, text)
    result["filename"] = (file.filename or "")[:160]
    return result


@router.post("/brief/generate")
def generate_brief(request: BriefRequest):
    """
    Generate an IRAC legal brief from conversation history.

    Takes a list of conversation messages and produces a structured
    Issue, Rule, Application, Conclusion analysis based on the
    legal topics discussed.
    """
    if not request.messages:
        raise HTTPException(status_code=400, detail="Messages cannot be empty")

    try:
        user_message = build_irac_prompt(request.messages)

        result = generate_response(
            system_prompt=IRAC_SYSTEM_PROMPT,
            user_message=user_message,
            max_tokens=4096,
        )

        # Parse JSON from response
        answer = result["answer"]

        # Handle case where Claude wraps JSON in markdown code blocks
        if "```json" in answer:
            answer = answer.split("```json")[1].split("```")[0].strip()
        elif "```" in answer:
            answer = answer.split("```")[1].split("```")[0].strip()

        brief_data = json.loads(answer)
        return {
            "issue": brief_data.get("issue", ""),
            "rule": brief_data.get("rule", ""),
            "application": brief_data.get("application", ""),
            "conclusion": brief_data.get("conclusion", ""),
            "citations": brief_data.get("citations", []),
        }
    except json.JSONDecodeError:
        # If JSON parsing fails, return the raw text in the issue field
        return {
            "issue": answer,
            "rule": "",
            "application": "",
            "conclusion": "",
            "citations": [],
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail="request could not be completed")


class BriefExportRequest(BaseModel):
    issue: str = ""
    rule: str = ""
    application: str = ""
    conclusion: str = ""
    citations: list[dict] = []
    format: str = "pdf"  # "pdf" | "docx"
    title: str = "Legal Brief"


_IRAC_SECTIONS = [
    ("issue", "Issue"),
    ("rule", "Rule"),
    ("application", "Application"),
    ("conclusion", "Conclusion"),
]


def _brief_filename(title: str, ext: str) -> str:
    base = re.sub(r"[^A-Za-z0-9]+", "-", title or "legal-brief").strip("-").lower()
    return f"{base or 'legal-brief'}.{ext}"


def _citation_line(c: dict) -> str:
    act = (c.get("act") or "").strip()
    section = (c.get("section") or "").strip()
    page = c.get("page")
    parts = ", ".join(p for p in [act, section] if p)
    if isinstance(page, int) and page > 0:
        parts = f"{parts} (p.{page})" if parts else f"p.{page}"
    return parts


@router.post("/brief/export")
def export_brief(request: BriefExportRequest):
    """Render an IRAC brief into a downloadable PDF or DOCX file."""
    fmt = (request.format or "pdf").lower()
    if fmt not in ("pdf", "docx"):
        raise HTTPException(status_code=400, detail="format must be 'pdf' or 'docx'")

    if not any(getattr(request, key) for key, _ in _IRAC_SECTIONS):
        raise HTTPException(status_code=400, detail="brief has no content to export")

    subtitle = "IRAC Analysis — " + datetime.now(timezone.utc).strftime("%d %B %Y")
    citations = [c for c in request.citations if _citation_line(c)]

    try:
        if fmt == "pdf":
            from ..services.pdf_tools import _render_markdown_pdf

            parts: list[str] = []
            for key, label in _IRAC_SECTIONS:
                value = (getattr(request, key) or "").strip()
                if value:
                    parts.append(f"## {label}\n\n{value}")
            if citations:
                lines = "\n".join(f"- {_citation_line(c)}" for c in citations)
                parts.append(f"## Sources Referenced\n\n{lines}")
            body_md = "\n\n".join(parts)

            pdf_bytes = _render_markdown_pdf(
                title=request.title or "Legal Brief",
                body_md=body_md,
                subtitle=subtitle,
            )
            if not pdf_bytes:
                raise HTTPException(status_code=500, detail="failed to render PDF")
            return StreamingResponse(
                io.BytesIO(pdf_bytes),
                media_type="application/pdf",
                headers={
                    "Content-Disposition": f'attachment; filename="{_brief_filename(request.title, "pdf")}"'
                },
            )

        # docx
        from docx import Document
        from docx.shared import Pt, RGBColor

        doc = Document()
        heading = doc.add_heading(request.title or "Legal Brief", level=0)
        sub = doc.add_paragraph(subtitle)
        sub.runs[0].italic = True
        sub.runs[0].font.size = Pt(10)
        sub.runs[0].font.color.rgb = RGBColor(0x66, 0x66, 0x66)

        for key, label in _IRAC_SECTIONS:
            value = (getattr(request, key) or "").strip()
            if not value:
                continue
            doc.add_heading(label, level=1)
            doc.add_paragraph(value)

        if citations:
            doc.add_heading("Sources Referenced", level=1)
            for c in citations:
                doc.add_paragraph(_citation_line(c), style="List Bullet")

        buf = io.BytesIO()
        doc.save(buf)
        buf.seek(0)
        return StreamingResponse(
            buf,
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            headers={
                "Content-Disposition": f'attachment; filename="{_brief_filename(request.title, "docx")}"'
            },
        )
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=500, detail="request could not be completed")


# ─── Templates ───────────────────────────────────────────────────────────────


class UpdateTemplateRequest(BaseModel):
    name: str | None = None
    description: str | None = None


class CreateTemplateFolderRequest(BaseModel):
    user_id: str
    name: str


class RenameTemplateFolderRequest(BaseModel):
    name: str


class MoveTemplateRequest(BaseModel):
    folder_id: str | None = None  # null clears the folder


@router.get("/templates")
def list_templates(user_id: str | None = None, folder_id: str | None = None, uid: str = Depends(require_user)):
    """List the authenticated user's uploaded templates, optionally by folder."""
    from ..services.templates import list_templates_for_owner

    rows = list_templates_for_owner(uid, folder_id=folder_id)
    return {"templates": rows, "count": len(rows)}


@router.get("/template-folders")
def list_template_folders(user_id: str | None = None, uid: str = Depends(require_user)):
    """Return the authenticated user's template folders + counts."""
    from ..db.supabase import get_db

    db = get_db()
    folders = (
        db.table("template_folders")
        .select("id, name, created_at")
        .eq("owner_id", uid)
        .order("created_at", desc=False)
        .execute()
        .data
        or []
    )
    rows = (
        db.table("templates")
        .select("id, folder_id")
        .eq("owner_id", uid)
        .execute()
        .data
        or []
    )
    counts: dict[str, int] = {}
    unfiled = 0
    for r in rows:
        fid = r.get("folder_id")
        if fid is None:
            unfiled += 1
        else:
            counts[fid] = counts.get(fid, 0) + 1
    return {
        "folders": [{**f, "doc_count": counts.get(f["id"], 0)} for f in folders],
        "unfiled_count": unfiled,
    }


@router.post("/template-folders")
def create_template_folder(req: CreateTemplateFolderRequest, uid: str = Depends(require_user)):
    from ..db.supabase import get_db

    name = req.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="name required")
    db = get_db()
    try:
        row = (
            db.table("template_folders")
            .insert({"owner_id": uid, "name": name})
            .execute()
        )
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=409, detail="request could not be completed")
    return row.data[0] if row.data else {"status": "ok"}


@router.patch("/template-folders/{folder_id}")
def rename_template_folder(folder_id: str, req: RenameTemplateFolderRequest, uid: str = Depends(require_user)):
    from ..db.supabase import get_db

    name = req.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="name required")
    _assert_owns("template_folders", folder_id, uid)
    db = get_db()
    db.table("template_folders").update(
        {"name": name, "updated_at": "now()"}
    ).eq("id", folder_id).execute()
    return {"status": "ok"}


@router.delete("/template-folders/{folder_id}")
def delete_template_folder(folder_id: str, cascade: bool = False, uid: str = Depends(require_user)):
    """Delete a template folder you own. By default templates inside become
    unfiled; with cascade=true they're deleted (storage included)."""
    from ..db.supabase import get_db

    _assert_owns("template_folders", folder_id, uid)
    db = get_db()
    if cascade:
        # Pull storage paths first so we can clean blobs.
        rows = (
            db.table("templates")
            .select("id, storage_path")
            .eq("folder_id", folder_id)
            .execute()
            .data
            or []
        )
        for row in rows:
            path = row.get("storage_path") or ""
            if path:
                bucket, _, key = path.partition("/")
                try:
                    db.storage.from_(bucket).remove([key])
                except Exception:
                    pass
        db.table("templates").delete().eq("folder_id", folder_id).execute()
    else:
        db.table("templates").update({"folder_id": None}).eq("folder_id", folder_id).execute()
    db.table("template_folders").delete().eq("id", folder_id).execute()
    return {"status": "ok", "cascade": cascade}


@router.patch("/templates/{template_id}/folder")
def move_template_to_folder(template_id: str, req: MoveTemplateRequest, uid: str = Depends(require_user)):
    from ..db.supabase import get_db

    _assert_owns("templates", template_id, uid)
    if req.folder_id:
        _assert_owns("template_folders", req.folder_id, uid)
    db = get_db()
    db.table("templates").update({"folder_id": req.folder_id}).eq(
        "id", template_id
    ).execute()
    return {"status": "ok", "folder_id": req.folder_id}


@router.post("/templates/upload")
async def upload_template(
    file: UploadFile = File(...),
    user_id: str | None = None,  # ignored — identity from token
    name: str | None = None,
    description: str | None = None,
    folder_id: str | None = None,
    uid: str = Depends(require_user),
):
    """
    Upload a template file (.docx | .pdf | .txt | .md).

    Stored in the private `templates` Supabase Storage bucket; a row in the
    `templates` table records owner + name + description + a preview of the
    text content for the agent's `suggest_templates` tool.
    """
    if not file.filename:
        raise HTTPException(status_code=400, detail="file required")
    if folder_id:
        _assert_owns("template_folders", folder_id, uid)

    from ..services.templates import (
        TEMPLATES_BUCKET,
        extract_preview,
        file_type_for,
        upload_to_storage,
    )
    from ..db.supabase import get_db

    file_type = file_type_for(file.filename)
    if not file_type:
        raise HTTPException(
            status_code=400,
            detail="Unsupported file type. Use .docx, .pdf, .txt or .md, or a .png or .jpg logo.",
        )

    content = await file.read()
    size = len(content)
    preview, page_count = extract_preview(content, file_type)

    # Default name = filename without extension
    template_name = (name or os.path.splitext(file.filename)[0]).strip()
    if not template_name:
        raise HTTPException(status_code=400, detail="name required")

    try:
        storage_path = upload_to_storage(content, file_type, uid)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=500, detail="upload failed")

    db = get_db()
    try:
        row = (
            db.table("templates")
            .insert(
                {
                    "owner_id": uid,
                    "name": template_name,
                    "description": (description or "").strip() or None,
                    "file_type": file_type,
                    "file_size_bytes": size,
                    "storage_path": storage_path,
                    "preview_text": preview or None,
                    "page_count": page_count,
                    "folder_id": folder_id,
                }
            )
            .execute()
        ).data
    except Exception as e:  # noqa: BLE001
        # Roll back the storage write so we don't leak orphan blobs.
        try:
            bucket, _, key = storage_path.partition("/")
            db.storage.from_(bucket).remove([key])
        except Exception:
            pass
        raise HTTPException(status_code=409, detail="request could not be completed")

    return {"template": row[0] if row else None}


@router.patch("/templates/{template_id}")
def update_template(template_id: str, req: UpdateTemplateRequest, uid: str = Depends(require_user)):
    """Rename a template you own or update its description."""
    from ..db.supabase import get_db

    _assert_owns("templates", template_id, uid)
    patch: dict = {"updated_at": "now()"}
    if req.name is not None:
        name = req.name.strip()
        if not name:
            raise HTTPException(status_code=400, detail="name cannot be empty")
        patch["name"] = name
    if req.description is not None:
        patch["description"] = req.description.strip() or None

    db = get_db()
    db.table("templates").update(patch).eq("id", template_id).execute()
    # The description of a logo is its letterhead text: print the new one at once.
    from ..services.templates import forget_letterhead
    forget_letterhead(uid, template_id)
    return {"status": "ok"}


@router.delete("/templates/{template_id}")
def delete_template(template_id: str, uid: str = Depends(require_user)):
    """Delete a template you own (DB row + storage object)."""
    from ..db.supabase import get_db

    db = get_db()
    res = (
        db.table("templates")
        .select("id, storage_path, owner_id")
        .eq("id", template_id)
        .limit(1)
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="template not found")
    row = res.data[0]
    if row.get("owner_id") != uid:
        raise HTTPException(status_code=403, detail="not authorized for this template")
    path = row.get("storage_path") or ""
    if path:
        bucket, _, key = path.partition("/")
        try:
            db.storage.from_(bucket).remove([key])
        except Exception:
            # Storage delete is best-effort — never block row deletion.
            pass
    db.table("templates").delete().eq("id", template_id).execute()
    return {"status": "ok"}


@router.get("/templates/{template_id}/file")
def get_template_signed_url(template_id: str, expires_in: int = 3600, uid: str = Depends(require_user)):
    """Short-lived signed URL to download/preview a template you own."""
    from ..db.supabase import get_db

    db = get_db()
    res = (
        db.table("templates")
        .select("id, name, file_type, storage_path, page_count, file_size_bytes, owner_id")
        .eq("id", template_id)
        .limit(1)
        .execute()
    )
    if not res.data:
        raise HTTPException(status_code=404, detail="template not found")
    row = res.data[0]
    if row.get("owner_id") != uid:
        raise HTTPException(status_code=403, detail="not authorized for this template")
    path = row.get("storage_path") or ""
    if not path:
        raise HTTPException(status_code=404, detail="template has no stored file")
    bucket, _, key = path.partition("/")
    try:
        signed = db.storage.from_(bucket).create_signed_url(key, expires_in)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(status_code=500, detail="could not generate download link")
    return {
        "template_id": row["id"],
        "name": row.get("name"),
        "file_type": row.get("file_type"),
        "page_count": row.get("page_count"),
        "size_bytes": row.get("file_size_bytes"),
        "signed_url": signed.get("signedURL")
        or signed.get("signed_url")
        or signed.get("signedUrl"),
        "expires_in": expires_in,
    }
