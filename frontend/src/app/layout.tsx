import type { Metadata, Viewport } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import { AuthProvider } from '@/components/auth/auth-provider'
import { HumanAnalytics } from '@/components/layout/human-analytics'
import { AppShellMount } from '@/components/native/app-shell-mount'
import { IS_APP } from '@/lib/routes'
import { TooltipProvider } from '@/components/ui/tooltip'
import { UiVariantProvider, uiBootScript } from '@/lib/ui-variant'
import { sceneBootScript } from '@/components/canopy/scene-collection'

// Not preloaded: Canopy sets its text in Public Sans, so a preload fetched a font the first screen never used.
const inter = Inter({ subsets: ['latin'], variable: '--font-sans', preload: false })

// Canonical site URL. The apex (levylegal.ai) 308-redirects to www on Vercel,
// and Google already indexed the www URLs, so canonical tags, the sitemap and
// robots all point at www to consolidate SEO authority on the served host and
// stop the "Page with redirect" churn from advertising apex URLs that redirect.
const SITE_URL = 'https://www.levylegal.ai'
const TITLE = 'Levy: AI Legal Assistant for Zambian Law'
// Shown as the search-result snippet under the link. ~155 chars, keyword-rich,
// and written to earn the click: what it is, that it is free, what you can do.
const DESCRIPTION =
  'Ask any question about Zambian law and get clear answers grounded in the Acts and case law, with citations. Free legal research, document drafting and exam prep.'

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: TITLE,
    template: '%s | Levy',
  },
  description: DESCRIPTION,
  applicationName: 'Levy',
  keywords: [
    'Zambian law',
    'Zambia legal AI',
    'Zambian legislation',
    'Zambian Acts of Parliament',
    'legal assistant Zambia',
    'Zambian Constitution',
    'Zambian legal research',
    'Laws of Zambia',
    'Zambia case law',
  ],
  authors: [{ name: 'Levy' }],
  creator: 'Levy',
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    siteName: 'Levy',
    title: TITLE,
    description: DESCRIPTION,
    url: SITE_URL,
    locale: 'en_ZM',
  },
  twitter: {
    card: 'summary_large_image',
    title: TITLE,
    description: DESCRIPTION,
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true },
  },
}

// viewportFit:'cover' makes env(safe-area-inset-*) resolve to real values on
// notched iPhones so the top bar can clear the status bar. Pinch-zoom stays
// enabled (no maximumScale/userScalable) for accessibility.
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // The native apps don't zoom, like other apps; iOS would otherwise zoom
  // into small form fields on focus. The website keeps pinch-zoom.
  ...(IS_APP ? { maximumScale: 1, userScalable: false } : {}),
  viewportFit: 'cover',
  themeColor: '#0a0a0b',
  colorScheme: 'dark',
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: the boot script may switch the variant/theme
    // attributes before React hydrates, and that difference is deliberate.
    <html lang="en" className={`${inter.variable} h-full dark`} suppressHydrationWarning>
      <body className="min-h-full bg-background text-foreground antialiased">
        {/* Decides the presentation variant and theme before first paint. */}
        <script dangerouslySetInnerHTML={{ __html: uiBootScript }} />
        <script dangerouslySetInnerHTML={{ __html: sceneBootScript }} />
        <UiVariantProvider>
          <AuthProvider>
            <AppShellMount />
            <TooltipProvider>{children}</TooltipProvider>
          </AuthProvider>
        </UiVariantProvider>
        <HumanAnalytics />
      </body>
    </html>
  )
}
