/**
 * The public test page at /benchmark: names and small helpers.
 *
 * The figures come from src/data/benchmark/index.json and answers.json, which
 * bench/freerun/publish.py writes from the frozen question sets, each
 * system's first-run answers and the blind grades. Nothing here is typed in
 * by hand, so the page cannot drift from the results.
 */
import index from '@/data/benchmark/index.json'

export type SystemKey = 'levy' | 'chatgpt' | 'claude'
export type Verdict = 'correct' | 'incomplete' | 'wrong'

export const SYSTEMS: SystemKey[] = ['levy', 'chatgpt', 'claude']

export const SYSTEM_NAME: Record<SystemKey, string> = { levy: 'Levy', chatgpt: 'ChatGPT', claude: 'Claude' }

/** What was actually run, said once under each name. */
export const SYSTEM_DETAIL: Record<SystemKey, string> = {
  levy: 'Its library of Zambian law and its research tools',
  chatgpt: 'OpenAI’s gpt-6-luna with web search',
  claude: 'Anthropic’s Sonnet 5.5 with web search',
}

export const VERDICT_WORD: Record<Verdict, string> = { correct: 'Correct', incomplete: 'Partly right', wrong: 'Wrong' }

const CATEGORY: Record<string, string> = {
  'statutory detail': 'What the Act says',
  'amendment awareness': 'Amended law',
  amendment: 'Amended law',
  'repeal trap': 'Repealed law',
  procedure: 'Procedure',
  'hallucination trap': 'Things that do not exist',
  currency: 'Current figures',
  'case law': 'Case law',
  control: 'General knowledge',
  'false premise': 'A wrong assumption in the question',
  jurisdiction: 'Which court',
  calculation: 'Calculations',
  'multi-step procedure': 'Procedure in several steps',
  'recent law': 'Law made in 2024 to 2026',
  'case authority': 'Case authority',
  'draft review': 'Reviewing a draft',
  drafting: 'Drafting a document',
  'follow-up': 'Follow-up questions',
}
export const categoryName = (c: string) => CATEGORY[c] || c

export type Score = { correct?: number; incomplete?: number; wrong?: number; cites?: number; invented?: number }
export type BenchSet = {
  key: string
  title: string
  date: string
  about: string
  n: number
  scores: Record<SystemKey, Score>
  categories: Array<{ name: string; n: number } & Record<SystemKey, number>>
}
export type BenchRow = { id: string; set: string; category: string; question: string; verdicts: Record<SystemKey, Verdict> }

export const bench = index as unknown as {
  n: number
  sets: BenchSet[]
  questions: BenchRow[]
  total: Record<SystemKey, Required<Score>>
}

export const pct = (k: number, n: number) => Math.round((100 * k) / n)
