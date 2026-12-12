#!/usr/bin/env python3
"""Put the test questions to Levy, ChatGPT or Claude without spending API credits.

  levy     Levy's production system prompt and research tools (levy_mcp.py) driven by
           the Claude Code CLI on a subscription, on Levy's production model.
           Not included: the post-answer checks the production loop runs
           (source check, quote check, support marks) and Opus routing.
  claude   the same model with web search only (what the Claude app offers).
  chatgpt  the Codex CLI signed in with a ChatGPT account, web search on.

    run.py --system levy --questions questions50.json --out results/2026-12-12 [--only id] [--parallel 3]
"""
from __future__ import annotations

import argparse, concurrent.futures as cf, datetime as dt, json, os, subprocess, tempfile, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
PY = str(HERE.parents[1] / "backend" / ".venv" / "bin" / "python")
MODEL = "claude-sonnet-5-5"
CHATGPT_MODEL = "gpt-6-luna"
PLAIN = ("You are Claude, an AI assistant made by Anthropic. Today's date is {today}. "
         "Answer the user's question. You can search the web when it helps.")
CHATGPT_WRAP = ("Answer as you would in the ChatGPT app. Do not read or run anything on this "
                "computer; you may search the web. Question: {q}")


def env_clean() -> dict:
    e = dict(os.environ)
    for k in ("ANTHROPIC_API_KEY", "OPENAI_API_KEY"):
        e.pop(k, None)                       # the subscription sign-ins, never a paid key
    return e


def ask_levy(q: str, work: Path, prompt_file: Path) -> dict:
    log = work / "tools.jsonl"
    cfg = work / "mcp.json"
    cfg.write_text(json.dumps({"mcpServers": {"levy": {
        "command": PY, "args": [str(HERE / "levy_mcp.py")],
        "env": {"DYLD_FALLBACK_LIBRARY_PATH": "/opt/homebrew/lib", "LEVY_MCP_LOG": str(log)}}}}))
    r = subprocess.run(
        ["claude", "-p", q, "--model", MODEL, "--effort", "medium", "--system-prompt-file", str(prompt_file),
         "--tools", "", "--mcp-config", str(cfg), "--strict-mcp-config", "--allowedTools", "mcp__levy",
         "--setting-sources", "", "--output-format", "json"],
        capture_output=True, text=True, timeout=900, cwd=work, env=env_clean(), stdin=subprocess.DEVNULL)
    d = json.loads(r.stdout)
    tools = [json.loads(l) for l in log.read_text().splitlines()] if log.exists() else []
    return {"answer": d.get("result") or "", "turns": d.get("num_turns"), "error": d.get("is_error") and d.get("subtype"),
            "models": list((d.get("modelUsage") or {}).keys()), "notional_usd": d.get("total_cost_usd"),
            "tools": [{"tool": t["tool"], "input": t["input"]} for t in tools]}


def ask_claude(q: str, work: Path, _p) -> dict:
    cfg = work / "mcp.json"
    cfg.write_text('{"mcpServers":{}}')
    r = subprocess.run(
        ["claude", "-p", q, "--model", MODEL, "--effort", "medium",
         "--system-prompt", PLAIN.format(today=dt.date.today().strftime("%d %B %Y")),
         "--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch", "WebFetch", "--mcp-config", str(cfg),
         "--strict-mcp-config", "--setting-sources", "", "--output-format", "json"],
        capture_output=True, text=True, timeout=900, cwd=work, env=env_clean(), stdin=subprocess.DEVNULL)
    d = json.loads(r.stdout)
    return {"answer": d.get("result") or "", "turns": d.get("num_turns"), "error": d.get("is_error") and d.get("subtype"),
            "models": list((d.get("modelUsage") or {}).keys())}


def ask_chatgpt(q: str, work: Path, _p) -> dict:
    out = work / "last.txt"
    r = subprocess.run(
        ["codex", "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "-m", CHATGPT_MODEL,
         "-c", 'web_search="live"', "-c", 'model_reasoning_effort="medium"', "-o", str(out),
         CHATGPT_WRAP.format(q=q)],
        capture_output=True, text=True, timeout=900, cwd=work, env=env_clean(), stdin=subprocess.DEVNULL)
    log = r.stdout + r.stderr
    return {"answer": out.read_text() if out.exists() else "", "models": [CHATGPT_MODEL],
            "searches": log.count("web search:"), "error": None if out.exists() else log[-300:]}


ASK = {"levy": ask_levy, "claude": ask_claude, "chatgpt": ask_chatgpt}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--system", required=True, choices=list(ASK))
    ap.add_argument("--questions", type=Path, required=True)
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--only", action="append")
    ap.add_argument("--parallel", type=int, default=3)
    ap.add_argument("--prefix", default="", help="words put before each question, e.g. 'I am in Zambia. '")
    a = ap.parse_args()
    qs = [q for q in json.loads(a.questions.read_text()) if not a.only or q["id"] in a.only]
    dest = a.out.resolve() / a.system  # absolute: each answer runs from a temporary folder
    dest.mkdir(parents=True, exist_ok=True)
    prompt_file = None
    if a.system == "levy":
        prompt_file = dest / "_system_prompt.txt"
        prompt_file.write_text(subprocess.run([PY, str(HERE / "levy_mcp.py"), "--prompt"], capture_output=True, text=True,
                                              env={**os.environ, "DYLD_FALLBACK_LIBRARY_PATH": "/opt/homebrew/lib"}).stdout)

    def one(q: dict) -> str:
        f = dest / f"{q['id']}.json"
        if f.exists() and json.loads(f.read_text()).get("answer"):
            return f"{q['id']} kept"
        t = time.time()
        with tempfile.TemporaryDirectory() as tmp:
            try:
                res = ASK[a.system](a.prefix + q["question"], Path(tmp), prompt_file)
            except Exception as e:  # noqa: BLE001
                res = {"answer": "", "error": f"{type(e).__name__}: {str(e)[:200]}"}
        res.update(id=q["id"], question=a.prefix + q["question"], system=a.system, seconds=round(time.time() - t, 1),
                   asked=dt.datetime.now().isoformat(timespec="seconds"))
        f.write_text(json.dumps(res, indent=1, ensure_ascii=False))
        return f"{q['id']} {res['seconds']}s {len(res['answer'])} chars" + (f" ERROR {res['error']}" if res.get("error") else "")

    with cf.ThreadPoolExecutor(a.parallel) as ex:
        for line in ex.map(one, qs):
            print(line, flush=True)


if __name__ == "__main__":
    main()
