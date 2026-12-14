import type { Metadata } from 'next'
import Link from 'next/link'
import { SYSTEMS, SYSTEM_DETAIL, SYSTEM_NAME, VERDICT_WORD, bench, categoryName, pct, type BenchRow, type Score, type SystemKey } from '@/lib/benchmark'

const SITE_URL = 'https://www.levylegal.ai'
const TITLE = 'Levy, ChatGPT and Claude on 119 questions of Zambian law'
const DESCRIPTION =
  'The same 119 questions on Zambian law, put to Levy, ChatGPT and Claude and marked blind against the text of the law. Levy answered 101 correctly, ChatGPT 74 and Claude 55. Every question, answer and mark is here.'

export const metadata: Metadata = {
  title: 'How Levy is tested',
  description: DESCRIPTION,
  alternates: { canonical: `${SITE_URL}/benchmark` },
  openGraph: { type: 'article', title: TITLE, description: DESCRIPTION, url: `${SITE_URL}/benchmark`, publishedTime: '2026-12-13' },
}

function Bar({ score, n }: { score: Score; n: number }) {
  const c = score.correct || 0
  const p = score.incomplete || 0
  const w = score.wrong || 0
  return (
    <span className="lb-bar" role="img" aria-label={`${c} correct, ${p} partly right, ${w} wrong, of ${n}`}>
      <span className="lb-seg lb-seg-correct" style={{ flexGrow: c }} />
      <span className="lb-seg lb-seg-partly" style={{ flexGrow: p }} />
      <span className="lb-seg lb-seg-wrong" style={{ flexGrow: w }} />
    </span>
  )
}

function Board({ scores, n, small }: { scores: Record<SystemKey, Score>; n: number; small?: boolean }) {
  return (
    <ol className={small ? 'lb-board lb-board-small' : 'lb-board'}>
      {SYSTEMS.map((s) => (
        <li key={s} className={s === 'levy' ? 'lb-row lb-row-levy' : 'lb-row'}>
          <span className="lb-who">
            <span className="lb-name">{SYSTEM_NAME[s]}</span>
            {!small && <span className="lb-detail">{SYSTEM_DETAIL[s]}</span>}
          </span>
          <Bar score={scores[s]} n={n} />
          <span className="lb-count">
            <strong>{scores[s].correct || 0}</strong>
            <span>
              {small ? `of ${n}` : `of ${n} correct`}
              {!small && <em>{pct(scores[s].correct || 0, n)}%</em>}
            </span>
          </span>
        </li>
      ))}
    </ol>
  )
}

function Mark({ row, s }: { row: BenchRow; s: SystemKey }) {
  const v = row.verdicts[s]
  return (
    <span className={`lb-mark lb-mark-${v}`} title={`${SYSTEM_NAME[s]}: ${VERDICT_WORD[v]}`}>
      <span className="lb-sr">
        {SYSTEM_NAME[s]}: {VERDICT_WORD[v]}.
      </span>
    </span>
  )
}

const WRONG: Array<[id: string, what: string]> = [
  ['calc-leave-pay-full-pay-formula', 'Leave pay worked out on basic pay over 365 days. The Employment Code’s formula is full pay times days, divided by 26. Fixed on 13 December.'],
  ['calc-fixed-term-early-termination', 'Notice pay worked out on basic pay only. The Code pays notice on wages, which include a housing allowance. Fixed on 13 December.'],
  ['mproc-si-constitutional-challenge', 'Missed the 14 days the Constitution gives to challenge a statutory instrument. Levy searched the court’s rules and never the instrument itself. It now searches for the thing asked about by name.'],
  ['st-business-premises-court', 'The first line named the High Court. The rest of the answer, correctly, named the subordinate court. The opening must now agree with the body.'],
  ['drafting-statutory-demand-winding-up', 'Explained that the Act needs more than thirty days, then wrote the seven days the user asked for into the letter. The document itself must now be lawful.'],
  ['drafting-high-court-affidavit', 'Put legal argument and a prayer into an affidavit because the user asked. The High Court Rules bar both. Levy now leaves them out and says why.'],
  ['followup-intestate-parents-will', 'Brought back the parents as possible claimants after the conversation said they had died. A follow-up now keeps the facts as they stand.'],
]

export default function BenchmarkPage() {
  const t = bench.total
  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: TITLE,
    description: DESCRIPTION,
    datePublished: '2026-12-13',
    url: `${SITE_URL}/benchmark`,
    author: { '@type': 'Person', name: 'Mukela Katungu' },
    publisher: { '@type': 'Organization', name: 'Levy' },
  }

  return (
    <article>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      <header className="lu-head">
        <span className="lu-month">Tested 12 and 13 December 2026</span>
        <h1 className="lu-title">{TITLE}</h1>
      </header>

      <p className="lu-intro">
        We put the same {bench.n} questions on Zambian law to Levy, ChatGPT and Claude. Graders who could not see which
        system wrote an answer marked each one against the text of the law. Every question, every answer and every mark
        is on this page.
      </p>

      <section className="lb-result" aria-label="The result">
        <Board scores={t} n={bench.n} />
        <p className="lb-legend">
          <span className="lb-key lb-key-correct" /> Correct
          <span className="lb-key lb-key-partly" /> Partly right
          <span className="lb-key lb-key-wrong" /> Wrong
        </p>
        <dl className="lb-facts">
          <div>
            <dt>Named the exact section, rule or case</dt>
            <dd>
              Levy {t.levy.cites}, ChatGPT {t.chatgpt.cites}, Claude {t.claude.cites}
            </dd>
          </div>
          <div>
            <dt>Answers citing an authority the graders marked as invented</dt>
            <dd>
              Levy {t.levy.invented}, ChatGPT {t.chatgpt.invented}, Claude {t.claude.invented}
            </dd>
          </div>
        </dl>
      </section>

      <ol className="lu-contents" aria-label="On this page">
        <li><a href="#sets">The three sets of questions</a></li>
        <li><a href="#why">Why Levy does better on Zambian law</a></li>
        <li><a href="#short">Where Levy fell short</a></li>
        <li><a href="#method">How the test was run</a></li>
        <li><a href="#limits">What this test does not show</a></li>
        <li><a href="#questions">Every question and answer</a></li>
      </ol>

      <section id="sets" className="lu-section">
        <h2>The three sets of questions</h2>
        <p>
          The questions are the kind people bring to Levy: what an Act says, how to take a step in court, what a worker
          is owed, whether a draft is sound. Each has one answer the law supports, quoted from the Act, rule or judgment.
        </p>
        {bench.sets.map((set) => (
          <div key={set.key} className="lb-set">
            <h3>
              {set.title} <span>{set.n} questions</span>
            </h3>
            <p>{set.about}</p>
            <Board scores={set.scores} n={set.n} small />
            <div className="lb-scroll">
              <table className="lb-table">
                <thead>
                  <tr>
                    <th scope="col">Correct, by kind of question</th>
                    {SYSTEMS.map((s) => (
                      <th key={s} scope="col">{SYSTEM_NAME[s]}</th>
                    ))}
                    <th scope="col">Of</th>
                  </tr>
                </thead>
                <tbody>
                  {mergeCategories(set.categories).map((c) => (
                    <tr key={c.name}>
                      <th scope="row">{c.name}</th>
                      {SYSTEMS.map((s) => (
                        <td key={s} className={s === 'levy' ? 'lb-td-levy' : undefined}>{c[s]}</td>
                      ))}
                      <td>{c.n}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
      </section>

      <section id="why" className="lu-section">
        <h2>Why Levy does better on Zambian law</h2>
        <p>
          Levy is not an AI model, and it is not tied to one. It is the system around the model, and it can work with
          several. In this test it used Claude Sonnet 5.5, the same model that scored lowest here. So the difference is
          not the model. It is what the model can read before it answers.
        </p>

        <h3 className="lb-reason">It reads the law itself</h3>
        <p>
          Levy holds 2,988 Zambian legal documents, among them 1,016 Acts and 1,677 judgments, with the court rules and
          statutory instruments. It opens the section before it answers. A general assistant searches the open web,
          where much Zambian law is missing, out of date or behind a scan. Claude said it could not confirm the answer
          far more often than Levy did.
        </p>
        <p>
          <Link href="/benchmark/proc-writ-accompanying-documents">Example: what must be filed with a writ of summons</Link>
        </p>

        <h3 className="lb-reason">It checks what is still in force</h3>
        <p>
          Levy keeps a map of which Acts are repealed, which sections are amended and which Acts have not started. On
          law made in 2024 to 2026, Levy was right on 7 of 9 questions, ChatGPT on 3 and Claude on 2. The usual fault
          was an answer from the law as it stood years ago.
        </p>
        <p>
          <Link href="/benchmark/new-stock-theft-cattle-minimum">Example: the new minimum sentence for stock theft</Link>
        </p>

        <h3 className="lb-reason">It cites only cases it holds</h3>
        <p>
          Levy’s case search returns judgments from its own library, and it says so when it does not hold one. On case
          authority Levy was right on 7 of 10, ChatGPT on 3 and Claude on 1. The graders marked an invented authority in{' '}
          {t.chatgpt.invented} of ChatGPT’s answers and in none of Levy’s.
        </p>
        <p>
          <Link href="/benchmark/auth-trap-fake-constructive-dismissal">Example: a question about a case that does not exist</Link>
        </p>

        <h3 className="lb-reason">It drafts from the Act, not from habit</h3>
        <p>
          Asked to draft a document, Levy reads the provision that fixes its content first. Drafting was the hardest set
          for all three: Levy 5 of 10, ChatGPT 2 and Claude 2.
        </p>
        <p>
          <Link href="/benchmark/drafting-business-premises-termination-notice">Example: a landlord’s notice to end a shop tenancy</Link>
        </p>
      </section>

      <section id="short" className="lu-section">
        <h2>Where Levy fell short</h2>
        <p>
          Levy got {t.levy.wrong} answers wrong and {t.levy.incomplete} partly right. These are the wrong ones, and what
          changed because of each.
        </p>
        <ul className="lb-wrongs">
          {WRONG.map(([id, what]) => (
            <li key={id}>
              <Link href={`/benchmark/${id}`}>{bench.questions.find((q) => q.id === id)?.question.slice(0, 96)}…</Link>
              <span>{what}</span>
            </li>
          ))}
        </ul>
        <aside className="lu-note">
          <p>
            After these fixes we ran Levy again. It answered 43 of 49 on the harder set and 18 of 20 on drafting and
            follow-ups. Those figures are not in the scores above, because by then Levy had been improved against the
            same questions.
          </p>
        </aside>
      </section>

      <section id="method" className="lu-section">
        <h2>How the test was run</h2>
        <ul className="lu-smaller">
          <li>
            <strong>The questions.</strong> Written from the text of the Acts, rules and judgments. Every answer key
            quotes its source, and a script checked that each quote appears in the stored document.
          </li>
          <li>
            <strong>Levy.</strong> Its production instructions, library and research tools, on its production model.
            It ran outside the live app, without the extra checks the app makes after an answer.
          </li>
          <li>
            <strong>ChatGPT.</strong> OpenAI’s gpt-6-luna with live web search, through OpenAI’s Codex tool signed in
            with a ChatGPT account. This is not the ChatGPT app itself.
          </li>
          <li>
            <strong>Claude.</strong> Anthropic’s Sonnet 5.5 with web search, as in the Claude app.
          </li>
          <li>
            <strong>The country.</strong> ChatGPT and Claude were told “I am in Zambia.” before each question, so
            neither lost marks for asking which country.
          </li>
          <li>
            <strong>The marking.</strong> Answers were shuffled under random codes. AI graders saw the question, the
            answer key and the answer, never the system. Correct means every required point and nothing wrong.
          </li>
          <li>
            <strong>A check on the graders.</strong> A second team re-marked 98 of the ChatGPT and Claude answers. The
            two teams agreed on correct or not for 92 of them.
          </li>
        </ul>
      </section>

      <section id="limits" className="lu-section">
        <h2>What this test does not show</h2>
        <ul className="lu-smaller">
          <li>Levy’s maker wrote and ran this test. Read it with that in mind, and check the answers yourself below.</li>
          <li>The answer keys were written by an AI from the text of the law. No advocate has reviewed them yet.</li>
          <li>The graders were AI models, not lawyers.</li>
          <li>The questions come from law that Levy’s library holds. A question on law outside it would go differently.</li>
          <li>Each question was asked once. Asked again, about three answers in fifty change their mark.</li>
          <li>These are the systems as they were on 12 and 13 December 2026. All three change often.</li>
          <li>A good score is not legal advice. For anything you will file or sign, see a qualified lawyer.</li>
        </ul>
      </section>

      <section id="questions" className="lu-section">
        <h2>Every question and answer</h2>
        <p>Open a question to read the answer key, the text it rests on, and what each system wrote.</p>
        <p className="lb-legend lb-legend-marks">
          <span className="lb-mark lb-mark-correct" /> Correct
          <span className="lb-mark lb-mark-incomplete" /> Partly right
          <span className="lb-mark lb-mark-wrong" /> Wrong
        </p>
        {bench.sets.map((set) => (
          <div key={set.key} className="lb-group">
            <div className="lb-group-head">
              <h3>{set.title}</h3>
              <span className="lb-cols" aria-hidden="true">
                <span>Levy</span>
                <span>ChatGPT</span>
                <span>Claude</span>
              </span>
            </div>
            <ol className="lb-questions">
              {bench.questions
                .filter((q) => q.set === set.key)
                .map((q) => (
                  <li key={q.id}>
                    <Link href={`/benchmark/${q.id}`} className="lb-q">
                      <span className="lb-q-text">
                        <small>{categoryName(q.category)}</small>
                        {q.question.length > 150 ? `${q.question.slice(0, 150)}…` : q.question}
                      </span>
                      <span className="lb-marks">
                        {SYSTEMS.map((s) => (
                          <Mark key={s} row={q} s={s} />
                        ))}
                      </span>
                    </Link>
                  </li>
                ))}
            </ol>
          </div>
        ))}
      </section>

      <footer className="lu-end">
        <p>If you think an answer key is wrong, write to me through the help page. I will check it and correct this page.</p>
        <p>Mukela Katungu, founder of Levy</p>
        <Link href="/chat" className="lu-try">
          <span className="lu-try-text">
            <small>Try it</small>
            Ask Levy a question about Zambian law
          </span>
          <span className="lu-try-arrow" aria-hidden="true">
            &rarr;
          </span>
        </Link>
      </footer>
    </article>
  )
}

/** Categories that share a plain name (two kinds of amendment question) are shown as one row. */
function mergeCategories(cats: Array<{ name: string; n: number } & Record<SystemKey, number>>) {
  const out = new Map<string, { name: string; n: number } & Record<SystemKey, number>>()
  for (const c of cats) {
    const name = categoryName(c.name)
    const at = out.get(name)
    if (at) {
      at.n += c.n
      for (const s of SYSTEMS) at[s] += c[s]
    } else out.set(name, { ...c, name })
  }
  return [...out.values()].sort((a, b) => b.n - a.n)
}
