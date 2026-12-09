/**
 * The scope note under a research answer, in words.
 *
 * The server sends counts built from the turn's own tool calls; this turns
 * them into two or three short sentences. It states only what was done: a
 * search hit is not "read", and a ZambiaLII summary is not a judgment.
 */
import type { ScopeNote } from '@/lib/api'

const PLACE: Record<string, string> = {
  library: 'Levy’s library',
  index: 'ZambiaLII’s index of judgments',
  official: 'official sites',
  web: 'the web',
}

function list(items: string[]): string {
  if (items.length <= 1) return items[0] || ''
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export interface ScopeLines {
  /** Where Levy looked and what it read. */
  did: string[]
  /** Known holes that bear on the question: what to check by hand. */
  gaps: string[]
}

export function scopeLines(note: ScopeNote | null | undefined): ScopeLines | null {
  if (!note || !Array.isArray(note.searched)) return null
  const places = note.searched.map((p) => PLACE[p]).filter(Boolean)
  if (!places.length) return null
  const did = [`Searched ${list(places)}.`]
  const read: string[] = []
  if (note.library_docs) read.push(`passages from ${count(note.library_docs, 'library document', 'library documents')}`)
  if (note.official_pages) read.push(count(note.official_pages, 'official page', 'official pages'))
  if (note.other_pages) read.push(count(note.other_pages, 'other web page', 'other web pages'))
  if (read.length) did.push(`Read ${list(read)}.`)
  else if (!note.summaries) did.push('Nothing was read in full.')
  if (note.summaries) {
    did.push(`${count(note.summaries, 'case was', 'cases were')} read as a ZambiaLII summary, not the full judgment.`)
  }
  if (note.failed_reads) did.push(`${count(note.failed_reads, 'page', 'pages')} could not be opened.`)
  const gaps = (Array.isArray(note.gaps) ? note.gaps : []).map((g) => String(g?.text || '').trim()).filter(Boolean)
  return { did, gaps }
}
