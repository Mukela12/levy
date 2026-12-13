#!/usr/bin/env python3
"""Put the test questions to Levy, ChatGPT or Claude without spending API credits.

  levy     Levy's production system prompt and research tools (levy_mcp.py) driven by
           the Claude Code CLI on a subscription, on Levy's production model.
           Not included: the post-answer checks the production loop runs
           (source check, quote check, support marks) and Opus routing.
  claude   the same model with web search only (what the Claude app offers).
  chatgpt  the Codex CLI signed in with a ChatGPT account, web search on.

    run.py --system levy --questions questions50.json --out results/2026-12-12 [--only id] [--parallel 3]

A question with "turns" is a conversation: each turn is put in order and the last
answer is the one graded. Levy and Claude resume their session; ChatGPT is given
the conversation so far in the prompt. Levy's drafting tools are offered and any
document it writes is appended to its answer in full (no PDF is made).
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


def document_text(t: dict) -> str:
    """A drafting tool call as the text a reader of the document would see."""
    i = t["input"]
    if i.get("body_markdown"):
        return f"{i.get('title', '')}\n\n{i['body_markdown']}"
    return json.dumps(i, ensure_ascii=False, indent=1)


def ask_levy(turns: list[str], work: Path, prompt_file: Path) -> dict:
    log = work / "tools.jsonl"
    cfg = work / "mcp.json"
    cfg.write_text(json.dumps({"mcpServers": {"levy": {
        "command": PY, "args": [str(HERE / "levy_mcp.py")],
        "env": {"DYLD_FALLBACK_LIBRARY_PATH": "/opt/homebrew/lib", "LEVY_MCP_LOG": str(log), "LEVY_MCP_DRAFTS": "1"}}}}))
    answers, sid, d = [], None, {}
    for q in turns:                      # a follow-up resumes the same session, tool results included
        r = subprocess.run(
            ["claude", "-p", q, "--model", MODEL, "--effort", "medium", "--system-prompt-file", str(prompt_file),
             "--tools", "", "--mcp-config", str(cfg), "--strict-mcp-config", "--allowedTools", "mcp__levy",
             "--setting-sources", "", "--output-format", "json"] + (["--resume", sid] if sid else []),
            capture_output=True, text=True, timeout=900, cwd=work, env=env_clean(), stdin=subprocess.DEVNULL)
        d = json.loads(r.stdout); sid = d.get("session_id"); answers.append(d.get("result") or "")
    tools = [json.loads(l) for l in log.read_text().splitlines()] if log.exists() else []
    docs = [document_text(t) for t in tools if t.get("document")]
    answer = answers[-1] + "".join(f"\n\n===== DOCUMENT {n} =====\n{x}" for n, x in enumerate(docs, 1))
    return {"answer": answer, "earlier_answers": answers[:-1], "documents": len(docs), "turns": d.get("num_turns"),
            "error": d.get("is_error") and d.get("subtype"),
            "models": list((d.get("modelUsage") or {}).keys()), "notional_usd": d.get("total_cost_usd"),
            "tools": [{"tool": t["tool"], "input": {} if t.get("document") else t["input"]} for t in tools]}


def ask_claude(turns: list[str], work: Path, _p) -> dict:
    cfg = work / "mcp.json"
    cfg.write_text('{"mcpServers":{}}')
    answers, sid, d = [], None, {}
    for q in turns:
        r = subprocess.run(
            ["claude", "-p", q, "--model", MODEL, "--effort", "medium",
             "--system-prompt", PLAIN.format(today=dt.date.today().strftime("%d %B %Y")),
             "--tools", "WebSearch,WebFetch", "--allowedTools", "WebSearch", "WebFetch", "--mcp-config", str(cfg),
             "--strict-mcp-config", "--setting-sources", "", "--output-format", "json"] + (["--resume", sid] if sid else []),
            capture_output=True, text=True, timeout=900, cwd=work, env=env_clean(), stdin=subprocess.DEVNULL)
        d = json.loads(r.stdout); sid = d.get("session_id"); answers.append(d.get("result") or "")
    return {"answer": answers[-1], "earlier_answers": answers[:-1], "turns": d.get("num_turns"),
            "error": d.get("is_error") and d.get("subtype"), "models": list((d.get("modelUsage") or {}).keys())}


def ask_chatgpt(turns: list[str], work: Path, _p) -> dict:
    """Each turn is a fresh run; a follow-up carries the conversation so far in its prompt."""
    out, answers, searches, log = work / "last.txt", [], 0, ""
    for n, q in enumerate(turns):
        if n:
            past = "\n\n".join(f"User: {u}\n\nYou answered: {a}" for u, a in zip(turns[:n], answers))
            q = f"This is a continuing conversation. So far:\n\n{past}\n\nThe user now says: {q}"
        out.unlink(missing_ok=True)
        r = subprocess.run(
            ["codex", "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "-m", CHATGPT_MODEL,
             "-c", 'web_search="live"', "-c", 'model_reasoning_effort="medium"', "-o", str(out),
             CHATGPT_WRAP.format(q=q)],
            capture_output=True, text=True, timeout=900, cwd=work, env=env_clean(), stdin=subprocess.DEVNULL)
        log = r.stdout + r.stderr; searches += log.count("web search:")
        answers.append(out.read_text() if out.exists() else "")
    return {"answer": answers[-1], "earlier_answers": answers[:-1], "models": [CHATGPT_MODEL],
            "searches": searches, "error": None if answers[-1] else log[-300:]}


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
                turns = list(q.get("turns") or [q["question"]])
                turns[0] = a.prefix + turns[0]
                res = ASK[a.system](turns, Path(tmp), prompt_file)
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
