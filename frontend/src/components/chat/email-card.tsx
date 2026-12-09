'use client'

import { useState } from 'react'
import { Check, Copy, Download, Loader2, Mail, Paperclip } from 'lucide-react'
import { authHeaders, type ArtifactView } from '@/lib/api'
import { filenameFor } from '@/lib/download'
import { buildEml, emailText, mailtoHref, type EmailDraft } from '@/lib/email-draft'

const API_URL = process.env.NEXT_PUBLIC_API_URL || ''

/** An email Levy wrote, for the user to send from their own mail app. */
export function EmailCard({ artifact, email }: { artifact: ArtifactView; email: EmailDraft }) {
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const long = email.body.split('\n').length > 9 || email.body.length > 600

  async function copy() {
    try {
      await navigator.clipboard.writeText(emailText(email))
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setExpanded(true) // clipboard blocked: show it all to select by hand
    }
  }

  async function downloadEml() {
    setBusy(true)
    setFailed(false)
    try {
      let file: { name: string; bytes: Uint8Array } | undefined
      if (email.attachment) {
        const r = await fetch(`${API_URL}/api/artifacts/${email.attachment.artifact_id}/pdf`, { headers: await authHeaders() })
        if (!r.ok) throw new Error(`pdf ${r.status}`)
        const { signed_url } = await r.json()
        const pdf = await fetch(signed_url)
        if (!pdf.ok) throw new Error(`pdf ${pdf.status}`)
        file = { name: filenameFor(email.attachment.title, 'pdf'), bytes: new Uint8Array(await pdf.arrayBuffer()) }
      }
      const url = URL.createObjectURL(new Blob([buildEml(email, file)], { type: 'message/rfc822' }))
      const a = document.createElement('a')
      a.href = url
      a.download = filenameFor(email.subject, 'pdf').replace(/\.pdf$/, '.eml')
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  const action = 'flex items-center gap-1.5 min-h-11 text-[12px] text-white/50 hover:text-white/80 transition-colors disabled:opacity-50'
  return (
    <div className="rounded-xl overflow-hidden border border-emerald-500/20 bg-emerald-500/[0.04]"
      style={{ boxShadow: '0 8px 28px -12px rgba(6, 78, 59, 0.45)' }}>
      <div className="px-4 pt-3.5 pb-3">
        <div className="flex items-center gap-1.5 text-[10px] font-medium tracking-[0.16em] uppercase text-emerald-400/80">
          <Mail className="size-3" />
          <span>Email draft</span>
        </div>
        <div className="text-[14px] font-semibold text-white/85 mt-1 break-words">{artifact.title}</div>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 text-[12px]">
          <dt className="text-white/35">To</dt>
          <dd className="m-0 text-white/70 break-all">{email.to.length ? email.to.join(', ') : <span className="text-white/35">Add in your mail app</span>}</dd>
          {email.cc.length > 0 && (<><dt className="text-white/35">Cc</dt><dd className="m-0 text-white/70 break-all">{email.cc.join(', ')}</dd></>)}
          {email.attachment && (
            <><dt className="text-white/35"><Paperclip className="size-3 mt-0.5" aria-label="Attachment" /></dt>
              <dd className="m-0 text-white/70 break-words">{email.attachment.title}</dd></>
          )}
        </dl>
        <pre className={'m-0 mt-3 whitespace-pre-wrap break-words font-sans text-[13px] leading-relaxed text-white/75 select-text '
          + (long && !expanded ? 'max-h-48 overflow-hidden' : '')}>{email.body}</pre>
        {long && (
          <button type="button" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}
            className="mt-1 min-h-11 text-[12px] text-emerald-400/85 hover:text-emerald-400">
            {expanded ? 'Show less' : 'Show the whole email'}
          </button>
        )}
      </div>
      <div className="border-t border-emerald-500/10 px-4 flex flex-wrap items-center gap-x-4 bg-black/20">
        <a href={mailtoHref(email)} className="flex items-center gap-1.5 min-h-11 text-[12px] font-medium text-emerald-400 hover:text-emerald-300 transition-colors">
          <Mail className="size-3.5" />
          <span>Open in mail app</span>
        </a>
        <button type="button" onClick={copy} className={action} aria-label="Copy the email">
          {copied ? <Check className="size-3.5 text-emerald-400" /> : <Copy className="size-3.5" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
        <button type="button" onClick={downloadEml} disabled={busy} className={action}
          aria-label={email.attachment ? 'Download as an email file with the document attached' : 'Download as an email file'}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
          <span>.eml</span>
        </button>
      </div>
      {email.attachment && (
        <div className="border-t border-emerald-500/10 px-4 py-2 text-[12px] text-white/45" role="note">
          Open in mail app can&apos;t attach the document. The .eml file has it attached.
        </div>
      )}
      {failed && (
        <div className="border-t border-amber-500/15 bg-amber-500/5 px-4 py-2 text-[12px] text-amber-300/80" role="alert">
          The .eml didn&apos;t download. Open in mail app and attach the document from its card.
        </div>
      )}
    </div>
  )
}
