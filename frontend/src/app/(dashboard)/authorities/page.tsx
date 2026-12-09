'use client'

import { useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { ArrowUpRight, FileText, Lock, Printer, RotateCcw, Upload, X } from 'lucide-react'
import { useAuth } from '@/components/auth/auth-provider'
import { usePdfViewer } from '@/components/chat/pdf-viewer-context'
import { CanopyPageLoader } from '@/components/canopy/loader'
import { AuthorityCheckError, checkAuthoritiesFile, checkAuthoritiesText, type AuthorityCheck } from '@/lib/api'
import { authoritySheet, sheetHtml, BOUNDARY, type SheetRow, type SheetTone } from '@/lib/authority-sheet'
import { IS_APP } from '@/lib/routes'

const ACCEPT = '.docx,.pdf,.txt,.md'
const MAX_FILE = 8 * 1024 * 1024
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

function today(): string {
  const d = new Date()
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`
}

function fileSize(bytes: number): string {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** Print from a hidden frame, so the sheet is set as its own page and the
 *  app's chrome and scroll containers never reach the printer. */
function printSheet(html: string) {
  const frame = document.createElement('iframe')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0'
  frame.onload = () => {
    frame.contentWindow?.focus()
    frame.contentWindow?.print()
    window.setTimeout(() => frame.remove(), 60_000)
  }
  frame.srcdoc = html
  document.body.appendChild(frame)
}

const GROUPS: Array<{ tone: SheetTone; title: string }> = [
  { tone: 'review', title: 'To look at' },
  { tone: 'confirmed', title: 'Confirmed' },
  { tone: 'noted', title: 'Noted in your document' },
]

export default function AuthoritiesPage() {
  const { user, loading: authLoading } = useAuth()
  const pdf = usePdfViewer()
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<(AuthorityCheck & { source: string }) | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const top = useRef<HTMLDivElement>(null)

  const sheet = useMemo(() => authoritySheet(result?.citations), [result])
  const ready = Boolean(file) || text.trim().length >= 20

  function choose(f: File | null | undefined) {
    if (!f) return
    setError(null)
    if (!/\.(docx|pdf|txt|md)$/i.test(f.name)) {
      setError(/\.doc$/i.test(f.name)
        ? 'Levy cannot read the old .doc format. Save the file as .docx and try again.'
        : 'Levy can check a Word file (.docx), a PDF or pasted text.')
      return
    }
    if (f.size > MAX_FILE) {
      setError('That file is over 8 MB. Paste the part with the authorities in it.')
      return
    }
    setFile(f)
  }

  async function run(e?: React.FormEvent) {
    e?.preventDefault()
    if (!ready || busy) return
    setBusy(true)
    setError(null)
    try {
      const res = file ? await checkAuthoritiesFile(file) : await checkAuthoritiesText(text)
      setResult({ ...res, source: file ? file.name : 'Pasted text' })
      top.current?.scrollIntoView({ block: 'start' })
    } catch (err) {
      setError(err instanceof AuthorityCheckError ? err.message : 'The check could not finish. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  function reset() {
    setResult(null)
    setFile(null)
    setText('')
    setError(null)
  }

  return (
    <div className="cp-ac min-h-screen" ref={top}>
      <div className="cp-ac-col">
        <header className="cp-matters-head">
          <h1>Check authorities</h1>
          <p>Levy checks every Act and case in your draft against its library: that it exists, is still law and is cited correctly.</p>
        </header>

        {authLoading ? (
          <CanopyPageLoader label="Loading" />
        ) : !user ? (
          <div className="cp-matters-empty">
            <SheetArt />
            <h2>Check a draft before it is filed</h2>
            <p>Sign in to paste a draft or upload a Word file or PDF. Levy lists each authority and flags the ones to look at.</p>
            <Link href="/auth/login" className="cp-signin">Sign in</Link>
          </div>
        ) : busy ? (
          <CanopyPageLoader label="Checking your authorities" />
        ) : result ? (
          <section aria-label="Result">
            <div className="cp-ac-summary">
              <p className="cp-ac-source"><FileText aria-hidden="true" /> <span>{result.source}</span></p>
              {sheet.rows.length > 0 && (
                <dl className="cp-ac-tally">
                  <div className={sheet.review ? 'is-review' : undefined}><dt>To look at</dt><dd>{sheet.review}</dd></div>
                  <div><dt>Confirmed</dt><dd>{sheet.confirmed}</dd></div>
                  {sheet.noted > 0 && <div><dt>Noted</dt><dd>{sheet.noted}</dd></div>}
                </dl>
              )}
              <div className="cp-ac-actions">
                {!IS_APP && sheet.rows.length > 0 && (
                  <button
                    type="button"
                    className="cp-btn"
                    onClick={() => printSheet(sheetHtml(sheet, { source: result.source, date: today(), found: result.found, checked: result.checked }))}
                  >
                    <Printer aria-hidden="true" /> Print sheet
                  </button>
                )}
                <button type="button" className="cp-btn" onClick={reset}><RotateCcw aria-hidden="true" /> Check another</button>
              </div>
            </div>

            {sheet.rows.length === 0 ? (
              <p className="cp-ac-none" role="status">Levy found no Acts or cases cited in that text.</p>
            ) : (
              <>
                {(result.checked < result.found || result.truncated) && (
                  <p className="cp-ac-partial" role="status">
                    {result.checked < result.found
                      ? `This document cites ${result.found} authorities. Levy checked the first ${result.checked}.`
                      : 'This document is long. Levy checked the first part of it.'}
                  </p>
                )}
                {GROUPS.map(({ tone, title }) => {
                  const rows = sheet.rows.filter((r) => r.tone === tone)
                  if (!rows.length) return null
                  return (
                    <div key={tone} className="cp-ac-group">
                      <h2>{title} <span>{rows.length}</span></h2>
                      <ul>
                        {rows.map((r, i) => (
                          <Row key={r.id} row={r} index={i} onOpen={() => r.open && pdf.open({ documentId: r.open.documentId, actName: r.open.title, pageStart: 1 })} />
                        ))}
                      </ul>
                    </div>
                  )
                })}
                <p className="cp-verify-boundary">{BOUNDARY}</p>
              </>
            )}
          </section>
        ) : (
          <form onSubmit={run} noValidate>
            <div
              className={'cp-ac-panel' + (dragging ? ' is-dragging' : '')}
              onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => { e.preventDefault(); setDragging(false); choose(e.dataTransfer.files?.[0]) }}
            >
              {file ? (
                <div className="cp-ac-file">
                  <FileText aria-hidden="true" />
                  <span className="cp-ac-file-name">{file.name}</span>
                  <span className="cp-ac-file-size">{fileSize(file.size)}</span>
                  <button type="button" aria-label={`Remove ${file.name}`} onClick={() => setFile(null)}><X aria-hidden="true" /></button>
                </div>
              ) : (
                <textarea
                  aria-label="Text to check"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Paste a draft, skeleton arguments or a list of authorities"
                  spellCheck={false}
                />
              )}
              <div className="cp-ac-bar">
                <input ref={picker} type="file" accept={ACCEPT} hidden onChange={(e) => { choose(e.target.files?.[0]); e.target.value = '' }} />
                <button type="button" className="cp-btn" onClick={() => picker.current?.click()}>
                  <Upload aria-hidden="true" /> {file ? 'Choose another file' : 'Upload Word or PDF'}
                </button>
                <button type="submit" className="cp-btn primary" disabled={!ready}>Check authorities</button>
              </div>
            </div>
            {error && <p className="cp-ac-error" role="alert">{error}</p>}
            <p className="cp-ac-privacy"><Lock aria-hidden="true" /> Read once for this check and not kept.</p>
          </form>
        )}
      </div>
    </div>
  )
}

function Row({ row, index, onOpen }: { row: SheetRow; index: number; onOpen: () => void }) {
  return (
    <li className="cp-ac-row" style={{ '--i': Math.min(index, 8) } as React.CSSProperties}>
      <div className="cp-ac-row-top">
        <span className={'cp-ac-chip is-' + row.tone + (row.serious ? ' is-serious' : '')}>{row.label}</span>
        <span className="cp-ac-kind">{row.kind === 'case' ? 'Case' : 'Legislation'}{row.mentions > 1 ? ` · cited ${row.mentions} times` : ''}</span>
      </div>
      <h3>{row.cited}</h3>
      <p className="cp-ac-detail">{row.detail}</p>
      {row.context && <blockquote>{row.context}</blockquote>}
      {(row.open || row.link) && (
        <div className="cp-ac-links">
          {row.open && <button type="button" onClick={onOpen}>{row.open.label}</button>}
          {row.link && <a href={row.link.href} target="_blank" rel="noopener noreferrer">{row.link.label} <ArrowUpRight aria-hidden="true" /></a>}
        </div>
      )}
    </li>
  )
}

/** A drawn sheet with ticked lines, in the page's own colours. */
function SheetArt() {
  return (
    <svg viewBox="0 0 96 72" width="96" height="72" aria-hidden="true">
      <rect x="24" y="6" width="52" height="60" rx="6" className="cp-me-mid" />
      <rect x="18" y="10" width="52" height="58" rx="6" className="cp-me-front" />
      <path d="M27 26l4 4 7-8M27 42l4 4 7-8" className="cp-me-lines" style={{ strokeWidth: 2, opacity: 0.85 }} />
      <path d="M44 27h18M44 43h18M28 57h34" className="cp-me-lines" />
    </svg>
  )
}
