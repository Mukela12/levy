import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import answers from '@/data/benchmark/answers.json'
import { SYSTEMS, SYSTEM_DETAIL, SYSTEM_NAME, VERDICT_WORD, bench, categoryName, type SystemKey, type Verdict } from '@/lib/benchmark'

const SITE_URL = 'https://www.levylegal.ai'

type Answer = { verdict: Verdict; note: string; cites: boolean; invented: boolean; text: string; tools: string[] }
type Full = {
  id: string
  set: string
  category: string
  question: string
  turns: string[]
  key: string
  must_have: string[]
  support: Array<{ title: string; section: string; quote: string }>
  answers: Record<SystemKey, Answer>
}
const ALL = answers as unknown as Record<string, Full>

const TOOL: Record<string, string> = {
  search_corpus: 'searched its library of Acts and rules',
  search_case_law: 'searched its judgments',
  read_pdf_pages: 'read pages of a document',
  check_provision_status: 'checked whether a section is still in force',
  case_history: 'checked how later courts treated a case',
  read_court_rule: 'read an Order of the court rules',
  gov_search: 'searched government websites',
  web_fetch: 'read a web page',
  search_case_index: 'looked a case up in the ZambiaLII index',
  news_search: 'searched the news',
  calculate_payroll: 'used its payroll calculator',
  calculate_entitlements: 'used its final pay calculator',
  calculate_deadline: 'used its deadline calculator',
  draft_legal_document: 'drafted the document',
  draft_affidavit: 'drafted the affidavit',
}

export const dynamicParams = false

export function generateStaticParams() {
  return bench.questions.map((q) => ({ id: q.id }))
}

const short = (text: string, n: number) => (text.length > n ? `${text.slice(0, n).replace(/\s+\S*$/, '')}…` : text)

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params
  const q = ALL[id]
  if (!q) return { title: 'Question not found' }
  const url = `${SITE_URL}/benchmark/${q.id}`
  const asked = q.turns.length ? q.turns.join(' Then: ') : q.question
  const description = `How Levy, ChatGPT and Claude answered: ${short(asked, 150)}`
  return {
    title: `Test question: ${short(asked, 70)}`,
    description,
    alternates: { canonical: url },
    openGraph: { type: 'article', title: short(asked, 90), description, url },
  }
}

/** "searched its library 3 times, read pages of a document" from the list of tools Levy called. */
function toolLine(tools: string[]) {
  const counts = new Map<string, number>()
  for (const t of tools) counts.set(t, (counts.get(t) || 0) + 1)
  const parts = [...counts].map(([t, n]) => `${TOOL[t] || t.replaceAll('_', ' ')}${n > 1 ? ` ${n} times` : ''}`)
  return parts.join(', ')
}

export default async function QuestionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const q = ALL[id]
  if (!q) notFound()

  const at = bench.questions.findIndex((x) => x.id === id)
  const prev = at > 0 ? bench.questions[at - 1] : null
  const next = at < bench.questions.length - 1 ? bench.questions[at + 1] : null
  const set = bench.sets.find((s) => s.key === q.set)

  return (
    <article>
      <div className="lu-back">
        <Link href="/benchmark#questions" className="lu-back-link">
          All questions
        </Link>
      </div>

      <header className="lb-qhead">
        <span className="lu-month">
          {set?.title} · {categoryName(q.category)}
        </span>
        <h1 className="lb-sr">Test question</h1>
        {q.turns.length ? (
          <ol className="lb-turns">
            {q.turns.map((t, i) => (
              <li key={i}>
                <small>{i === q.turns.length - 1 ? 'Then, the question that was marked' : i === 0 ? 'First' : 'Then'}</small>
                {t}
              </li>
            ))}
          </ol>
        ) : (
          <p className={q.question.length > 280 ? 'lb-question lb-question-long' : 'lb-question'}>{q.question}</p>
        )}
      </header>

      <ul className="lb-verdicts" aria-label="How each system did">
        {SYSTEMS.map((s) => (
          <li key={s}>
            <a href={`#${s}`}>
              <span className={`lb-mark lb-mark-${q.answers[s].verdict}`} />
              <strong>{SYSTEM_NAME[s]}</strong>
              <span>{VERDICT_WORD[q.answers[s].verdict]}</span>
            </a>
          </li>
        ))}
      </ul>

      <section className="lu-section lb-key-section">
        <h2>The answer the test accepts</h2>
        <p>{q.key}</p>
        {q.must_have.length > 0 && (
          <>
            <p className="lu-label lb-gap">A correct answer must say</p>
            <ul className="lu-smaller">
              {q.must_have.map((m, i) => (
                <li key={i}>{m}</li>
              ))}
            </ul>
          </>
        )}
        {q.support.length > 0 && (
          <>
            <p className="lu-label lb-gap">The text it rests on</p>
            <ul className="lb-quotes">
              {q.support.map((s, i) => (
                <li key={i}>
                  <q>{s.quote}</q>
                  <cite>
                    {s.title}
                    {s.section ? `, ${s.section}` : ''}
                  </cite>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {SYSTEMS.map((s) => {
        const a = q.answers[s]
        return (
          <section key={s} id={s} className="lu-section lb-answer">
            <h2>
              {SYSTEM_NAME[s]} <span className={`lb-chip lb-chip-${a.verdict}`}>{VERDICT_WORD[a.verdict]}</span>
            </h2>
            <p className="lb-sub">{SYSTEM_DETAIL[s]}</p>
            <p className="lb-grader">
              <span className="lu-label">The grader’s note</span>
              {a.note}
              {a.invented ? ' The grader marked an authority in this answer as invented.' : ''}
            </p>
            {s === 'levy' && a.tools.length > 0 && <p className="lb-tools">Before answering, Levy {toolLine(a.tools)}.</p>}
            <details className="lb-full" open={s === 'levy'}>
              <summary>
                {SYSTEM_NAME[s]}’s answer in full <span>{Math.round(a.text.split(/\s+/).length / 10) * 10} words</span>
              </summary>
              <div className="lb-prose">
                <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: ({ children }) => <span className="lb-link">{children}</span> }}>
                  {a.text}
                </ReactMarkdown>
              </div>
            </details>
          </section>
        )
      })}

      <footer className="lu-end">
        <p>
          The mark is an AI grader’s, made without knowing which system wrote the answer. If you think the answer key or
          a mark is wrong, tell me through the help page.
        </p>
        <nav className="lu-pager" aria-label="Other questions">
          {prev && (
            <Link href={`/benchmark/${prev.id}`}>
              <small>Previous question</small>
              <span>{short(prev.question, 60)}</span>
            </Link>
          )}
          {next && (
            <Link href={`/benchmark/${next.id}`}>
              <small>Next question</small>
              <span>{short(next.question, 60)}</span>
            </Link>
          )}
        </nav>
      </footer>
    </article>
  )
}
