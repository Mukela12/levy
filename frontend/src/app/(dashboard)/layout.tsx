'use client'

import { preconnect } from 'react-dom'

// The welcome photograph is the largest thing on the opening screen, served
// from Supabase storage. Warming the connection and the hour's default image
// during render shaves the slow first paint on mobile data. Visitors who
// pinned a different scene cost one cached extra image an hour.
const SUPA = process.env.NEXT_PUBLIC_SUPABASE_URL
function warmScenery() {
  if (!SUPA) return
  preconnect(SUPA)
  // The photograph itself is preloaded at parse time by sceneBootScript (root
  // layout): chosen here, during a build-time prerender, it named the wrong hour.
}

import { useState, useEffect } from 'react'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useAuth } from '@/components/auth/auth-provider'
import AppSidebar from '@/components/layout/app-sidebar'
import { MenuToggleIcon } from '@/components/layout/menu-toggle-icon'
import { BriefProvider, useBrief } from '@/components/chat/brief-context'
import { DomainBanner } from '@/components/layout/domain-banner'
import { ChatStreamProvider } from '@/components/chat/chat-stream-context'
import { PdfViewerProvider, usePdfViewer } from '@/components/chat/pdf-viewer-context'
import { Scale, Loader2, X } from 'lucide-react'
import { CanopyLoader } from '@/components/canopy/loader'
import { CTA } from '@/components/ui/cta'
import { LevyLogo } from '@/components/ui/levy-logo'
// Loaded after the first screen: none of these is on it, and together they were a third of the start-up download.
const BriefPanel = dynamic(() => import('@/components/chat/brief-panel').then((m) => m.BriefPanel), { ssr: false })
const PdfViewer = dynamic(() => import('@/components/chat/pdf-viewer').then((m) => m.PdfViewer), { ssr: false })
const OnboardingTour = dynamic(() => import('@/components/onboarding/onboarding-tour').then((m) => m.OnboardingTour), { ssr: false })
import { useUiVariant } from '@/lib/ui-variant'
import { CanopyShell } from '@/components/canopy/shell'
import { ActiveChatProbe, useActiveChatId } from '@/lib/active-chat'

function DashboardLayoutInner({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth()
  const pathname = usePathname()
  const activeChat = useActiveChatId()
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const brief = useBrief()
  const pdf = usePdfViewer()
  // Anonymous users can use /chat freely (ChatGPT-style). Routes that need
  // an account guard themselves (chat/[id], profile).

  // Close mobile sidebar on route change
  useEffect(() => {
    setMobileSidebarOpen(false)
  }, [pathname])

  // Close the PDF viewer when navigating between chats - the cited document
  // is contextual to a single message, so dragging it across routes is noise.
  useEffect(() => {
    pdf.close()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, activeChat])

  // Lock body scroll while the mobile sidebar or brief sheet is open
  // (otherwise the chat behind scrolls and lifts the top nav on iOS).
  useEffect(() => {
    const shouldLock = mobileSidebarOpen || brief.open
    if (shouldLock) {
      const prev = document.body.style.overflow
      document.body.style.overflow = 'hidden'
      return () => {
        document.body.style.overflow = prev
      }
    }
  }, [mobileSidebarOpen, brief.open])

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#0a0a0b]">
        <Loader2 className="w-8 h-8 text-emerald-400 animate-spin" />
      </div>
    )
  }
  // No `if (!user) return null` - anonymous users get the same shell.

  // Derive a display name for the top bar
  const activeCaseName = activeChat ? 'Active Consultation' : 'Levy Counsel'

  return (
    <div className="flex flex-col h-[100dvh] overflow-hidden bg-background" style={{ overscrollBehavior: 'none' }}>
      {/* New-domain announcement (auto-hides on levylegal.ai + once dismissed) */}
      <DomainBanner />

      {/* ── Top Nav Bar ── */}
      {/* min-h-12 + safe-area top padding so the bar clears the iPhone status
          bar / notch. env() is 0 on desktop, so the desktop bar is unchanged. */}
      <header
        className="min-h-12 border-b border-white/[0.06] px-4 flex items-center justify-between flex-shrink-0 bg-background z-30"
        style={{ paddingTop: 'var(--safe-area-inset-top, env(safe-area-inset-top))' }}
      >
        {/* Left: hamburger (mobile) / case name (desktop) */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => setMobileSidebarOpen(!mobileSidebarOpen)}
            data-tour-control="menu"
            className="md:hidden p-1.5 rounded-lg hover:bg-white/[0.04] text-foreground transition-colors"
            aria-label="Toggle menu"
          >
            <MenuToggleIcon open={mobileSidebarOpen} className="w-5 h-5" />
          </button>
          <span
            className="hidden md:block text-[13px] font-medium text-foreground/60 tracking-wide"
            style={{ fontFamily: "'Instrument Serif', Georgia, serif" }}
          >
            {activeCaseName}
          </span>
        </div>

        {/* Center: "Levy" logo on mobile */}
        <div className="md:hidden flex items-center gap-1.5">
          <LevyLogo size={22} />
          <span
            className="text-[16px] font-semibold tracking-[-0.02em] text-foreground"
            style={{ fontFamily: "'Instrument Serif', Georgia, serif" }}
          >
            Levy
          </span>
        </div>

        {/* Right: Brief button (chat pages w/ messages) + SkyToggle */}
        <div className="flex items-center gap-2">
          {brief.available && (
            <button
              onClick={() => brief.setOpen(true)}
              className="lg:hidden h-8 w-8 rounded-full flex items-center justify-center text-emerald-400 transition-all active:scale-95"
              style={{
                background: 'color-mix(in oklab, rgb(34 197 94) 12%, transparent)',
                border: '1px solid color-mix(in oklab, rgb(34 197 94) 22%, transparent)',
              }}
              aria-label="Open the Brief"
            >
              <Scale className="w-4 h-4" />
            </button>
          )}
          {/* ChatGPT-style: account pill when signed in, Sign-in button when
              anonymous. Sits where the avatar would normally live. */}
          {!user && (
            <Link href="/auth/login" className="contents">
              <CTA size="sm" tone="primary">Sign in</CTA>
            </Link>
          )}
        </div>
      </header>

      {/* ── Below top bar: sidebar + main content ── */}
      <div className="flex flex-1 overflow-hidden">
        <AppSidebar
          mobileSidebarOpen={mobileSidebarOpen}
          onCloseMobile={() => setMobileSidebarOpen(false)}
        />
        <main className="flex-1 flex flex-col overflow-hidden" style={{ overscrollBehavior: 'none' }}>
          {children}
        </main>
      </div>

      {/* PDF source viewer (right pane on desktop, fullscreen on mobile) */}
      <PdfViewer citation={pdf.active} onClose={pdf.close} />

      {/* Onboarding tour. Auto-runs once per browser; the key bump lets the
          profile page or a help button force a replay by incrementing it.
          The tour drives the mobile sidebar open/closed on sidebar steps. */}
      <OnboardingTour
        mobileMenuOpen={mobileSidebarOpen}
        setMobileMenuOpen={setMobileSidebarOpen}
      />

      {/* (The replay-tour button was removed because it crowded the sign-in /
          create-account buttons in the sidebar. The tour can still be
          replayed via the Profile page if we add an entry point later.) */}

      {/* Mobile brief bottom sheet */}
      {brief.open && (
        <div className="lg:hidden fixed inset-0 z-50 flex flex-col">
          <div
            className="flex-1 bg-black/60 backdrop-blur-sm"
            onClick={() => brief.setOpen(false)}
          />
          <div className="bg-[#0d0d0f] border-t border-white/[0.06] rounded-t-2xl max-h-[70vh] flex flex-col">
            <div className="flex items-center justify-between px-5 py-3 border-b border-white/[0.06]">
              <span
                className="text-xs font-bold tracking-[0.2em] uppercase text-emerald-400"
                style={{ fontFamily: "'Instrument Serif', Georgia, serif" }}
              >
                The Brief
              </span>
              <button
                onClick={() => brief.setOpen(false)}
                className="p-1.5 rounded-lg hover:bg-white/[0.04] text-white/30 hover:text-white/60 transition-colors"
                aria-label="Close the Brief"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto" style={{ overscrollBehavior: 'contain' }}>
              <BriefPanel messages={brief.messages} token={brief.token} />
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// The presentation variant is chosen beneath the providers, so flipping it
// (a reload) never tears down an active stream, brief or viewer mid-render.
function DashboardPresentation({ children }: { children: React.ReactNode }) {
  const { variant } = useUiVariant()
  const { loading } = useAuth()
  if (variant === 'canopy') {
    if (loading) {
      return (
        <div className="min-h-screen flex items-center justify-center" style={{ background: 'var(--cp-bg, #0a0a0b)' }}>
          <CanopyLoader />
        </div>
      )
    }
    return <CanopyShell>{children}</CanopyShell>
  }
  return <DashboardLayoutInner>{children}</DashboardLayoutInner>
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  warmScenery()
  return (
    <ChatStreamProvider>
      <ActiveChatProbe />
      <BriefProvider>
        <PdfViewerProvider>
          <DashboardPresentation>{children}</DashboardPresentation>
        </PdfViewerProvider>
      </BriefProvider>
    </ChatStreamProvider>
  )
}
