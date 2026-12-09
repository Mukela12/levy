/**
 * The sentences an answer backs with a citation, for the support check.
 *
 * Built with the same linker the reader sees, so a claim is checked against
 * exactly the document and section its link opens. Keys count each
 * (document, citation text) pair in order, which is how the rendered answer
 * finds them again.
 */
import { rehypeCiteLinks, supportKey, type CiteSource } from '@/lib/cite-links'

export interface SupportClaim {
  key: string
  sentence: string
  document_id: string
  section?: string
  page?: number
  cite: string
  title?: string
}

interface Node { type: string; value?: string; properties?: Record<string, unknown>; children?: Node[] }

const SECTION_IN = /\b(?:sections?|ss?\.|art(?:icle)?s?\.?|regulations?|reg\.)\s*(\d+[a-z]?)/i

/** The sentence that ends where the citation starts, without markdown marks. */
export function sentenceBefore(text: string): string {
  const line = text.slice(text.lastIndexOf('\n') + 1).replace(/\*\*|__|`/g, '')
  const cut = Math.max(line.lastIndexOf('. '), line.lastIndexOf('] '), line.lastIndexOf('].'))
  const raw = cut >= 0 && line.length - cut > 40 ? line.slice(cut + 2) : line
  return raw.replace(/^[\s\-*•|>#\d.]+/, '').replace(/[\s(,;:]+$/, '').trim()
}

export function supportClaims(content: string, sources: CiteSource[], limit = 12): SupportClaim[] {
  if (!content || !sources.length) return []
  const text = content.replace(/```[\s\S]*?```/g, '')
  const tree: Node = { type: 'root', children: [{ type: 'element', children: [{ type: 'text', value: text }] }] }
  rehypeCiteLinks(sources)()(tree as never)
  const seen = new Map<string, number>()
  const out: SupportClaim[] = []
  let before = ''
  for (const node of tree.children?.[0]?.children ?? []) {
    if (node.type === 'text') { before += node.value ?? ''; continue }
    const cite = node.children?.[0]?.value ?? ''
    const documentId = String(node.properties?.['data-cite'] ?? '')
    const base = `${documentId}|${cite.replace(/\s+/g, ' ').trim()}`
    const n = seen.get(base) ?? 0
    seen.set(base, n + 1)
    const sentence = sentenceBefore(before)
    before += cite
    const section = SECTION_IN.exec(cite)?.[1]
    const page = Number(node.properties?.['data-page']) || undefined
    // Only what can be read against a section or a page, and only real sentences.
    if (!documentId || sentence.length < 40 || (!section && !page)) continue
    out.push({ key: supportKey(documentId, cite, n), sentence: sentence.slice(0, 700), document_id: documentId, section, page, cite, title: String(node.properties?.['data-title'] ?? '') })
    if (out.length >= limit) break
  }
  return out
}

/** Add this block's citations to the running count (the same count supportClaims keys by). */
export function countCites(text: string, sources: CiteSource[], into: Map<string, number>): void {
  if (!text || !sources.length) return
  const tree: Node = { type: 'root', children: [{ type: 'element', children: [{ type: 'text', value: text.replace(/```[\s\S]*?```/g, '') }] }] }
  rehypeCiteLinks(sources)()(tree as never)
  for (const node of tree.children?.[0]?.children ?? []) {
    if (node.type === 'text') continue
    const base = `${String(node.properties?.['data-cite'] ?? '')}|${(node.children?.[0]?.value ?? '').replace(/\s+/g, ' ').trim()}`
    into.set(base, (into.get(base) ?? 0) + 1)
  }
}

