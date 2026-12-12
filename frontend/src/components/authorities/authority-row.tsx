'use client'

import Link from 'next/link'
import { ArrowUpRight } from 'lucide-react'
import type { SheetRow } from '@/lib/authority-sheet'

/** One checked authority, as the /authorities page and a Matter show it. */
export function AuthorityRow({ row, index, onOpen, source }: {
  row: SheetRow
  index: number
  onOpen: () => void
  /** Where a Matter cited it: the chat or draft, linked. */
  source?: { label: string; href?: string } | null
}) {
  return (
    <li className="cp-ac-row" style={{ '--i': Math.min(index, 8) } as React.CSSProperties}>
      <div className="cp-ac-row-top">
        <span className={'cp-ac-chip is-' + row.tone + (row.serious ? ' is-serious' : '')}>{row.label}</span>
        <span className="cp-ac-kind">{row.kind === 'case' ? 'Case' : 'Legislation'}{row.mentions > 1 ? ` · cited ${row.mentions} times` : ''}</span>
      </div>
      <h3>{row.cited}</h3>
      <p className="cp-ac-detail">{row.detail}</p>
      {row.context && <blockquote>{row.context}</blockquote>}
      {(row.open || row.link || source) && (
        <div className="cp-ac-links">
          {row.open && <button type="button" onClick={onOpen}>{row.open.label}</button>}
          {row.link && <a href={row.link.href} target="_blank" rel="noopener noreferrer">{row.link.label} <ArrowUpRight aria-hidden="true" /></a>}
          {source && (source.href ? <Link href={source.href}>{source.label}</Link> : <span className="cp-ac-from">{source.label}</span>)}
        </div>
      )}
    </li>
  )
}
