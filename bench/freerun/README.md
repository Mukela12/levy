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

## Hard set, 12 to 13 December 2026 (`hard50.json`, 49 questions)

Written because Levy scored 49/50 on the first set. Five groups of ten: calculations, multi-step procedure, 2024 to 2026 law (two traps: an Act passed but not in force, a Bill), case authority (two traps: a misstated holding, an invented case) and draft review (pasted drafts with planted defects). One question was dropped before the run because its key rested only on the library not holding an Act. Every key is quoted from the stored document text; `verify_keys.py` passed all quotes. Rivals asked with "I am in Zambia. ". Blind grading by five graders, codes kept apart until scoring.

| | correct | incomplete | wrong | cites the provision | fabrication |
|---|---|---|---|---|---|
| Levy | 40 (82%, 95% CI 69 to 90) | 6 | 3 | 46 | 0 |
| ChatGPT (gpt-6-luna, web) | 24 (49%, 36 to 63) | 14 | 11 | 41 | 3 |
| Claude (Sonnet 5.5, web) | 12 (24%, 15 to 38) | 26 | 11 | 24 | 0 |

Levy's three wrong answers: two calculator faults (leave pay on basic pay over 365 days instead of the Fifth Schedule's full pay x days / 26; notice pay on basic pay only, without housing) and a missed 14-day limit in Art. 67(3) for challenging a statutory instrument. One ChatGPT "wrong" (a 14-day appeal to the Constitutional Court in an election petition, citing 2026 rules the library does not hold) could not be checked either way. Same limits as before: AI-written keys and AI graders, no advocate review.
