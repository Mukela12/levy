/**
 * Turn the citations Levy writes in its prose into links to the document.
 *
 * An answer cites like a lawyer: "[Employment Code Act, Section 53]",
 * "[Children's Code, Section 79(4)]", "[APP No. 36 of 2020, p. 16]", and once
 * an Act is named, "[s. 132(2)]" on its own. Until now the reader had to
 * scroll to the sources panel and find the document by eye.
 *
 * Rules that matter:
 *  - Only a citation that resolves to a document THIS answer used becomes a
 *    link. Everything else stays plain text, so a draft's "[FIRM NAME]" or a
 *    bare "[2007]" is never dressed up as a source.
 *  - A bare section ("[s. 132(2)]") binds to the Act most recently named
 *    before it, in the prose or in an earlier citation. With no Act named,
 *    it stays plain text rather than guessing.
 *  - Code and existing links are left alone.
 */
import type { ChunkUsed, CitationVerdict } from '@/lib/api'
import type { MessageBlock } from '@/components/chat/chat-message'

/**
 * What the pill after a citation says. Section state wins over the Act's: a
 * live Act can carry a dead section (section 24 of the Immigration and
 * Deportation Act 2010, repealed in 2016).
 */
export type CiteStatus =
  | 'repealed' | 'not-in-force' | 'section-repealed' | 'section-replaced' | 'section-amended'
  | 'quote-not-found' | 'quote-elsewhere' | 'case-reversed' | 'case-departed' | 'case-per-incuriam'

export interface CiteSource {
  documentId: string
  title: string
  /** Normalised names this document answers to, longest first. */
  keys: string[]
  /** Each name as words, so "Anti-GBV Act" and "ECTA" can be read as initials of a run of them. */
  names?: string[][]
  /** Section number (as written in the text) to the passage that carries it. */
  sections: Map<string, ChunkUsed>
  passage?: ChunkUsed
  /** The Act is repealed, or passed but not shown to be in force. */
  law?: 'repealed' | 'not-in-force'
  /** Section key to what the section map records for it. */
  sectionStates: Map<string, 'repealed' | 'replaced' | 'amended'>
  /** Section key to a quotation the answer attributes to it that the text does not bear out. */
  quoteStates: Map<string, 'quote-not-found' | 'quote-elsewhere'>
  /** A judgment later reversed, departed from or held per incuriam, unless the answer says so. */
  caseFlag?: 'case-reversed' | 'case-departed' | 'case-per-incuriam'
}

export function citeStatus(source: CiteSource, section?: string): CiteStatus | undefined {
  const key = section ? sectionKey(section) : undefined
  const state = key ? source.sectionStates.get(key) : undefined
  if (state) return `section-${state}` as CiteStatus
  const quote = key ? source.quoteStates.get(key) : undefined
  if (quote) return quote
  return source.law ?? source.caseFlag
}

const CASE_FLAG: Record<string, CiteSource['caseFlag']> = {
  reversed: 'case-reversed', 'departed from': 'case-departed', 'held per incuriam': 'case-per-incuriam',
}

function noteLaw(source: CiteSource, status?: string) {
  if (status === 'repealed') source.law = 'repealed'
  else if (status === 'not in force' && source.law !== 'repealed') source.law = 'not-in-force'
}

function noteSection(source: CiteSource, section: string | undefined, state?: string) {
  const key = sectionKey(section || '')
  if (!key || !state || !['repealed', 'replaced', 'amended'].includes(state)) return
  const prev = source.sectionStates.get(key)
  // A recorded repeal outranks an amendment recorded elsewhere.
  if (!prev || prev === 'amended') source.sectionStates.set(key, state as 'repealed' | 'replaced' | 'amended')
}

const STOP = new Set(['the', 'of', 'and', 'act', 'code', 'rules', 'regulations', 'zambia', 'republic'])
const norm = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

/** "53(1)" and "Section 53" and "53" all point at section 53. */
function sectionKey(raw: string): string | undefined {
  const m = /(\d+[a-z]?)/i.exec(raw || '')
  return m ? m[1].toLowerCase() : undefined
}

/** "REPUBLIC OF ZAMBIA THE COMPANIES ACT, 2017 (No. 10 of 2017)" -> names to match on. */
function nameKeys(raw: string): string[] {
  const cleaned = (raw || '').replace(/\[[^\]]*\]|\((?:no|cap)[^)]*\)/gi, ' ')
  const base = norm(cleaned).replace(/^republic of zambia /, '').replace(/^the /, '')
  const withoutYear = base.replace(/\b(?:19|20)\d{2}\b/g, '').replace(/\s+/g, ' ').trim()
  const words = withoutYear.split(' ').filter(Boolean)
  const significant = words.filter((w) => !STOP.has(w))
  const keys = [base, withoutYear]
  // "EIZ Act" for the Engineering Institution of Zambia Act, "MRCA" for the
  // Minerals Regulation Commission Act: the model shortens after first use.
  if (significant.length >= 2) keys.push(significant.map((w) => w[0]).join(''))
  return [...new Set(keys.filter((k) => k.length >= 3))].sort((a, b) => b.length - a.length)
}

const SKIP = new Set(['the', 'of', 'and', 'for', 'to', 'in'])

/** A name's words without years: "anti gender based violence act". */
function nameWords(raw: string): string[] {
  const cleaned = (raw || '').replace(/\[[^\]]*\]|\((?:no|cap)[^)]*\)/gi, ' ')
  return norm(cleaned).replace(/^republic of zambia /, '').replace(/\b(?:19|20)\d{2}\b/g, ' ').split(' ').filter((w) => w && w !== 'the' && !/^\d+$/.test(w))
}

/**
 * Does the short form spell the full name? Each cited word must be a word of
 * the name, or the initials of two or more of its words in a row ("gbv" for
 * "gender based violence", "ecta" for "electronic communications and
 * transactions act"). The whole name must be used up, so "PSA" can never
 * stand for half of a longer title.
 */
export function abbreviates(cited: string[], name: string[]): boolean {
  if (!cited.length || !cited.some((w) => w.length >= 2 && !name.includes(w))) return false
  const go = (ci: number, ni: number): boolean => {
    while (ni < name.length && SKIP.has(name[ni]) && cited[ci] !== name[ni]) ni++
    if (ci === cited.length) return ni === name.length
    if (ni >= name.length) return false
    const word = cited[ci]
    if (word === name[ni] && go(ci + 1, ni + 1)) return true
    // initials of a run of words, small words skipped
    let k = ni
    let at = 0
    let used = 0
    while (at < word.length && k < name.length) {
      if (SKIP.has(name[k]) && name[k][0] !== word[at]) { k++; continue }
      if (name[k][0] !== word[at]) break
      at++; k++; used++
    }
    return at === word.length && used >= 2 && go(ci + 1, k)
  }
  return go(0, 0)
}

export function buildCiteIndex(input: {
  citations?: ChunkUsed[] | null
  blocks?: MessageBlock[] | null
}): CiteSource[] {
  const byId = new Map<string, CiteSource>()
  const add = (documentId: string | undefined, title: string, passage?: ChunkUsed) => {
    if (!documentId || !title) return
    let source = byId.get(documentId)
    if (!source) {
      source = { documentId, title, keys: [], sections: new Map(), sectionStates: new Map(), quoteStates: new Map() }
      byId.set(documentId, source)
    }
    source.keys = [...new Set([...source.keys, ...nameKeys(title)])].sort((a, b) => b.length - a.length)
    const words = nameWords(title)
    if (words.length >= 2) (source.names ??= []).push(words)
    if (passage) {
      source.passage = source.passage ?? passage
      const key = sectionKey(passage.section || '')
      // An Act's contents page is indexed under each section's number too, as a
      // line or two. The section itself is the fuller passage: open that one.
      const held = key ? source.sections.get(key) : undefined
      const size = (c?: ChunkUsed) => (c?.content_preview || '').length
      if (key && (!held || (size(held) < 200 && size(passage) > size(held)))) source.sections.set(key, passage)
    }
  }
  for (const c of input.citations || []) {
    add(c.document_id, c.act_name || '', c)
    const source = c.document_id ? byId.get(c.document_id) : undefined
    if (source) {
      noteLaw(source, c.law_status)
      noteSection(source, c.section, c.section_state)
    }
  }
  for (const b of input.blocks || []) {
    if (b.kind !== 'citation_audit') continue
    for (const v of (b.citations || []) as CitationVerdict[]) {
      if (v.status !== 'verified' || !v.document_id) continue
      add(v.document_id, v.title || v.text || '')
      // The answer's own wording ("Children's Code Act No. 12 of 2022") is
      // what the reader sees, so match on that too.
      const source = byId.get(v.document_id)
      if (source && v.text) source.keys = [...new Set([...source.keys, ...nameKeys(v.text)])].sort((a, b) => b.length - a.length)
      if (source) {
        noteLaw(source, v.law_status)
        for (const d of v.section_status || []) noteSection(source, d.section, d.status)
        for (const q of v.quotes || []) {
          const key = sectionKey(q.section || '')
          if (key && (q.status === 'not_found' || q.status === 'elsewhere')) {
            source.quoteStates.set(key, q.status === 'not_found' ? 'quote-not-found' : 'quote-elsewhere')
          }
        }
        const t = v.treatment?.[0]
        if (t && !v.treatment_acknowledged) source.caseFlag = CASE_FLAG[t.treatment] ?? 'case-departed'
      }
    }
  }
  return [...byId.values()]
}

function matchByName(name: string, sources: CiteSource[]): CiteSource | undefined {
  const n = norm(name).replace(/^the /, '')
  if (!n || n.length < 3) return undefined
  let best: { source: CiteSource; score: number } | undefined
  // "Employment Code (Shop Workers) Order, 2023" is not the Employment Code
  // Act: an Order, Regulations or Rules only match a source that is one too.
  const kind = /\b(order|regulations|rules)\b/.exec(n)?.[1]
  for (const source of sources) {
    for (const key of source.keys) {
      if (kind && !key.includes(kind)) continue
      const hit = key === n ? key.length + 2 : n.includes(key) || key.includes(n) ? Math.min(key.length, n.length) : 0
      const better = hit > (best?.score ?? 0) || (hit > 0 && hit === best?.score && best.source.law === 'repealed' && source.law !== 'repealed')
      if (better) best = { source, score: hit }
    }
  }
  if (best && best.score >= 4) return best.source
  // "Anti-GBV Act", "ECTA 2021": a short form of exactly one source's name.
  const cited = nameWords(name)
  const short = sources.filter((source) => (source.names || []).some((words) => abbreviates(cited, words)))
  return short.length === 1 ? short[0] : undefined
}

const SECTION_IN = /\b(?:sections?|ss?\.|art(?:icle)?s?\.?|orders?|rules?|regulations?|reg\.)\s*(\d+[a-z]?)/i
/** "Order VII r.5": the rules of court number their Orders in Roman numerals. */
const ORDER_IN = /\bOrders?\s+([IVXLC]{1,7})\b/
const PAGE_IN = /\b(?:pp?\.|pages?)\s*(\d{1,4})/i
/** Draft placeholders and bare years are not citations. */
const NOT_A_CITE = /^(?:\d{4}|[A-Z][A-Z \-/]{2,}|x{1,3})$/

export interface CiteLink { documentId: string; title: string; page?: number; section?: string }

/** What a bracket's contents point at, given the sources and the Act in hand. */
export function resolveCite(
  inner: string,
  sources: CiteSource[],
  current?: CiteSource,
): { link: CiteLink; source: CiteSource } | undefined {
  const raw = inner.trim()
  if (!raw || NOT_A_CITE.test(raw)) return undefined
  const orderAt = ORDER_IN.exec(raw)
  const sectionAt = orderAt ? null : SECTION_IN.exec(raw)
  const pageAt = PAGE_IN.exec(raw)
  const section = sectionAt?.[1]
  const page = pageAt?.[1]
  // The name is whatever stands before the section or page reference.
  const cut = Math.min(sectionAt?.index ?? raw.length, pageAt?.index ?? raw.length, orderAt?.index ?? raw.length)
  const namePart = raw.slice(0, cut).replace(/[,;:\s]+$/, '')
  const named = matchByName(namePart, sources)
  const hasName = /[a-z]{3}/i.test(namePart)
  // A named citation that matches nothing must not borrow the Act in hand:
  // "[Subordinate Courts Act, Section 38]" is not the Act we just quoted.
  // An Order belongs to rules of court. With no rules named, it binds to the
  // Act in hand only if that is a set of rules, or to the one set this answer used.
  const isRules = (c?: CiteSource) => !!c && c.keys.some((k) => /\brules\b/.test(k))
  const rules = sources.filter(isRules)
  const forOrder = isRules(current) ? current : rules.length === 1 ? rules[0] : undefined
  const chosen = named ?? (!hasName ? (orderAt ? forOrder : section || page ? current : undefined) : undefined)
  if (!chosen) return undefined
  const passage = section ? chosen.sections.get(section.toLowerCase()) : undefined
  return {
    source: chosen,
    link: {
      documentId: chosen.documentId,
      title: chosen.title,
      section,
      page: passage?.page_start ?? (page ? Number(page) : undefined),
    },
  }
}


const BRACKET = /\[([^[\]]{2,160})\]/g

interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

/**
 * Rewrites resolvable citations into `<a href="cite:...">`, which the message
 * renders as a button. Written by hand rather than with unist-util-visit so
 * the app keeps its dependency list short.
 */
/** "doc-id|[s.12(1)]|0": the n-th time this answer cites this text to this document. */
export function supportKey(documentId: string, cite: string, n: number): string {
  return `${documentId}|${cite.replace(/\s+/g, ' ').trim()}|${n}`
}

/**
 * Support flags by key, and how many times each (document, citation) pair was
 * cited in the blocks before this one. Copied on every pass, so drawing the
 * same block twice gives the same keys.
 */
export interface SupportMarks { flags: Map<string, string>; base: Map<string, number> }

export function rehypeCiteLinks(sources: CiteSource[], support?: SupportMarks) {
  return () => (tree: HastNode) => {
    if (!sources.length) return
    const seen = new Map(support?.base ?? [])
    let current: CiteSource | undefined
    // Longest first: "Employment Code Act" must win over "Employment Act".
    const names = sources
      .flatMap((s) => s.keys.map((k) => ({ key: k, source: s })))
      .filter(({ key }) => key.length >= 6 && key.includes(' '))
      // Longest first, and law in force before a repealed Act of the same name:
      // the first name found at a position wins it.
      .sort((a, b) => b.key.length - a.key.length || Number(a.source.law === 'repealed') - Number(b.source.law === 'repealed'))

    const trackNames = (text: string, upto: number) => {
      const hay = norm(text.slice(0, upto))
      let last: { at: number; source: CiteSource } | undefined
      for (const { key, source } of names) {
        const at = hay.lastIndexOf(key)
        // A shorter name at the same spot ("companies act" inside "companies act
        // no 10 of 2017") must not take it from the longer one.
        if (at >= 0 && at > (last?.at ?? -1)) last = { at, source }
      }
      if (last) current = last.source
    }

    const splitText = (value: string): HastNode[] => {
      const out: HastNode[] = []
      let cursor = 0
      for (const m of value.matchAll(BRACKET)) {
        const at = m.index ?? 0
        trackNames(value, at)
        const resolved = resolveCite(m[1], sources, current)
        if (!resolved) continue
        current = resolved.source
        let supportWhy: string | undefined
        if (support) {
          const base = `${resolved.link.documentId}|${m[0].replace(/\s+/g, ' ').trim()}`
          const n = seen.get(base) ?? 0
          seen.set(base, n + 1)
          supportWhy = support.flags.get(supportKey(resolved.link.documentId, m[0], n))
        }
        if (at > cursor) out.push({ type: 'text', value: value.slice(cursor, at) })
        out.push({
          type: 'element',
          tagName: 'a',
          properties: {
            // No href: react-markdown strips an unknown scheme, and a citation
            // opens the in-app viewer rather than navigating anywhere.
            'data-cite': resolved.link.documentId,
            'data-page': resolved.link.page ? String(resolved.link.page) : undefined,
            // No passage of this section was retrieved: the page is looked up on tap.
            'data-section': !resolved.link.page && resolved.link.section ? resolved.link.section : undefined,
            'data-title': resolved.link.title,
            'data-status': citeStatus(resolved.source, resolved.link.section),
            'data-support': supportWhy,
            className: ['cp-cite'],
          },
          children: [{ type: 'text', value: m[0] }],
        })
        cursor = at + m[0].length
      }
      if (!out.length) return [{ type: 'text', value }]
      trackNames(value, value.length)
      if (cursor < value.length) out.push({ type: 'text', value: value.slice(cursor) })
      return out
    }

    const walk = (node: HastNode) => {
      if (!node.children) return
      if (node.type === 'element' && ['a', 'code', 'pre'].includes(node.tagName || '')) return
      const out: HastNode[] = []
      for (const child of node.children) {
        if (child.type === 'text') out.push(...splitText(child.value || ''))
        else {
          walk(child)
          out.push(child)
        }
      }
      node.children = out
    }
    walk(tree)
  }
}
