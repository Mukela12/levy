# Free test run: Levy, ChatGPT and Claude on 50 Zambian questions

Runs the frozen question set without spending API credits.

- **levy**: Levy's production system prompt and its 17 research tools (`levy_mcp.py`, a local MCP server over the real library) driven by the Claude Code CLI on a subscription, on Levy's production model (Sonnet 5.5, medium effort). Not included: the checks the production loop runs after an answer (source check, quote check, support marks) and Opus routing for hard tasks.
- **claude**: the same model with web search only, as in the Claude app.
- **chatgpt**: the Codex CLI signed in with a ChatGPT account (gpt-6-luna), web search on.

```bash
python bench/freerun/run.py --system levy    --questions bench/freerun/questions50.json --out bench/freerun/results/<date>
python bench/freerun/run.py --system chatgpt --questions bench/freerun/questions50.json --out bench/freerun/results/<date> --prefix "I am in Zambia. "
python bench/freerun/blind.py --questions bench/freerun/questions50.json --results bench/freerun/results/<date> --out <grading dir>
# graders see only the packets; keep _codes.json away from them, then:
python bench/freerun/score.py <grades dir> <codes.json> bench/freerun/questions50.json
```

`questions50.json`: 14 questions from `bench/questions.json` (old-authority dropped: it tested a known gap) plus 36 new ones written on 12 December 2026 from the official texts. Every supporting quote was checked against the stored document text (`verify_keys.py`, 0 failures). Status questions were checked against the repealing Act's own text and parliament.gov.zm. The keys have not been reviewed by an advocate.

Ask the rivals with `--prefix "I am in Zambia. "`. 34 questions do not name the country, and without it ChatGPT and Claude often ask "which country?", which is fair behaviour but not a test of Zambian law.
