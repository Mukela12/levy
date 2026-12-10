from pathlib import Path
from pydantic_settings import BaseSettings
from functools import lru_cache
from typing import Literal
from dotenv import load_dotenv

# Load .env explicitly before pydantic-settings reads it
_ENV_FILE = Path(__file__).resolve().parent.parent / ".env"
load_dotenv(_ENV_FILE, override=True)


class Settings(BaseSettings):
    # Supabase
    supabase_url: str = ""
    supabase_key: str = ""

    # Voyage AI (for embeddings — legal-optimized)
    voyage_api_key: str = ""

    # OpenAI (for embeddings — text-embedding-3-small w/ configurable dims)
    openai_api_key: str = ""
    # Fallback route for embeddings, used ONLY when the primary OpenAI key
    # fails on an account-level error (empty balance, bad key, rate limit).
    # It MUST serve the IDENTICAL model at the IDENTICAL dimensions, or the
    # vectors it returns are incompatible with the corpus and search silently
    # returns wrong matches. Two safe options:
    #   * a second OpenAI account/org key   -> leave base_url empty
    #   * an Azure OpenAI text-embedding-3-small deployment -> set base_url
    # A different MODEL (Voyage, Cohere, local BGE) is NOT a valid fallback
    # here, however tempting: its vectors do not live in the same space.
    openai_api_key_fallback: str = ""
    openai_fallback_base_url: str = ""
    # Gemini (gemini-embedding-001 at 768 dims) powers the SECOND embedding
    # space: the corpus is dual-embedded so that when the OpenAI account is
    # down, queries embed with Gemini and search the Gemini-embedded column.
    # Never mix the two spaces; each provider searches only its own vectors.
    gemini_api_key: str = ""

    # Anthropic (for chat)
    anthropic_api_key: str = ""

    # OpenCode Zen free models (dev free-compute for RAG generation only).
    # Own key from https://opencode.ai/auth. Empty = Zen path never attempted.
    # Free prompts may train future models: never send confidential matter.
    zen_api_key: str = ""
    zen_chat_model: str = "mimo-v2.5-free"

    # Tavily (web search)
    tavily_api_key: str = ""

    # Laws.Africa Content API (legislation + judgments for ZM).
    # Free account → token; content is CC-BY-NC-SA (non-commercial). See
    # scripts/ingest_lawsafrica_zambia.py + services/laws_africa.py.
    laws_africa_api_token: str = ""

    # Secret for destructive admin endpoints (e.g. /artifacts/sweep). Send as
    # the X-Admin-Token header. If empty, those endpoints are denied.
    admin_api_token: str = ""

    # ── Anonymous trial (Cloudflare Turnstile) ──────────────────────────────
    # Anonymous chat was hard-disabled after a distributed flood used
    # browser-like user-agents across many IPs, which per-IP limits cannot
    # stop. Turnstile fixes exactly that: it proves a real browser per REQUEST
    # (tokens are single-use), independent of IP.
    #
    # FAILS CLOSED BY DESIGN: while this secret is empty, anonymous chat stays
    # blocked and everyone must sign in — the pre-existing behaviour. A missing
    # or mistyped key can therefore never re-open the floodgates; it can only
    # keep the door shut. Get the pair at
    # https://dash.cloudflare.com → Turnstile: the SITE key is public and goes
    # in the frontend as NEXT_PUBLIC_TURNSTILE_SITE_KEY, the SECRET key goes
    # here (Railway env: TURNSTILE_SECRET_KEY) and must never reach the client.
    turnstile_secret_key: str = ""
    # Free questions an anonymous visitor may ask per day, per IP, before we
    # ask them to sign up. Keep small: it is a shop window, not a free tier.
    anon_trial_questions: int = 3

    # Agent loop
    agent_max_iterations: int = 12
    # After a draft answer, trace every cited authority to a source Levy read
    # and, if one fails (or the library missed and nothing online was tried),
    # give the model one more round to check and append a correction. Off
    # switch for an incident: SOURCE_CHECK_ENABLED=false.
    source_check_enabled: bool = True
    # After an answer is saved, a small model reads each cited sentence beside
    # the section it cites and the reader sees "Check this source" where the
    # section does not say it. Off switch: SUPPORT_CHECK_ENABLED=false.
    support_check_enabled: bool = True
    # Compare-many tables a signed-in user may start in a day (about $0.50 at most each).
    compare_daily_limit: int = 10
    # How long the big fixed prefix (tool definitions and system prompt) stays
    # cached between questions: "1h" or "5m". See agent._cache_marker.
    prompt_cache_ttl: str = "1h"
    # Send the document-making tools deferred, loaded when the model calls
    # open_document_tools. DEFER_DOCUMENT_TOOLS=false loads them all up front.
    defer_document_tools: bool = True

    # ZambiaLII's judgment index through Laws.Africa's licensed API
    # (services/case_index.py). Free Sandbox plan: 100 successful calls a day,
    # spent only on checking a cited case nothing else knows and on finding
    # authority after the library misses. `case_index_verify_reserve` calls a
    # day are held back for checking. No key, or CASE_INDEX_ENABLED=false,
    # switches the whole thing off.
    laws_africa_api_key: str = ""
    case_index_enabled: bool = True
    case_index_kb: str = "judgments-zm"
    case_index_verify_reserve: int = 30

    # Hard legal tasks (authority hunts, litigation drafting, advice on a
    # client's position) go to a stronger model; everything else stays on
    # agent_model. Signed-in users only, and capped per day, because the
    # stronger model costs twice as much per token. HARD_TASK_ENABLED=false
    # turns the routing off.
    hard_task_enabled: bool = True
    hard_task_model: str = "claude-opus-5-5"
    # Measured 17 Nov 2026: a hard answer on the stronger model cost about
    # $0.66 against $0.03 to $0.20 on the everyday one, so the caps bound the
    # worst day at roughly $7.
    hard_task_daily_cap: int = 10
    hard_task_user_daily_cap: int = 4
    agent_tool_timeout_seconds: int = 25
    agent_max_tool_result_chars: int = 8000
    # Output ceiling per model call. This was 8192, which silently truncated or
    # killed our most valuable answers: real teaching/research/drafting replies
    # already reach ~9K tokens, so they hit the cap and produced nothing (12
    # dropped answers in the 11-25 Jul window, plus users typing "Continue" to
    # hand-crank a truncated lesson back to life). We stream every call, so the
    # HTTP-timeout reason for a low cap does not apply. 32K sits inside the
    # output limit of every model in the chain (Sonnet 4.6 128K, Sonnet 4.5 and
    # Haiku 4.5 64K). Billing is per token GENERATED, so a higher ceiling costs
    # nothing extra on short answers, and it removes the retry loop that was
    # double-billing us on long ones.
    agent_max_output_tokens: int = 32_000
    # Extended thinking budget per model call (tokens). Levy's failures were
    # rarely knowledge gaps; they were the model describing a rule before it
    # had read it, or answering from memory when the library came up empty.
    # A thinking pass before each action is where "is this in the tool results
    # or am I assuming it?" gets asked. 0 disables. Billed as output tokens.
    agent_thinking_budget: int = 2048
    # Thinking depth on models that think adaptively (Sonnet 5.5 and the 5.x
    # family), which reject a fixed budget. "medium" is Anthropic's starting
    # point for multistep tool use. low | medium | high | xhigh | max.
    agent_effort: str = "medium"
    # Vision: pages of a scanned PDF rendered to images per read_pdf_pages
    # call, and how many of those may be returned as images (the rest as a
    # note). Each page image is roughly 1,500 input tokens.
    agent_vision_max_pages: int = 6
    agent_vision_max_images: int = 4

    # Cross-vendor fallback (Moonshot Kimi). Every model in the fallback chain
    # used to be an Anthropic model, so an Anthropic outage — or just hitting
    # our org rate limit in a busy hour — took Levy down entirely. Kimi runs on
    # different infrastructure, so it survives failures no Claude-to-Claude
    # fallback can. Empty key = the fallback is simply never attempted.
    #
    # This is a RESILIENCE lever, not a cost one: benchmarked on Levy's real
    # workload Kimi came out dearer per turn than Claude (see services/kimi.py
    # for the numbers and why the sticker price misleads).
    moonshot_api_key: str = ""
    # kimi-k3 since 6 Oct 2026: on two benchmark questions it caught the
    # repealed section, the amended one and the right case where k2.6 cited
    # the repealed section as authority. About $0.11 an answer against $0.055,
    # and 95-105 s against 35-60 s; it only answers when Claude cannot.
    kimi_fallback_model: str = "kimi-k3"
    # Moonshot's search/fetch REST tools, used only where ours come back
    # empty: OCR for a scanned web PDF, a page we cannot read at all, and a
    # gov search that found nothing. See services/kimi_tools.py for the
    # measurements. Billed per successful call ($0.002 fetch, $0.003 search).
    kimi_tools_enabled: bool = True

    # OpenRouter, the last hop of the chain (after Claude and Kimi). Billed
    # apart from Levy's Anthropic account, so it still answers when that
    # balance is empty. The paid model is tried first; once the OpenRouter
    # balance is spent it returns 402 and the free router takes over. Every
    # request is restricted to zero-retention endpoints. Empty key = never
    # attempted. See services/openrouter.py.
    openrouter_api_key: str = ""
    openrouter_fallback_model: str = "anthropic/claude-sonnet-5.5"
    openrouter_free_model: str = "openrouter/free"
    # Retries on 429/502/503 per model, before any text streams (2 s, then 4 s).
    openrouter_retries: int = 2

    # Primary agent model, env-overridable so the cheaper tier can be A/B'd
    # against the answer-feedback signal without a code change. Empty = the
    # default in agent.py.
    agent_model: str = ""

    # Read-only aggregate stats endpoint (/api/admin/feedback-stats), so a
    # scheduled agent can report on the model A/B without database access.
    # Unset = the endpoint 404s, so it cannot be left accidentally open.
    admin_stats_token: str = ""

    # Context management
    # Trigger compaction when the running input-token total approaches Claude
    # Sonnet 4's 200K window. We leave headroom for the new turn's tools +
    # response generation.
    compaction_threshold_tokens: int = 140_000
    # Always keep this many trailing messages verbatim — only older ones get
    # collapsed into the "thread brief".
    compaction_keep_last_n: int = 6
    # When a tool_result block in an older turn is bigger than this many
    # characters, replace its content with a short stub before sending to the
    # model. The full result still lives in chat_messages for the UI.
    compaction_old_tool_result_max_chars: int = 800
    # Cheap, fast model for the summarisation pass itself.
    compaction_model: str = "claude-haiku-4-5-20251001"
    # The most of the older conversation sent to that model. Haiku 4.5 reads
    # 200K tokens; at three characters a token this stays under it.
    compaction_summary_max_chars: int = 500_000
    # No longer read: compaction now runs once per answer, before the first
    # model call (agent.run_agent), so there are no back-to-back calls to space.
    compaction_cooldown_seconds: int = 60

    # Embedding config
    # Providers: "voyage" (voyage-law-2, 1024 dims) | "openai"
    # (text-embedding-3-small, configurable to 768 to match schema) | "local"
    # (BAAI/bge-base-en-v1.5, 768 dims).
    embedding_provider: str = "openai"
    embedding_dimensions: int = 768
    openai_embedding_model: str = "text-embedding-3-small"

    # RAG config
    retrieval_top_k: int = 5
    similarity_threshold: float = 0.7
    # Fuse keyword search with vector search (app/services/hybrid.py). On since
    # 29 September 2026, measured live through _search_corpus on 16 current-law
    # gold questions: right Act in the top five 31% -> 62%, right section
    # 19% -> 31%, mean search +225 ms, no failures; on ten held-out user
    # questions nothing was lost. Set HYBRID_RETRIEVAL_ENABLED=false in Railway
    # to switch it off without a deploy, or HYBRID_KEYWORD_RPC to the v1
    # function to roll back the SQL alone.
    hybrid_retrieval_enabled: bool = True
    hybrid_keyword_rpc: Literal['search_legal_chunks_keyword', 'search_legal_chunks_keyword_v2'] = 'search_legal_chunks_keyword_v2'
    # Vector candidates fed into fusion come from a deeper, looser list than
    # the dense-only path uses; each list contributes this many.
    hybrid_candidates: int = 30
    hybrid_dense_threshold: float = 0.3

    class Config:
        env_file = str(_ENV_FILE)
        env_file_encoding = "utf-8"


@lru_cache()
def get_settings() -> Settings:
    return Settings()
