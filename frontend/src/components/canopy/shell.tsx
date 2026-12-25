'use client'

/**
 * Canopy dashboard shell: floating glass sidebar on desktop, glass topbar,
 * premium dock plus a navigation sheet on phones and tablets. Purely
 * presentational: it sits beneath the same ChatStream / Brief / PdfViewer
 * providers as the legacy shell, so switching presentation never remounts a
 * stream, brief or viewer.
 */

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { useRouter } from 'next/navigation'
import { LogOut, PanelLeft, SquarePen, Trash2, X } from 'lucide-react'
import { useAuth } from '@/components/auth/auth-provider'
import { useBrief } from '@/components/chat/brief-context'
import { useChatStream } from '@/components/chat/chat-stream-context'
import { usePdfViewer } from '@/components/chat/pdf-viewer-context'
import { useChatTitle, useRecentSessions, timeAgo } from '@/components/chat/use-recent-sessions'
import { useCanonicalPath } from '@/lib/use-canonical-path'
import { IS_APP, chatPath } from '@/lib/routes'
import { haptic } from '@/lib/native'
import { useActiveChatId, useConversationShowing } from '@/lib/active-chat'
import { useAwaitingSessions } from '@/lib/session-status'
// Loaded after the first screen: none of these is on it, and together they were a third of the start-up download.
const CanopyBriefDrawer = dynamic(() => import('./brief-drawer').then((m) => m.CanopyBriefDrawer), { ssr: false })
const PdfViewer = dynamic(() => import('@/components/chat/pdf-viewer').then((m) => m.PdfViewer), { ssr: false })
const OnboardingTour = dynamic(() => import('@/components/onboarding/onboarding-tour').then((m) => m.OnboardingTour), { ssr: false })
import { DomainBanner } from '@/components/layout/domain-banner'
import LordIcon from '@/components/ui/lord-icon'
import { useUiVariant } from '@/lib/ui-variant'
import { CANOPY_ICON } from './icons'
import { CanopyDock, type DockDestination } from './dock'
import { CanopyMenuToggle } from './menu-toggle'
import { CanopyThemeToggle } from './theme-toggle'

const WORKSPACE = [
  { href: '/chat', label: 'Conversations', icon: 'chat', tour: 'new-chat-nav', match: /^\/chat/ },
  { href: '/acts', label: 'Legislation', icon: 'book', match: /^\/acts/ },
  { href: '/documents', label: 'Documents', icon: 'folder', tour: 'nav-documents', match: /^\/documents/ },
  { href: '/templates', label: 'Templates', icon: 'document', tour: 'nav-templates', match: /^\/templates/ },
  { href: '/matters', label: 'Matters', icon: 'work', tour: 'nav-matters', match: /^\/matters/ },
  { href: '/authorities', label: 'Check authorities', short: 'Authorities', icon: 'checklist', match: /^\/authorities/ },
  { href: '/compare', label: 'Compare documents', short: 'Compare', icon: 'quilt', match: /^\/compare/ },
  { href: '/study', label: 'Study', icon: 'school', tour: 'nav-study', match: /^\/study/ },
] as const

const SECTION_TITLES: Array<[RegExp, string]> = [
  [/^\/chat\/.+/, 'Conversation'],
  [/^\/chat/, 'Ask Levy'],
  [/^\/acts/, 'Legislation'],
  [/^\/documents/, 'Documents'],
  [/^\/templates/, 'Templates'],
  [/^\/matters\/.+/, 'Matter'],
  [/^\/matters/, 'Matters'],
  [/^\/authorities/, 'Check authorities'],
  [/^\/compare/, 'Compare documents'],
  [/^\/study/, 'Study'],
  [/^\/search/, 'Source search'],
  [/^\/profile/, 'Your account'],
]

const RAIL_KEY = 'levy-canopy-rail'

function Brand() {
  return (
    <Link href="/chat" className="cp-brand" aria-label="Levy home">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/levy-logo.svg" alt="" width={28} height={28} draggable={false} />
      <span>
        levy<span className="cp-brand-dot">.</span>
      </span>
    </Link>
  )
}

export function CanopyShell({ children }: { children: React.ReactNode }) {
  const { user, signOut } = useAuth()
  // Mark the document while an on-screen keyboard is open. Focus alone is the
  // wrong signal: the composer autofocuses on load without any keyboard. The
  // visual viewport shrinks only when a keyboard actually covers the screen.
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    let baseline = vv.height
    const update = () => {
      baseline = Math.max(baseline, vv.height)
      document.documentElement.toggleAttribute('data-keyboard', vv.height < baseline * 0.78)
    }
    vv.addEventListener('resize', update)
    return () => {
      vv.removeEventListener('resize', update)
      document.documentElement.removeAttribute('data-keyboard')
    }
  }, [])

  // "/" is the chat app via a rewrite; see useCanonicalPath.
  const pathname = useCanonicalPath()
  const router = useRouter()
  const brief = useBrief()
  const pdf = usePdfViewer()
  const { streamingIds } = useChatStream()
  const { theme, setTheme } = useUiVariant()
  const { sessions, remove, hasMore, showMore } = useRecentSessions(user?.id, pathname)
  const awaiting = useAwaitingSessions()
  const [navOpen, setNavOpen] = useState(false)
  const [rail, setRail] = useState(false)
  const mainRef = useRef<HTMLElement>(null)
  const [replayTour, setReplayTour] = useState(false)
  useEffect(() => {
    const replay = () => setReplayTour(true)
    window.addEventListener('levy-replay-tour', replay)
    return () => window.removeEventListener('levy-replay-tour', replay)
  }, [])

  useEffect(() => {
    try {
      setRail(window.localStorage.getItem(RAIL_KEY) === '1')
    } catch {
      /* ignore */
    }
  }, [])
  const toggleRail = () => {
    setRail((r) => {
      try {
        window.localStorage.setItem(RAIL_KEY, r ? '0' : '1')
      } catch {
        /* ignore */
      }
      return !r
    })
  }

  // Close the navigation sheet and the source viewer when the route changes:
  // both are contextual to the page that opened them.
  useEffect(() => {
    setNavOpen(false)
    pdf.close()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname])

  // Lock body scroll behind the sheet and the mobile brief (iOS lifts the bar otherwise).
  useEffect(() => {
    const lock = navOpen
    if (!lock) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [navOpen])

  useEffect(() => {
    if (!navOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNavOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navOpen])

  const activeChat = useActiveChatId()
  const conversationShowing = useConversationShowing()
  // In the app a saved chat is a query (/chat/view/?id=), so going from one
  // chat to another keeps the pathname and the effect above never fired: the
  // menu stayed open over the chat just picked. Close on a chat change too.
  useEffect(() => {
    setNavOpen(false)
    pdf.close()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChat])
  const section = SECTION_TITLES.find(([re]) => re.test(pathname))?.[1] ?? 'Levy'
  // In the app an open conversation is titled in the top bar, as chat apps do.
  const chatTitle = useChatTitle(IS_APP && activeChat ? user?.id : undefined, activeChat ?? '')
  const barTitle = IS_APP && activeChat ? chatTitle : section
  const userName = user?.user_metadata?.full_name || user?.email?.split('@')[0] || 'Counsel'
  const initial = (user?.user_metadata?.full_name || user?.email || 'L')[0].toUpperCase()

  const dockDestinations: DockDestination[] = [
    { id: 'chat', label: 'Chat', icon: 'chat', href: activeChat ? chatPath(activeChat) : '/chat', tour: 'dock-chat' },
    { id: 'documents', label: 'Files', icon: 'folder', href: '/documents', tour: 'dock-documents' },
    { id: 'matters', label: 'Matters', icon: 'work', href: '/matters', tour: 'dock-matters' },
  ]
  const dockActive = pathname.startsWith('/chat')
    ? 'chat'
    : pathname.startsWith('/documents')
      ? 'documents'
      : pathname.startsWith('/matters')
        ? 'matters'
        : null

  // A chat is titled from its first words, which can carry the asterisks or hashes of pasted text.
  const plainTitle = (title?: string | null) => (title || '').replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim() || 'New chat'

  const links = (
    <nav className="cp-nav-links" aria-label="Main navigation">
      {WORKSPACE.map((item) => {
        const current = item.match.test(pathname)
        return (
          <Link
            key={item.href}
            href={item.href}
            title={item.label}
            aria-current={current ? 'page' : undefined}
            data-tour={'tour' in item ? item.tour : undefined}
            prefetch={false}
          >
            <span className="cp-lord">
              <LordIcon name={CANOPY_ICON[item.icon]} size={20} />
            </span>
            {'short' in item ? (
              // Two to a row on a narrow phone, the full name does not fit.
              <>
                <span className="cp-nav-full">{item.label}</span>
                <span className="cp-nav-short">{item.short}</span>
              </>
            ) : (
              <span>{item.label}</span>
            )}
            {current && <span className="cp-nav-active" aria-hidden="true" />}
          </Link>
        )
      })}
    </nav>
  )

  const history = user ? (
    <div className="cp-nav-history">
      <div className="cp-nav-label">Recent</div>
      {sessions.length === 0 && <p>Your conversations will appear here.</p>}
      {sessions.map((s) => {
        const current = activeChat === s.id
        const thinking = streamingIds.includes(s.id)
        const needsAnswer = !thinking && awaiting.includes(s.id)
        return (
          <div key={s.id} className="cp-nav-history-row" aria-current={current ? 'page' : undefined}>
            {thinking ? (
              <span className="cp-dot is-running" role="img" aria-label="Working on an answer" />
            ) : needsAnswer ? (
              <span className="cp-dot is-attn" role="img" aria-label="Waiting for your answer" />
            ) : (
              <span className="cp-dot" aria-hidden="true" />
            )}
            <Link href={chatPath(s.id)} prefetch={false} title={plainTitle(s.title)}>
              <span>{plainTitle(s.title)}</span>
              <small>{timeAgo(s.updated_at).replace(' ago', '')}</small>
            </Link>
            <button
              type="button"
              className="cp-delete"
              aria-label={`Delete chat: ${plainTitle(s.title)}`}
              onClick={() => {
                void remove(s.id)
                if (current) router.push('/chat')
              }}
            >
              <Trash2 size={13} />
            </button>
          </div>
        )
      })}
      {hasMore && (
        <button type="button" className="cp-nav-more" onClick={showMore}>Show older chats</button>
      )}
    </div>
  ) : null

  const bottom = (
    <div className="cp-nav-bottom">
      {user ? (
        <>
          <div className="cp-nav-account-row">
            <Link href="/profile" className="cp-nav-account" title="Your account">
              <span className="cp-avatar">{initial}</span>
              <span style={{ minWidth: 0 }}>
                <strong style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{userName}</strong>
              </span>
            </Link>
            <button type="button" className="cp-icon-btn cp-signout" aria-label="Sign out" title="Sign out" onClick={signOut}>
              <LogOut size={17} />
            </button>
          </div>
        </>
      ) : (
        <div className="cp-nav-guest">
          <p>Sign in to save chats, upload your own documents, and pick up where you left off.</p>
          <Link href="/auth/login" className="cp-btn primary">
            Sign in
          </Link>
          <Link href="/auth/signup" className="cp-btn ghost">
            Create account
          </Link>
        </div>
      )}
    </div>
  )

  const search = (
    <Link href="/search" className="cp-nav-search" title="Search sources" prefetch={false}>
      <span className="cp-lord">
        <LordIcon name={CANOPY_ICON.search} size={19} />
      </span>
      <span>Search sources</span>
    </Link>
  )
  const newChat = (
    <Link href="/chat" className="cp-nav-new" data-tour="new-chat" prefetch={false}>
      <span className="cp-lord">
        <LordIcon name={CANOPY_ICON.plus} size={20} />
      </span>
      New chat
    </Link>
  )

  return (
    <div className="cp-app" data-rail={rail ? 'true' : 'false'} data-thread={activeChat || conversationShowing ? 'true' : 'false'} data-source-open={pdf.active ? 'true' : undefined}>
      <DomainBanner />
      <a className="cp-skip" href="#cp-main">
        Skip to content
      </a>

      <aside className={'cp-nav' + (rail ? ' is-collapsed' : '')} data-tour="navigation">
        {rail ? (
          <div className="cp-rail">
            <Brand />
            <button type="button" className="cp-icon-btn" aria-label="Expand sidebar" onClick={toggleRail}>
              <PanelLeft size={19} />
            </button>
            {links}
            {user ? (
              <Link href="/profile" className="cp-icon-btn" aria-label="Your account" style={{ marginTop: 'auto' }}>
                <span className="cp-avatar" style={{ width: 30, height: 30, fontSize: 12 }}>{initial}</span>
              </Link>
            ) : (
              <Link href="/auth/login" className="cp-icon-btn" aria-label="Sign in" style={{ marginTop: 'auto' }}>
                <LordIcon name={CANOPY_ICON.signin} size={20} />
              </Link>
            )}
          </div>
        ) : (
          <>
            <div className="cp-nav-brand">
              <Brand />
              <button type="button" className="cp-icon-btn" aria-label="Collapse sidebar" onClick={toggleRail}>
                <PanelLeft size={18} />
              </button>
            </div>
            <div className="cp-nav-top">
              {search}
              {newChat}
            </div>
            {/* The menu and the past chats scroll together, so the chats get the
                whole middle of the sidebar and not the strip the menu leaves. */}
            <div className="cp-nav-scroll">
              {links}
              {history}
            </div>
            {bottom}
          </>
        )}
      </aside>

      <div className="cp-body">
        <header className="cp-topbar">
          <div className="cp-topbar-left">
            <button
              type="button"
              className="cp-icon-btn cp-mobile-toggle"
              aria-label="Open navigation"
              aria-expanded={navOpen}
              data-tour-control="menu"
              onClick={() => setNavOpen(true)}
            >
              <CanopyMenuToggle open={navOpen} />
            </button>
            <span className="cp-breadcrumb">
              <strong>{barTitle}</strong>
            </span>
          </div>
          <div className="cp-topbar-actions">
            {IS_APP ? (
              // The app's top-right is a new conversation, as in chat apps;
              // the theme switch lives in the menu.
              activeChat && (
                <Link href="/chat" className="cp-icon-btn" aria-label="New conversation" prefetch={false} onClick={() => haptic()}>
                  <SquarePen size={20} />
                </Link>
              )
            ) : (
              <CanopyThemeToggle dark={theme === 'dark'} onChange={(d) => setTheme(d ? 'dark' : 'light')} />
            )}
            {!user && (
              <Link href="/auth/login" className="cp-signin">
                Sign in
              </Link>
            )}
          </div>
        </header>
        <main ref={mainRef} id="cp-main" tabIndex={-1} className={'cp-main' + (!pathname.startsWith('/chat') ? ' cp-workspace' : '')} data-chat-route={pathname.startsWith('/chat')} data-brief-open={brief.open && brief.available}>
          {children}
          <CanopyBriefDrawer key={pathname} container={mainRef} />
        </main>
      </div>

      <CanopyDock
        destinations={dockDestinations}
        activeId={dockActive}
        moreOpen={navOpen}
        onMore={() => setNavOpen(true)}
        go={(item) => {
          haptic()
          setNavOpen(false)
          router.push(item.href)
        }}
      />

      {navOpen && (
        <div className="cp-sheet" role="dialog" aria-modal="true" aria-label="Your workspace">
          <div className="cp-sheet-backdrop" onClick={() => setNavOpen(false)} />
          <div className="cp-sheet-panel">
            <div className="cp-sheet-head">
              <Brand />
              {IS_APP && <span style={{ marginLeft: 'auto', marginRight: 6 }}><CanopyThemeToggle dark={theme === 'dark'} onChange={(d) => setTheme(d ? 'dark' : 'light')} /></span>}
              <button type="button" className="cp-icon-btn" aria-label="Close navigation" onClick={() => setNavOpen(false)} autoFocus={!IS_APP}>
                <X size={20} />
              </button>
            </div>
            <div className="cp-nav-top">
              {search}
              {newChat}
            </div>
            {/* The menu and the past chats scroll together, so the chats get the
                whole middle of the sidebar and not the strip the menu leaves. */}
            <div className="cp-nav-scroll">
              {links}
              {history}
            </div>
            {bottom}
          </div>
        </div>
      )}

      <PdfViewer citation={pdf.active} onClose={pdf.close} />

      <OnboardingTour forceOpen={replayTour} onClose={() => setReplayTour(false)} mobileMenuOpen={navOpen} setMobileMenuOpen={setNavOpen} />

    </div>
  )
}
