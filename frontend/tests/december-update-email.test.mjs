// December 2026 user update (renderDecemberUpdateEmail in src/lib/email/templates.ts).
// A letter, not the short list: the test against ChatGPT and Claude with its
// figures, each change with a sentence, and a note from the founder. The figures here are the ones on /benchmark and in the article.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8')
const load = (path) => {
  const out = ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exported = {}
  vm.runInNewContext(out, { exports: exported, process: { env: {} }, URL, encodeURIComponent, Math })
  return exported
}
const { renderDecemberUpdateEmail, renderNovemberUpdateEmail } = load('../src/lib/email/templates.ts')
const { getUpdate, updates } = load('../src/lib/updates.ts')
const bench = JSON.parse(read('../src/data/benchmark/index.json'))

const PAGE = 'https://www.levylegal.ai/updates/december-2026'
const SUBJECT = "Levy's December update: tested against ChatGPT and Claude"
const links = (html) => [...html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1])
const lines = (text) => text.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2))

test('the subject and the first-person opening follow the form that reached the Updates tab', () => {
  const e = renderDecemberUpdateEmail()
  assert.equal(e.subject, SUBJECT)
  for (const part of [e.html, e.text]) {
    assert.ok(part.includes('Hi, an update from me on what changed in Levy since November.'))
  }
  assert.equal(renderDecemberUpdateEmail({ preview: true }).subject, `Preview | ${SUBJECT}`)
})

test('December is the newest article and every change listed is one of its sections', () => {
  assert.equal(updates[0].slug, 'december-2026')
  const u = getUpdate('december-2026')
  const titles = new Set(u.sections.map((s) => s.title))
  const listed = lines(renderDecemberUpdateEmail().text).map((l) => l.split('. ')[0])
  assert.equal(listed.length, 6)
  for (const label of listed) assert.ok(titles.has(label), `the page has no section called "${label}"`)
  assert.ok(titles.has('Levy tested against ChatGPT and Claude'))
})

test('the test figures are the published ones, in the email and in the article', () => {
  const t = bench.total
  assert.deepEqual([bench.n, t.levy.correct, t.chatgpt.correct, t.claude.correct], [119, 101, 74, 55])
  const sentence = 'Levy answered 101 correctly, ChatGPT 74 and Claude 55.'
  const e = renderDecemberUpdateEmail()
  for (const part of [e.html, e.text]) {
    assert.ok(part.includes('the same 119 questions on Zambian law'))
    assert.ok(part.includes(sentence))
    // The limits of the test travel with the score.
    assert.ok(part.includes('I ran the test and the graders were AI models, so read the answers yourself.'))
  }
  // Each bar is as long as its score out of 119.
  for (const n of [101, 74, 55]) assert.ok(e.html.includes(`width="${Math.round((n / 119) * 100)}%"`))
  const tested = getUpdate('december-2026').sections.find((s) => s.id === 'tested')
  assert.ok(tested.body[0].includes(sentence))
  assert.match(tested.body[2], /Levy also got 7 answers wrong/)
  assert.equal(t.levy.wrong, 7)
  assert.match(tested.note, /No advocate has reviewed the answer keys yet/)
})

test('the library figures are the ones in the article', () => {
  const library = getUpdate('december-2026').sections.find((s) => s.id === 'library')
  const figures = '2,988 documents, among them 1,016 Acts and 1,677 judgments'
  assert.ok(library.body[0].includes(figures))
  assert.ok(renderDecemberUpdateEmail().text.includes(figures))
})

test('Levy is not described as one AI model, and the month-by-month record is gone', () => {
  const e = renderDecemberUpdateEmail()
  const article = JSON.stringify(getUpdate('december-2026'))
  const page = read('../src/app/benchmark/page.web.tsx')
  for (const part of [e.html, e.text, article, page]) assert.ok(!/Levy runs on/.test(part))
  for (const part of [e.html, e.text]) {
    assert.ok(part.includes('Levy is not an AI model, and it is not tied to one.'))
    assert.ok(!/month by month/i.test(part))
  }
  assert.ok(article.includes('Levy is not tied to one AI model.'))
})

test('the Airtel notice comes before the news, and says what to do', () => {
  const e = renderDecemberUpdateEmail()
  for (const part of [e.html, e.text]) {
    const at = part.toLowerCase().indexOf('important if you use airtel in zambia')
    assert.ok(at > 0 && at < part.lastIndexOf('We asked Levy, ChatGPT and Claude'))
    assert.ok(part.includes('connect through another network'))
    assert.ok(part.includes('I will move Levy to another host'))
  }
})

test('the founder is introduced with facts only, growth is stated as measured, and nothing is said about payment', () => {
  const e = renderDecemberUpdateEmail()
  for (const part of [e.html, e.text]) {
    assert.ok(part.includes('I am a software engineer, and I started Levy in April 2026.'))
    assert.ok(part.includes('I am not a lawyer'))
    assert.ok(part.includes('Levy has grown from 42 accounts to 62 since my last update.'))
    assert.ok(!/each day|every day|daily|K100|Levy Pro|payment/i.test(part))
  }
  assert.ok(e.html.includes('alt="Mukela Katungu"'))
  assert.ok(!/K100|Levy Pro|taking payments/.test(JSON.stringify(getUpdate('december-2026'))))
})

test('two ways in: the test page and the update', () => {
  const e = renderDecemberUpdateEmail()
  assert.equal(
    links(e.html).map((h) => h.replace(/^mailto:[^?]+/, 'mailto:')).join(' | '),
    [
      'https://www.levylegal.ai/benchmark',
      PAGE,
      'mailto:?subject=Unsubscribe%20from%20Levy%20updates',
      'https://www.levylegal.ai/privacy',
    ].join(' | '),
  )
  assert.ok(e.text.includes(`Read the full update: ${PAGE}`))
  assert.ok(e.text.includes('See every question and answer: https://www.levylegal.ai/benchmark'))
})

test('it reads in about two minutes, has no em dash, fits a phone, and November is unchanged', () => {
  const e = renderDecemberUpdateEmail()
  const words = e.text.split(/\s+/).length
  assert.ok(words <= 480, `${words} words`)
  assert.ok(!(e.subject + e.html + e.text).includes('—'))
  // On a phone the page runs edge to edge; no text is set under 12px.
  assert.match(e.html, /@media only screen and \(max-width: 620px\)/)
  for (const m of e.html.matchAll(/font-size:(\d+)px/g)) assert.ok(Number(m[1]) >= 12 || m[1] === '0')
  assert.equal(links(renderNovemberUpdateEmail().html).length, 3)
})

test('the send route sends December unless told otherwise', () => {
  const route = read('../src/app/api/email/product-update/route.web.ts')
  assert.match(route, /'december-2026': renderDecemberUpdateEmail,/)
  assert.match(route, /const LATEST_EDITION: keyof typeof EDITIONS = 'december-2026'/)
  assert.match(route, /'november-2026': renderNovemberUpdateEmail,/)
})
