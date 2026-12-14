// The public test page (/benchmark and /benchmark/<question>). Its data is
// built by bench/freerun/publish.py. What is pinned: the totals add up, every
// question has three answers, nothing private is in the data, and the pages
// can be found (sitemap and footers).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8')
const index = JSON.parse(read('../src/data/benchmark/index.json'))
const answersRaw = read('../src/data/benchmark/answers.json')
const answers = JSON.parse(answersRaw)
const SYSTEMS = ['levy', 'chatgpt', 'claude']
const VERDICTS = ['correct', 'incomplete', 'wrong']

test('the totals are the sum of the marks on the page', () => {
  assert.equal(index.n, 119)
  assert.equal(index.questions.length, 119)
  assert.equal(index.sets.reduce((a, s) => a + s.n, 0), 119)
  for (const s of SYSTEMS) {
    for (const v of VERDICTS) {
      const counted = index.questions.filter((q) => q.verdicts[s] === v).length
      assert.equal(index.total[s][v] || 0, counted, `${s} ${v}`)
    }
    const t = index.total[s]
    assert.equal((t.correct || 0) + (t.incomplete || 0) + (t.wrong || 0), 119)
    assert.equal(index.sets.reduce((a, set) => a + (set.scores[s].correct || 0), 0), t.correct)
  }
  assert.deepEqual(SYSTEMS.map((s) => index.total[s].correct), [101, 74, 55])
})

test('every question has an id fit for a URL, an answer key and three answers', () => {
  assert.equal(new Set(index.questions.map((q) => q.id)).size, 119)
  for (const q of index.questions) {
    assert.match(q.id, /^[a-z0-9-]+$/)
    const full = answers[q.id]
    assert.ok(full && full.key.length > 20, q.id)
    for (const s of SYSTEMS) {
      const a = full.answers[s]
      assert.ok(VERDICTS.includes(a.verdict), `${q.id} ${s}`)
      assert.equal(a.verdict, q.verdicts[s])
      assert.ok(a.text.length > 20, `${q.id} ${s} has no answer`)
      assert.ok(!/wrong_if|must_have/.test(a.note), `${q.id} ${s}: the test's field names in a note`)
    }
  }
})

test('nothing private or machine-specific is published, and no em dash', () => {
  assert.ok(!/\/Users\/|\/private\/tmp|@gmail\.com|sk-ant-|eyJhbGci/.test(answersRaw))
  assert.ok(!answersRaw.includes('—'))
  assert.ok(!read('../src/app/benchmark/page.web.tsx').includes('—'))
})

test('the page says who ran the test and what it does not show', () => {
  const page = read('../src/app/benchmark/page.web.tsx')
  assert.match(page, /Levy’s maker wrote and ran this test/)
  assert.match(page, /No advocate has reviewed them yet/)
  assert.match(page, /The graders were AI models, not lawyers/)
  assert.match(page, /This is not the ChatGPT app itself/)
  assert.match(page, /Those figures are not in the scores above/)
  for (const [, id] of page.matchAll(/\/benchmark\/([a-z0-9-]+)"/g)) assert.ok(answers[id], `link to a question that does not exist: ${id}`)
  for (const [, id] of page.matchAll(/\['([a-z0-9-]+)', '/g)) {
    assert.equal(answers[id].answers.levy.verdict, 'wrong', `${id} is listed as a Levy miss`)
  }
  assert.equal([...page.matchAll(/\['([a-z0-9-]+)', '/g)].length, index.total.levy.wrong)
})

test('people can find it: sitemap, footers, static question pages', () => {
  const sitemap = read('../src/app/sitemap.ts')
  assert.match(sitemap, /\/benchmark`/)
  assert.match(sitemap, /\/benchmark\/\$\{q\.id\}/)
  assert.match(read('../src/components/updates/updates-shell.tsx'), /href="\/benchmark"/)
  assert.match(read('../src/components/layout/public-shell.tsx'), /href="\/benchmark"/)
  const q = read('../src/app/benchmark/[id]/page.web.tsx')
  assert.match(q, /export const dynamicParams = false/)
  assert.match(q, /generateStaticParams/)
  assert.match(q, /alternates: \{ canonical: url \}/)
})
