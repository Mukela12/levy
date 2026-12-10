'use client'

/**
 * Deadlines and limitation periods (backend services/deadlines.py, tool
 * `calculate_deadline`). Every date is counted server-side under s.35 of the
 * Interpretation and General Provisions Act and the court's own weekend rule.
 * The card leads with the safe date, then the last day in law where a rule
 * moves it later, then how it was counted and the rule itself.
 */

import { useState } from 'react'
import { CalendarClock, ChevronDown, ChevronUp } from 'lucide-react'
import type { DeadlineBreakdown, DeadlineItem, PayrollFlag } from '@/lib/api'

function day(iso?: string): string {
  if (!iso) return ''
  const d = new Date(`${iso}T00:00:00`)
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })
}

function short(iso: string): string {
  const d = new Date(`${iso}T00:00:00`)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

function left(it: DeadlineItem): { text: string; cls: string } | null {
  const n = it.days_left
  switch (it.status) {
    case 'passed':
      return { text: 'Passed', cls: 'is-contested' }
    case 'today':
      return { text: 'Today', cls: 'is-contested' }
    case 'last_day_only':
      return { text: 'Last day only', cls: 'is-contested' }
    case 'not_yet_open':
      return { text: 'Not open yet', cls: 'is-check' }
    case 'upcoming':
      return n === undefined ? null : { text: n === 1 ? '1 day left' : `${n} days left`, cls: n <= 7 ? 'is-conditional' : 'is-check' }
    default:
      return null
  }
}

export function DeadlineCard({ breakdown }: { breakdown: DeadlineBreakdown }) {
  const [expanded, setExpanded] = useState(true)
  const b = breakdown
  const done = b.items.filter((it) => !it.error)
  const next = done.find((it) => it.status !== 'passed') ?? done[0]
  const who = b.items.length === 1 ? (b.items[0].label ?? b.items[0].rule) : `${b.items.length} deadlines`

  return (
    <section className="pay-card" aria-label="Deadline">
      <button type="button" className="pay-head" onClick={() => setExpanded((v) => !v)} aria-expanded={expanded}>
        <span className="pay-icon"><CalendarClock size={14} /></span>
        <span className="pay-title">
          <span className="pay-kicker">Deadline</span>
          <span className="pay-who">{who}</span>
        </span>
        {next?.file_by && <span className="pay-chip">File by {short(next.file_by)}</span>}
        <span className="pay-chevron">{expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}</span>
      </button>

      {expanded && (
        <div className="pay-body">
          <Flags flags={b.flags} />
          {b.needs_input.length > 0 && (
            <p className="pay-needs">Still needed: {b.needs_input.join('; ')}</p>
          )}
          {done.map((it, i) => <Item key={i} it={it} />)}
          {b.declared_holidays.length > 0 && (
            <p className="pay-note">
              Declared holidays counted: {b.declared_holidays.map((h) => `${h.name} (${day(h.date)})`).join(', ')}.
            </p>
          )}
          {b.assumptions.length > 0 && (
            <details className="pay-more">
              <summary>Method and assumptions</summary>
              <ul>
                {b.assumptions.map((a, i) => <li key={i}>{a}</li>)}
                <li>{b.counting_basis}.</li>
              </ul>
            </details>
          )}
          <p className="pay-disclaimer">{b.disclaimer}</p>
        </div>
      )}
    </section>
  )
}

function Item({ it }: { it: DeadlineItem }) {
  const tag = left(it)
  const later = it.last_day && it.file_by && it.last_day !== it.file_by
  return (
    <div className="pay-group">
      <h4>{it.label}</h4>
      <div className="pay-line">
        <div className="pay-row-main">
          <span className="pay-item">
            File by
            {tag && <span className={`pay-tag ${tag.cls}`}>{tag.text}</span>}
          </span>
          <span className="pay-amount">{day(it.file_by)}</span>
        </div>
        <div className="pay-formula">{it.period} from {it.from}, {day(it.start_date)}</div>
      </div>
      {later && (
        <div className="pay-line">
          <div className="pay-row-main">
            <span className="pay-item">Last day in law</span>
            <span className="pay-amount">{day(it.last_day)}</span>
          </div>
        </div>
      )}
      {it.earliest && (
        <div className="pay-line">
          <div className="pay-row-main">
            <span className="pay-item">Not before</span>
            <span className="pay-amount">{day(it.earliest)}</span>
          </div>
        </div>
      )}
      <div className="pay-basis">{it.basis}</div>
      {(it.notes?.length ?? 0) > 0 && (
        <ul className="pay-flags">
          {it.notes!.map((n, i) => <li key={i} className="pay-flag is-info"><span>{n}</span></li>)}
        </ul>
      )}
      {(it.steps?.length ?? 0) > 0 && (
        <details className="pay-more">
          <summary>How it was counted</summary>
          <ul>{it.steps!.map((s, i) => <li key={i}>{s}</li>)}</ul>
        </details>
      )}
    </div>
  )
}

function Flags({ flags }: { flags: PayrollFlag[] }) {
  if (!flags.length) return null
  return (
    <ul className="pay-flags">
      {flags.map((f, i) => (
        <li key={i} className={`pay-flag is-${f.severity}`}>
          <span>{f.message}</span>
        </li>
      ))}
    </ul>
  )
}
