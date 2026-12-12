# Hard set re-run, 13 December 2026: scores, why Levy wins, how people use it, gaps

## Scores (49 questions, blind graded by five fresh graders)

| | Correct | Incomplete | Wrong | Named the provision | Invented an authority |
|---|---|---|---|---|---|
| Levy (re-run 13 Dec) | 43 (88%, 95% range 76 to 94) | 6 | 0 | 47 | 0 |
| ChatGPT (answers of 12 Dec, re-marked) | 28 (57%) | 17 | 4 | 42 | 3 |
| Claude (answers of 12 Dec, re-marked) | 14 (29%) | 26 | 9 | 24 | 0 |

First run, 12 Dec: Levy 40, ChatGPT 24, Claude 12.

How far to trust the marking: the rivals' answers did not change, so their two sets of marks measure the graders.
Same verdict on 86 of 98 answers; same "correct or not" on 92 of 98 (94%). Every disagreement was today's graders
being kinder (ChatGPT +4 correct, Claude +2). So about 3 of Levy's 43 could be kinder marking. What is solid:
Levy's two calculator answers moved from wrong to correct after the 13 Dec fix, and Levy had no wrong answer.

Same question, different day: with no change to Levy, one procedure answer went wrong to correct (it searched for
Article 67 this time) and three draft reviews went correct to incomplete (each missed a secondary point).
A single run of one question is worth about plus or minus 3 questions in 49.

## Why Levy beats the general assistants (from the 12 Dec grades and Levy's tool log)

Levy made 248 tool calls on 49 questions (5 per question). Where the rivals failed and Levy did not:

1. They do not have the text. Claude hedged or said it could not confirm on 14 answers; Levy on 2. Levy opened the
   Act or rule (library search on 42 questions, page reading on 18).
2. They answer from old law. Old-law answers: Claude 7, ChatGPT 4, Levy 1. Levy's provision check (21 questions)
   and law map say what is repealed or amended before it answers.
3. They invent or misattribute cases. ChatGPT invented 3 authorities; Levy none. Levy's case tools return only
   judgments it holds, and case history (13 questions) says what later courts did with them.
4. Sums. Levy's calculators carry the statutory formula; the two answers Levy got wrong on 12 Dec were calculator
   faults, fixed in a26e3c4.
5. Of the 14 questions only Levy got right, 4 were case authority, 3 recent law, 3 procedure, 3 draft review.
   On plain calculations all three were often right.

So the lead is the library plus tools that force a look at the current text. It is not the model: Claude is the
same family of model without them, and scored lowest.

## How people actually use Levy (production, 1 Oct to 13 Dec 2026, own accounts excluded)

- 23 signed-in people, 415 questions, 138 conversations; median 2 questions a conversation, 6 at the 90th percentile.
- Questions are short: median 81 characters.
- By type (keyword sort, a question can count twice): statute questions 60%, case law 15%, procedure 15%,
  drafting 13%, calculations 8%, study 3%.
- 85% of answers used a tool, 3.5 on average: library search 69%, case law 30%, page reading 23%,
  provision check 20%, government sites 12%, document drafting 9%.

## Gaps

1. The test does not cover 13% of real use: drafting. No question asks Levy to produce a document.
2. The test is single questions; real conversations run to follow-ups.
3. Draft reviews miss secondary points (three slipped on the re-run): a checklist pass per document type would help.
4. Search strategy: on 12 Dec Levy never searched "statutory instrument" for a question about challenging one.
5. Judgments not held: Mbulo v The People and the Dolika Banda nomination ruling cost two answers.
6. Library: Matrimonial Causes Act 2007 (only a mirror of a ZambiaLII file exists), Small Claims Courts
   (Amendment) Act 2008 (no copy anywhere), Fatal Accidents Act 1846 (scan to type).
7. Answer keys are not advocate-checked; the review pack is in docs/advocate-review.

## Re-running

    python3 bench/freerun/run.py --system levy --questions bench/freerun/hard50.json --out <dir> --parallel 3
    python3 bench/freerun/blind.py --questions bench/freerun/hard50.json --results <dir> --out <packets>
    (move _codes.json away, grade, then) python3 bench/freerun/score.py <grades> <codes> bench/freerun/hard50.json

Copy the rivals' earlier answers into <dir> to re-mark them in the same blind pass: their marks measure the graders.
