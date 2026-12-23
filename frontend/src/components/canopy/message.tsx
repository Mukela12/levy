'use client'

/**
 * Canopy rendering of one message. Same props and callbacks as the legacy
 * ChatMessage; the difference is presentation: a question group on the
 * right, an answer surface with the tool activity summarised in one line,
 * the same specialised cards (plans, entitlements, precedent, study), and
 * the sources panel with conservative citation badges.
 */

import { useMemo, useRef, useState, type ReactNode, useEffect } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { BookOpen, AlertCircle, Check, CheckCircle2, ChevronDown, Clock, Copy, Loader2, Paperclip, Scale } from 'lucide-react'
import { ActionArt } from './action-art'
import { TextShimmer } from '@/components/ui/text-shimmer'
import { AgentTask, TOOL_META } from '@/components/chat/agent-task'
import type { ToolCallView } from '@/components/chat/tool-call-card'
import { ArtifactCard } from '@/components/chat/artifact-card'
import { TemplateSuggestions } from '@/components/chat/template-suggestions'
import { ApplicationPlanCard } from '@/components/chat/application-plan-card'
import { EntitlementCard } from '@/components/chat/entitlement-card'
import { PrecedentCard } from '@/components/chat/precedent-card'
import { CheatSheetCard } from '@/components/chat/cheat-sheet-card'
import { QuizCard } from '@/components/chat/quiz-card'
import { DiagramCard } from './diagram'
import { AnswerFeedback } from '@/components/chat/answer-feedback'
import { useBrief } from '@/components/chat/brief-context'
import type { ChatMessageProps, MessageBlock } from '@/components/chat/chat-message'
import type { ChunkUsed, ScopeNote } from '@/lib/api'
import { checkSupport, getSectionPage, type SupportFlag } from '@/lib/api'
import { countCites, supportClaims } from '@/lib/support-claims'

// The support check for each answer, shared by every copy of it on the page.
const SUPPORT_REQUESTS = new Map<string, Promise<SupportFlag[]>>()
import { scopeLines } from '@/lib/scope-note'
import { buildCiteIndex, rehypeCiteLinks, type CiteStatus } from '@/lib/cite-links'
import { AnswerSources } from './answer-sources'
import { QuestionCard } from './question-card'

/**
 * The pill after a citation whose law is not what the wording suggests. A
 * reader acting on a dead section needs to see it where it is cited, not
 * three screens down in the sources panel (the Lexis "At Risk" pattern).
 * Never a reason to hide the citation: flagged, it can still be checked.
 */
const CITE_FLAG: Record<CiteStatus, { label: string; detail: string; tone: 'repealed' | 'pending' }> = {
  'repealed': { label: 'Repealed', detail: 'This Act has been repealed. Open the sources to see what replaced it.', tone: 'repealed' },
  'not-in-force': { label: 'Not in force yet', detail: 'Passed, but no commencement order is recorded. The earlier law still applies until it starts.', tone: 'pending' },
  'section-repealed': { label: 'Repealed', detail: 'This section has been repealed, although its Act is in force.', tone: 'repealed' },
  'section-replaced': { label: 'Replaced', detail: 'This section was repealed and replaced. The current wording is in the amending Act.', tone: 'repealed' },
  'section-amended': { label: 'Amended', detail: 'This section has been amended. The wording quoted may be out of date.', tone: 'pending' },
  'quote-not-found': { label: 'Quote not found', detail: 'The words the answer quotes are not in the library\u2019s text of this section. Read the section before relying on the quotation.', tone: 'repealed' },
  'quote-elsewhere': { label: 'Other section', detail: 'The words the answer quotes are in a neighbouring section, not this one. Open the sources to see which.', tone: 'pending' },
  'case-reversed': { label: 'Reversed', detail: 'A higher court later reversed this decision. Open the sources for the later judgment.', tone: 'repealed' },
  'case-departed': { label: 'Departed from', detail: 'The court later departed from this decision, at least in part. Open the sources for the extent.', tone: 'repealed' },
  'case-per-incuriam': { label: 'Per incuriam', detail: 'A later judgment held this decision was made per incuriam. Open the sources for the extent.', tone: 'repealed' },
}

/**
 * "Check this source": the section this citation opens does not appear to say
 * what the sentence says. A tap shows why; a phone has no hover.
 */
function SupportMark({ why }: { why: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="cp-cite-flag is-pending cp-support-mark" aria-expanded={open}
        onClick={() => setOpen((v) => !v)}>Check this source</button>
      {open && <span className="cp-support-why" role="note">{why}</span>}
    </>
  )
}

/** A citation the prose names, rewritten by rehypeCiteLinks into `cite:<id>`. */
function CiteAnchor({ href, children, open, ...rest }: {
  href?: string
  children?: ReactNode
  open: (documentId: string, title: string, page?: number) => void
} & Record<string, unknown>) {
  const page = Number(rest['data-page'] as string | undefined) || undefined
  const documentId = rest['data-cite'] as string | undefined
  if (documentId) {
    const flag = CITE_FLAG[rest['data-status'] as CiteStatus]
    const openCite = async () => {
      const title = String(rest['data-title'] ?? 'Source')
      const section = rest['data-section'] as string | undefined
      // The answer cites a section it did not retrieve: find its page, and
      // open the document at the start if the library cannot place it.
      open(documentId, title, page ?? (section ? await getSectionPage(documentId, section) : undefined))
    }
    return (
      <>
        {/* A span, not a button: a button is one unbreakable box, so a long
            citation could not wrap and left its full stop alone on a line. */}
        <span role="button" tabIndex={0} className="cp-cite" title="Open this source"
          onClick={openCite}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void openCite() } }}>
          {children}
        </span>
        {flag && <span className={`cp-cite-flag is-${flag.tone}`} title={flag.detail}>{flag.label}</span>}
        {typeof rest['data-support'] === 'string' && <SupportMark why={rest['data-support'] as string} />}
      </>
    )
  }
  const external = /^https?:/i.test(href || '')
  return <a href={href} {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>{children}</a>
}

function kindLabel(toolCalls: ToolCallView[] | undefined): string {
  const names = new Set((toolCalls || []).map((c) => c.name))
  if (names.has('redline_document')) return 'Review'
  if ([...names].some((n) => n.startsWith('draft_') || n === 'pdf_generate' || n === 'fill_form')) return 'Working draft'
  if (names.has('calculate_entitlements') || names.has('calculate_payroll') || names.has('calculate_deadline')) return 'Calculation'
  if (names.has('generate_quiz') || names.has('make_cheat_sheet')) return 'Study'
  if (names.has('search_case_law') || names.has('case_history')) return 'Research with authorities'
  if (names.size) return 'Research'
  return 'Answer'
}

function describeInput(call: ToolCallView): string {
  const i = call.input || {}
  const v = (i.query ?? i.url ?? i.title ?? i.document_id ?? i.topic ?? '') as string
  return typeof v === 'string' ? v.slice(0, 120) : ''
}

/** "search_case_law" reads as "Search case law" where a tool has no label of its own. */
function plainName(name: string): string {
  const words = name.replace(/_/g, ' ').trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const STEPS_SHOWN = 4

/** Plain words for the steps a reader sees most: what Levy is doing, then what it did. */
const STEP_WORDS: Record<string, [doing: string, did: string]> = {
  search_corpus: ['Searching the library', 'Searched the library'],
  gov_search: ['Searching government sites', 'Searched government sites'],
  web_search: ['Searching the web', 'Searched the web'],
  web_fetch: ['Reading a page', 'Read a page'],
  fetch_web_pdf: ['Fetching a document', 'Fetched a document'],
  pdf_extract_pages: ['Reading', 'Read'],
  read_court_rule: ['Reading the court rules', 'Read the court rules'],
  search_case_law: ['Searching judgments', 'Searched judgments'],
  search_case_index: ['Checking the case index', 'Checked the case index'],
  case_history: ['Checking later cases', 'Checked later cases'],
  calculate_entitlements: ['Calculating', 'Calculated'],
  calculate_payroll: ['Calculating', 'Calculated'],
  calculate_deadline: ['Working out the deadline', 'Worked out the deadline'],
}

function stepWords(call: ToolCallView): string {
  const words = STEP_WORDS[call.name]
  const meta = TOOL_META[call.name]
  if (call.status === 'running') return words?.[0] ?? meta?.verb ?? plainName(call.name)
  return words?.[1] ?? meta?.label ?? plainName(call.name)
}

/** A web address reads as its site: "parliament.gov.zm". */
function stepDetail(call: ToolCallView): string {
  const detail = describeInput(call)
  if (!/^https?:/i.test(detail)) return detail
  try { return new URL(detail).hostname.replace(/^www\./, '') } catch { return detail }
}

/**
 * What Levy is doing, while it is still reading: each step set over the
 * photograph as it happens. Only the latest few are listed, so a long
 * research run does not push the question off the screen.
 */
function Steps({ toolCalls, thinking }: { toolCalls: ToolCallView[]; thinking: boolean }) {
  const earlier = Math.max(0, toolCalls.length - STEPS_SHOWN)
  const shown = toolCalls.slice(earlier)
  const running = toolCalls.find((c) => c.status === 'running')
  // How long this has taken so far. Answers that read several documents run
  // past a minute; a clock that moves says it is still working.
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const started = Date.now()
    const timer = window.setInterval(() => setSeconds(Math.round((Date.now() - started) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const clock = seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
  // On a phone the loader is a capsule with one dot a step, and a tap opens
  // the list (canopy.css decides which of the three forms shows).
  const [open, setOpen] = useState(false)
  // What the library has turned up so far, each document once: on a wide
  // screen it gathers in the margin, where the sources will sit.
  const found = useMemo(() => {
    const seen = new Map<string, string>()
    for (const c of toolCalls) for (const d of c.db || []) {
      if (d.act_name && !seen.has(d.act_name)) seen.set(d.act_name, d.section ? `s. ${d.section}` : '')
    }
    // Pages found on the web and on government sites, by title, with the site beside it.
    for (const c of toolCalls) for (const w of c.web || []) {
      let site = w.domain || ''
      if (!site && w.url) { try { site = new URL(w.url).hostname } catch { /* not an address */ } }
      site = site.replace(/^www\./, '')
      const title = w.title || site
      if (title && !seen.has(title)) seen.set(title, title === site ? '' : site)
    }
    return [...seen]
  }, [toolCalls])
  return (
    <div className="cp-reading-wrap">
    <div className={'cp-reading' + (open ? ' is-open' : '')}>
      <button type="button" className="cp-reading-head" aria-expanded={open} disabled={!toolCalls.length} onClick={() => setOpen((v) => !v)}>
        <span className="cp-sr-only" role="status">{(running ? stepWords(running) : toolCalls.length ? 'Working' : 'Thinking') + ', Levy is still working'}</span>
        <span className="cp-reading-mark" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/levy-logo.svg" alt="" width={18} height={18} draggable={false} />
          <svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="16.5" pathLength="100" /></svg>
        </span>
        <TextShimmer as="strong" duration={1.8}>{running ? stepWords(running) : thinking && toolCalls.length ? 'Putting it together' : 'Thinking'}</TextShimmer>
        {seconds >= 3 && <span className="cp-reading-clock" aria-hidden="true">{clock}</span>}
        {toolCalls.length > 0 && <ChevronDown size={14} className="cp-reading-more" aria-hidden="true" />}
      </button>
      {toolCalls.length > 0 && (
        <div className="cp-reading-trail" aria-hidden="true">
          {toolCalls.slice(-12).map((c) => <i key={c.id} className={c.status === 'running' ? 'is-running' : c.status === 'error' ? 'is-failed' : ''} />)}
          <span>{toolCalls.length} {toolCalls.length === 1 ? 'step' : 'steps'}{found.length > 0 ? ` · ${found.length} found` : ''}</span>
        </div>
      )}
      {toolCalls.length > 0 && (
        <ol className="cp-steps" aria-label="What Levy has done so far">
          {earlier > 0 && <li className="cp-step is-earlier"><span className="cp-step-dot" aria-hidden="true" />{earlier} earlier {earlier === 1 ? 'step' : 'steps'}</li>}
          {shown.map((c) => {
            const detail = stepDetail(c)
            const live = c.status === 'running'
            return (
              <li key={c.id} className={'cp-step' + (live ? ' is-running' : c.status === 'error' ? ' is-failed' : '')}>
                <span className="cp-step-dot" aria-hidden="true">{live ? null : c.status === 'error' ? <AlertCircle size={12} /> : <Check size={12} strokeWidth={2.6} />}</span>
                <span className="cp-step-text">
                  <strong>{stepWords(c)}</strong>
                  {detail && <span>{detail}</span>}
                </span>
                {c.status === 'error' && <span className="cp-step-note">Unavailable</span>}
              </li>
            )
          })}
        </ol>
      )}
    </div>
    {found.length > 0 && (
      <div className="cp-found" aria-hidden="true">
        <p><BookOpen size={14} />Found so far</p>
        <ul>
          {found.slice(0, 5).map(([title, where]) => <li key={title}><span>{title}</span>{where && <small>{where}</small>}</li>)}
          {found.length > 5 && <li className="is-more">{found.length - 5} more</li>}
        </ul>
      </div>
    )}
    </div>
  )
}

/** One line for what the tools did, expandable to the real per-tool cards. */
export function Activity({ toolCalls: rawCalls, isStreaming }: { toolCalls: ToolCallView[]; isStreaming?: boolean }) {
  const [open, setOpen] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  // Nothing is still working once the stream is over: ask_user ends a run
  // without a result by design, and a run cut off mid-tool never records one.
  const toolCalls: ToolCallView[] = isStreaming
    ? rawCalls
    : rawCalls.map((c) => (c.status === 'running' ? { ...c, status: c.name === 'ask_user' ? 'ok' : 'error' } : c))
  if (!toolCalls.length) return null
  const running = toolCalls.find((c) => c.status === 'running')
  const failed = toolCalls.filter((c) => c.status === 'error').length
  const total = toolCalls.length
  const label = running
    ? (TOOL_META[running.name]?.verb ?? plainName(running.name)) + '…'
    : failed
      ? `${total} ${total === 1 ? 'step' : 'steps'} · ${failed} unavailable`
      : `${total} ${total === 1 ? 'step' : 'steps'}`
  const state = running || (isStreaming && !toolCalls.some((c) => c.status !== 'running')) ? 'is-working' : failed ? 'is-failed' : 'is-complete'
  return (
    <div className={'cp-activity ' + state}>
      <button type="button" className="cp-activity-summary" aria-expanded={open} aria-label={'Tool activity: ' + label} onClick={() => setOpen((v) => !v)}>
        {running ? <Loader2 size={14} className="animate-spin" /> : failed ? <AlertCircle size={14} /> : <Check size={14} />}
        <span role="status">{label}</span>
        <ChevronDown size={13} className={open ? 'is-open' : ''} />
      </button>
      {open && (
        <ol className="cp-activity-list">
          {toolCalls.map((c) => {
            const meta = TOOL_META[c.name]
            const isOpen = expanded.has(c.id)
            const results = (c.db?.length || 0) + (c.web?.length || 0)
            return (
              <li key={c.id}>
                <button
                  type="button"
                  className="cp-activity-step"
                  style={{ width: '100%', textAlign: 'left' }}
                  aria-expanded={isOpen}
                  onClick={() =>
                    setExpanded((prev) => {
                      const n = new Set(prev)
                      if (n.has(c.id)) n.delete(c.id)
                      else n.add(c.id)
                      return n
                    })
                  }
                >
                  {c.status === 'running' ? <Loader2 size={14} className="animate-spin" /> : c.status === 'ok' ? <CheckCircle2 size={14} className="tool-done" /> : c.status === 'error' ? <AlertCircle size={14} className="tool-error" /> : <span className="cp-tool-circle" />}
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <strong>{stepWords(c)}</strong>
                    <small>{stepDetail(c) || meta?.verb || ''}{results ? ` · ${results} ${results === 1 ? 'result' : 'results'}` : ''}</small>
                  </div>
                  {c.status === 'error' && <span className="cp-tool-state">Unavailable</span>}
                </button>
                {isOpen && (
                  <div className="cp-activity-detail">
                    <AgentTask call={c} />
                  </div>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </div>
  )
}

export function CanopyMessage(props: ChatMessageProps) {
  const {
    messageId, role, content, blocks, citations, webSources, toolCalls, artifacts, onAskAnswer,
    templateSuggestions, applicationPlans, entitlementBreakdowns, caseLaw, cheatSheets, quizzes,
    timing, isStreaming, compaction, onOpenCitation, onOpenArtifact, onUseTemplate, onDraftBundle, onDraftIndividual,
  } = props
  const brief = useBrief()
  const [copied, setCopied] = useState(false)
  // Citations in the prose link to the document they name, at the page the
  // passage came from. Built from this answer's own sources, so a citation
  // Levy did not actually use stays plain text.
  const citeSources = useMemo(() => buildCiteIndex({ citations, blocks }), [citations, blocks])
  // After the answer is saved, each cited sentence is read against the section
  // its link opens. A mark appears where the section does not say it.
  const savedSupport = blocks?.find((b): b is Extract<MessageBlock, { kind: 'support' }> => b.kind === 'support')
  const [supportFlags, setSupportFlags] = useState<SupportFlag[] | null>(null)
  useEffect(() => {
    if (role !== 'assistant' || isStreaming || !messageId || savedSupport || supportFlags) return
    const claims = supportClaims(content || '', citeSources)
    if (!claims.length) return
    let live = true
    // One request per answer, however often this effect runs (two tabs, Strict Mode).
    let pending = SUPPORT_REQUESTS.get(messageId)
    if (!pending) {
      pending = checkSupport(messageId, claims)
      SUPPORT_REQUESTS.set(messageId, pending)
    }
    pending.then((flags) => { if (live) setSupportFlags(flags) })
    return () => { live = false }
  }, [role, isStreaming, messageId, savedSupport, supportFlags, content, citeSources])
  const supportMap = useMemo(() => new Map(
    (savedSupport?.flags ?? supportFlags ?? []).map((f) => [f.key, f.why || 'The cited section does not appear to say this.'] as [string, string])),
  [savedSupport, supportFlags])

  if (role === 'user') {
    const attachBlock = blocks?.find((b): b is Extract<MessageBlock, { kind: 'attachments' }> => b.kind === 'attachments')
    const docs = attachBlock?.docs ?? []
    return (
      <div className="cp-question-group">
        <div className="cp-question-byline"><span>You</span></div>
        {docs.length > 0 && (
          <div className="cp-question-chips">
            {docs.map((d) => (
              <span key={d.id} className="cp-chip"><Paperclip size={11} /><span className="cp-chip-title">{d.title}</span></span>
            ))}
          </div>
        )}
        <div className="cp-question"><p>{content}</p></div>
      </div>
    )
  }

  const open = (documentId: string, title: string, page?: number) =>
    onOpenCitation?.({ document_id: documentId, act_name: title, page_start: page || 1 } as ChunkUsed)

  // Citations counted across the blocks drawn so far, so each mark lands on its own citation.
  const supportRun = new Map<string, number>()
  const markdown = (text: string) => {
    const support = supportMap.size ? { flags: supportMap, base: new Map(supportRun) } : undefined
    if (support) countCites(text, citeSources, supportRun)
    return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeCiteLinks(citeSources, support)]}
      components={{ a: (props) => <CiteAnchor {...props} open={open} /> }}
    >{text}</ReactMarkdown>
    )
  }

  const rendered: ReactNode[] = []
  if (blocks && blocks.length > 0) {
    blocks.forEach((block, idx) => {
      if (block.kind === 'text') {
        if (!block.text) return
        const last = idx === blocks.length - 1
        rendered.push(
          <div key={`t-${idx}`}>
            {markdown(block.text)}
            {isStreaming && last && <span className="cp-cursor" aria-hidden="true" />}
          </div>,
        )
        return
      }
      if (block.kind === 'templates') {
        const suggestions = block.templates ?? templateSuggestions?.[block.toolCallId] ?? []
        if (suggestions.length) rendered.push(<TemplateSuggestions key={`ts-${block.toolCallId}`} templates={suggestions} onUseTemplate={(t) => onUseTemplate?.(t)} />)
        return
      }
      if (block.kind === 'application_plan') {
        const plan = block.plan ?? applicationPlans?.[block.toolCallId]
        if (plan) rendered.push(<ApplicationPlanCard key={`ap-${block.toolCallId}`} plan={plan} onDraftBundle={onDraftBundle ? () => onDraftBundle(plan) : undefined} onDraftIndividual={onDraftIndividual ? (kind) => onDraftIndividual(plan, kind) : undefined} />)
        return
      }
      if (block.kind === 'entitlement') {
        const breakdown = block.breakdown ?? entitlementBreakdowns?.[block.toolCallId]
        if (breakdown) rendered.push(<EntitlementCard key={`ent-${block.toolCallId}`} breakdown={breakdown} />)
        return
      }
      if (block.kind === 'case_law') {
        const cases = block.cases ?? caseLaw?.[block.toolCallId]
        if (cases?.length) rendered.push(<PrecedentCard key={`law-${block.toolCallId}`} cases={cases} onOpenCase={open} />)
        return
      }
      if (block.kind === 'cheat_sheet') {
        const sheet = block.cheatSheet ?? cheatSheets?.[block.toolCallId]
        if (sheet) rendered.push(<CheatSheetCard key={`cs-${block.toolCallId}`} sheet={sheet} />)
        return
      }
      if (block.kind === 'quiz') {
        const quiz = block.quiz ?? quizzes?.[block.toolCallId]
        if (quiz?.questions?.length) rendered.push(<QuizCard key={`quiz-${block.toolCallId}`} quiz={quiz} />)
        return
      }
      if (block.kind === 'diagram') {
        rendered.push(<DiagramCard key={`dg-${block.toolCallId}`} input={block.diagram} />)
        return
      }
      if (block.kind === 'ask_user') {
        rendered.push(
          <QuestionCard key={`ask-${block.id ?? idx}`} question={block.question} options={block.options} allowFreeText={block.allow_free_text !== false} onAnswer={onAskAnswer} />,
        )
        return
      }
      // tool / attachments / citation_audit blocks: the activity line and the
      // sources panel present these; nothing is dropped.
    })
  } else if (content) {
    rendered.push(
      <div key="legacy">
        {markdown(content)}
        {isStreaming && <span className="cp-cursor" aria-hidden="true" />}
      </div>,
    )
  }

  const lastBlock = blocks?.[blocks.length - 1]
  const toolRunning = (toolCalls || []).some((c) => c.status === 'running')
  const composingGap = isStreaming && blocks && blocks.length > 0 && !toolRunning && lastBlock && lastBlock.kind !== 'text'

  async function copyAnswer() {
    try {
      const text = (blocks || []).filter((b): b is Extract<MessageBlock, { kind: 'text' }> => b.kind === 'text').map((b) => b.text).join('\n\n') || content
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      /* clipboard unavailable */
    }
  }

  // Until the first words arrive there is no answer to frame: the steps stand
  // on their own over the photograph, and the pane forms when the text does.
  const hasText = rendered.length > 0
  const isReading = !!isStreaming && !hasText
  // The loader stays for a moment after the first words arrive and fades over
  // the top of the answer pane, so one turns into the other, not a hard cut.
  const [leaving, setLeaving] = useState(false)
  const wasReading = useRef(isReading)
  useEffect(() => {
    const was = wasReading.current
    wasReading.current = isReading
    if (!was || isReading) return
    setLeaving(true)
    const timer = window.setTimeout(() => setLeaving(false), 280)
    return () => window.clearTimeout(timer)
  }, [isReading])
  const calls = toolCalls || []

  return (
    <div className={'cp-answer' + (isReading ? ' is-reading' : '') + (isStreaming ? ' is-streaming' : '')}>
      {compaction && (
        <div className="cp-compaction">
          <Scale size={13} />
          <span>Earlier conversation summarised to keep the thread within context ({compaction.summarised_messages} messages compressed). The full transcript is in the Brief.</span>
        </div>
      )}
      {(isReading || leaving) && <div className={leaving && !isReading ? 'cp-reading-exit' : undefined} aria-hidden={leaving && !isReading ? true : undefined}><Steps toolCalls={calls} thinking={!toolRunning} /></div>}
      <div className="cp-answer-surface" hidden={isReading}>
        <div className="cp-answer-byline">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/levy-logo.svg" alt="" width={22} height={22} draggable={false} />
          <strong>Levy</strong>
          <span className="cp-kind">{kindLabel(toolCalls)}</span>
          {calls.length > 0 && <Activity toolCalls={calls} isStreaming={isStreaming} />}
        </div>
        <div className="cp-answer-body">{rendered}</div>
        {composingGap && (
          <div className="cp-working"><span className="cp-ping" aria-hidden="true" /><TextShimmer as="span" duration={1.6}>Working…</TextShimmer></div>
        )}
        {artifacts && artifacts.length > 0 && (
          <div className="cp-artifacts">
            {artifacts.map((art) => <ArtifactCard key={art.id} artifact={art} onOpen={() => onOpenArtifact?.(art)} />)}
          </div>
        )}
        {!isStreaming && (
          <AnswerSources citations={citations} webSources={webSources} blocks={blocks} onOpenPassage={(p) => onOpenCitation?.(p)} onOpenDocument={open} />
        )}
        {!isStreaming && !props.isError && <ScopeLine blocks={blocks} />}
        {!isStreaming && !props.isError && (content || rendered.length > 0) && (
          <div className="cp-result-actions">
            {brief.available && (
              <button type="button" onClick={() => brief.setOpen(true)} className="cp-brief-action"><ActionArt kind="irac" size={24} /> IRAC analysis</button>
            )}
            <button type="button" onClick={copyAnswer} aria-label={copied ? 'Answer copied' : 'Copy answer'}>{copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy answer'}</button>
            {timing && <span className="cp-timing"><Clock size={12} />{(timing.total_ms / 1000).toFixed(1)}s</span>}
            <span className="cp-rating">{messageId && <AnswerFeedback messageId={messageId} />}</span>
          </div>
        )}
      </div>
    </div>
  )
}

/** What Levy searched and read for this answer, and what it does not hold. */
function ScopeLine({ blocks }: { blocks?: MessageBlock[] | null }) {
  const note = Array.isArray(blocks) ? [...blocks].reverse().find((b) => b.kind === 'scope') : undefined
  const lines = scopeLines(note as ScopeNote | undefined)
  if (!lines) return null
  return (
    <aside className="cp-scope" aria-label="Scope of this answer">
      <p>{lines.did.join(' ')}</p>
      {lines.gaps.length > 0 && <p className="cp-scope-gaps">{lines.gaps.join(' ')}</p>}
    </aside>
  )
}
