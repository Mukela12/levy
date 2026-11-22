/**
 * The question an ad promised, typed into the message box for the person who
 * tapped it.
 *
 * An ad says "Letter of demand, drafted for you"; its link opens the chat
 * welcome, where the visitor must work out what to type. The ad's link already
 * says which ad it was (utm_campaign and utm_content), so Levy can put that
 * ad's question in the box, ready to send or to change. It is never sent for
 * them. Doing this here, not in the ad's link, means a question can be changed
 * without editing a live ad, which sends it back through the network's review.
 *
 * On since 22 November 2026. The day before, the tour stopped opening for
 * visitors who had not signed in (lib/tour-gate.ts) and was measured alone
 * for a day: questions from ad visitors went from 3 in 263 landing page
 * views to 12 in 569, and the ad that promises a drafted letter still got
 * none from 191 views. Set this false to switch every ad question off.
 */
export const AD_SEEDS_ENABLED = true

/** campaign -> ad -> question. Keys are lower case, as the ad links write them. */
const SEEDS: Record<string, Record<string, string>> = {
  'lev-001': {
    l1: 'Which section of the Employment Code Act sets the notice an employer must give to end a contract?',
    l2: 'Draft a letter of demand for an unpaid invoice of K25,000, due since 1 September 2026.',
    // The two below are the wording Study mode sends, which opens its quiz and sheet cards.
    s1: 'Quiz me on Employment law in Zambia. Give me a grounded multiple choice mock exam with the correct answers, explanations and citations, then grade me.',
    s2: 'Make me an exam cheat sheet on Employment law in Zambia. Ground it in the governing Act and section numbers and the leading Zambian cases, and include the common exam traps.',
  },
}

/** The question for this visit's ad, or null. `search` is location.search. */
export function adSeed(search: string, enabled: boolean = AD_SEEDS_ENABLED): string | null {
  if (!enabled) return null
  const params = new URLSearchParams(search)
  const campaign = (params.get('utm_campaign') || '').trim().toLowerCase()
  const ad = (params.get('utm_content') || '').trim().toLowerCase()
  if (!campaign || !ad || !Object.hasOwn(SEEDS, campaign) || !Object.hasOwn(SEEDS[campaign], ad)) return null
  return SEEDS[campaign][ad]
}
