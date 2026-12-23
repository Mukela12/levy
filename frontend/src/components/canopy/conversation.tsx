'use client'

/**
 * Canopy conversation view shared by the new-chat page (anonymous or
 * optimistic first turn) and the saved-chat page: heading, exchanges, the
 * floating composer with a jump-to-latest control, and the Brief aside on
 * wide screens. All real handlers are passed in; the drafting follow-ups are
 * composed here from onSend exactly as the legacy pages composed them.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, ArrowDown } from 'lucide-react'
import { ActionArt } from './action-art'
import { ChatMessage } from '@/components/chat/chat-message'
import type { Message } from '@/components/chat/chat-stream-context'
import { useBrief } from '@/components/chat/brief-context'
import { usePdfViewer } from '@/components/chat/pdf-viewer-context'
import { useReducedMotion } from 'framer-motion'
import { CanopyComposer, type CanopyComposerProps } from './composer'
import { ChatBackdrop } from './chat-backdrop'
import { useScene } from './scene-store'
import { useRegisterConversation } from '@/lib/active-chat'
import { readingStart, readingStep } from '@/lib/reading-mode'

export interface CanopyConversationProps {
  title: string
  messages: Message[]
  loading: boolean
  onSend: (question: string) => void
  composer: Omit<CanopyComposerProps, 'onSend' | 'compact'>
  token?: string
  footNote?: ReactNode
}

export function CanopyConversation({ title, messages, loading, onSend, composer, footNote }: CanopyConversationProps) {
  useRegisterConversation()
  const pdf = usePdfViewer()
  const brief = useBrief()
  const reducedMotion = useReducedMotion()
  const frameRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLDivElement>(null)
  const [showLatest, setShowLatest] = useState(false)
  const [pinned, setPinned] = useState('')
  const pinnedRef = useRef<HTMLElement | null>(null)
  const { scene, hydrated } = useScene()
  // Levy is reading until the first words of the answer arrive: the place
  // behind the conversation stays in focus for exactly that long.
  const last = messages[messages.length - 1]
  const reading = loading && (!last || last.role === 'user' || !(last.content || last.blocks?.some((b) => b.kind === 'text' && b.text)))
  const nearBottomRef = useRef(true)

  useEffect(() => {
    const floating = composerRef.current
    const scroll = scrollRef.current
    if (!floating || !scroll) return
    const measure = () => {
      const bottom = Number.parseFloat(getComputedStyle(floating).bottom) || 0
      const clear = Math.ceil(floating.getBoundingClientRect().height + bottom)
      scroll.style.paddingBottom = `${clear + 24}px`
      // The conversation fades out where the composer begins (canopy.css).
      scroll.style.setProperty('--cp-composer-clear', `${clear}px`)
      // Where the photograph's frame sits, so the source viewer can be set
      // inside it and not over the top bar (canopy.css).
      const frame = frameRef.current?.getBoundingClientRect()
      if (frame) {
        const root = document.documentElement.style
        root.setProperty('--cp-card-top', `${Math.max(0, Math.round(frame.top))}px`)
        root.setProperty('--cp-card-right', `${Math.max(0, Math.round(window.innerWidth - frame.right))}px`)
        root.setProperty('--cp-card-bottom', `${Math.max(0, Math.round(window.innerHeight - frame.bottom))}px`)
        // The tablet layout sets the composer beside the dock (canopy.css).
        const dock = document.querySelector<HTMLElement>('.cp-dock')
        const dockWidth = dock ? Math.round(dock.getBoundingClientRect().width) : 0
        if (dockWidth) root.setProperty('--cp-dock-w', `${dockWidth}px`); else root.removeProperty('--cp-dock-w')
      }
    }
    const observer = new ResizeObserver(measure)
    observer.observe(floating)
    window.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('resize', measure)
    measure()
    if (frameRef.current) observer.observe(frameRef.current)
    return () => {
      observer.disconnect(); window.removeEventListener('resize', measure); window.visualViewport?.removeEventListener('resize', measure)
      for (const name of ['card-top', 'card-right', 'card-bottom', 'dock-w']) document.documentElement.style.removeProperty(`--cp-${name}`)
    }
  }, [])

  // Follow the stream only while the reader is already near the bottom.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const check = () => {
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight
      nearBottomRef.current = distance < 140
      setShowLatest(distance > 240)
      // The question this part of the thread answers, once it has scrolled
      // away: on a phone a long answer soon leaves it far above (canopy.css
      // shows the strip on phones only).
      const top = el.getBoundingClientRect().top
      let current: HTMLElement | null = null
      for (const q of el.querySelectorAll<HTMLElement>('.cp-question')) {
        if (q.getBoundingClientRect().bottom < top + 6) current = q
        else break
      }
      pinnedRef.current = current
      const text = current?.textContent?.trim() || ''
      setPinned((was) => (was === text ? was : text))
    }
    check()
    el.addEventListener('scroll', check, { passive: true })
    return () => el.removeEventListener('scroll', check)
  }, [])
  // Reading mode: scrolling down through the conversation hides the dock so the
  // answer gets the room; scrolling up, or reaching the top, brings it back
  // (lib/reading-mode.ts). The dock and the composer move in CSS.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const root = document.documentElement
    let state = readingStart(el.scrollTop)
    const onScroll = () => {
      const next = readingStep(state, el.scrollTop, el.scrollHeight - el.clientHeight)
      if (next.reading !== state.reading) root.toggleAttribute('data-chat-reading', next.reading)
      state = next
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => { el.removeEventListener('scroll', onScroll); root.removeAttribute('data-chat-reading') }
  }, [])
  // Following a stream: glide towards the end a part of the way each frame,
  // so text arriving in bursts moves the page evenly. Scrolling up, a touch
  // or a key hands the page back to the reader until they return to the end.
  const followRef = useRef(false)
  useEffect(() => {
    const el = scrollRef.current
    if (!el || reducedMotion) return
    let frame = 0
    const release = () => { followRef.current = false }
    const onWheel = (e: WheelEvent) => { if (e.deltaY < 0) release() }
    const onKey = (e: KeyboardEvent) => { if (['ArrowUp', 'PageUp', 'Home'].includes(e.key)) release() }
    const tick = () => {
      const gap = el.scrollHeight - el.clientHeight - el.scrollTop
      if (followRef.current && gap > 0.5) el.scrollTop += Math.max(1, gap * 0.16)
      if (loading || performance.now() < until) frame = requestAnimationFrame(tick)
    }
    // Sources and the foot of the answer land just after the stream ends.
    const until = performance.now() + 1400
    frame = requestAnimationFrame(tick)
    el.addEventListener('wheel', onWheel, { passive: true })
    el.addEventListener('touchmove', release, { passive: true })
    window.addEventListener('keydown', onKey)
    return () => { cancelAnimationFrame(frame); el.removeEventListener('wheel', onWheel); el.removeEventListener('touchmove', release); window.removeEventListener('keydown', onKey) }
  }, [loading, reducedMotion])
  useEffect(() => {
    // New text raises the target; the glide below does the moving. To the very
    // end of the scroll area: its bottom padding is what lifts the newest line
    // clear of the composer.
    const el = scrollRef.current
    if (!el) return
    if (nearBottomRef.current) followRef.current = true
    if (reducedMotion && followRef.current) el.scrollTop = el.scrollHeight
  }, [messages, loading])

  const drafts = {
    onUseTemplate: (t: { id: string; name: string }) =>
      onSend(`Use my "${t.name}" template (id: ${t.id}) to draft this for me. Generate the document with pdf_generate using that template's structure as the basis.`),
    onDraftBundle: (plan: { documents_to_file: string[]; procedural_mode: string; court_division: string }) =>
      onSend(`Proceed with the plan. Draft the full application bundle for me: ${plan.documents_to_file.join(', ')}. Apply the heading and party block consistent with a Zambian ${plan.procedural_mode} in the ${plan.court_division}. Cause number is "[CAUSE NUMBER TO BE ALLOCATED]" unless I gave you one earlier.`),
    onDraftIndividual: (plan: { procedural_mode: string; court_division: string }, kind: 'summons' | 'affidavit' | 'skeletal' | 'order') => {
      const map: Record<string, string> = {
        summons: 'the Originating Notice of Motion / Summons',
        affidavit: 'the Affidavit in Support',
        skeletal: 'the Skeletal Arguments',
        order: 'the Draft Order',
      }
      onSend(`Proceed with the plan. Draft ${map[kind]} only, using the Zambian ${plan.procedural_mode} format for the ${plan.court_division}. Cause number is "[CAUSE NUMBER TO BE ALLOCATED]" unless I gave you one earlier.`)
    },
  }

  return (
    <div ref={frameRef} className={'cp-harness' + (reading ? ' is-reading' : '')}>
      <ChatBackdrop reading={reading} />
      <div className="cp-harness-chat">
        {pinned && (
          <button type="button" className="cp-pinned" aria-label={`Go back to your question: ${pinned}`} onClick={() => pinnedRef.current?.scrollIntoView({ block: 'start', behavior: reducedMotion ? 'instant' : 'smooth' })}>
            <ArrowUp size={14} aria-hidden="true" />
            <span>{pinned}</span>
          </button>
        )}
        <div ref={scrollRef} className="cp-harness-scroll">
          <div className="cp-harness-inner">
            <div className="cp-harness-heading">
              <span>{title}</span>
              {brief.available && (
                <button type="button" className="cp-icon-btn" aria-label="Open IRAC analysis" onClick={() => brief.setOpen(true)}>
                  <ActionArt kind="irac" size={28} />
                </button>
              )}
            </div>
            {messages.map((msg, i) => {
              const isLastAssistant = loading && i === messages.length - 1 && msg.role === 'assistant'
              return (
                <div key={msg.id ?? i} className={'cp-exchange' + (loading && i >= messages.length - 2 ? ' is-live' : '')}>
                  <ChatMessage
                    onAskAnswer={i === messages.length - 1 ? onSend : undefined}
                    messageId={msg.id}
                    isError={msg.error}
                    role={msg.role}
                    content={msg.content}
                    blocks={msg.blocks}
                    citations={msg.citations}
                    webSources={msg.webSources}
                    toolCalls={msg.toolCalls}
                    artifacts={msg.artifacts}
                    templateSuggestions={msg.templateSuggestions}
                    applicationPlans={msg.applicationPlans}
                    entitlementBreakdowns={msg.entitlementBreakdowns}
                    caseLaw={msg.caseLaw}
                    cheatSheets={msg.cheatSheets}
                    quizzes={msg.quizzes}
                    timing={msg.timing}
                    isStreaming={isLastAssistant}
                    compaction={msg.compaction}
                    onOpenCitation={(c) => pdf.open({ documentId: c.document_id, actName: c.act_name, pageStart: c.page_start, pageEnd: c.page_end, section: c.section })}
                    onOpenArtifact={(a) => pdf.open({ artifactId: a.id, actName: a.title, pageStart: 1 })}
                    onUseTemplate={drafts.onUseTemplate}
                    onDraftBundle={drafts.onDraftBundle}
                    onDraftIndividual={drafts.onDraftIndividual}
                  />
                </div>
              )
            })}
            <div ref={endRef} />
          </div>
        </div>
        <div ref={composerRef} className="cp-harness-composer">
          <div style={{ position: 'relative' }}>
            {showLatest && (
              <button type="button" className="cp-jump-latest" aria-label="Go to the latest response" onClick={() => scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: reducedMotion ? 'instant' : 'smooth' })}>
                <ArrowDown size={17} aria-hidden="true" />
              </button>
            )}
            <CanopyComposer {...composer} onSend={onSend} compact />
            <div className={'cp-harness-foot' + (footNote ? ' has-note' : '')}>{footNote ?? 'Levy can make mistakes. Review sources and drafts.'}</div>
          </div>
        </div>
      </div>
    </div>
  )
}

/** The conversation's frame while a past chat is fetched. */
export function CanopyConversationSkeleton() {
  return (
    <div className="cp-harness">
      <ChatBackdrop reading={false} />
      <div className="cp-harness-chat">
        <div className="cp-harness-scroll" role="status" aria-label="Opening the conversation">
          <div className="cp-ghost" aria-hidden="true">
            <span className="cp-ghost-q" />
            <span className="cp-ghost-a"><i /><i /><i /><i /><i /><i /><i /></span>
          </div>
        </div>
      </div>
    </div>
  )
}
