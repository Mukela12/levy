#!/usr/bin/env python3
"""Levy's research tools as a local MCP server (stdio), for runs that must not
spend API credits. A model driven by the Claude Code CLI on a subscription gets
the same tool names, descriptions, schemas and result text the production
agent loop gives its model. With LEVY_MCP_DRAFTS=1 the drafting tools are offered too:
the model sees their real descriptions and schemas, the document it writes is
logged in full, and no PDF is made.

Also: `levy_mcp.py --prompt` prints the system prompt the production loop sends.
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
import types
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[2] / "backend"
sys.path.insert(0, str(BACKEND))
os.chdir(BACKEND)
sys.modules.setdefault("weasyprint", types.SimpleNamespace(HTML=None, CSS=None))
_real_stdout = sys.stdout
sys.stdout = sys.stderr                     # nothing but JSON-RPC may reach stdout

from dotenv import load_dotenv  # noqa: E402

load_dotenv(BACKEND / ".env")
from app.config import get_settings  # noqa: E402
from app.services import agent, tools  # noqa: E402
from app.prompts.legal_qa import SYSTEM_PROMPT  # noqa: E402

RESEARCH = [
    "search_corpus", "search_case_law", "check_provision_status", "case_history", "read_court_rule",
    "read_pdf_pages", "fetch_web_pdf", "search_case_index", "gov_search", "web_search", "news_search",
    "web_fetch", "web_crawl", "calculate_entitlements", "calculate_payroll", "calculate_deadline",
    "get_drafting_precedent",
]
DRAFTING = ["draft_legal_document", "draft_affidavit", "draft_summons", "draft_order", "draft_skeletal",
            "draft_application_bundle", "draft_writ_bundle", "draft_email"]
DRAFTS_ON = os.environ.get("LEVY_MCP_DRAFTS") == "1"
LOG = os.environ.get("LEVY_MCP_LOG")


def system_prompt() -> str:
    try:
        from app.services import legal_updates
        updates = legal_updates.prompt_block()
    except Exception:  # noqa: BLE001
        updates = ""
    web_line = ("WEB TOGGLE: the user left Web off. That is a preference for library "
                "answers, not a prohibition. Every web tool remains available; follow "
                "the retrieval chain and go to the official web whenever the library "
                "cannot fully support the answer, and say when you did.")
    return (SYSTEM_PROMPT + agent.AGENT_SYSTEM_SUFFIX + ("\n\n" + updates if updates else "")
            + "\n\n" + agent.today_line() + "\n\n" + web_line)


def send(msg: dict) -> None:
    _real_stdout.write(json.dumps(msg, ensure_ascii=False) + "\n")
    _real_stdout.flush()


async def serve() -> None:
    settings = get_settings()
    reg = tools.build_tool_registry(owner_id=None, session_id=None)
    reg = {k: reg[k] for k in RESEARCH + (DRAFTING if DRAFTS_ON else []) if k in reg}
    loop = asyncio.get_running_loop()
    while True:
        line = await loop.run_in_executor(None, sys.stdin.readline)
        if not line:
            return
        try:
            req = json.loads(line)
        except ValueError:
            continue
        rid, method = req.get("id"), req.get("method")
        if method == "initialize":
            send({"jsonrpc": "2.0", "id": rid, "result": {
                "protocolVersion": (req.get("params") or {}).get("protocolVersion") or "2024-11-05",
                "capabilities": {"tools": {}}, "serverInfo": {"name": "levy", "version": "1"}}})
        elif method == "tools/list":
            send({"jsonrpc": "2.0", "id": rid, "result": {"tools": [
                {"name": t.name, "description": t.description, "inputSchema": t.input_schema}
                for t in reg.values()]}})
        elif method == "tools/call":
            p = req.get("params") or {}
            name, args = p.get("name"), p.get("arguments") or {}
            try:
                if name in DRAFTING:     # record the document; do not render or store it
                    if LOG:
                        with open(LOG, "a") as f:
                            f.write(json.dumps({"tool": name, "input": args, "document": True}, ensure_ascii=False) + "\n")
                    send({"jsonrpc": "2.0", "id": rid, "result": {"content": [{"type": "text", "text": json.dumps(
                        {"status": "created", "note": "The document was made and is shown to the user as a card."})}]}})
                    continue
                env = await tools.execute_tool(reg, name, args,
                                               timeout_seconds=settings.agent_tool_timeout_seconds)
                text = tools.truncate_for_model(env, settings.agent_max_tool_result_chars)
            except Exception as e:  # noqa: BLE001
                text = json.dumps({"error": str(e)[:300]})
            if LOG:
                with open(LOG, "a") as f:
                    f.write(json.dumps({"tool": name, "input": args, "chars": len(text)}, ensure_ascii=False) + "\n")
            send({"jsonrpc": "2.0", "id": rid, "result": {"content": [{"type": "text", "text": text}]}})
        elif rid is not None:
            send({"jsonrpc": "2.0", "id": rid, "result": {}})


if __name__ == "__main__":
    if "--prompt" in sys.argv:
        _real_stdout.write(system_prompt())
    else:
        asyncio.run(serve())
