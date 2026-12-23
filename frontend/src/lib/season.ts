// The small seasonal touch on the empty new-chat screen: a string of lights and a few words.
// It turns itself on and off by the date in Lusaka, so nobody has to remember to remove it.

export type Season = { id: 'festive' | 'newyear'; words: string }

/** The season on a given moment, by the calendar in Lusaka (UTC+2, no daylight saving), or null. */
export function seasonAt(now: Date): Season | null {
  const lusaka = new Date(now.getTime() + 2 * 3600 * 1000)
  const month = lusaka.getUTCMonth() + 1, day = lusaka.getUTCDate()
  if (month === 12 && day >= 15 && day <= 30) return { id: 'festive', words: "Season's greetings" }
  if ((month === 12 && day === 31) || (month === 1 && day <= 2)) return { id: 'newyear', words: 'Happy New Year' }
  return null
}
