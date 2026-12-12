'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Scale, RotateCcw } from 'lucide-react'
import { usePdfViewer } from '@/components/chat/pdf-viewer-context'
import { AuthorityRow } from '@/components/authorities/authority-row'
import { AuthorityCheckError, checkMatterAuthorities, type AuthorityCheck } from '@/lib/api'
import { authoritySheet, BOUNDARY } from '@/lib/authority-sheet'
import { chatPath } from '@/lib/routes'

type Result = AuthorityCheck & { chats: number; drafts: number }

/**
 * The Acts and cases this Matter's answers and drafts rely on, checked each
 * time the Matter opens, so a repeal or a reversal reaches the lawyer
 * without their asking.
 */
export function MatterAuthorities({ matterId, hasWork }: { matterId: string; hasWork: boolean }) {
  const pdf = usePdfViewer()
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const run = useCallback(async () => {
    setBusy(true)
    setError(null)
    try {
      setResult(await checkMatterAuthorities(matterId))
    } catch (err) {
      setError(err instanceof AuthorityCheckError && err.status === 429 ? err.message : 'The authorities could not be checked just now.')
    } finally {
      setBusy(false)
    }
  }, [matterId])

  useEffect(() => { if (hasWork) run() }, [hasWork, run])

  const sheet = useMemo(() => authoritySheet(result?.citations), [result])
  const sources = useMemo(() => {
    const m = new Map<string, NonNullable<AuthorityCheck['citations'][number]['source']>>()
    for (const c of result?.citations ?? []) if (c.source && !m.has(c.text)) m.set(c.text, c.source)
    return m
  }, [result])

  if (!hasWork) return null
  return (
    <section className="cp-matter-auth" aria-labelledby="matter-auth-h" aria-busy={busy}>
      <div className="cp-matter-auth-head">
        <h2 id="matter-auth-h"><Scale aria-hidden="true" /> Authorities relied on</h2>
        {result && !busy && (
          <button type="button" onClick={run} className="cp-matter-auth-again"><RotateCcw aria-hidden="true" /> Check again</button>
        )}
      </div>
      {busy && !result && <p role="status" className="cp-matter-auth-note">Checking the authorities in this matter…</p>}
      {error && <p role="alert" className="cp-matter-auth-note">{error} <button type="button" onClick={run}>Try again</button></p>}
      {result && (
        sheet.rows.length === 0 ? (
          <p className="cp-matter-auth-note">No Acts or cases are cited in this matter&apos;s answers or drafts yet.</p>
        ) : (
          <>
            <p className="cp-matter-auth-note" role="status">
              {sheet.review > 0
                ? `${sheet.review} of ${sheet.rows.length} to look at.`
                : `All ${sheet.rows.length} confirmed or noted.`}
              {' '}Checked now against the current law.
            </p>
            {result.checked < result.found && (
              <p className="cp-matter-auth-note">This matter cites {result.found} authorities. Levy checked the first {result.checked}.</p>
            )}
            <ul className="cp-matter-auth-list">
              {sheet.rows.map((r, i) => {
                const s = sources.get(r.cited)
                return (
                  <AuthorityRow
                    key={r.id}
                    row={r}
                    index={i}
                    onOpen={() => r.open && pdf.open({ documentId: r.open.documentId, actName: r.open.title, pageStart: 1 })}
                    source={s ? (s.kind === 'chat'
                      ? { label: `Cited in “${s.title}”`, href: chatPath(s.id) }
                      : { label: `Cited in the draft “${s.title}”` }) : null}
                  />
                )
              })}
            </ul>
            <p className="cp-verify-boundary">{BOUNDARY}</p>
          </>
        )
      )}
    </section>
  )
}
