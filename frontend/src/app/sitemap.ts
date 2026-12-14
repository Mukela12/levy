import type { MetadataRoute } from 'next'
import { listActs, SITE_URL } from '@/lib/server/corpus'
import { answers } from '@/lib/server/answers'
import { updates } from '@/lib/updates'
import { bench } from '@/lib/benchmark'

export const revalidate = 21600

// Public, indexable surface. Per-user routes (saved chats, documents, templates,
// profile) stay private and out of the index — see robots.ts. The bulk of the
// indexable content is the programmatic Acts directory + the answers pages.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  // NOTE: /chat is intentionally excluded — it is the live (billed) chat app,
  // not indexable content. See robots.ts.
  const entries: MetadataRoute.Sitemap = [
    { url: `${SITE_URL}`, changeFrequency: 'weekly', priority: 1 },
    { url: `${SITE_URL}/answers`, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${SITE_URL}/acts`, changeFrequency: 'weekly', priority: 0.9 },
    { url: `${SITE_URL}/study`, changeFrequency: 'monthly', priority: 0.7 },
    { url: `${SITE_URL}/auth/signup`, changeFrequency: 'monthly', priority: 0.4 },
    { url: `${SITE_URL}/support`, changeFrequency: 'monthly', priority: 0.3 },
    { url: `${SITE_URL}/updates`, changeFrequency: 'monthly', priority: 0.6 },
  ]
  entries.push({ url: `${SITE_URL}/benchmark`, lastModified: '2026-12-13', changeFrequency: 'monthly', priority: 0.7 })
  for (const q of bench.questions) {
    entries.push({ url: `${SITE_URL}/benchmark/${q.id}`, lastModified: '2026-12-13', changeFrequency: 'yearly', priority: 0.3 })
  }
  for (const u of updates) {
    entries.push({ url: `${SITE_URL}/updates/${u.slug}`, lastModified: u.date, changeFrequency: 'yearly', priority: 0.5 })
  }
  for (const a of answers) {
    entries.push({ url: `${SITE_URL}/answers/${a.slug}`, changeFrequency: 'monthly', priority: 0.7 })
  }
  try {
    const acts = await listActs()
    for (const a of acts) {
      entries.push({ url: `${SITE_URL}/acts/${a.slug}`, changeFrequency: 'monthly', priority: 0.6 })
    }
  } catch {
    // if the corpus is briefly unreachable, still return the static entries
  }
  return entries
}
