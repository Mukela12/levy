'use client'

/**
 * A scripted conversation for looking at the chat screen without calling the
 * API: the real conversation view fed sample messages on a timer, so the tool
 * steps, the streaming answer, the sources and the follow-up turn can all be
 * watched and photographed. Development only (see the route beside it). The
 * law in the samples is illustrative and is never shown to a visitor.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { CanopyConversation, CanopyConversationSkeleton } from '../conversation'
import { SCENES } from '../scene-collection'
import { writePreference } from '../scene-store'
import type { Message } from '@/components/chat/chat-stream-context'
import type { ToolCallView } from '@/components/chat/tool-call-card'
import type { MessageBlock } from '@/components/chat/chat-message'
import type { ChunkUsed } from '@/lib/api'

type Tool = { name: string; input: Record<string, unknown>; ms: number; fail?: boolean; db?: ToolCallView['db']; web?: ToolCallView['web'] }
interface Turn {
  question: string
  attachments?: Array<{ id: string; title: string }>
  thinkMs?: number
  tools: Tool[]
  text?: string
  /** Blocks appended once the text has finished (scope, audit, question card). */
  after?: MessageBlock[]
  citations?: ChunkUsed[]
  error?: string
}

const passage = (id: string, doc: string, act: string, section: string, page: number, preview: string, extra: Partial<ChunkUsed> = {}): ChunkUsed =>
  ({ id, document_id: doc, act_name: act, section, part: '', page_start: page, page_end: page, similarity: 0.82, content_preview: preview, ...extra }) as ChunkUsed

const PENAL = passage('c1', 'doc-penal', 'Penal Code Act', '14', 21, 'A person under the age of twelve years is not criminally responsible for any act or omission.')
const PENAL_AMEND = passage('c2', 'doc-penal-2022', 'Penal Code (Amendment) Act No. 13 of 2022', '3', 2, 'Section 14 of the principal Act is amended by the deletion of the word "eight" and the substitution therefor of the word "twelve".')
const CODE_73 = passage('c3', 'doc-eca', 'Employment Code Act No. 3 of 2019', '73', 58, 'An employer shall, at the end of a long-term contract period, pay an employee gratuity at a rate of not less than twenty-five percent of the employee\u2019s basic pay earned during the contract period.')
const CODE_54 = passage('c4', 'doc-eca', 'Employment Code Act No. 3 of 2019', '54', 44, 'Where a contract of employment is terminated, the employer shall pay the employee the dues owing within the period specified.')
const ILRA_85 = passage('c5', 'doc-ilra', 'Industrial and Labour Relations Act', '85', 61, 'The Court shall not consider a complaint or an application unless the complainant presents the complaint within ninety days of exhausting the administrative channels available.')
const OLD_ACT = passage('c6', 'doc-ea', 'Employment Act', '26', 19, 'Repealed by the Employment Code Act, 2019.', { law_status: 'repealed' })

const audit = (...rows: Array<[string, string, string]>): MessageBlock =>
  ({ kind: 'citation_audit', citations: rows.map(([text, id, title]) => ({ text, kind: 'statute', status: 'verified', document_id: id, title })) }) as MessageBlock

const SIMPLE: Turn = {
  question: 'What is the age of criminal responsibility in Zambia?',
  tools: [
    { name: 'search_corpus', input: { query: 'age of criminal responsibility' }, ms: 1100, db: [{ act_name: 'Penal Code Act', section: '14', page_start: 21 }] },
    { name: 'pdf_extract_pages', input: { title: 'Penal Code Act, section 14' }, ms: 900 },
    { name: 'search_corpus', input: { query: 'Penal Code amendment section 14 twelve years' }, ms: 1000, db: [{ act_name: 'Penal Code (Amendment) Act No. 13 of 2022', section: '3', page_start: 2 }] },
  ],
  text: `**A child under 12 cannot be held criminally responsible in Zambia.** The Penal Code Act sets the age [Penal Code Act, s. 14], and it was raised from eight to twelve in 2022 [Penal Code (Amendment) Act No. 13 of 2022, s. 3].

## Why older copies say something else

Printed copies of the Penal Code from before 2022 still show the earlier, lower age. If you are reading one, check that it carries the 2022 amendment before you rely on it.

## What to do next

1. Confirm the child's date of birth from a birth record or an under-five clinic card.
2. If a child under 12 has been charged, raise the section with the court at the first appearance [Penal Code Act, s. 14].
3. Ask a lawyer or the Legal Aid Board to attend with the family.`,
  citations: [PENAL, PENAL_AMEND],
  after: [
    audit(['Penal Code Act', 'doc-penal', 'Penal Code Act'], ['Penal Code (Amendment) Act No. 13 of 2022', 'doc-penal-2022', 'Penal Code (Amendment) Act No. 13 of 2022']),
    { kind: 'scope', searched: ['library'], library_docs: 2 } as MessageBlock,
  ],
}

const FOLLOW_UP: Turn = {
  question: 'Does that mean a 13-year-old can be charged like an adult?',
  thinkMs: 1400,
  tools: [
    { name: 'search_corpus', input: { query: 'child over twelve under fourteen capacity to know' }, ms: 1200, db: [{ act_name: 'Penal Code Act', section: '14', page_start: 21 }] },
  ],
  text: `No. A 13-year-old can be charged, but not treated like an adult.

- **Capacity has to be proved.** A child between 12 and 14 is only responsible if the prosecution shows the child knew the act was wrong [Penal Code Act, s. 14].
- **The case goes to a juvenile court.** The hearing is closed to the public and the child's name is not published.
- **Prison is the last resort.** The court looks first at orders that keep the child at home or in school.`,
  citations: [PENAL],
  after: [audit(['Penal Code Act', 'doc-penal', 'Penal Code Act']), { kind: 'scope', searched: ['library'], library_docs: 1 } as MessageBlock],
}

const RESEARCH: Turn = {
  question: 'My employer ended my fixed-term contract after 3 years and has not paid my gratuity. What am I owed and how do I claim it?',
  attachments: [{ id: 'a1', title: 'Contract of employment 2023.pdf' }],
  tools: [
    { name: 'search_corpus', input: { query: 'gratuity long-term contract end of contract' }, ms: 1000, db: [{ act_name: 'Employment Code Act No. 3 of 2019', section: '73', page_start: 58 }] },
    { name: 'pdf_extract_pages', input: { title: 'Employment Code Act No. 3 of 2019, section 73' }, ms: 800 },
    { name: 'search_corpus', input: { query: 'payment of dues on termination period' }, ms: 900, db: [{ act_name: 'Employment Code Act No. 3 of 2019', section: '54', page_start: 44 }] },
    { name: 'web_search', input: { query: 'Labour Commissioner complaint form Zambia' }, ms: 1300, fail: true },
    { name: 'gov_search', input: { query: 'Ministry of Labour complaint procedure' }, ms: 1100, web: [{ title: 'Lodging a labour complaint', url: 'https://www.mlss.gov.zm/complaints', domain: 'mlss.gov.zm' }] },
    { name: 'search_corpus', input: { query: 'ninety days complaint Industrial Relations Division' }, ms: 900, db: [{ act_name: 'Industrial and Labour Relations Act', section: '85', page_start: 61 }] },
    { name: 'read_court_rule', input: { title: 'Industrial Relations Court Rules, rule 4' }, ms: 800 },
  ],
  text: `**You are owed gratuity of at least 25% of the basic pay you earned over the three years**, on top of your final salary and any leave days you did not take. The Employment Code Act makes this a duty, not a favour, at the end of a long-term contract [Employment Code Act No. 3 of 2019, s. 73].

## What the law says

> An employer shall, at the end of a long-term contract period, pay an employee gratuity at a rate of not less than twenty-five percent of the employee's basic pay earned during the contract period.

A long-term contract is one for more than twelve months, so a three-year contract qualifies. Your final dues must also be paid when the contract ends [s. 54]. The older rule no longer applies [Employment Act, s. 26].

## What you can claim

| Item | How it is worked out | Where it comes from |
| --- | --- | --- |
| Gratuity | 25% of basic pay earned over the contract | [Employment Code Act No. 3 of 2019, s. 73] |
| Final month's pay | Basic pay and allowances up to the last day | Your contract |
| Unused leave | Days not taken, at your daily rate | Your contract and payslips |

For example, on a basic salary of K6,000 a month, three years is K216,000 of basic pay, so the gratuity is at least **K54,000**.

## How to claim it

1. **Write to your employer.** Ask for the gratuity in writing, state the amount and give a date, for example 14 days. Keep a copy.
2. **Go to the labour office.** If the date passes, take your contract, payslips and the letter to the nearest labour office. A labour officer can call the employer to a meeting.
3. **File in court if that fails.** A complaint goes to the Industrial Relations Division of the High Court. You have ninety days after the labour office process ends [Industrial and Labour Relations Act, s. 85].

## Before you rely on this

- Check your contract for a higher gratuity rate. The Act sets a floor, and many contracts give more.
- I could not open the Ministry's complaint form online, so ask the labour office for the current one.`,
  citations: [CODE_73, CODE_54, ILRA_85, OLD_ACT],
  after: [
    audit(
      ['Employment Code Act No. 3 of 2019', 'doc-eca', 'Employment Code Act No. 3 of 2019'],
      ['Industrial and Labour Relations Act', 'doc-ilra', 'Industrial and Labour Relations Act'],
      ['Employment Act', 'doc-ea', 'Employment Act'],
    ),
    { kind: 'scope', searched: ['library', 'official'], library_docs: 3, official_pages: 1, failed_reads: 1 } as MessageBlock,
  ],
}

const ASK: Turn = {
  question: 'Draft a demand letter for an unpaid invoice.',
  thinkMs: 900,
  tools: [{ name: 'suggest_templates', input: { query: 'letter of demand unpaid invoice' }, ms: 1000 }],
  text: 'I can draft that. One thing changes the letter.',
  after: [{ kind: 'ask_user', id: 'q1', question: 'Who is the letter from?', options: ['Me, as an individual', 'My company', 'A law firm acting for the creditor'], allow_free_text: true } as MessageBlock],
}

const FAILED: Turn = {
  question: 'Summarise the Cyber Security Act for me.',
  thinkMs: 1200,
  tools: [{ name: 'search_corpus', input: { query: 'Cyber Security Act' }, ms: 1400, fail: true }],
  error: 'Levy could not finish this answer because the connection dropped. Your question is saved. Send it again to retry.',
}

// Everything that tends to break a layout, in one exchange.
const STRESS: Turn = {
  question: 'Can you check https://www.parliament.gov.zm/sites/default/files/documents/acts/The%20Employment%20Code%20Act%20No.%203%20of%202019_0.pdf and tell me whether clause 14.3(b)(ii) of my contract (Supercalifragilisticexpialidocious_Holdings_Limited_Fixed_Term_Agreement_FINAL_v7_signed) is enforceable, and also whether the non-compete, the 90 day notice, the training bond and the deduction for the laptop are lawful, because my manager says they all are?',
  attachments: [{ id: 's1', title: 'Supercalifragilisticexpialidocious_Holdings_Limited_Fixed_Term_Agreement_FINAL_v7_signed.pdf' }, { id: 's2', title: 'Payslip.pdf' }, { id: 's3', title: 'Letter of termination dated 3 November.docx' }],
  thinkMs: 600,
  tools: [
    { name: 'search_corpus', input: { query: 'restraint of trade non-compete employment enforceability reasonableness public interest Zambia' }, ms: 500, db: [{ act_name: 'Employment Code Act No. 3 of 2019', section: '53' }, { act_name: 'Industrial and Labour Relations (Amendment) Act No. 8 of 2008', section: '85A' }, { act_name: 'Competition and Consumer Protection Act No. 24 of 2010', section: '8' }, { act_name: 'Minimum Wages and Conditions of Employment (General) Order, Statutory Instrument No. 48 of 2023' }] },
    { name: 'pdf_extract_pages', input: { title: 'Employment Code Act No. 3 of 2019, sections 53, 54, 68, 69, 73 and the Third Schedule' }, ms: 500 },
    { name: 'web_fetch', input: { url: 'https://www.parliament.gov.zm/sites/default/files/documents/acts/The%20Employment%20Code%20Act.pdf' }, ms: 500, fail: true },
    { name: 'search_case_law', input: { query: 'restraint of trade' }, ms: 400, db: [{ act_name: 'Zambia Consolidated Copper Mines Investment Holdings Plc v Woodgate Holdings Limited' }, { act_name: 'Attorney General v Achiume' }, { act_name: 'Wilson Masauso Zulu v Avondale Housing Project Limited' }], web: [{ title: 'Judiciary of Zambia cause list', domain: 'judiciary.gov.zm' }] },
    { name: 'read_court_rule', input: { title: 'Industrial Relations Court Rules, rule 4' }, ms: 400 },
    { name: 'calculate_payroll', input: {}, ms: 400 },
  ],
  text: `**Three of the four terms are open to challenge.** The notice period is lawful [Employment Code Act No. 3 of 2019, s. 53].

## The terms, one by one

| Term in your contract | What the law says | Likely outcome | Where it comes from | What to keep as evidence |
| --- | --- | --- | --- | --- |
| Non-compete for 24 months across the whole of Zambia | A restraint must be reasonable in time, area and scope | Unlikely to be enforced as written | Common law, applied by the Industrial Relations Division | The contract, your job description |
| Deduction for the laptop | Deductions are limited to those the Act lists | Unlawful without your written consent | [Employment Code Act No. 3 of 2019, s. 68] | Payslips showing the deduction |
| Training bond of K85,000 | Must reflect the real cost and reduce over time | Open to challenge | Common law on penalties | Invoices for the training |

1. Write to the employer and ask for the basis of each deduction.
   - Keep a copy.
   - Send it by email as well as by hand, to the address in clause 22: human.resources.department@supercalifragilisticexpialidociousholdings.co.zm
2. If nothing changes in 14 days, complain to the labour office.

\`\`\`
Gratuity = 25% x basic pay earned over the contract = 0.25 x (K6,000 x 36 months) = K54,000.00 before tax, payable at the end of the contract period
\`\`\`

> Subject to this Act, an employer shall not make any deduction from the wages of an employee except as provided under this section.

Reference: https://www.parliament.gov.zm/sites/default/files/documents/acts/The%20Employment%20Code%20Act%20No.%203%20of%202019_0.pdf`,
  citations: [passage('s-1', 'doc-eca', 'Employment Code Act No. 3 of 2019', '53', 44, 'Notice of termination.'), passage('s-2', 'doc-eca', 'Employment Code Act No. 3 of 2019', '68', 52, 'Deductions from wages.')],
}

// draw_diagram samples: one of each drawing, plus inputs that go wrong, to see every fallback.
const dg = (id: string, diagram: unknown) => ({ kind: 'diagram', toolCallId: id, diagram }) as MessageBlock
const drew = (ms = 700): Tool => ({ name: 'draw_diagram', input: {}, ms })
const DIAGRAMS: Turn[] = [
  { question: 'Put the dates of my dismissal in order and show me the deadline.', tools: [drew()], text: 'Here are the dates in order. The complaint was filed inside the ninety days.',
    after: [dg('d1', { type: 'timeline', title: 'Your dismissal, in order', events: [
      { date: '2021-02-03', label: 'Employed' }, { date: '2024-03-14', label: 'Written warning' }, { date: '2024-09-02', label: 'Suspended' },
      { date: '2024-09-19', label: 'Disciplinary hearing' }, { date: '2024-09-30', label: 'Dismissed' }, { date: '2024-10-07', label: 'Appeal lodged' },
      { date: '2024-10-28', label: 'Appeal dismissed', note: 'The ninety days start here' }, { date: '2024-12-20', label: 'Complaint filed', note: 'Industrial Relations Division' },
      { date: '2025-01-26', label: 'Last day to file', kind: 'deadline' }] })] },
  { question: 'How do I tell whether the dismissal was unfair?', tools: [drew()], text: 'Follow the questions from the top.',
    after: [dg('d2', { type: 'flow', title: 'Was the dismissal unfair?', nodes: [
      { id: 'a', label: 'Forbidden reason?', note: 'Pregnancy, union, complaint', kind: 'decision' }, { id: 'auto', label: 'Automatically unfair', kind: 'outcome_bad' },
      { id: 'b', label: 'Valid reason given?', kind: 'decision' }, { id: 'c', label: 'What is it about?', kind: 'decision' },
      { id: 'd', label: 'Heard before the decision?', kind: 'decision' }, { id: 'e', label: 'Consulted, redundancy steps followed?', kind: 'decision' },
      { id: 'bad', label: 'Likely unfair', kind: 'outcome_bad' }, { id: 'ok', label: 'Likely fair', kind: 'outcome_good' }],
      edges: [{ from: 'a', to: 'auto', label: 'yes' }, { from: 'a', to: 'b', label: 'no' }, { from: 'b', to: 'bad', label: 'no' }, { from: 'b', to: 'c', label: 'yes' },
        { from: 'c', to: 'd', label: 'conduct or capacity' }, { from: 'c', to: 'e', label: 'operations' }, { from: 'd', to: 'bad', label: 'no' }, { from: 'd', to: 'ok', label: 'yes' },
        { from: 'e', to: 'bad', label: 'no' }, { from: 'e', to: 'ok', label: 'yes' }] })] },
  { question: 'What are the steps to buy a house on state land, and who does each?', tools: [drew()], text: 'Seven steps. The seller carries the two that hold most sales up.',
    after: [dg('d3', { type: 'flow', title: 'Buying a house on state land', nodes: [
      { id: '1', label: 'Search at the Lands and Deeds Registry', actor: 'Buyer' }, { id: '2', label: 'Sign the contract of sale', note: 'Deposit paid', actor: 'Both' },
      { id: '3', label: "Get the State's consent to assign", actor: 'Seller', highlight: true }, { id: '4', label: 'Pay property transfer tax', note: 'ZRA clearance certificate', actor: 'Seller', highlight: true },
      { id: '5', label: 'Sign the assignment', note: 'Balance paid', actor: 'Both' }, { id: '6', label: 'Lodge for registration', actor: 'Buyer' }, { id: '7', label: 'New certificate of title', actor: 'Buyer', kind: 'outcome_good' }],
      edges: [{ from: '1', to: '2' }, { from: '2', to: '3' }, { from: '3', to: '4' }, { from: '4', to: '5' }, { from: '5', to: '6' }, { from: '6', to: '7' }] })] },
  { question: 'Show me the courts and where an appeal from each goes.', tools: [drew()], text: 'Appeals run upward.',
    after: [dg('d4', { type: 'hierarchy', title: 'Courts of Zambia and appeal routes', direction: 'up', nodes: [
      { id: 'lc', label: 'Local Courts', kind: 'court' }, { id: 'sub', label: 'Subordinate Courts', kind: 'court' }, { id: 'sc', label: 'Small Claims Court', kind: 'court' },
      { id: 'hc', label: 'High Court', note: 'General, Commercial, Industrial Relations, Family and Children', kind: 'court' }, { id: 'coa', label: 'Court of Appeal', kind: 'court' },
      { id: 'sup', label: 'Supreme Court', note: 'Final, non-constitutional', kind: 'court' }, { id: 'cc', label: 'Constitutional Court', note: 'Final on the Constitution', kind: 'court' }],
      edges: [{ from: 'lc', to: 'sub', label: 'appeal' }, { from: 'sub', to: 'hc', label: 'appeal' }, { from: 'sc', to: 'hc', label: 'appeal on law' }, { from: 'hc', to: 'coa', label: 'appeal' },
        { from: 'coa', to: 'sup', label: 'with leave' }, { from: 'hc', to: 'cc', label: 'constitutional questions' }] })] },
  { question: 'Who owes what to whom in this loan?', tools: [drew()], text: 'Each party, with what it owes and to whom.',
    after: [dg('d5', { type: 'relationship', title: 'The loan and its security', nodes: [
      { id: 'bank', label: 'Bank', kind: 'party' }, { id: 'bor', label: 'Borrower Ltd', kind: 'party' }, { id: 'phiri', label: 'Mr Phiri', note: 'Director', kind: 'party' },
      { id: 'ten', label: 'Tenant Co', kind: 'party' }, { id: 'ins', label: 'Insurer', kind: 'party' }],
      edges: [{ from: 'bank', to: 'bor', label: 'Lends K2,000,000' }, { from: 'bor', to: 'bank', label: 'Repays the loan; mortgages Stand 4521' }, { from: 'phiri', to: 'bank', label: 'Personal guarantee' },
        { from: 'bor', to: 'ten', label: 'Leases Stand 4521' }, { from: 'ten', to: 'bor', label: 'Pays rent' }, { from: 'ins', to: 'bank', label: 'Pays first on a loss (first loss payee)' }, { from: 'bor', to: 'ins', label: 'Pays premiums' }] })] },
  { question: 'How is the estate shared without a will?', tools: [drew()], text: 'The Intestate Succession Act fixes the shares.',
    after: [dg('d6', { type: 'shares', title: 'Shares of an intestate estate', shares: [
      { label: 'Children', percent: 50, note: 'Shared by age and need' }, { label: 'Surviving spouse', percent: 20 }, { label: 'Parents', percent: 20 }, { label: 'Other dependants', percent: 10 }] })] },
  { question: 'Now three inputs that go wrong, to see the fallbacks.', tools: [drew()], text: 'A timeline with a date Levy cannot read, a model that sent its own Graphviz, and an input with almost nothing in it.',
    after: [
      dg('d7', { type: 'timeline', title: 'Dates Levy cannot read', events: [{ date: 'March 2025', label: 'Judgment delivered' }, { date: '30 days later', label: 'Notice of appeal due', kind: 'deadline' }, { date: '', label: 'Record of appeal' }] }),
      dg('d8', { type: 'custom', title: "A model's own Graphviz", dot: 'digraph { rankdir=LR; node [shape=box, style=rounded]; Bill -> "First reading" -> Committee -> "Third reading" -> Assent; Assent -> Act [label="signed"]; Assent -> Parliament [label="withheld", style=dashed]; }' }),
      dg('d9', { type: 'hierarchy', title: 'Edges to things that do not exist', nodes: [{ id: 'a', label: 'Constitution' }, { id: 'b', label: 'Acts of Parliament' }, { label: 'Statutory instruments' }, { id: 'a', label: 'Duplicate id' }], edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'zzz' }, { from: 'b', to: 'Statutory instruments' }] }),
    ] },
]

const SCENARIOS: Record<string, Turn[]> = {
  diagrams: DIAGRAMS,
  // s=inject: diagrams handed in by a test script on window.__labDiagrams, one turn each.
  inject: [{ question: 'Diagrams from a test script', tools: [], text: 'Set window.__labDiagrams to a list of { question, diagram } before the page loads.' }],
  stress: [STRESS],
  simple: [SIMPLE],
  followup: [SIMPLE, FOLLOW_UP],
  research: [RESEARCH],
  ask: [ASK],
  error: [FAILED],
  long: [SIMPLE, FOLLOW_UP, RESEARCH, ASK],
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The finished form of a turn, used to show a conversation that is already over. */
function settled(turn: Turn, n: number): Message[] {
  const calls: ToolCallView[] = turn.tools.map((t, i) => ({ id: `t${n}-${i}`, name: t.name, input: t.input, status: t.fail ? 'error' : 'ok', db: t.db, web: t.web }))
  const user: Message = { role: 'user', content: turn.question, blocks: turn.attachments ? [{ kind: 'attachments', docs: turn.attachments }] : undefined }
  const blocks: MessageBlock[] = [...calls.map((c) => ({ kind: 'tool', toolCallId: c.id }) as MessageBlock)]
  if (turn.text) blocks.push({ kind: 'text', text: turn.text })
  blocks.push(...(turn.after || []))
  const assistant: Message = turn.error
    ? { role: 'assistant', content: turn.error, error: true, toolCalls: calls }
    : { role: 'assistant', content: turn.text || '', blocks, toolCalls: calls, citations: turn.citations, timing: { total_ms: 6400 + n * 1700 } }
  return [user, assistant]
}

export function GlassLab() {
  const params = useSearchParams()
  const [name, setName] = useState(() => (params.get('s') && SCENARIOS[params.get('s') as string] ? (params.get('s') as string) : 'simple'))
  const [messages, setMessages] = useState<Message[]>([])
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const [attached, setAttached] = useState<string[]>([])
  const run = useRef(0)
  const speed = Number(params.get('speed')) || 1
  const still = params.get('still') === '1'
  const bare = params.get('bare') === '1'

  // ?scene=2 pins a photograph for the visit, so each one can be checked in turn.
  useEffect(() => {
    const scene = params.get('scene')
    if (scene !== null && SCENES[Number(scene)]) writePreference({ index: Number(scene), anchor: Date.now(), auto: false })
  }, [params])

  const play = useCallback(async (key: string, instant: boolean) => {
    const id = ++run.current
    const handed = key === 'inject' ? (window as unknown as { __labDiagrams?: Array<{ question: string; diagram: unknown }> }).__labDiagrams : undefined
    const turns: Turn[] = handed?.length ? handed.map((h, i) => ({ question: h.question, tools: [], text: ' ', after: [dg(`in${i}`, h.diagram)] })) : SCENARIOS[key]
    const alive = () => run.current === id
    const wait = (ms: number) => sleep(ms / speed)
    setDone(false)
    let history: Message[] = []
    // Every turn but the last is already on the page; the last one plays.
    turns.slice(0, -1).forEach((t, i) => { history = [...history, ...settled(t, i)] })
    const turn = turns[turns.length - 1]
    const n = turns.length - 1
    if (instant) {
      setMessages([...history, ...settled(turn, n)])
      setLoading(false)
      setDone(true)
      return
    }
    const user: Message = { role: 'user', content: turn.question, blocks: turn.attachments ? [{ kind: 'attachments', docs: turn.attachments }] : undefined }
    let answer: Message = { role: 'assistant', content: '', blocks: [], toolCalls: [] }
    const show = () => setMessages([...history, user, answer])
    setMessages(history)
    setLoading(false)
    await wait(history.length ? 1200 : 300)
    if (!alive()) return
    setLoading(true)
    show()
    await wait(turn.thinkMs ?? 1100)
    for (let i = 0; i < turn.tools.length; i++) {
      if (!alive()) return
      const t = turn.tools[i]
      const call: ToolCallView = { id: `t${n}-${i}`, name: t.name, input: t.input, status: 'running' }
      answer = { ...answer, toolCalls: [...(answer.toolCalls || []), call], blocks: [...(answer.blocks || []), { kind: 'tool', toolCallId: call.id }] }
      show()
      await wait(t.ms)
      answer = { ...answer, toolCalls: (answer.toolCalls || []).map((c) => (c.id === call.id ? { ...c, status: t.fail ? 'error' : 'ok', db: t.db, web: t.web } : c)) }
      show()
      await wait(160)
    }
    if (!alive()) return
    if (turn.error) {
      answer = { role: 'assistant', content: turn.error, error: true, toolCalls: answer.toolCalls }
      show()
      setLoading(false)
      setDone(true)
      return
    }
    await wait(500)
    const words = (turn.text || '').split(/(?<=\s)/)
    const base = answer.blocks || []
    for (let i = 0; i < words.length; i += 3) {
      if (!alive()) return
      const text = words.slice(0, i + 3).join('')
      answer = { ...answer, content: text, blocks: [...base, { kind: 'text', text }] }
      show()
      await wait(34)
    }
    if (!alive()) return
    answer = { ...answer, blocks: [...(answer.blocks || []), ...(turn.after || [])], citations: turn.citations, timing: { total_ms: 6400 + n * 1700 } }
    show()
    setLoading(false)
    setDone(true)
  }, [speed])

  useEffect(() => {
    // Timers drive the sample conversation, so it starts after mount.
    const t = setTimeout(() => { void play(name, still) }, 0)
    return () => { clearTimeout(t); run.current += 1 }
  }, [name, still, play])

  if (params.get('ghost')) return <><CanopyConversationSkeleton /><span data-lab-done="true" hidden /></>

  return (
    <>
      <CanopyConversation
        title={SCENARIOS[name][0].question.slice(0, 90)}
        messages={messages}
        loading={loading}
        onSend={() => {}}
        footNote={params.get('guest') ? <span className="cp-trial-note">1 free question left today. <button type="button">Sign up free</button><span className="cp-trial-more"> to keep your chats and drafts.</span></span> : undefined}
        composer={params.get('guest') ? { disabled: loading, webSearch: false, onWebSearchChange: () => {}, attachNeedsAccount: true, attachmentCount: 0 } : {
          disabled: loading, webSearch: false, onWebSearchChange: () => {}, attachmentCount: attached.length,
          onUploadFile: (file: File) => new Promise<void>((resolve, reject) => window.setTimeout(() => { if (/fail/i.test(file.name)) reject(new Error('failed')); else { setAttached((a) => [...a, file.name]); resolve() } }, Number(params.get('upload') || 2400))),
          strip: attached.length ? <div className="cp-attached-strip">{attached.map((n, i) => <span key={i} className="cp-chip"><span className="cp-chip-title">{n}</span></span>)}</div> : undefined,
        }}
      />
      {!bare && (
        <div className="cp-lab-bar" data-done={done}>
          <select aria-label="Sample conversation" value={name} onChange={(e) => setName(e.target.value)}>
            {Object.keys(SCENARIOS).map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
          <select aria-label="Photograph" defaultValue="" onChange={(e) => writePreference({ index: Number(e.target.value), anchor: Date.now(), auto: false })}>
            <option value="" disabled>photo</option>
            {SCENES.map((s, i) => <option key={s.id} value={i}>{s.title}</option>)}
          </select>
          <button type="button" onClick={() => void play(name, false)}>Replay</button>
        </div>
      )}
      <span hidden data-lab-done={done} />
    </>
  )
}
