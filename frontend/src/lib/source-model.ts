/**
 * View model for an answer's sources and citation verdicts.
 *
 * Ported from the design lab's citationModel.js onto the real API types.
 * Rules that matter:
 *  - Retrieval similarity is never verification evidence. A retrieved passage
 *    is shown as "retrieved"; only a citation-audit verdict can mark a row
 *    verified.
 *  - A positive badge needs a verified verdict WITH a document id, no foreign
 *    flag and no number/year conflict between what the answer cited and what
 *    the library matched. A conflict is shown as "check citation".
 *  - Missing audit data is neutral ("no citation check recorded"), never a
 *    pending spinner and never a positive badge.
 *  - An Act the law map records as repealed is never "verified": being in
 *    the library is not the same as being law. When the answer itself already
 *    calls it repealed the row is "noted" (shown, not counted for review). A
 *    repeal whose commencement is unverified leaves the library-identity
 *    badge alone and is shown as an uncertainty note, not proof of currency.
 *  - An Act passed but not shown to be in force is treated like a repealed
 *    one: "noted" when the answer says so, "review" when it is cited as law.
 *  - Retrieved passages carry their own law-map labels, so a dead section the
 *    answer did not cite is still labelled where the reader sees it (the
 *    panel offered a repealed section unmarked on 5 Oct 2026).
 */
import type { AmendedSection, CaseTreatment, ChunkUsed, CitationVerdict, DeadSection, KnownCase, QuoteCheck, SeenSource, WebSource } from '@/lib/api'
import type { MessageBlock } from '@/components/chat/chat-message'

export type SourceVerification = 'verified' | 'known' | 'sourced' | 'review' | 'noted' | 'none'

export interface SourceRow {
  id: string
  type: 'library' | 'unmatched' | 'web'
  documentId?: string
  title: string
  kind?: 'case' | 'statute'
  passages: ChunkUsed[]
  verdicts: CitationVerdict[]
  href?: string | null
  domain?: string
  preview?: string
  conflict: boolean
  foreign: boolean
  lawStatus?: 'repealed' | 'repeal pending' | 'not in force'
  /** The repeal rests on a reported, unverified commencement. */
  lawReported?: boolean
  replacedBy: string[]
  /** For an Act not in force: what still applies until it commences. */
  stillApplies: string[]
  /** The Act's status read off retrieved passages, when no verdict gave one. */
  passageLaw?: 'repealed' | 'repeal pending' | 'not in force'
  /** Sections of retrieved passages that are dead or amended and not already in deadSections. */
  passageSections: { section: string; state: 'repealed' | 'replaced' | 'amended' }[]
  /** Cited sections of this Act that are no longer law, one entry per section. */
  deadSections: DeadSection[]
  /**
   * Cited sections a later Act amended, where the answer neither names the
   * amendment nor read it. Optional so older callers and tests need not set it.
   */
  amendedSections?: AmendedSection[]
  /** Quotations whose words are not in the cited section (or are in another one). */
  quoteIssues: QuoteCheck[]
  /** Confirmed later reversal or departure of a cited case. */
  treatment: CaseTreatment[]
  /** The answer itself says the case was reversed or departed from. */
  treatmentNamed: boolean
  /** A case Levy does not hold that judgments in its library cite. */
  known?: KnownCase
  /** Not held by name, but named in a library document or official page Levy read. */
  seen?: SeenSource
  /** The answer itself says it could not verify this authority. */
  disclaimed?: boolean
  /** The answer's closing "Source check" section went back to this authority. */
  checked?: boolean
  verification: SourceVerification
}

/** A source that can stand behind an authority: the library, or an official page. */
const trustedSeen = (c: CitationVerdict) => Boolean(c.seen && !c.seen.conflict && (c.seen.in === 'library' || c.seen.in === 'official' || c.seen.in === 'index' || c.seen.in === 'leading'))

/**
 * One entry per cited section. A section the answer mentions twice counts as
 * acknowledged only if every mention says it is dead: one unqualified mention
 * is enough to mislead.
 */
export function deadSectionsOf(verdicts: CitationVerdict[]): DeadSection[] {
  const bySection = new Map<string, DeadSection>()
  for (const v of verdicts) {
    if (v.status !== 'verified') continue
    for (const d of v.section_status || []) {
      const prev = bySection.get(d.section)
      bySection.set(d.section, prev
        ? { ...prev, acknowledged: Boolean(prev.acknowledged && d.acknowledged) }
        : { ...d, acknowledged: Boolean(d.acknowledged) })
    }
  }
  return Array.from(bySection.values())
}

/** Amended sections the answer may be quoting in their old wording, one entry per section. */
export function unreadAmendments(verdicts: CitationVerdict[]): AmendedSection[] {
  const bySection = new Map<string, AmendedSection>()
  const settled = new Set<string>()
  for (const v of verdicts) {
    if (v.status !== 'verified') continue
    for (const d of v.section_amended || []) {
      // One mention that names the amendment, or one read of it, settles the section.
      if (d.acknowledged || d.read) settled.add(d.section)
      else if (!bySection.has(d.section)) bySection.set(d.section, d)
    }
  }
  return Array.from(bySection.values()).filter((d) => !settled.has(d.section))
}

export interface SourceModel {
  rows: SourceRow[]
  state: 'complete' | 'unavailable'
  verified: number
  /** Cases Levy does not hold that judgments in its library cite. */
  known: number
  /** Authorities not held by name that Levy read in a library document or on an official page. */
  sourced: number
  review: number
  noted: number
}

export function safeSourceUrl(value?: string | null): string | null {
  if (!value) return null
  try {
    const u = new URL(value)
    return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password ? u.href : null
  } catch {
    return null
  }
}

// Not from a "[repealed by the Road Traffic Act, 2002]" note in a title.
const yearOf = (s?: string) => String(s || '').replace(/\[[^\]]*\]/g, ' ').match(/\b(?:19|20)\d{2}\b/)?.[0]
const numberOf = (s?: string) => String(s || '').match(/\bNo\.?\s*(\d+)/i)?.[1]

/** The answer cited a number or year that differs from the matched instrument. */
export function citationConflict(c: CitationVerdict): boolean {
  if (c.kind !== 'statute' || !c.title) return false
  const yt = yearOf(c.text)
  const yd = yearOf(c.title)
  const nt = numberOf(c.text)
  const nd = numberOf(c.title)
  return Boolean((yt && yd && yt !== yd) || (nt && nd && nt !== nd))
}

export function sourceModel(input: {
  citations?: ChunkUsed[] | null
  webSources?: WebSource[] | null
  blocks?: MessageBlock[] | null
}): SourceModel {
  // Persisted messages can carry explicit nulls for any of these columns, and
  // a default parameter only covers undefined, so normalise here.
  const citations = Array.isArray(input.citations) ? input.citations : []
  const webSources = Array.isArray(input.webSources) ? input.webSources : []
  const blocks = Array.isArray(input.blocks) ? input.blocks : []
  const audits = blocks.filter((b): b is Extract<MessageBlock, { kind: 'citation_audit' }> => b.kind === 'citation_audit')
  const state: SourceModel['state'] = audits.length ? 'complete' : 'unavailable'
  const verdicts = audits.length ? audits[audits.length - 1].citations || [] : []

  const rows: SourceRow[] = []
  const docs = new Map<string, SourceRow>()
  citations.forEach((c, i) => {
    const key = c.document_id ? `doc:${c.document_id}` : `legacy:${c.id || i}`
    let row = docs.get(key)
    if (!row) {
      row = {
        id: key,
        type: 'library',
        documentId: c.document_id,
        title: c.act_name || 'Untitled source',
        passages: [],
        verdicts: [],
        conflict: false,
        foreign: false,
        replacedBy: [],
        stillApplies: [],
        passageSections: [],
        deadSections: [],
        quoteIssues: [],
        treatment: [],
        treatmentNamed: false,
        verification: 'none',
      }
      docs.set(key, row)
      rows.push(row)
    }
    // Different passages can share page/section labels. Only deduplicate a
    // known identical chunk, never discard a distinct source on its label.
    if (!row.passages.some((p) => p.id && p.id === c.id)) row.passages.push(c)
  })

  const seen = new Set<string>()
  verdicts.forEach((c, i) => {
    const identity = [c.kind, c.text, c.document_id, c.status].join('|')
    if (seen.has(identity)) return
    seen.add(identity)
    let row = c.document_id ? docs.get(`doc:${c.document_id}`) : undefined
    if (!row) {
      row = {
        id: c.document_id ? `doc:${c.document_id}` : `audit:${i}`,
        type: c.document_id ? 'library' : 'unmatched',
        documentId: c.document_id,
        title: c.title || c.text || 'Citation',
        kind: c.kind,
        passages: [],
        verdicts: [],
        conflict: false,
        foreign: false,
        replacedBy: [],
        stillApplies: [],
        passageSections: [],
        deadSections: [],
        quoteIssues: [],
        treatment: [],
        treatmentNamed: false,
        verification: 'none',
      }
      rows.push(row)
      if (c.document_id) docs.set(row.id, row)
    }
    row.kind = c.kind
    row.verdicts.push(c)
  })

  for (const row of rows) {
    row.conflict = row.verdicts.some(citationConflict)
    // A foreign authority needs a look, unless it is a leading case whose
    // citation Levy has checked, or one that judgments in the library cite
    // under the same citation.
    row.foreign = row.verdicts.some((c) => c.foreign === true && !trustedSeen(c) && !(c.known && !c.known.year_conflict))
    const flagged = row.verdicts.filter((c) => c.status === 'verified' && c.law_status)
    row.lawStatus = flagged.some((c) => c.law_status === 'repealed')
      ? 'repealed'
      : flagged.some((c) => c.law_status === 'not in force')
        ? 'not in force'
        : flagged.length ? 'repeal pending' : undefined
    row.replacedBy = Array.from(new Set(flagged.filter((c) => c.law_status === row.lawStatus).flatMap((c) => c.replaced_by || [])))
    row.lawReported = row.lawStatus === 'repealed' && flagged.filter((c) => c.law_status === 'repealed').every((c) => c.reported === true)
    row.stillApplies = Array.from(new Set(flagged.filter((c) => c.law_status === 'not in force').flatMap((c) => c.still_applies || [])))
    // "Repealed" or "not in force", already said in the answer's own words.
    const dead = row.lawStatus === 'repealed' || row.lawStatus === 'not in force'
    const repealedNamed = dead && flagged.every((c) => c.law_status !== row.lawStatus || c.acknowledged === true)
    row.deadSections = deadSectionsOf(row.verdicts)
    row.amendedSections = unreadAmendments(row.verdicts)
    const passageLaws = row.passages.map((p) => p.law_status)
    row.passageLaw = row.lawStatus ? undefined
      : passageLaws.includes('repealed') ? 'repealed'
        : passageLaws.includes('not in force') ? 'not in force'
          : passageLaws.includes('repeal pending') ? 'repeal pending' : undefined
    const cited = new Set(row.deadSections.map((d) => d.section.toLowerCase()))
    const sections = new Map<string, 'repealed' | 'replaced' | 'amended'>()
    for (const p of row.passages) {
      const st = p.section_state
      const sec = String(p.section || '').trim()
      if (!sec || cited.has(sec.toLowerCase()) || !(st === 'repealed' || st === 'replaced' || st === 'amended')) continue
      if (!sections.has(sec) || sections.get(sec) === 'amended') sections.set(sec, st)
    }
    row.passageSections = Array.from(sections, ([section, state]) => ({ section, state }))
    // A quotation the cited section does not contain, a case later reversed:
    // the authority exists, but the answer's use of it needs checking.
    row.quoteIssues = row.verdicts.flatMap((c) => (c.quotes || []).filter((q) => q.status === 'not_found' || q.status === 'elsewhere'))
    const treatments = new Map<string, CaseTreatment>()
    for (const c of row.verdicts) for (const t of c.treatment || []) treatments.set(`${t.treatment}|${t.judgment}`, t)
    row.treatment = Array.from(treatments.values())
    row.treatmentNamed = row.verdicts.some((c) => c.treatment_acknowledged === true)
    row.known = row.verdicts.find((c) => c.known)?.known
    // The Act is in the library and in force, but the section the answer
    // relies on is not. That is not "verified".
    const unnamedDeadSection = row.deadSections.some((d) => !d.acknowledged)
    const unmatched = row.verdicts.some((c) => c.status !== 'verified' || !c.document_id)
    // Not held, but cited under the same citation by judgments Levy holds.
    const knownOnly = unmatched && row.verdicts.every((c) => (c.status === 'verified' && c.document_id) || (c.known && !c.known.year_conflict))
    // Not held by name, but every such citation is accounted for: Levy read
    // it in a library document or on an official page, or the answer itself
    // says it could not verify it. Neither is a hidden gap, so neither is
    // "review"; neither is "verified" either.
    const settled = (c: CitationVerdict) => Boolean((c.status === 'verified' && c.document_id) || (c.known && !c.known.year_conflict) || trustedSeen(c) || c.disclaimed === true)
    const accounted = unmatched && !knownOnly && row.verdicts.every(settled)
    const sourcedOnly = accounted && row.verdicts.some((c) => !(c.status === 'verified' && c.document_id) && trustedSeen(c) && !c.disclaimed)
    row.seen = row.verdicts.find(trustedSeen)?.seen ?? row.verdicts.find((c) => c.seen?.conflict)?.seen
    row.disclaimed = accounted && !sourcedOnly
    row.checked = row.verdicts.some((c) => c.checked === true)
    // Still law, so not "dead"; but the wording the answer uses may be the old one.
    const staleWording = row.amendedSections.length > 0
    const misused = row.quoteIssues.length > 0 || (row.treatment.length > 0 && !row.treatmentNamed)
    row.verification =
      state !== 'complete'
        ? 'none'
        : (unmatched && !knownOnly && !accounted) || row.conflict || row.foreign || unnamedDeadSection || misused || staleWording
          ? 'review'
          : dead
            ? repealedNamed ? 'noted' : 'review'
            : knownOnly
              ? 'known'
              : sourcedOnly
                ? 'sourced'
                : row.disclaimed
                  ? 'noted'
                  : row.verdicts.length
                    ? 'verified'
                    : 'none'
  }

  const urls = new Set<string>()
  webSources.forEach((w, i) => {
    const href = safeSourceUrl(w.url)
    const key = href || w.url || `web:${i}`
    if (urls.has(key)) return
    urls.add(key)
    rows.push({
      id: `web:${key}`,
      type: 'web',
      title: w.title || w.domain || 'Web source',
      href,
      domain: href ? new URL(href).hostname : w.domain,
      preview: w.snippet,
      passages: [],
      verdicts: [],
      conflict: false,
      foreign: false,
      replacedBy: [],
      stillApplies: [],
      passageSections: [],
      deadSections: [],
      quoteIssues: [],
      treatment: [],
      treatmentNamed: false,
      verification: 'none',
    })
  })

  return {
    rows,
    state,
    verified: rows.filter((r) => r.verification === 'verified').length,
    known: rows.filter((r) => r.verification === 'known').length,
    sourced: rows.filter((r) => r.verification === 'sourced').length,
    review: rows.filter((r) => r.verification === 'review').length,
    noted: rows.filter((r) => r.verification === 'noted').length,
  }
}

export function passageLabel(p: ChunkUsed): string {
  const bits: string[] = []
  if (p.section) bits.push(`Section ${p.section}`)
  if (p.part) bits.push(`Part ${p.part}`)
  if (p.page_start) bits.push(`p. ${p.page_start}${p.page_end && p.page_end !== p.page_start ? `–${p.page_end}` : ''}`)
  return bits.join(' · ') || 'Retrieved passage'
}
