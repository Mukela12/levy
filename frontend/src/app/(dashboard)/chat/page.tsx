'use client'

import { useState, useRef, useEffect } from 'react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/components/auth/auth-provider'
import { createClient } from '@/lib/supabase'
import { streamQuery } from '@/lib/api'
import { ChatInput } from '@/components/chat/chat-input'
import { useRegisterBrief } from '@/components/chat/brief-context'
import { useChatStream, type Message } from '@/components/chat/chat-stream-context'
import { usePdfViewer } from '@/components/chat/pdf-viewer-context'
import { attachDocumentToSession, promoteDocument, uploadDocument, type LibraryDocument } from '@/lib/api'
import {
  BookOpen,
  Search,
  Gavel,
  Paperclip,
  X,
  Loader2,
  ArrowUpToLine,
  Home,
  FileSearch,
  Users,
  Car,
  GraduationCap,
  ShieldCheck,
} from 'lucide-react'
import { LevyLogo } from '@/components/ui/levy-logo'
import { useTurnstile } from '@/lib/use-turnstile'
import { captureAttribution, sourceSummary } from '@/lib/attribution'
import { adSeed } from '@/lib/ad-landing'
import { useUiVariant } from '@/lib/ui-variant'
import { WelcomeScene } from '@/components/canopy/welcome-scene'
import { CanopyComposer } from '@/components/canopy/composer'
// The opening screen shows no answer, so everything that draws one (the conversation, markdown, cards,
// diagrams) loads after it. loadConversation() is also called once the page is idle, so the code is
// already there by the time a first question is sent.
const loadConversation = () => import('@/components/canopy/conversation')
const CanopyConversation = dynamic(() => loadConversation().then((m) => m.CanopyConversation), { ssr: false })
const ChatMessage = dynamic(() => import('@/components/chat/chat-message').then((m) => m.ChatMessage), { ssr: false })
const ThinkingGlow = dynamic(() => import('@/components/chat/chat-message').then((m) => m.ThinkingGlow), { ssr: false })
const BriefPanel = dynamic(() => import('@/components/chat/brief-panel').then((m) => m.BriefPanel), { ssr: false })
const AttachmentsSheet = dynamic(() => import('@/components/chat/attachments-sheet').then((m) => m.AttachmentsSheet), { ssr: false })
import { chatPath } from '@/lib/routes'
import { useMatterChoice } from '@/components/matters/use-matter-choice'
import { connectionMessage } from '@/lib/network'

function getGreeting(): string {
  const h = new Date().getHours()
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

// Eight starting points, ordered by what real users actually arrive with.
//
// These were previously ordered by what our TEST users reached for, which put
// foreign-investment thresholds first. The 11-25 Jul review showed four of ten
// new signups opened with that exact canned question and never came back,
// while the people who stayed arrived with a father who had vanished for nine
// years, a K3,000 traffic stop, a bail application to draft, and a mock exam.
// Each prompt is one focused question so the agent answers it directly instead
// of unrolling a four-section essay.
const quickActions = [
  {
    icon: Search,
    label: 'Unfair dismissal',
    description:
      'I was dismissed from my job without notice or a hearing. What are my rights and what can I claim?',
  },
  {
    icon: Users,
    label: 'Custody & maintenance',
    description:
      'How do I apply for custody of my child and an order for maintenance, and what does the court consider?',
  },
  {
    icon: Gavel,
    label: 'Draft a court document',
    description:
      'Help me draft an affidavit in support of my application, and walk me through what to file next.',
  },
  {
    icon: GraduationCap,
    label: 'Study & mock exam',
    description:
      'Quiz me on the law of contract in Zambia with a graded multiple-choice mock exam, with citations and explanations.',
  },
  {
    icon: Car,
    label: 'Traffic stops & fines',
    description:
      'The police stopped me and asked me to pay a fine. What is a penalty unit worth, and what does the law actually say?',
  },
  {
    icon: Home,
    label: 'Land & title',
    description:
      'How do I check or transfer a land title in Zambia, and what do I do if someone has lodged a caveat against it?',
  },
  {
    icon: BookOpen,
    label: 'Register a business',
    description:
      'What are the steps and forms required to register a company or business name with PACRA?',
  },
  {
    icon: ShieldCheck,
    label: 'Arrest & bail',
    description:
      'What are my rights if I am arrested in Zambia, and how do I apply for bail?',
  },
]

// Where a question waits while its asker signs in (see continueSignedIn).
const PENDING_QUESTION_KEY = 'levy-pending-question'

// The server's refusal when a guest's browser check produced nothing usable.
const isVerifyFailure = (e: unknown) => e instanceof Error && /verify your browser/i.test(e.message)

// What the check card says when the check failed, by the reason the widget gave.
function checkFailureTitle(reason: string | null): string {
  if (reason === 'script_error' || reason === 'timeout:script') return 'The security check could not load on this connection.'
  if (reason === 'unsupported') return 'This browser cannot run the security check.'
  return 'The security check did not finish.'
}

export default function NewChatPage() {
  const [messages, setMessages] = useState<Message[]>([])
  const [loading, setLoading] = useState(false)
  const [sessionId, setSessionId] = useState<string | null>(null)
  // Free-trial state for signed-out visitors (server-authoritative, streamed
  // back on the `trial` event so we can nudge before they hit the wall).
  const [trialLeft, setTrialLeft] = useState<number | null>(null)
  // Proof of one solved challenge, issued by the server with the first answer.
  // Memory only: a reload re-verifies once, which is the cost of not letting a
  // pass outlive the page it was earned on.
  const anonPassRef = useRef<string | null>(null)
  // A guest question that was not answered because the browser check failed.
  // The check card's Try again sends it again; sign-in carries it over.
  const [retryQuestion, setRetryQuestion] = useState('')
  const lastQuestionRef = useRef('')
  const [accentLineWidth, setAccentLineWidth] = useState(0)
  const [webSearch, setWebSearch] = useState(false)
  // Seed payload for the input box. An empty `text` focuses the box without
  // filling it (see chat-input.tsx).
  // A question that never left the phone goes back into the conversation's
  // composer. Its own seed, so the welcome composer is never pre-filled with it.
  const [retrySeed, setRetrySeed] = useState<{ text: string; nonce: number }>({ text: '', nonce: 0 })
  const [inputSeed, setInputSeed] = useState<{ text: string; nonce: number }>({
    text: '',
    nonce: 0,
  })
  // "Review my draft" is a MODE, not a pre-filled template. The old version
  // seeded the box with a primer ending in "--- MY DRAFT ---" and every single
  // person who clicked it (4 of 4, over three months) pressed send without
  // pasting anything. Now the box stays empty, so there is nothing to send by
  // accident, and the primer is attached at send time instead.
  const [reviewArmed, setReviewArmed] = useState(false)
  const [hasWelcomeDraft, setHasWelcomeDraft] = useState(false)
  // Staged attachments for the very first message: persisted into the
  // chat_session_documents join table once the session is created.
  const [stagedAttachments, setStagedAttachments] = useState<LibraryDocument[]>([])
  const [attachmentsOpen, setAttachmentsOpen] = useState(false)
  // Save-to-Library promotion state (per chip).
  const [promoting, setPromoting] = useState<Set<string>>(new Set())
  const [promoted, setPromoted] = useState<Set<string>>(new Set())
  const [promotionSuggested, setPromotionSuggested] = useState<Set<string>>(new Set())
  // Uploads with no text layer (scans, photos), flagged on their chip.
  const [scanned, setScanned] = useState<Set<string>>(new Set())
  const pdf = usePdfViewer()
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const { user, session, loading: authLoading } = useAuth()
  useEffect(() => {
    const warm = () => { void loadConversation() }
    if ('requestIdleCallback' in window) { const id = window.requestIdleCallback(warm, { timeout: 4000 }); return () => window.cancelIdleCallback(id) }
    const t = setTimeout(warm, 1500)
    return () => clearTimeout(t)
  }, [])
  const matter = useMatterChoice(user?.id)
  // While the browser-check card shows, the welcome content moves down by
  // its height on phones, so the card never covers the question box.
  const checkRef = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = checkRef.current
    const root = document.documentElement
    if (!el) return
    const sync = () => {
      const open = !el.hidden && el.dataset.card !== 'hidden'
      if (open) {
        root.style.setProperty('--cp-check-h', `${Math.ceil(el.getBoundingClientRect().height)}px`)
        root.dataset.checkOpen = ''
      } else {
        delete root.dataset.checkOpen
      }
    }
    sync()
    const size = new ResizeObserver(sync)
    size.observe(el)
    const attrs = new MutationObserver(sync)
    attrs.observe(el, { attributes: true, attributeFilter: ['hidden', 'data-card'] })
    return () => { size.disconnect(); attrs.disconnect(); delete root.dataset.checkOpen }
  })
  const router = useRouter()
  // Browser check for signed-out visitors. Inert (and `enabled: false`) once
  // signed in, or if no site key is configured — in which case the backend
  // keeps requiring sign-in anyway.
  // No challenge once the free questions are gone: verifying for a question
  // you are not allowed to ask is the worst version of this.
  const turnstile = useTurnstile(!authLoading && !user && trialLeft !== 0)
  const primeTurnstile = turnstile.prime
  useEffect(() => {
    if (hasWelcomeDraft || inputSeed.text) primeTurnstile()
  }, [hasWelcomeDraft, inputSeed.text, primeTurnstile])
  const { send } = useChatStream()
  const seededRef = useRef(false)
  const canopy = useUiVariant().variant === 'canopy'

  // Expose the raw messages state (stable reference) to the layout-level
  // Brief button + bottom sheet. Do NOT map here - that creates a new array
  // every render and would loop with the provider's setState.
  useRegisterBrief(messages, session?.access_token)

  // Animate accent line on mount
  useEffect(() => {
    const timer = setTimeout(() => setAccentLineWidth(64), 100)
    return () => clearTimeout(timer)
  }, [])

  // Only auto-scroll when the user is already near the bottom, so a
  // streaming reply doesn't yank them down while they read from the top.
  useEffect(() => {
    const el = scrollContainerRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 140
    if (nearBottom) messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  // Seeded prompt from /chat?q=... (Study launcher, Act pages, answer pages).
  // We PRE-FILL the composer and let the user press send. We must NOT auto-send:
  // search crawlers render this page when they follow the many /chat?q= links,
  // and an auto-send would fire a full (billed) agent run on every crawl.
  useEffect(() => {
    if (seededRef.current) return
    const q = new URLSearchParams(window.location.search).get('q')
    if (!q) {
      // No question in the link: a visitor from an ad gets that ad's question
      // (lib/ad-landing.ts). The address is left alone, so the visit is still
      // counted under the ad's tags.
      const fromAd = adSeed(window.location.search)
      if (fromAd) {
        seededRef.current = true
        setInputSeed({ text: fromAd, nonce: Date.now() })
      }
      return
    }
    seededRef.current = true
    // Keep the link's tags before the address is tidied: this effect can run
    // before the one in AuthProvider that normally records them.
    captureAttribution()
    window.history.replaceState(null, '', '/chat')
    setInputSeed({ text: q, nonce: Date.now() })
  }, [])

  // A question kept when a visitor chose "Sign in instead" after failing the
  // browser check: put it back in the composer once they are signed in. Not
  // sent automatically, like the ?q= seed above.
  useEffect(() => {
    if (authLoading || !user) return
    try {
      const kept = sessionStorage.getItem(PENDING_QUESTION_KEY)
      if (!kept) return
      sessionStorage.removeItem(PENDING_QUESTION_KEY)
      setInputSeed({ text: kept, nonce: Date.now() })
    } catch {
      // storage unavailable: nothing to restore
    }
  }, [authLoading, user])

  // Upload-from-chat on the new-chat page: ingest the file into the user's
  // library now (so we have a document_id), then stage it locally. On send,
  // the staged doc is pinned to the user message and the session never
  // session-attaches it (per-message scoping).
  async function handleUploadFile(file: File) {
    if (!user) return
    const res = await uploadDocument(file, session?.access_token, user.id)
    if (res.suggest_promotion) {
      setPromotionSuggested((prev) => new Set(prev).add(res.document_id))
    }
    if (res.needs_ocr) {
      setScanned((prev) => new Set(prev).add(res.document_id))
    }
    setStagedAttachments((prev) => [
      ...prev,
      { id: res.document_id, title: file.name, is_global: false } as LibraryDocument,
    ])
  }

  async function handlePromote(docId: string) {
    setPromoting((prev) => new Set(prev).add(docId))
    try {
      await promoteDocument(docId, session?.access_token)
      setPromoted((prev) => new Set(prev).add(docId))
      setPromotionSuggested((prev) => {
        const n = new Set(prev)
        n.delete(docId)
        return n
      })
    } catch (err) {
      console.error('promote failed', err)
    } finally {
      setPromoting((prev) => {
        const n = new Set(prev)
        n.delete(docId)
        return n
      })
    }
  }

  async function createSession(firstMessage: string): Promise<string> {
    const supabase = createClient()
    const title = firstMessage.length > 60 ? firstMessage.slice(0, 57) + '...' : firstMessage
    const { data, error } = await supabase
      .from('chat_sessions')
      .insert({ user_id: user?.id, title, matter_id: matter?.value || null })
      .select('id')
      .single()

    if (error) throw error
    return data.id
  }

  const REVIEW_PRIMER =
    'Please review the following draft and give me a candid critique — ' +
    'strengths, gaps and missing provisions, any enforceability or legal ' +
    'issues (with citations to Zambian law), and language/style fixes. ' +
    'Then offer to mark up my draft with your changes as tracked changes in Word.\n\n--- MY DRAFT ---\n'

  async function handleSend(rawQuestion: string) {
    // Attach the review primer at send time, so the user only ever typed (or
    // pasted) their own draft and could not fire the template on its own.
    const question = reviewArmed ? REVIEW_PRIMER + rawQuestion : rawQuestion
    if (reviewArmed) setReviewArmed(false)

    // Signed-in: hand the stream to the shared provider so it keeps running
    // even if the user switches chats, then move to the saved-thread route.
    if (user) {
      setLoading(true)
      // Optimistic display so the welcome screen doesn't linger during the
      // route transition; the [id] page re-renders from the provider on mount.
      setMessages([
        { role: 'user', content: question },
        { role: 'assistant', content: '', blocks: [] },
      ])
      try {
        const sid = sessionId ?? (await createSession(question))
        if (!sessionId) setSessionId(sid)
        const pending = stagedAttachments.map((d) => ({ id: d.id, title: d.title }))
        // Skip attachDocumentToSession on purpose: with per-message scoping the
        // doc is passed as attached_doc_ids on this turn only, and pinned to
        // the user message via the attachments block. Session-level attachment
        // is what caused chips to bleed into subsequent turns.
        send(sid, question, {
          token: session?.access_token,
          webSearch,
          userId: user.id,
          attachedDocIds: pending.map((d) => d.id),
          attachedDocs: pending,
        })
        setStagedAttachments([])
        router.replace(chatPath(sid), { scroll: false })
      } catch (e) {
        const offline = connectionMessage(e, true)
        const content =
          offline ??
          (e instanceof Error && !e.message.startsWith('API error') && !e.message.startsWith('No response')
            ? e.message
            : 'Sorry, I encountered an error processing your question. Please try again.')
        // Nothing reached Levy, so give the question back instead of making them retype it.
        if (offline) setRetrySeed({ text: rawQuestion, nonce: Date.now() })
        setMessages((prev) => {
          const last = prev[prev.length - 1]
          const errorMsg: Message = {
            role: 'assistant',
            content,
            error: true,
          }
          if (last && last.role === 'assistant' && last.content === '') {
            return [...prev.slice(0, -1), errorMsg]
          }
          return [...prev, errorMsg]
        })
        setLoading(false)
      }
      return
    }

    // Anonymous: keep everything in React state, never touch the DB.
    setLoading(true)
    setMessages((prev) => [...prev, { role: 'user', content: question }])

    try {
      const assistantMsg: Message = {
        role: 'assistant',
        content: '',
        blocks: [],
        citations: [],
        toolCalls: [],
        artifacts: [],
      }
      setMessages((prev) => [...prev, assistantMsg])

      const updateLast = (patch: (m: Message) => Message) =>
        setMessages((prev) => {
          const updated = [...prev]
          const last = updated[updated.length - 1]
          updated[updated.length - 1] = patch(last)
          return updated
        })

      const history = messages
        .filter((m) => m.content)
        .map((m) => ({ role: m.role, content: m.content }))

      // Signed-out visitors get a short free trial. The first question is
      // gated by a Turnstile challenge; the server then hands back a pass that
      // covers the rest of the visit, so the checkbox is not shown again.
      const anonPass = anonPassRef.current

      const run = (turnstileToken: string | null, anonPass: string | null) => streamQuery(
        question,
        {
          token: session?.access_token,
          webSearch,
          history,
          turnstileToken,
          anonPass,
          turnstileError: turnstileToken || anonPass ? null : turnstile.lastError(),
          source: session ? null : sourceSummary(),
        },
        undefined,
        undefined,
        {
          onTrial: ({ remaining, pass }) => {
            setTrialLeft(remaining)
            if (pass) anonPassRef.current = pass
          },
          onToken: (chunk) =>
            updateLast((last) => {
              // Append the chunk to the trailing text block, or start a new one
              // if the last block is a tool call (means a new prose segment).
              const blocks = [...(last.blocks ?? [])]
              const tail = blocks[blocks.length - 1]
              if (tail && tail.kind === 'text') {
                blocks[blocks.length - 1] = { kind: 'text', text: tail.text + chunk }
              } else {
                blocks.push({ kind: 'text', text: chunk })
              }
              return { ...last, content: last.content + chunk, blocks }
            }),
          onToolCall: (call) =>
            updateLast((last) => ({
              ...last,
              blocks: [...(last.blocks ?? []), { kind: 'tool', toolCallId: call.id }],
              toolCalls: [
                ...(last.toolCalls ?? []),
                { ...call, status: 'running', db: [], web: [] },
              ],
            })),
          onToolResult: (result) =>
            updateLast((last) => ({
              ...last,
              toolCalls: (last.toolCalls ?? []).map((c) =>
                c.id === result.id
                  ? {
                      ...c,
                      status: result.ok ? 'ok' : 'error',
                      durationMs: result.ms,
                      db: result.db,
                      web: result.web,
                    }
                  : c,
              ),
            })),
          // Guests get the same citation checks, repealed-Act flags included.
          onScope: (scope) =>
            updateLast((last) => ({
              ...last,
              blocks: [...(last.blocks ?? []).filter((b) => b.kind !== 'scope'), { kind: 'scope', ...scope }],
            })),
          onCitationAudit: (citations) =>
            updateLast((last) => ({
              ...last,
              blocks: [...(last.blocks ?? []), { kind: 'citation_audit', citations }],
            })),
          onArtifact: (artifact) =>
            updateLast((last) => {
              const existing = last.artifacts ?? []
              if (existing.some((a) => a.id === artifact.id)) return last
              return { ...last, artifacts: [...existing, artifact] }
            }),
          onCompaction: (info) =>
            updateLast((last) => ({
              ...last,
              compaction: {
                summarised_messages: info.summarised_messages,
                tokens_before: info.tokens_before,
                tokens_after: info.tokens_after,
              },
            })),
          onTemplateSuggestion: (event) =>
            updateLast((last) => {
              const blocks = [...(last.blocks ?? [])]
              const existing = blocks.findIndex(
                (b) => b.kind === 'templates' && b.toolCallId === event.tool_call_id,
              )
              if (existing >= 0) {
                blocks[existing] = {
                  kind: 'templates',
                  toolCallId: event.tool_call_id,
                  templates: event.templates,
                }
              } else {
                blocks.push({
                  kind: 'templates',
                  toolCallId: event.tool_call_id,
                  templates: event.templates,
                })
              }
              return {
                ...last,
                blocks,
                templateSuggestions: {
                  ...(last.templateSuggestions ?? {}),
                  [event.tool_call_id]: event.templates,
                },
              }
            }),
          onApplicationPlan: (event) =>
            updateLast((last) => {
              const blocks = [...(last.blocks ?? [])]
              const existing = blocks.findIndex(
                (b) => b.kind === 'application_plan' && b.toolCallId === event.tool_call_id,
              )
              if (existing >= 0) {
                blocks[existing] = {
                  kind: 'application_plan',
                  toolCallId: event.tool_call_id,
                  plan: event.plan,
                }
              } else {
                blocks.push({
                  kind: 'application_plan',
                  toolCallId: event.tool_call_id,
                  plan: event.plan,
                })
              }
              return {
                ...last,
                blocks,
                applicationPlans: {
                  ...(last.applicationPlans ?? {}),
                  [event.tool_call_id]: event.plan,
                },
              }
            }),
          onEntitlementBreakdown: (event) =>
            updateLast((last) => {
              const blocks = [...(last.blocks ?? [])]
              const existing = blocks.findIndex(
                (b) => b.kind === 'entitlement' && b.toolCallId === event.tool_call_id,
              )
              const block = {
                kind: 'entitlement' as const,
                toolCallId: event.tool_call_id,
                breakdown: event.breakdown,
              }
              if (existing >= 0) blocks[existing] = block
              else blocks.push(block)
              return {
                ...last,
                blocks,
                entitlementBreakdowns: {
                  ...(last.entitlementBreakdowns ?? {}),
                  [event.tool_call_id]: event.breakdown,
                },
              }
            }),
          onCaseLaw: (event) =>
            updateLast((last) => {
              const blocks = [...(last.blocks ?? [])]
              const existing = blocks.findIndex(
                (b) => b.kind === 'case_law' && b.toolCallId === event.tool_call_id,
              )
              const block = {
                kind: 'case_law' as const,
                toolCallId: event.tool_call_id,
                cases: event.cases,
              }
              if (existing >= 0) blocks[existing] = block
              else blocks.push(block)
              return {
                ...last,
                blocks,
                caseLaw: {
                  ...(last.caseLaw ?? {}),
                  [event.tool_call_id]: event.cases,
                },
              }
            }),
          onCheatSheet: (event) =>
            updateLast((last) => {
              const blocks = [...(last.blocks ?? [])]
              const existing = blocks.findIndex(
                (b) => b.kind === 'cheat_sheet' && b.toolCallId === event.tool_call_id,
              )
              const block = {
                kind: 'cheat_sheet' as const,
                toolCallId: event.tool_call_id,
                cheatSheet: event.cheat_sheet,
              }
              if (existing >= 0) blocks[existing] = block
              else blocks.push(block)
              return {
                ...last,
                blocks,
                cheatSheets: {
                  ...(last.cheatSheets ?? {}),
                  [event.tool_call_id]: event.cheat_sheet,
                },
              }
            }),
          onDiagram: (event) =>
            updateLast((last) => {
              const blocks = [...(last.blocks ?? [])]
              const existing = blocks.findIndex(
                (b) => b.kind === 'diagram' && b.toolCallId === event.tool_call_id,
              )
              const block = { kind: 'diagram' as const, toolCallId: event.tool_call_id, diagram: event.diagram }
              if (existing >= 0) blocks[existing] = block
              else blocks.push(block)
              return { ...last, blocks }
            }),
          onQuiz: (event) =>
            updateLast((last) => {
              const blocks = [...(last.blocks ?? [])]
              const existing = blocks.findIndex(
                (b) => b.kind === 'quiz' && b.toolCallId === event.tool_call_id,
              )
              const block = {
                kind: 'quiz' as const,
                toolCallId: event.tool_call_id,
                quiz: event.quiz,
              }
              if (existing >= 0) blocks[existing] = block
              else blocks.push(block)
              return {
                ...last,
                blocks,
                quizzes: {
                  ...(last.quizzes ?? {}),
                  [event.tool_call_id]: event.quiz,
                },
              }
            }),
          onDone: (metadata) => {
            updateLast((last) => ({
              ...last,
              citations: metadata.chunks_used,
              webSources: metadata.web_sources,
              timing: { total_ms: metadata.timing?.total_ms ?? 0 },
            }))
            setLoading(false)
          },
          onError: (msg) =>
            updateLast((last) => ({
              ...last,
              content:
                (last.content || '') + (last.content ? '\n\n' : '') + `_Error: ${msg}_`,
            })),
        },
      )

      lastQuestionRef.current = rawQuestion
      setRetryQuestion('')
      // A token the server refused (spent or expired on the way) gets one
      // fresh check, drawn on screen. No token at all is not retried behind
      // the person's back: the check card already says why and offers Try
      // again and sign-in, instead of another silent 30 seconds.
      const challenge = async () => {
        const token = await turnstile.getToken()
        try {
          await run(token, null)
        } catch (e) {
          if (!isVerifyFailure(e) || !token) throw e
          turnstile.restart()
          await run(await turnstile.getToken(), null)
        }
      }
      try {
        if (anonPass) {
          try {
            await run(null, anonPass)
          } catch (e) {
            // The pass is bound to the IP it was issued to. If the visitor's
            // network changed (mobile data does this), the server refuses it
            // and nothing has streamed yet, so fall back to a fresh challenge.
            if (!isVerifyFailure(e)) throw e
            anonPassRef.current = null
            await challenge()
          }
        } else {
          await challenge()
        }
      } catch (e) {
        if (isVerifyFailure(e)) {
          setRetryQuestion(rawQuestion)
          turnstile.fail()
        }
        throw e
      }
    } catch (e) {
      const offline = connectionMessage(e, true)
      if (offline) setRetrySeed({ text: rawQuestion, nonce: Date.now() })
      const errorMsg: Message = {
        role: 'assistant',
        error: true,
        content:
          offline ??
          (isVerifyFailure(e)
            ? 'Not answered yet: the browser check for free questions did not finish.'
            : e instanceof Error && !e.message.startsWith('API error') && !e.message.startsWith('No response')
              ? e.message
              : 'Sorry, I encountered an error processing your question. Please try again.'),
      }
      setMessages((prev) => {
        const last = prev[prev.length - 1]
        if (last && last.role === 'assistant' && last.content === '') {
          return [...prev.slice(0, -1), errorMsg]
        }
        return [...prev, errorMsg]
      })
      setLoading(false)
    }
  }

  const hasMessages = messages.length > 0
  const isAnonymous = !user
  const displayName = user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'Counsel'
  const greetingName = user ? displayName : 'there'

  // Free-trial nudge for signed-out visitors. Rendered under BOTH composers
  // (welcome screen and conversation view) — the count only arrives after the
  // first answer, by which point the conversation view is the one on screen.
  function continueSignedIn(path: string) {
    try {
      if (lastQuestionRef.current) sessionStorage.setItem(PENDING_QUESTION_KEY, lastQuestionRef.current)
    } catch {
      // storage unavailable: the question is not kept, sign-in still works
    }
    router.push(path)
  }

  // The browser check card for guests. Fixed near the top of the screen, at
  // full widget width, outside the welcome / conversation branches: the old
  // holder sat at `left: 50%` near the bottom, which squeezed the 300 px
  // widget to half a phone's width, put it behind the Android keyboard or the
  // composer, and the sign-in offer lived in a footer phones hide. Mounted
  // once here because those branches swap composers on the first send, and a
  // widget whose host unmounts fails every later question (error 300010).
  const checkCard = turnstile.card
  const checkPanel = turnstile.enabled ? (
    <section
      ref={checkRef}
      className="cp-check"
      data-card={checkCard}
      hidden={!turnstile.showing}
      aria-label={checkCard === 'hidden' ? undefined : 'Security check'}
    >
      {checkCard !== 'hidden' && (
        <div className="cp-check-copy" role="status" aria-live="polite">
          {checkCard === 'interactive' && (
            <>
              <strong>One quick check</strong>
              <p>Tick the box so Levy knows you are a person. Signing in skips this check.</p>
            </>
          )}
          {checkCard === 'checking' && (
            <>
              <strong>Checking your browser…</strong>
              <p>Free questions need a quick security check. On mobile data it can take a moment.</p>
            </>
          )}
          {checkCard === 'failed' && (
            <>
              <strong>{checkFailureTitle(turnstile.reason)}</strong>
              <p>
                {retryQuestion ? 'Levy has not answered yet. ' : ''}
                Try again, or sign in: signing in skips the check
                {retryQuestion ? ' and your question will be waiting for you' : ''}.
              </p>
            </>
          )}
        </div>
      )}
      <div ref={turnstile.holderRef} className="cp-turnstile" />
      {checkCard !== 'hidden' && (
        <div className="cp-verify-actions">
          {checkCard === 'failed' && (
            <button
              type="button"
              className="cp-verify-primary"
              onClick={() => {
                const q = retryQuestion
                setRetryQuestion('')
                turnstile.restart()
                if (q) void handleSend(q)
              }}
            >
              Try again
            </button>
          )}
          <button
            type="button"
            className={checkCard === 'failed' ? undefined : 'cp-verify-primary'}
            onClick={() => continueSignedIn('/auth/login')}
          >
            Sign in instead
          </button>
          {checkCard === 'failed' && (
            <>
              <button type="button" onClick={() => continueSignedIn('/auth/signup')}>
                Create a free account
              </button>
              <button
                type="button"
                className="cp-check-close"
                onClick={() => {
                  // Put the card away and give the question back to the composer.
                  const q = retryQuestion
                  setRetryQuestion('')
                  turnstile.dismiss()
                  if (q) setRetrySeed({ text: q, nonce: Date.now() })
                }}
              >
                Not now
              </button>
            </>
          )}
        </div>
      )}
    </section>
  ) : null

  const trialNudge =
    turnstile.enabled && trialLeft !== null ? (
      <span className="cp-trial-note">
        {trialLeft > 0
          ? <>{trialLeft} free {trialLeft === 1 ? 'question' : 'questions'} left today. </>
          : <>That is your free questions for today. </>}
        <button type="button" onClick={() => router.push('/auth/signup')}>Sign up free</button>
        <span className="cp-trial-more">{trialLeft > 0 ? ' to keep your chats and drafts.' : ' to keep going.'}</span>
      </span>
    ) : null

  const composerNote = trialNudge

  return (
    <div className="flex flex-1 overflow-hidden" style={{ overscrollBehavior: 'none' }}>
      {/* Cloudflare Turnstile host and its card (see checkPanel). Normally
          empty: appearance is interaction-only, so nothing draws unless
          Cloudflare wants the person to tick a box or a check is slow. */}
      {checkPanel}
      {/* Main chat area */}
      <div className="flex-1 flex flex-col min-w-0 relative">
        {!hasMessages && canopy ? (
          <WelcomeScene
            greeting={user ? `${getGreeting()}, ${displayName}` : getGreeting()}
            isAnonymous={isAnonymous}
            hasDraft={hasWelcomeDraft}
            starters={quickActions}
            onStarter={(question) => {
              setReviewArmed(false)
              setInputSeed((s) => ({ text: question, nonce: s.nonce + 1 }))
            }}
            composer={
              <CanopyComposer
                onDraftPresenceChange={setHasWelcomeDraft}
                onSend={handleSend}
                disabled={loading}
                webSearch={webSearch}
                onWebSearchChange={setWebSearch}
                onAttachClick={user ? () => setAttachmentsOpen(true) : undefined}
                onUploadFile={user ? handleUploadFile : undefined}
                attachNeedsAccount={!user}
                attachmentCount={stagedAttachments.length}
                seed={inputSeed}
                mode={reviewArmed ? 'review' : 'research'}
                onModeChange={(m) => setReviewArmed(m === 'review')}
                matter={matter}
                strip={
                  stagedAttachments.length > 0 ? (
                    <div className="cp-chips" aria-label="Attached documents">
                      {stagedAttachments.map((d) => {
                        const isPromoting = promoting.has(d.id)
                        const isPromoted = promoted.has(d.id)
                        const suggested = promotionSuggested.has(d.id)
                        return (
                          <span key={d.id} className="cp-chip">
                            <Paperclip size={11} />
                            <span className="cp-chip-title">{d.title}</span>
                            {scanned.has(d.id) && (
                              <span className="cp-chip-flag" title="No text layer: this looks like a scan or photo. Levy reads its pages as images, which is slower, and will tell you if it cannot read it.">Scan</span>
                            )}
                            {!isPromoted && (
                              <button
                                type="button"
                                onClick={() => handlePromote(d.id)}
                                disabled={isPromoting}
                                title={suggested ? "You've used this file before. Save it to your library for cross-chat search" : 'Save to library for cross-chat search'}
                                aria-label="Save to library"
                              >
                                {isPromoting ? <Loader2 size={11} className="animate-spin" /> : <ArrowUpToLine size={11} />}
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label={`Remove ${d.title}`}
                              onClick={() => setStagedAttachments((prev) => prev.filter((x) => x.id !== d.id))}
                            >
                              <X size={11} />
                            </button>
                          </span>
                        )
                      })}
                    </div>
                  ) : null
                }
              />
            }
            below={composerNote}
          />
        ) : hasMessages && canopy ? (
          <CanopyConversation
            title={messages.find((m) => m.role === 'user')?.content.slice(0, 90) || 'New conversation'}
            messages={messages}
            loading={loading}
            onSend={handleSend}
            token={session?.access_token}
            composer={{
              disabled: loading,
              webSearch,
              onWebSearchChange: setWebSearch,
              onAttachClick: user ? () => setAttachmentsOpen(true) : undefined,
              onUploadFile: user ? handleUploadFile : undefined,
              attachNeedsAccount: !user,
              attachmentCount: stagedAttachments.length,
              ...(retrySeed.nonce ? { seed: retrySeed } : {}),
            }}
            footNote={composerNote ?? undefined}
          />
        ) : !hasMessages ? (
          /* ── Welcome State ── */
          <div
            className="flex-1 flex flex-col items-center px-4 relative overflow-y-auto overscroll-none"
            style={{ overscrollBehavior: 'none' }}
          >
            {/* Subtle radial background */}
            <div
              className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[500px] h-[400px] pointer-events-none"
              style={{ background: 'radial-gradient(ellipse at center, rgba(34, 197, 94, 0.04) 0%, transparent 70%)' }}
            />

            {/* Centering wrapper: my-auto centers the content when it fits the
                viewport and collapses to a clean top-aligned scroll when it
                overflows on short phones — so the greeting never clips and the
                screen no longer rubber-bands. */}
            <div className="w-full flex flex-col items-center my-auto">

            <div className="text-center mb-8 space-y-4 relative z-10">
              {/* Levy logo, centered above the accent line */}
              <div className="flex justify-center mb-3">
                <LevyLogo size={56} className="opacity-90" />
              </div>

              {/* Emerald accent line - animates width */}
              <div
                className="mx-auto h-[2px] rounded-full bg-gradient-to-r from-transparent via-emerald-500/60 to-transparent mb-6 transition-all duration-1000 ease-out"
                style={{ width: `${accentLineWidth}px` }}
              />

              {/* Personalized greeting */}
              <h1
                className="text-3xl font-bold text-foreground tracking-tight"
                style={{ fontFamily: "'Instrument Serif', Georgia, serif" }}
              >
                {getGreeting()}, {greetingName}
              </h1>
              <p
                className="text-[15px] text-muted-foreground/60 italic"
                style={{ fontFamily: "'Instrument Serif', Georgia, serif" }}
              >
                Your counsel awaits
              </p>
              {isAnonymous && (
                <p className="text-[12px] text-white/35 max-w-md mx-auto pt-1">
                  Try a question. No account needed.
                  <Link
                    href="/auth/login"
                    className="ml-1 text-emerald-400/80 hover:text-emerald-400 underline decoration-emerald-500/30 underline-offset-2"
                  >
                    Sign in to save your chats
                  </Link>
                  .
                </p>
              )}
            </div>

            {/* Practice-area starter cards. Eight areas in 2 columns on
                mobile / 4 on desktop. Each card shows the area label only
                — the long descriptions live on hover (title tooltip) so
                the grid feels calm at first glance and only reveals the
                example question when the user actually points at one. */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5 mb-3 max-w-3xl w-full relative z-10">
              {quickActions.map((action, i) => (
                <button
                  key={i}
                  onClick={() => handleSend(action.description)}
                  title={action.description}
                  className="flex items-center gap-2 px-3 py-2.5 rounded-lg text-left transition-colors duration-150 group border border-white/[0.06] bg-white/[0.02] hover:border-emerald-500/20 hover:bg-emerald-500/[0.04]"
                >
                  <action.icon className="w-4 h-4 text-white/25 group-hover:text-emerald-400/70 transition-colors flex-shrink-0" />
                  <span className="text-[12px] font-medium text-white/60 group-hover:text-white/90 transition-colors truncate">
                    {action.label}
                  </span>
                </button>
              ))}
            </div>

            {/* Review-my-work starter. Arms a mode and focuses an EMPTY box —
                it deliberately pre-fills nothing, because the template version
                was sent empty by every user who tried it. */}
            <button
              onClick={() => {
                setReviewArmed(true)
                setInputSeed((s) => ({ text: '', nonce: s.nonce + 1 }))
              }}
              aria-pressed={reviewArmed}
              className={`mb-6 max-w-3xl w-full flex items-center gap-2.5 px-3.5 py-3 rounded-lg text-left transition-colors duration-150 group border relative z-10 ${
                reviewArmed
                  ? 'border-emerald-500/60 bg-emerald-500/[0.12]'
                  : 'border-emerald-500/20 bg-emerald-500/[0.04] hover:border-emerald-500/35 hover:bg-emerald-500/[0.07]'
              }`}
            >
              <FileSearch className="w-4 h-4 text-emerald-400/70 flex-shrink-0" />
              <span className="flex-1 min-w-0">
                <span className="block text-[12.5px] font-medium text-white/85">
                  Review my draft
                </span>
                <span className="block text-[11px] text-white/40 truncate">
                  {reviewArmed
                    ? 'Paste your draft below and send — Levy will critique it.'
                    : 'Paste a contract, affidavit or submission. Levy critiques it and finds gaps.'}
                </span>
              </span>
              {reviewArmed && (
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => {
                    e.stopPropagation()
                    setReviewArmed(false)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.stopPropagation()
                      setReviewArmed(false)
                    }
                  }}
                  className="flex-shrink-0 text-[10.5px] font-medium uppercase tracking-wider text-emerald-300/80 border border-emerald-400/30 rounded px-2 py-1 hover:bg-emerald-400/10"
                >
                  Review on · cancel
                </span>
              )}
            </button>

            <div className="w-full max-w-3xl relative z-10">
              <ChatInput
                onSend={handleSend}
                disabled={loading}
                webSearch={webSearch}
                onWebSearchChange={setWebSearch}
                onAttachClick={user ? () => setAttachmentsOpen(true) : undefined}
                onUploadFile={user ? handleUploadFile : undefined}
                attachmentCount={stagedAttachments.length}
                seed={inputSeed}
                placeholder={
                  reviewArmed
                    ? 'Paste your draft here, then send…'
                    : undefined
                }
              />
              {composerNote}
            </div>

            {/* Breadth cue — the curated library is far bigger than the eight
                cards suggest; lawyers told us it "felt limited to four areas". */}
            <Link
              href="/documents"
              className="mt-4 text-[11.5px] text-white/35 hover:text-emerald-400/80 transition-colors relative z-10"
            >
              Browse 190+ Zambian Acts, forms &amp; government documents →
            </Link>

            <p className="mt-4 text-[10px] text-white/15 relative z-10 text-center">
              Levy provides legal information, not legal advice. Always consult a qualified lawyer.
            </p>
            </div>
          </div>
        ) : (
          /* ── Chat State ── */
          <>
            <div
              ref={scrollContainerRef}
              className="flex-1 overflow-y-auto pt-6 pb-40 md:pb-32"
              style={{ overscrollBehavior: 'none' }}
            >
              <div className="max-w-3xl mx-auto space-y-6">
                {messages.map((msg, i) => {
                  const isLastAssistant =
                    loading && i === messages.length - 1 && msg.role === 'assistant'
                  const hasResearch = (msg.toolCalls?.length ?? 0) > 0
                  // Show ThinkingGlow only when nothing is happening yet -
                  // once the model has begun calling tools or streaming text,
                  // render the live ChatMessage so the user sees the research
                  // trail in real time.
                  const showGlow = isLastAssistant && !msg.content && !hasResearch
                  return (
                    <div key={i}>
                      {showGlow && <ThinkingGlow />}
                      {!showGlow && (
                        <ChatMessage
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
                          onOpenCitation={(c) =>
                            pdf.open({
                              documentId: c.document_id,
                              actName: c.act_name,
                              pageStart: c.page_start,
                              pageEnd: c.page_end,
                              section: c.section,
                            })
                          }
                          onOpenArtifact={(a) =>
                            pdf.open({
                              artifactId: a.id,
                              actName: a.title,
                              pageStart: 1,
                            })
                          }
                          onUseTemplate={(t) =>
                            handleSend(
                              `Use my "${t.name}" template (id: ${t.id}) to draft this for me. Generate the document with pdf_generate using that template's structure as the basis.`,
                            )
                          }
                          onDraftBundle={(plan) =>
                            handleSend(
                              `Proceed with the plan. Draft the full application bundle for me: ${plan.documents_to_file.join(', ')}. Apply the heading and party block consistent with a Zambian ${plan.procedural_mode} in the ${plan.court_division}. Cause number is "[CAUSE NUMBER TO BE ALLOCATED]" unless I gave you one earlier.`,
                            )
                          }
                          onDraftIndividual={(plan, kind) => {
                            const map: Record<string, string> = {
                              summons: 'the Originating Notice of Motion / Summons',
                              affidavit: 'the Affidavit in Support',
                              skeletal: 'the Skeletal Arguments',
                              order: 'the Draft Order',
                            }
                            handleSend(
                              `Proceed with the plan. Draft ${map[kind]} only, using the Zambian ${plan.procedural_mode} format for the ${plan.court_division}. Cause number is "[CAUSE NUMBER TO BE ALLOCATED]" unless I gave you one earlier.`,
                            )
                          }}
                        />
                      )}
                    </div>
                  )
                })}
                <div ref={messagesEndRef} />
              </div>
            </div>
            {/* Floating glass dock - chat input */}
            <div className="absolute inset-x-0 bottom-0 z-20 pointer-events-none">
              <div
                className="px-3 sm:px-4 pt-6 pb-[max(12px,var(--safe-area-inset-bottom, env(safe-area-inset-bottom)))]"
                style={{
                  background:
                    'linear-gradient(to top, rgba(10,10,11,0.95) 0%, rgba(10,10,11,0.6) 60%, transparent 100%)',
                }}
              >
                <div className="pointer-events-auto max-w-3xl mx-auto">
                  {stagedAttachments.length > 0 && (
                    <div className="mb-2 flex flex-wrap gap-1.5 px-1">
                      {stagedAttachments.map((d) => {
                        const isPromoting = promoting.has(d.id)
                        const isPromoted = promoted.has(d.id)
                        const suggested = promotionSuggested.has(d.id)
                        return (
                          <div
                            key={d.id}
                            className="group flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-900/90 border border-emerald-500/35 text-[11px] text-emerald-50"
                          >
                            <Paperclip size={10} className="text-emerald-300" />
                            <span className="max-w-[180px] truncate">{d.title}</span>
                            {!isPromoted && (
                              <button
                                type="button"
                                onClick={() => handlePromote(d.id)}
                                disabled={isPromoting}
                                title={
                                  suggested
                                    ? "You've used this file before — save it to your library for cross-chat search"
                                    : 'Save to library for cross-chat search'
                                }
                                aria-label="Save to library"
                                className={`ml-0.5 ${
                                  suggested
                                    ? 'text-emerald-200 hover:text-white'
                                    : 'text-emerald-300/70 hover:text-emerald-100'
                                } disabled:opacity-40`}
                              >
                                {isPromoting ? <Loader2 size={10} className="animate-spin" /> : <ArrowUpToLine size={10} />}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setStagedAttachments((prev) => prev.filter((x) => x.id !== d.id))
                              }
                              aria-label={`Remove ${d.title}`}
                              className="text-emerald-300/60 hover:text-emerald-100"
                            >
                              <X size={10} />
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                  <ChatInput
                onSend={handleSend}
                disabled={loading}
                webSearch={webSearch}
                onWebSearchChange={setWebSearch}
                onAttachClick={user ? () => setAttachmentsOpen(true) : undefined}
                onUploadFile={user ? handleUploadFile : undefined}
                attachmentCount={stagedAttachments.length}
              />
                  {composerNote}
                  <p className="mt-2 text-center text-[10px] text-white/25">
                    Levy provides legal information, not legal advice.
                  </p>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Brief Panel - desktop only, when conversation active */}
      {hasMessages && !canopy && (
        <aside className="hidden lg:flex flex-col w-[280px] shrink-0 border-l border-white/[0.06] bg-[#0d0d0f]">
          <BriefPanel messages={messages.map(m => ({ role: m.role, content: m.content }))} token={session?.access_token} />
        </aside>
      )}

      <AttachmentsSheet
        open={attachmentsOpen}
        onClose={() => setAttachmentsOpen(false)}
        userId={user?.id}
        sessionId={sessionId}
        attachedIds={new Set(stagedAttachments.map((d) => d.id))}
        onToggle={async (doc) => {
          // If a session already exists, persist; otherwise stage locally.
          if (sessionId) {
            const isAttached = stagedAttachments.some((d) => d.id === doc.id)
            if (isAttached) {
              setStagedAttachments((prev) => prev.filter((d) => d.id !== doc.id))
              const { detachDocumentFromSession } = await import('@/lib/api')
              await detachDocumentFromSession(sessionId, doc.id)
            } else {
              setStagedAttachments((prev) => [...prev, doc])
              await attachDocumentToSession(sessionId, doc.id)
            }
          } else {
            setStagedAttachments((prev) =>
              prev.some((d) => d.id === doc.id)
                ? prev.filter((d) => d.id !== doc.id)
                : [...prev, doc],
            )
          }
        }}
      />
    </div>
  )
}
