'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { AlertTriangle, FileSpreadsheet, FileText, Loader2, Plus, RotateCcw, Search, X } from 'lucide-react'
import { useAuth } from '@/components/auth/auth-provider'
import { usePdfViewer } from '@/components/chat/pdf-viewer-context'
import { CanopyPageLoader } from '@/components/canopy/loader'
import {
  CompareError, exportComparison, findCompareDocuments, getComparison, listComparisons, startComparison,
  type CompareCell, type CompareDoc, type CompareRow, type CompareSummary, type CompareTable,
} from '@/lib/api'

const MAX_DOCS = 20
const MIN_DOCS = 2
const MAX_QUESTIONS = 8
const KINDS: Array<{ value: string; label: string }> = [
  { value: '', label: 'All' },
  { value: 'judgment', label: 'Judgments' },
  { value: 'act', label: 'Acts' },
]
// One tap each, for the comparison lawyers most often build: how a line of
// judgments treated the same provision.
const STARTERS = [
  'Which court decided it, and when?',
  'What was the outcome?',
  'Which sections or cases did the court rely on, and how?',
]
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function kindLabel(type?: string | null): string {
  return type === 'judgment' ? 'Judgment' : type === 'act' ? 'Act' : type === 'statutory_instrument' ? 'Statutory instrument' : 'Document'
}

function docMeta(d: { document_type?: string; type?: string; year?: number | null; pdf_page_count?: number | null; pages?: number | null }): string {
  const pages = d.pdf_page_count ?? d.pages
  return [kindLabel(d.document_type ?? d.type), d.year, pages ? `${pages} pages` : null].filter(Boolean).join(' · ')
}

function shortDate(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

function setUrl(id: string | null) {
  const url = id ? `/compare?id=${id}` : '/compare'
  window.history.replaceState(window.history.state, '', url)
}

function save(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export default function ComparePage() {
  const { user, loading: authLoading } = useAuth()
  const [table, setTable] = useState<CompareTable | null>(null)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // A table's address is /compare?id=..., so a reload or a shared tab returns to it.
  useEffect(() => {
    if (!user) return
    const id = new URLSearchParams(window.location.search).get('id')
    if (!id) return
    setOpening(true)
    getComparison(id)
      .then(setTable)
      .catch(() => { setUrl(null); setError('That comparison could not be opened.') })
      .finally(() => setOpening(false))
  }, [user])

  const open = useCallback((t: CompareTable) => {
    setTable(t)
    setUrl(t.id)
    window.scrollTo({ top: 0 })
  }, [])

  return (
    <div className="cp-ac cp-cmp min-h-screen">
      <div className={'cp-ac-col' + (table ? ' is-wide' : '')}>
        <header className="cp-matters-head">
          <h1>Compare documents</h1>
          {!table && <p>Ask the same questions of up to 20 judgments or Acts in Levy&apos;s library. Every answer shows the words it rests on and their page.</p>}
        </header>

        {authLoading || opening ? (
          <CanopyPageLoader label="Loading" />
        ) : !user ? (
          <div className="cp-matters-empty">
            <h2>See how a line of cases treated one point</h2>
            <p>Sign in to pick judgments or Acts and ask each the same questions.</p>
            <Link href="/auth/login" className="cp-signin">Sign in</Link>
          </div>
        ) : table ? (
          <Result table={table} onUpdate={setTable} onNew={() => { setTable(null); setUrl(null) }} />
        ) : (
          <Setup onStarted={open} onOpen={(id) => { setOpening(true); getComparison(id).then(open).catch(() => setError('That comparison could not be opened.')).finally(() => setOpening(false)) }} initialError={error} />
        )}
      </div>
    </div>
  )
}

// ─── choosing documents and questions ───────────────────────────────────────

function Setup({ onStarted, onOpen, initialError }: { onStarted: (t: CompareTable) => void; onOpen: (id: string) => void; initialError: string | null }) {
  const [q, setQ] = useState('')
  const [kind, setKind] = useState('judgment')
  const [found, setFound] = useState<CompareDoc[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [picked, setPicked] = useState<CompareDoc[]>([])
  const [questions, setQuestions] = useState<string[]>([''])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(initialError)
  const [past, setPast] = useState<CompareSummary[]>([])
  const seq = useRef(0)

  useEffect(() => { listComparisons().then(setPast).catch(() => setPast([])) }, [])

  useEffect(() => {
    const term = q.trim()
    if (term.length < 2) { setFound(null); return }
    const n = ++seq.current
    setSearching(true)
    const t = window.setTimeout(() => {
      findCompareDocuments(term, kind || undefined)
        .then((docs) => { if (n === seq.current) setFound(docs) })
        .catch((e) => { if (n === seq.current) { setFound([]); setError(e instanceof CompareError ? e.message : 'The library search failed. Try again.') } })
        .finally(() => { if (n === seq.current) setSearching(false) })
    }, 320)
    return () => window.clearTimeout(t)
  }, [q, kind])

  const pickedIds = new Set(picked.map((d) => d.id))
  const asked = questions.map((x) => x.trim()).filter(Boolean)
  const ready = picked.length >= MIN_DOCS && asked.length > 0

  function toggle(d: CompareDoc) {
    setError(null)
    setPicked((cur) => cur.some((p) => p.id === d.id) ? cur.filter((p) => p.id !== d.id)
      : cur.length < MAX_DOCS ? [...cur, d] : cur)
  }

  function setQuestion(i: number, v: string) {
    setQuestions((cur) => cur.map((x, k) => (k === i ? v : x)))
  }

  function addStarter(s: string) {
    setQuestions((cur) => {
      if (cur.includes(s)) return cur
      const empty = cur.findIndex((x) => !x.trim())
      if (empty >= 0) return cur.map((x, k) => (k === empty ? s : x))
      return cur.length < MAX_QUESTIONS ? [...cur, s] : cur
    })
  }

  async function run(e: React.FormEvent) {
    e.preventDefault()
    if (!ready || busy) return
    setBusy(true)
    setError(null)
    try {
      const title = `${asked[0].replace(/\?$/, '')}: ${picked.length} documents`
      onStarted(await startComparison(picked.map((d) => d.id), asked, title))
    } catch (err) {
      setError(err instanceof CompareError ? err.message : 'The comparison could not start. Check your connection and try again.')
      setBusy(false)
    }
  }

  return (
    <form onSubmit={run} noValidate>
      <section className="cp-cmp-block" aria-labelledby="cmp-docs">
        <div className="cp-cmp-block-head">
          <h2 id="cmp-docs">Documents</h2>
          <span className="cp-cmp-count">{picked.length} of {MAX_DOCS}</span>
        </div>
        <div className="cp-cmp-find">
          <label className="cp-cmp-search">
            <Search aria-hidden="true" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="A party, a case number, or words such as section 52 Employment Code"
              aria-label="Search the library"
              enterKeyHint="search"
            />
            {searching && <Loader2 className="animate-spin" aria-hidden="true" />}
          </label>
          <div className="cp-cmp-kinds" role="radiogroup" aria-label="Kind of document">
            {KINDS.map((k) => (
              <button key={k.value} type="button" role="radio" aria-checked={kind === k.value} onClick={() => setKind(k.value)}>{k.label}</button>
            ))}
          </div>
        </div>
        {found && (
          <ul className="cp-cmp-results" aria-label="Library matches">
            {found.length === 0 && !searching && <li className="cp-cmp-none">No documents in the library match that.</li>}
            {found.map((d) => {
              const on = pickedIds.has(d.id)
              return (
                <li key={d.id}>
                  <button type="button" aria-pressed={on} disabled={!on && picked.length >= MAX_DOCS} onClick={() => toggle(d)}>
                    <span className="cp-cmp-doc">
                      <strong>{d.title}</strong>
                      <small>{docMeta(d)}{d.match === 'text' ? ' · words in the text' : ''}</small>
                    </span>
                    <span className="cp-cmp-tick" aria-hidden="true">{on ? 'Added' : <Plus />}</span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        {picked.length > 0 && (
          <ol className="cp-cmp-picked" aria-label="Chosen documents">
            {picked.map((d) => (
              <li key={d.id}>
                <span className="cp-cmp-doc"><strong>{d.title}</strong><small>{docMeta(d)}</small></span>
                <button type="button" aria-label={`Remove ${d.title}`} onClick={() => toggle(d)}><X aria-hidden="true" /></button>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="cp-cmp-block" aria-labelledby="cmp-qs">
        <div className="cp-cmp-block-head">
          <h2 id="cmp-qs">Questions</h2>
          <span className="cp-cmp-count">{asked.length} of {MAX_QUESTIONS}</span>
        </div>
        <ol className="cp-cmp-questions">
          {questions.map((x, i) => (
            <li key={i}>
              <input
                value={x}
                maxLength={300}
                onChange={(e) => setQuestion(i, e.target.value)}
                placeholder={i === 0 ? 'How did the court apply section 52 of the Employment Code Act?' : 'Another question'}
                aria-label={`Question ${i + 1}`}
              />
              {questions.length > 1 && (
                <button type="button" aria-label={`Remove question ${i + 1}`} onClick={() => setQuestions(questions.filter((_, k) => k !== i))}><X aria-hidden="true" /></button>
              )}
            </li>
          ))}
        </ol>
        <div className="cp-cmp-starters">
          {questions.length < MAX_QUESTIONS && (
            <button type="button" className="cp-btn" onClick={() => setQuestions([...questions, ''])}><Plus aria-hidden="true" /> Question</button>
          )}
          {STARTERS.filter((s) => !questions.includes(s)).map((s) => (
            <button key={s} type="button" className="cp-cmp-chip" onClick={() => addStarter(s)}>{s}</button>
          ))}
        </div>
      </section>

      {error && <p className="cp-ac-error" role="alert">{error}</p>}
      <div className="cp-cmp-run">
        <button type="submit" className="cp-btn primary" disabled={!ready || busy}>
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
          {picked.length >= MIN_DOCS ? `Compare ${picked.length} documents` : `Pick at least ${MIN_DOCS} documents`}
        </button>
        <span>About a minute for 20 documents.</span>
      </div>

      {past.length > 0 && (
        <section className="cp-cmp-block cp-cmp-past" aria-labelledby="cmp-past">
          <div className="cp-cmp-block-head"><h2 id="cmp-past">Earlier comparisons</h2></div>
          <ul>
            {past.map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => onOpen(p.id)}>
                  <strong>{p.title}</strong>
                  <small>{shortDate(p.created_at)} · {p.documents} documents · {p.questions} {p.questions === 1 ? 'question' : 'questions'}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </form>
  )
}

// ─── the table ──────────────────────────────────────────────────────────────

function Result({ table, onUpdate, onNew }: { table: CompareTable; onUpdate: (t: CompareTable) => void; onNew: () => void }) {
  const pdf = usePdfViewer()
  const [exporting, setExporting] = useState<null | 'xlsx' | 'docx'>(null)
  const [error, setError] = useState<string | null>(null)
  const running = table.status === 'running'

  // Poll while the documents are read. Polling, not a stream: a dropped
  // connection in the middle of a long run loses nothing.
  useEffect(() => {
    if (!running) return
    let stop = false
    let wait = 2500
    const tick = async () => {
      if (stop) return
      try {
        const t = await getComparison(table.id)
        if (stop) return
        onUpdate(t)
        wait = 2500
        if (t.status !== 'running') return
      } catch {
        wait = Math.min(wait * 2, 15_000)
      }
      timer = window.setTimeout(tick, wait)
    }
    let timer = window.setTimeout(tick, wait)
    return () => { stop = true; window.clearTimeout(timer) }
  }, [running, table.id, onUpdate])

  const done = table.docs.filter((d) => d.status !== 'waiting' && d.status !== 'reading').length
  const unchecked = table.docs.reduce((n, d) => n + d.cells.filter((c) => c.found && !c.verified).length, 0)

  async function download(format: 'xlsx' | 'docx') {
    setExporting(format)
    setError(null)
    try {
      const { blob, filename } = await exportComparison(table.id, table.title, format)
      save(blob, filename)
    } catch {
      setError('The file could not be made. Try again.')
    } finally {
      setExporting(null)
    }
  }

  const openPage = (d: CompareRow, c: CompareCell) =>
    pdf.open({ documentId: d.id, actName: d.title, pageStart: c.page ?? 1 })

  return (
    <section aria-label="Comparison" aria-busy={running}>
      <div className="cp-cmp-summary">
        <div className="cp-cmp-title">
          <h2>{table.title}</h2>
          <p role="status">
            {running ? <><Loader2 className="animate-spin" aria-hidden="true" /> Read {done} of {table.docs.length} documents</>
              : table.status === 'stopped' ? `Stopped after ${done} of ${table.docs.length} documents. Start it again to read the rest.`
                : `${table.docs.length} documents · ${table.questions.length} ${table.questions.length === 1 ? 'question' : 'questions'}`}
          </p>
        </div>
        <div className="cp-ac-actions">
          <button type="button" className="cp-btn" disabled={running || !!exporting} onClick={() => download('xlsx')}>
            {exporting === 'xlsx' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FileSpreadsheet aria-hidden="true" />} Excel
          </button>
          <button type="button" className="cp-btn" disabled={running || !!exporting} onClick={() => download('docx')}>
            {exporting === 'docx' ? <Loader2 className="animate-spin" aria-hidden="true" /> : <FileText aria-hidden="true" />} Word
          </button>
          <button type="button" className="cp-btn" onClick={onNew}><RotateCcw aria-hidden="true" /> New</button>
        </div>
      </div>
      {error && <p className="cp-ac-error" role="alert">{error}</p>}
      {unchecked > 0 && (
        <p className="cp-cmp-warn" role="note"><AlertTriangle aria-hidden="true" /> {unchecked} {unchecked === 1 ? 'answer has a quote' : 'answers have quotes'} Levy could not find in the document. Check {unchecked === 1 ? 'it' : 'them'} before relying on {unchecked === 1 ? 'it' : 'them'}.</p>
      )}

      {/* Computer: one row a document, one column a question. */}
      <div className="cp-cmp-grid" role="region" aria-label="Comparison table" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col">Document</th>
              {table.questions.map((q, i) => <th key={i} scope="col">{q}</th>)}
            </tr>
          </thead>
          <tbody>
            {table.docs.map((d) => (
              <tr key={d.id}>
                <th scope="row"><DocHead d={d} /></th>
                {table.questions.map((_, i) => (
                  <td key={i}><Cell d={d} c={d.cells[i]} onPage={openPage} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Phone: a card a document. */}
      <ul className="cp-cmp-cards">
        {table.docs.map((d) => (
          <li key={d.id}>
            <DocHead d={d} />
            {d.cells.length > 0 && (
              <dl>
                {table.questions.map((q, i) => (
                  <div key={i}>
                    <dt>{q}</dt>
                    <dd><Cell d={d} c={d.cells[i]} onPage={openPage} /></dd>
                  </div>
                ))}
              </dl>
            )}
          </li>
        ))}
      </ul>
      <p className="cp-verify-boundary">Levy reads each document once with all your questions. A long document is read in the parts most related to them, with its first and last pages. Answers are a starting point: read the passage before you rely on it.</p>
    </section>
  )
}

function DocHead({ d }: { d: CompareRow }) {
  const state = d.status === 'waiting' || d.status === 'reading' ? 'Reading…'
    : d.status === 'no_text' ? 'Levy holds no text for this document.'
      : d.status === 'error' ? 'This document could not be read.'
        : d.coverage === 'parts' ? `Read the parts on your questions${d.pages_read ? ` (${d.pages_read} pages)` : ''}`
          : ''
  return (
    <div className="cp-cmp-dochead">
      <strong>{d.title}</strong>
      <small>{docMeta(d)}</small>
      {state && <small className={d.status === 'error' || d.status === 'no_text' ? 'is-warn' : undefined}>{state}</small>}
    </div>
  )
}

function Cell({ d, c, onPage }: { d: CompareRow; c?: CompareCell; onPage: (d: CompareRow, c: CompareCell) => void }) {
  const [quote, setQuote] = useState(false)
  if (!c) return d.status === 'waiting' || d.status === 'reading' ? <span className="cp-cmp-pending" aria-label="Reading" /> : null
  if (!c.found) return <p className="cp-cmp-missing">{c.answer}</p>
  return (
    <div className="cp-cmp-cell">
      <p>{c.answer}</p>
      <div className="cp-cmp-cell-links">
        {c.verified && c.page ? (
          <button type="button" onClick={() => onPage(d, c)}>{c.pages || `p. ${c.page}`}</button>
        ) : null}
        {c.quote && (
          <button type="button" aria-expanded={quote} onClick={() => setQuote(!quote)}>{quote ? 'Hide quote' : 'Quote'}</button>
        )}
        {!c.verified && <span className="cp-cmp-check">Check this</span>}
      </div>
      {quote && <blockquote>{c.quote}</blockquote>}
    </div>
  )
}
