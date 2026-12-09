/**
 * The authorities check: what each result says, on screen and on the printed
 * sheet.
 *
 * The verdicts are the ones Levy's answers get, read through the same
 * sourceModel, so a result can never be more generous here than under an
 * answer. Only the wording differs: it speaks about "your document".
 *
 * The check confirms that an authority exists, is still law and is cited
 * correctly. It never says the authority supports the point. Every surface
 * that shows a result also shows BOUNDARY.
 */
import type { CitationVerdict } from '@/lib/api'
import { sourceModel, type SourceRow } from './source-model'

export const BOUNDARY =
  'Levy checked that each authority exists, is still law and is cited correctly. It did not check that the authority supports the point you cite it for.'

export type SheetTone = 'review' | 'confirmed' | 'noted'

export interface SheetRow {
  id: string
  /** The authority as the document cites it. */
  cited: string
  kind: 'case' | 'statute'
  tone: SheetTone
  /** Within "review": the law has moved on, as against a detail to check. */
  serious: boolean
  label: string
  detail: string
  /** The sentence of the document that cites it. */
  context?: string
  mentions: number
  /** A library document to open beside the result. `label` is the button's words. */
  open?: { documentId: string; title: string; label: string }
  /** An outside page to read (ZambiaLII's listing). */
  link?: { href: string; label: string }
}

export interface Sheet {
  rows: SheetRow[]
  review: number
  confirmed: number
  noted: number
}

const COURT: Record<string, string> = { SCZ: 'Supreme Court', CCZ: 'Constitutional Court', CAZ: 'Court of Appeal', HC: 'High Court' }
const TREATMENT: Record<string, string> = { reversed: 'Reversed', 'departed from': 'Departed from', 'held per incuriam': 'Held per incuriam' }

const theActs = (names: string[]) => names.map((n) => `the ${n}`).join(' and ')
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function safeHref(value?: string): string | null {
  try {
    const u = new URL(value || '')
    return u.protocol === 'https:' && !u.username ? u.href : null
  } catch {
    return null
  }
}

type Wording = Pick<SheetRow, 'tone' | 'label' | 'detail'> & { serious?: boolean }

function wording(row: SourceRow): Wording {
  const first = row.verdicts[0]
  const isCase = row.kind === 'case'
  const by = theActs(row.replacedBy)
  const dead = row.deadSections.filter((d) => !d.acknowledged)

  if (row.quoteIssues.length) {
    const q = row.quoteIssues[0]
    return {
      tone: 'review',
      label: 'Check quotation',
      detail: q.status === 'elsewhere'
        ? `You quote section ${q.section} as saying “${q.quote}”. Those words are in section ${q.found_in}.`
        : `You quote ${q.section ? `section ${q.section}` : 'this authority'} as saying “${q.quote}”. Levy’s text${q.section ? ' of that section' : ''} does not contain those words.`,
    }
  }
  if (row.treatment.length && !row.treatmentNamed) {
    const t = row.treatment[0]
    const court = COURT[t.court || ''] ? `The ${COURT[t.court || '']}` : 'A later court'
    const name = (t.judgment || '').replace(/\s*\((?:APP|Appeal)[^)]*\)\s*$/, '')
    return {
      tone: 'review',
      serious: true,
      label: TREATMENT[t.treatment] || 'Later treatment',
      detail: `${court} ${t.treatment} this case${name ? ` in ${name}` : ''}${t.year ? ` (${t.year})` : ''}. Read the later decision before you rely on it.`,
    }
  }
  if (row.seen?.conflict) {
    return {
      tone: 'review',
      label: 'Check citation',
      detail: row.seen.in === 'leading'
        ? `This case is reported as ${row.seen.title || 'a differently cited case'}${row.seen.citation ? `, ${row.seen.citation}` : ''}. The year in your document differs.`
        : `ZambiaLII lists this case as ${row.seen.title || 'a differently cited case'}. The number or year in your document differs.`,
    }
  }
  if (row.known?.year_conflict) {
    return {
      tone: 'review',
      label: 'Check citation',
      detail: `Judgments in Levy’s library cite this case${row.known.citation ? ` as ${row.known.citation}` : ''}. The year in your document differs.`,
    }
  }
  if (row.conflict) {
    return {
      tone: 'review',
      label: 'Check citation',
      detail: `Levy holds ${first?.title || 'an instrument of this name'}. The number or year in your document differs.`,
    }
  }
  if (row.lawStatus === 'repealed' || row.lawStatus === 'not in force') {
    const named = row.verification === 'noted'
    if (row.lawStatus === 'repealed') {
      if (named) return { tone: 'noted', label: 'Repealed, as you say', detail: `Your document already treats this Act as repealed. ${by ? `${cap(by)} replaced it.` : ''}`.trim() }
      return row.lawReported
        ? { tone: 'review', label: 'Repeal reported', detail: `${by ? cap(by) : 'A later Act'} is reported to have repealed this Act. Levy has not verified the commencement, so check which Act is in force.` }
        : { tone: 'review', serious: true, label: 'Repealed', detail: `${by ? cap(by) : 'A later Act'} repealed this Act. Cite it only for what the law used to be.` }
    }
    const still = theActs(row.stillApplies)
    if (named) return { tone: 'noted', label: 'Not in force, as you say', detail: 'Your document already says this Act has not started. Levy records no commencement order for it.' }
    return {
      tone: 'review',
      serious: true,
      label: 'Not in force yet',
      detail: `Levy records no commencement order for this Act.${still ? ` Until it starts, ${still} still applies.` : ''} Check the Gazette before you rely on it.`,
    }
  }
  if (dead.length) {
    const d = dead[0]
    return {
      tone: 'review',
      serious: true,
      label: dead.length === 1 ? `Section ${d.section} ${d.status}` : 'Sections no longer law',
      detail: dead.length === 1
        ? d.status === 'repealed'
          ? `The ${d.by} repealed section ${d.section}.`
          : `Section ${d.section} was replaced. The current wording is in the ${d.by}.`
        : `Sections ${dead.map((x) => x.section).join(', ')} have been repealed or replaced (${d.by}). Read the current text.`,
    }
  }
  if (row.amendedSections?.length) {
    const a = row.amendedSections
    return {
      tone: 'review',
      label: a.length === 1 ? `Section ${a[0].section} amended` : 'Sections amended',
      detail: a.length === 1
        ? `The ${a[0].by} amended section ${a[0].section}. Check that you rely on the current wording.`
        : `Sections ${a.map((x) => x.section).join(', ')} have been amended (${a[0].by}). Check that you rely on the current wording.`,
    }
  }
  if (first?.applied_instead) {
    return {
      tone: 'review',
      serious: true,
      label: 'Not Zambian law',
      detail: `Zambia applies the ${first.applied_instead.title}, which Levy holds. Check that you mean that Act.`,
    }
  }
  if (row.verification === 'verified') {
    if (row.lawStatus === 'repeal pending') {
      return {
        tone: 'review',
        label: 'Replacement passed',
        detail: `${by ? cap(by) : 'A new Act'} has been passed to replace this Act. Levy has not verified that it has started, so check which Act is in force.`,
      }
    }
    if (isCase) {
      const n = first?.cited_by || 0
      return {
        tone: 'confirmed',
        label: 'In the library',
        detail: `Levy holds this judgment.${n ? ` ${cap(plural(n, 'judgment', 'judgments'))} in the library ${n === 1 ? 'cites' : 'cite'} it.` : ''}${row.treatmentNamed ? ' Your document notes its later treatment.' : ''}`,
      }
    }
    // The eight English Acts Zambia applies are held as enacted in England.
    if (/\(England, applied in Zambia\)/.test(first?.title || '')) {
      return { tone: 'confirmed', label: 'In the library', detail: 'An English Act that applies in Zambia. Levy holds it as enacted.' }
    }
    return { tone: 'confirmed', label: 'In the library', detail: 'Levy holds it and records no repeal.' }
  }
  if (row.verification === 'known') {
    const n = row.known?.cited_by || 0
    return {
      tone: 'confirmed',
      label: `Cited by ${plural(n, 'judgment', 'judgments')}`,
      detail: `Levy does not hold this judgment. ${cap(plural(n, 'judgment', 'judgments'))} in its library ${n === 1 ? 'cites' : 'cite'} it${row.known?.citation ? ` as ${row.known.citation}` : ''}.`,
    }
  }
  if (row.verification === 'sourced') {
    if (row.seen?.in === 'index') {
      return { tone: 'confirmed', label: 'Listed on ZambiaLII', detail: `Levy does not hold this judgment. ZambiaLII lists it as ${row.seen.title || 'this case'}.` }
    }
    if (row.seen?.in === 'leading') {
      return {
        tone: 'confirmed',
        label: 'Leading case',
        detail: `A leading case of the ${row.seen.court || 'courts'}${row.seen.citation ? `, reported at ${row.seen.citation}` : ''}. Levy checked that citation by hand.`,
      }
    }
    return {
      tone: 'confirmed',
      label: isCase ? 'Quoted in a held judgment' : 'Named in the library',
      detail: `Levy does not hold this under that name. It is named in ${row.seen?.title || 'a document in the library'}${row.seen?.page ? `, page ${row.seen.page}` : ''}.`,
    }
  }
  if (row.verification === 'noted') {
    return { tone: 'noted', label: 'Unverified, as you say', detail: 'Your document already says this authority is unverified. Levy could not match it either.' }
  }
  if (row.foreign || first?.foreign) {
    return {
      tone: 'review',
      label: 'Foreign authority',
      detail: isCase
        ? 'A foreign case Levy does not hold. Check the report yourself.'
        : 'A foreign Act Levy does not hold. Check that it applies in Zambia and read the original.',
    }
  }
  if (isCase && first?.index_checked) {
    return {
      tone: 'review',
      serious: true,
      label: 'Not found',
      detail: 'Not in Levy’s library, not cited by any judgment it holds, and not listed on ZambiaLII under these names. Check the citation against the report.',
    }
  }
  return {
    tone: 'review',
    label: 'Not found',
    detail: 'Levy could not match this in its library. It may exist elsewhere, so check the citation.',
  }
}

const ORDER: Record<SheetTone, number> = { review: 0, confirmed: 1, noted: 2 }

export function authoritySheet(citations: CitationVerdict[] | null | undefined): Sheet {
  const list = Array.isArray(citations) ? citations : []
  const model = sourceModel({ blocks: [{ kind: 'citation_audit', citations: list }] as never })
  const rows = model.rows.filter((r) => r.verdicts.length).map((row, i): SheetRow => {
    const w = wording(row)
    const first = row.verdicts[0]
    const applied = first.applied_instead
    const href = row.seen?.in === 'index' ? safeHref(row.seen.url) : null
    return {
      id: `${i}:${first.text}`,
      cited: first.text,
      kind: first.kind,
      tone: w.tone,
      serious: w.tone === 'review' && Boolean(w.serious),
      label: w.label,
      detail: w.detail,
      context: row.verdicts.find((c) => c.context)?.context,
      mentions: row.verdicts.reduce((n, c) => n + (c.mentions || 0), 0),
      // Library titles are often raw ("REPUBLIC OF ZAMBIA THE EMPLOYMENT ACT"),
      // so the button never shows one. The applied Act's name is clean.
      open: row.documentId
        ? { documentId: row.documentId, title: first.text, label: 'Open in the library' }
        : applied ? { documentId: applied.document_id, title: applied.title, label: `Open the ${applied.title}` } : undefined,
      link: href ? { href, label: 'Open on ZambiaLII' } : undefined,
    }
  })
  // Stable: what needs a look first, each group in the document's own order.
  const sorted = rows.map((r, i) => ({ r, i })).sort((a, b) => ORDER[a.r.tone] - ORDER[b.r.tone] || a.i - b.i).map((x) => x.r)
  return {
    rows: sorted,
    review: rows.filter((r) => r.tone === 'review').length,
    confirmed: rows.filter((r) => r.tone === 'confirmed').length,
    noted: rows.filter((r) => r.tone === 'noted').length,
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string))

/**
 * The printed sheet: one self-contained page, set like a file note, that a
 * lawyer can put on the file. Every value is escaped; nothing from the
 * document is trusted as markup.
 */
export function sheetHtml(sheet: Sheet, meta: { source: string; date: string; found: number; checked: number }): string {
  const group = (tone: SheetTone, title: string) => {
    const rows = sheet.rows.filter((r) => r.tone === tone)
    if (!rows.length) return ''
    return `<h2>${esc(title)} (${rows.length})</h2><table>${rows.map((r, i) => `<tr>
<td class="n">${i + 1}.</td>
<td><p class="a">${esc(r.cited)}</p><p class="s"><b>${esc(r.label)}.</b> ${esc(r.detail)}</p>${r.context ? `<p class="c">${esc(r.context)}</p>` : ''}</td>
</tr>`).join('')}</table>`
  }
  const partial = meta.checked < meta.found ? `<p class="m">Levy checked the first ${meta.checked} of ${meta.found} authorities in the document.</p>` : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Authorities check</title><style>
@page { size: A4; margin: 22mm 20mm; }
* { box-sizing: border-box; }
body { margin: 0; font: 11.5pt/1.5 "Times New Roman", Times, serif; color: #111; }
h1 { margin: 0 0 2pt; font-size: 17pt; font-weight: bold; }
h2 { margin: 18pt 0 6pt; padding-bottom: 3pt; border-bottom: 0.75pt solid #111; font-size: 12pt; }
p { margin: 0; }
.m { color: #333; }
.b { margin: 12pt 0 0; padding: 7pt 9pt; border: 0.75pt solid #111; font-size: 10.5pt; }
table { width: 100%; border-collapse: collapse; }
tr { break-inside: avoid; }
td { padding: 6pt 0; vertical-align: top; border-bottom: 0.5pt solid #bbb; }
td.n { width: 22pt; }
.a { font-weight: bold; }
.c { margin-top: 2pt; padding-left: 8pt; border-left: 1.5pt solid #999; font-style: italic; font-size: 10.5pt; color: #333; }
</style></head><body>
<h1>Authorities check</h1>
<p class="m">${esc(meta.source)}</p>
<p class="m">Checked with Levy on ${esc(meta.date)}. ${sheet.rows.length} ${sheet.rows.length === 1 ? 'authority' : 'authorities'}: ${sheet.review} to look at, ${sheet.confirmed} confirmed${sheet.noted ? `, ${sheet.noted} noted` : ''}.</p>
${partial}
<p class="b">${esc(BOUNDARY)}</p>
${group('review', 'To look at')}${group('confirmed', 'Confirmed')}${group('noted', 'Noted in the document')}
</body></html>`
}
