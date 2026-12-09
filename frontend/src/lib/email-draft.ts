/**
 * An email Levy drafted, handed to the user's own mail app. Levy never sends.
 *
 * mailto: opens a new message with the fields filled in on any phone or
 * desktop, but cannot carry an attachment. The .eml file can: Outlook and
 * Apple Mail open it, and X-Unsent makes Outlook open it as a draft to send.
 */
export interface EmailDraft {
  to: string[]
  cc: string[]
  subject: string
  body: string
  attachment?: { artifact_id: string; title: string } | null
}

export function emailOf(meta: unknown): EmailDraft | null {
  const e = (meta as { email?: Partial<EmailDraft> } | undefined)?.email
  if (!e || typeof e.subject !== 'string' || typeof e.body !== 'string') return null
  return { to: e.to ?? [], cc: e.cc ?? [], subject: e.subject, body: e.body, attachment: e.attachment ?? null }
}

const crlf = (s: string) => s.replace(/\r?\n/g, '\r\n')

export function mailtoHref(e: EmailDraft): string {
  const params = [`subject=${encodeURIComponent(e.subject)}`, `body=${encodeURIComponent(crlf(e.body))}`]
  if (e.cc.length) params.unshift(`cc=${e.cc.map(encodeURIComponent).join(',')}`)
  return `mailto:${e.to.map(encodeURIComponent).join(',')}?${params.join('&')}`
}

/** The text Copy puts on the clipboard. */
export function emailText(e: EmailDraft): string {
  const head = [e.to.length ? `To: ${e.to.join(', ')}` : '', e.cc.length ? `Cc: ${e.cc.join(', ')}` : '', `Subject: ${e.subject}`]
  return `${head.filter(Boolean).join('\n')}\n\n${e.body}`
}

export function base64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

const wrap = (b64: string) => b64.replace(/.{1,76}/g, '$&\r\n')
const encodedWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${base64(new TextEncoder().encode(s))}?=`)
// A filename in a MIME header: plain ASCII, no quotes.
const safeName = (s: string) => s.replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '') || 'document.pdf'

/** A complete RFC 5322 message, opened as an unsent draft by Outlook. */
export function buildEml(e: EmailDraft, file?: { name: string; bytes: Uint8Array; type?: string }, boundary = 'levy-' + Math.random().toString(36).slice(2)): string {
  const head = [
    e.to.length ? `To: ${e.to.join(', ')}` : '',
    e.cc.length ? `Cc: ${e.cc.join(', ')}` : '',
    `Subject: ${encodedWord(e.subject)}`,
    'X-Unsent: 1',
    'MIME-Version: 1.0',
  ].filter(Boolean)
  const text = ['Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap(base64(new TextEncoder().encode(crlf(e.body))))]
  if (!file) return [...head, ...text].join('\r\n')
  const name = safeName(file.name)
  return [
    ...head,
    `Content-Type: multipart/mixed; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    ...text,
    `--${boundary}`,
    `Content-Type: ${file.type ?? 'application/pdf'}; name="${name}"`,
    `Content-Disposition: attachment; filename="${name}"`,
    'Content-Transfer-Encoding: base64',
    '',
    wrap(base64(file.bytes)),
    `--${boundary}--`,
    '',
  ].join('\r\n')
}
