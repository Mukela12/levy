'use client'

import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase'
import { AlreadyAnswering, RunGone, collectRun, streamQuery } from '@/lib/api'
import { RECOVER_MS, shouldWaitForAnswer } from '@/lib/stream-recovery'
import { earlierAttachments, historyFor } from '@/lib/chat-attachments'
import { clearAwaiting, markAwaiting } from '@/lib/session-status'
import type { ToolCallView } from '@/components/chat/tool-call-card'
import type { MessageBlock } from '@/components/chat/chat-message'
import { connectionMessage } from '@/lib/network'
import { IS_APP } from '@/lib/routes'
import type {
  ApplicationPlan,
  ArtifactView,
  CaseLawMatch,
  CheatSheet,
  ChunkUsed,
  EntitlementBreakdown,
  Quiz,
  TemplateSuggestion,
  WebSource,
} from '@/lib/api'

export interface Message {
  /** chat_messages row id. Present once the message is saved; enables feedback. */
  id?: string
  role: 'user' | 'assistant'
  content: string
  /** The question failed; the text explains why. No answer actions apply. */
  error?: boolean
  blocks?: MessageBlock[]
  citations?: ChunkUsed[]
  webSources?: WebSource[]
  toolCalls?: ToolCallView[]
  artifacts?: ArtifactView[]
  templateSuggestions?: Record<string, TemplateSuggestion[]>
  applicationPlans?: Record<string, ApplicationPlan>
  entitlementBreakdowns?: Record<string, EntitlementBreakdown>
  caseLaw?: Record<string, CaseLawMatch[]>
  cheatSheets?: Record<string, CheatSheet>
  quizzes?: Record<string, Quiz>
  timing?: { total_ms: number }
  compaction?: { summarised_messages: number; tokens_before: number; tokens_after: number }
}

export interface SessionState {
  messages: Message[]
  status: 'idle' | 'streaming' | 'error'
  loaded: boolean
}

export interface SendOptions {
  token?: string
  webSearch?: boolean
  userId?: string
  attachedDocIds?: string[]
  /**
   * Display metadata for the attached docs (id + title), pinned to the user
   * message via a 'attachments' block so the chip remains visible on the
   * sent turn and the attachment is scoped to that single message.
   */
  attachedDocs?: Array<{ id: string; title: string }>
}

interface ChatStreamContextValue {
  sessions: Record<string, SessionState>
  streamingIds: string[]
  isStreaming: (sessionId: string) => boolean
  ensureLoaded: (sessionId: string, loader: () => Promise<Message[]>) => void
  send: (sessionId: string, question: string, opts: SendOptions) => void
}

const ChatStreamContext = createContext<ChatStreamContextValue | null>(null)

const EMPTY_SESSION: SessionState = { messages: [], status: 'idle', loaded: false }

async function saveMessage(sid: string, role: string, m: Partial<Message>) {
  const supabase = createClient()
  const row = {
    session_id: sid,
    role,
    content: m.content ?? '',
    blocks: m.blocks ?? null,
    tool_calls: m.toolCalls ?? null,
    citations: m.citations ?? null,
    web_sources: m.webSources ?? null,
    artifacts: m.artifacts ?? null,
    compaction: m.compaction ?? null,
  }
  // One retry on a flaky connection. The server also repairs a missing user
  // turn when it saves the answer, so this is the first line, not the last.
  for (let attempt = 0; attempt < 2; attempt++) {
    const { error } = await supabase.from('chat_messages').insert(row)
    if (!error) return
    if (attempt === 1) console.warn('chat_messages insert failed', error.message)
    await new Promise((r) => setTimeout(r, 1500))
  }
}

export function ChatStreamProvider({ children }: { children: React.ReactNode }) {
  const [sessions, setSessions] = useState<Record<string, SessionState>>({})
  // A synchronous mirror of `sessions` so event handlers can read the latest
  // committed state without waiting for a re-render. Every mutation flows
  // through `commit`, which updates both the state and this ref.
  const sessionsRef = useRef<Record<string, SessionState>>({})
  const loadingRef = useRef<Set<string>>(new Set())

  const commit = useCallback(
    (updater: (prev: Record<string, SessionState>) => Record<string, SessionState>) => {
      setSessions((prev) => {
        const next = updater(prev)
        sessionsRef.current = next
        return next
      })
    },
    [],
  )

  const updateLast = useCallback(
    (sid: string, patch: (m: Message) => Message) => {
      commit((prev) => {
        const cur = prev[sid]
        if (!cur || cur.messages.length === 0) return prev
        const msgs = [...cur.messages]
        msgs[msgs.length - 1] = patch(msgs[msgs.length - 1])
        return { ...prev, [sid]: { ...cur, messages: msgs } }
      })
    },
    [commit],
  )

  const ensureLoaded = useCallback(
    (sid: string, loader: () => Promise<Message[]>) => {
      const cur = sessionsRef.current[sid]
      if (cur?.loaded || loadingRef.current.has(sid)) return
      loadingRef.current.add(sid)
      loader()
        .then((messages) => {
          loadingRef.current.delete(sid)
          commit((prev) => {
            const c = prev[sid]
            // A send may have populated/streamed into this session while the
            // DB read was in flight - never clobber live state.
            if (c?.loaded) return prev
            return { ...prev, [sid]: { messages, status: c?.status ?? 'idle', loaded: true } }
          })
        })
        .catch(() => {
          loadingRef.current.delete(sid)
        })
    },
    [commit],
  )

  // When the network stream dies mid-answer, the server-side durable run
  // usually finishes anyway and saves the complete reply; the client just
  // never hears about it. A user watched exactly that ("You stopped?") while
  // the full answer sat in the database. So on a broken or prematurely closed
  // stream, poll the session's saved messages until the assistant row appears,
  // then swap it in for the stalled placeholder. Runs take up to a couple of
  // minutes, so poll patiently and give up quietly after three.
  const recoverSaved = useCallback(
    (sid: string, knownIds: Set<string>, onGiveUp?: () => void, runId?: string | null) => {
      const supabase = createClient()
      const startedAt = Date.now()
      let done = false
      let timer: ReturnType<typeof setTimeout> | undefined
      // A guest's answer is held by the server under the run id; a signed-in
      // reader's is saved to the thread.
      const fetchRow = async (): Promise<Record<string, unknown> | null> => {
        if (runId) return collectRun(runId)
        const { data } = await supabase
          .from('chat_messages')
          .select('id, role, content, blocks, tool_calls, citations, web_sources, artifacts')
          .eq('session_id', sid)
          .eq('role', 'assistant')
          .order('created_at', { ascending: false })
          .limit(1)
        const row = data?.[0]
        return row && !knownIds.has(row.id as string) ? row : null
      }
      const stop = (gaveUp: boolean) => {
        done = true
        if (timer) clearTimeout(timer)
        document.removeEventListener('visibilitychange', onVisible)
        if (gaveUp) onGiveUp?.()
      }
      const tick = async () => {
        if (done) return
        if (timer) clearTimeout(timer)
        try {
          const row = await fetchRow()
          if (done) return
          if (row) {
            commit((prev) => {
              const c = prev[sid]
              if (!c || c.messages.length === 0) return prev
              const msgs = [...c.messages]
              const last = msgs[msgs.length - 1]
              // Only replace the stalled assistant placeholder, and only while
              // this session is still stuck; a new send resets everything.
              if (last.role !== 'assistant' || c.status === 'idle') return prev
              msgs[msgs.length - 1] = {
                id: (row.id as string | undefined) ?? last.id,
                role: 'assistant',
                content: (row.content as string) ?? '',
                blocks: (row.blocks as MessageBlock[] | null) ?? undefined,
                toolCalls: (row.tool_calls as ToolCallView[] | null) ?? undefined,
                citations: (row.citations as Message['citations'] | null) ?? undefined,
                webSources: (row.web_sources as Message['webSources'] | null) ?? undefined,
                artifacts: (row.artifacts as Message['artifacts'] | null) ?? undefined,
              }
              return { ...prev, [sid]: { ...c, status: 'idle', messages: msgs } }
            })
            stop(false)
            return
          }
        } catch (e) {
          if (e instanceof RunGone) { stop(true); return }
          // transient network failure: keep polling until the deadline
        }
        // Checked after a look, not before: a phone that slept through the
        // window still gets one look when it wakes, and the answer is usually there.
        if (Date.now() - startedAt > RECOVER_MS) { stop(true); return }
        timer = setTimeout(tick, Date.now() - startedAt < 60_000 ? 3000 : 6000)
      }
      // Back in the app or the tab: look now rather than at the next tick.
      const onVisible = () => { if (document.visibilityState === 'visible') void tick() }
      document.addEventListener('visibilitychange', onVisible)
      timer = setTimeout(tick, 3000)
    },
    [commit],
  )

  const send = useCallback(
    (sid: string, question: string, opts: SendOptions) => {
      const cur = sessionsRef.current[sid] ?? EMPTY_SESSION
      // Text only, but naming each message's attachments; and a follow-up
      // sends the latest attachments again (lib/chat-attachments.ts).
      const history = historyFor(cur.messages)
      const earlier = earlierAttachments(cur.messages, opts.attachedDocIds?.length ?? 0)

      const userMsg: Message = {
        role: 'user',
        content: question,
        // Pin the attachment list onto this specific user message via a
        // dedicated block kind. Persisted with the message and rendered as
        // a chip above the bubble on reload.
        ...(opts.attachedDocs && opts.attachedDocs.length > 0
          ? { blocks: [{ kind: 'attachments', docs: opts.attachedDocs }] }
          : {}),
      }
      const assistantMsg: Message = {
        role: 'assistant',
        content: '',
        blocks: [],
        citations: [],
        toolCalls: [],
        artifacts: [],
      }

      // A new user turn answers any pending clarifying question.
      clearAwaiting(sid)
      commit((prev) => {
        const c = prev[sid] ?? EMPTY_SESSION
        return {
          ...prev,
          [sid]: {
            loaded: true,
            status: 'streaming',
            messages: [...c.messages, userMsg, assistantMsg],
          },
        }
      })

      // For stream-drop recovery: every assistant id we already know about.
      // A recovered row must be newer than all of these.
      const knownIds = new Set(
        cur.messages.map((m) => m.id).filter((x): x is string => Boolean(x)),
      )
      let runCompleted = false
      // Did the server take this run? A pre-flight refusal (not signed in,
      // trial used up, rate limited) never started one, so there is nothing
      // to recover and the reader must be told straight away.
      let runAccepted = false
      // The run's id: a guest collects a dropped answer with it.
      let runId: string | null = null

      // Give up on this turn: show the reason in the empty placeholder and
      // release the thread, so the composer unlocks. Both the clean-close and
      // the error path end here.
      const fail = (text: string) =>
        commit((prev) => {
          const c = prev[sid]
          if (!c || c.messages.length === 0) return prev
          const msgs = [...c.messages]
          const last = msgs[msgs.length - 1]
          if (last.role === 'assistant' && !last.content) {
            msgs[msgs.length - 1] = { ...last, content: text, error: true }
          }
          return { ...prev, [sid]: { ...c, status: 'error', messages: msgs } }
        })
      const STILL_WRITING = IS_APP
        ? 'That answer is taking longer than usual. Open this chat again in a minute to pick it up.'
        : 'That answer is taking longer than usual. Reload the page to pick it up.'
      // A guest's answer is held 15 minutes and has no thread to reload.
      const GUEST_LOST = 'The connection dropped and the answer could not be collected. Please ask again.'

      streamQuery(
        question,
        {
          token: opts.token,
          webSearch: opts.webSearch,
          userId: opts.userId,
          sessionId: sid,
          attachedDocIds: opts.attachedDocIds,
          earlierDocIds: earlier.map((d) => d.id),
          history,
        },
        undefined,
        undefined,
        {
          // Persist the question only once the server has taken the run. The
          // duplicate-run guard refuses a resend, and saving before that left
          // the same question in the thread twice.
          onRun: (id) => { runId = id },
          onAccepted: () => {
            runAccepted = true
            void saveMessage(sid, 'user', userMsg)
          },
          onToken: (chunk) =>
            updateLast(sid, (last) => {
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
            updateLast(sid, (last) => ({
              ...last,
              blocks: [...(last.blocks ?? []), { kind: 'tool', toolCallId: call.id }],
              toolCalls: [...(last.toolCalls ?? []), { ...call, status: 'running', db: [], web: [] }],
            })),
          onToolResult: (result) =>
            updateLast(sid, (last) => ({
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
          onArtifact: (artifact) =>
            updateLast(sid, (last) => {
              const existing = last.artifacts ?? []
              if (existing.some((a) => a.id === artifact.id)) return last
              return { ...last, artifacts: [...existing, artifact] }
            }),
          onCompaction: (info) =>
            updateLast(sid, (last) => ({
              ...last,
              compaction: {
                summarised_messages: info.summarised_messages,
                tokens_before: info.tokens_before,
                tokens_after: info.tokens_after,
              },
            })),
          onTemplateSuggestion: (event) =>
            updateLast(sid, (last) => {
              const blocks = [...(last.blocks ?? [])]
              const existing = blocks.findIndex(
                (b) => b.kind === 'templates' && b.toolCallId === event.tool_call_id,
              )
              const block: MessageBlock = {
                kind: 'templates',
                toolCallId: event.tool_call_id,
                templates: event.templates,
              }
              if (existing >= 0) blocks[existing] = block
              else blocks.push(block)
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
            updateLast(sid, (last) => {
              const blocks = [...(last.blocks ?? [])]
              const existing = blocks.findIndex(
                (b) => b.kind === 'application_plan' && b.toolCallId === event.tool_call_id,
              )
              const block: MessageBlock = {
                kind: 'application_plan',
                toolCallId: event.tool_call_id,
                plan: event.plan,
              }
              if (existing >= 0) blocks[existing] = block
              else blocks.push(block)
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
            updateLast(sid, (last) => {
              const blocks = [...(last.blocks ?? [])]
              const existing = blocks.findIndex(
                (b) => b.kind === 'entitlement' && b.toolCallId === event.tool_call_id,
              )
              const block: MessageBlock = {
                kind: 'entitlement',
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
            updateLast(sid, (last) => {
              const blocks = [...(last.blocks ?? [])]
              const existing = blocks.findIndex(
                (b) => b.kind === 'case_law' && b.toolCallId === event.tool_call_id,
              )
              const block: MessageBlock = {
                kind: 'case_law',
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
            updateLast(sid, (last) => {
              const blocks = [...(last.blocks ?? [])]
              const existing = blocks.findIndex(
                (b) => b.kind === 'cheat_sheet' && b.toolCallId === event.tool_call_id,
              )
              const block: MessageBlock = {
                kind: 'cheat_sheet',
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
          onAskUser: (event) => {
            markAwaiting(sid)
            updateLast(sid, (last) => ({
              ...last,
              blocks: [
                ...(last.blocks ?? []),
                {
                  kind: 'ask_user',
                  id: event.id,
                  question: event.question,
                  options: event.options ?? [],
                  allow_free_text: event.allow_free_text !== false,
                },
              ],
            }))
          },
          onDiagram: (event) =>
            updateLast(sid, (last) => {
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
            updateLast(sid, (last) => {
              const blocks = [...(last.blocks ?? [])]
              const existing = blocks.findIndex(
                (b) => b.kind === 'quiz' && b.toolCallId === event.tool_call_id,
              )
              const block: MessageBlock = {
                kind: 'quiz',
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
          // The server persisted the answer and told us its row id. Attach it
          // to the on-screen message so the reader can vote straight away
          // rather than after a reload — which is when nobody votes.
          onScope: (scope) =>
            updateLast(sid, (last) => ({
              ...last,
              blocks: [...(last.blocks ?? []).filter((b) => b.kind !== 'scope'), { kind: 'scope', ...scope }],
            })),
          onCitationAudit: (citations) =>
            updateLast(sid, (last) => ({
              ...last,
              blocks: [...(last.blocks ?? []), { kind: 'citation_audit', citations }],
            })),
          onSaved: (messageId) =>
            updateLast(sid, (last) => ({ ...last, id: messageId })),
          onDone: (metadata) => {
            runCompleted = true
            let finalMsg: Message | null = null
            commit((prev) => {
              const c = prev[sid]
              if (!c || c.messages.length === 0) return prev
              const msgs = [...c.messages]
              const last = msgs[msgs.length - 1]
              finalMsg = {
                ...last,
                citations: metadata.chunks_used,
                webSources: metadata.web_sources,
                timing: { total_ms: metadata.timing?.total_ms ?? 0 },
              }
              msgs[msgs.length - 1] = finalMsg
              return { ...prev, [sid]: { ...c, status: 'idle', messages: msgs } }
            })
            // The assistant message is now persisted SERVER-SIDE (durable run),
            // so it saves even if this tab closed mid-stream. Do not insert it
            // here too, or reloads would show a duplicate reply.
          },
          onError: (msg) =>
            updateLast(sid, (last) => ({
              ...last,
              content: (last.content || '') + (last.content ? '\n\n' : '') + `_Error: ${msg}_`,
            })),
        },
      ).then(() => {
        // The stream closed cleanly but the run never announced completion:
        // a proxy or flaky network cut the connection early. The durable run
        // is still going server-side; go fetch what it saves. If it never
        // arrives, say so and release the thread — leaving it 'streaming'
        // locks the composer with nothing on the way.
        if (!runCompleted && (opts.token || runId)) {
          recoverSaved(sid, knownIds, () =>
            fail(opts.token ? STILL_WRITING : GUEST_LOST),
          opts.token ? null : runId)
        }
      }).catch((e) => {
        const friendly =
          connectionMessage(e) ??
          (e instanceof Error && !e.message.startsWith('API error') && !e.message.startsWith('No response')
            ? e.message
            : 'Sorry, I encountered an error. Please try again.')
        // A run outlives the connection that started it, so a lost stream does
        // not mean a lost answer. While it can still be recovered the thread
        // stays 'streaming': that keeps the composer locked, and unlocking it
        // here is what let one question collect two answers. Only when the
        // recovery gives up does this become an error the reader must act on.
        if (
          shouldWaitForAnswer({
            accepted: runAccepted,
            alreadyAnswering: e instanceof AlreadyAnswering,
            signedIn: Boolean(opts.token),
            runId,
          })
        ) {
          recoverSaved(sid, knownIds, () =>
            fail(
              !opts.token ? GUEST_LOST : e instanceof AlreadyAnswering ? STILL_WRITING : friendly,
            ),
          opts.token ? null : runId)
          return
        }
        fail(friendly)
      })
    },
    [commit, updateLast, recoverSaved],
  )

  const streamingIds = useMemo(
    () => Object.keys(sessions).filter((id) => sessions[id].status === 'streaming'),
    [sessions],
  )

  const isStreaming = useCallback(
    (sid: string) => sessionsRef.current[sid]?.status === 'streaming',
    [],
  )

  const value = useMemo<ChatStreamContextValue>(
    () => ({ sessions, streamingIds, isStreaming, ensureLoaded, send }),
    [sessions, streamingIds, isStreaming, ensureLoaded, send],
  )

  return <ChatStreamContext.Provider value={value}>{children}</ChatStreamContext.Provider>
}

export function useChatStream() {
  const ctx = useContext(ChatStreamContext)
  if (!ctx) throw new Error('useChatStream must be used within ChatStreamProvider')
  return ctx
}
