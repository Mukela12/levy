// December 2026 user update (renderDecemberUpdateEmail in src/lib/email/templates.ts).
// The same short list as November, plus two short notes under the button: the
// test against ChatGPT and Claude (with a link to /benchmark), and growth and
// the Levy Pro price. The figures here are the ones on /benchmark.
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
  vm.runInNewContext(out, { exports: exported, process: { env: {} }, URL, encodeURIComponent })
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
    assert.ok(part.includes('Hi, a short update from me on what changed in Levy since November:'))
  }
  assert.equal(renderDecemberUpdateEmail({ preview: true }).subject, `Preview | ${SUBJECT}`)
})

test('December is the newest article and every line of the list is one of its sections', () => {
  assert.equal(updates[0].slug, 'december-2026')
  const u = getUpdate('december-2026')
  const titles = new Set(u.sections.map((s) => s.title))
  const listed = lines(renderDecemberUpdateEmail().text)
  assert.equal(listed.length, 7)
  for (const label of listed) assert.ok(titles.has(label), `the page has no section called "${label}"`)
})

test('the test figures are the published ones, in the email and in the article', () => {
  const t = bench.total
  assert.deepEqual([bench.n, t.levy.correct, t.chatgpt.correct, t.claude.correct], [119, 101, 74, 55])
  const sentence = 'Levy answered 101 correctly, ChatGPT 74 and Claude 55.'
  const e = renderDecemberUpdateEmail()
  for (const part of [e.html, e.text]) {
    assert.ok(part.includes('the same 119 questions on Zambian law'))
    assert.ok(part.includes(sentence))
  }
  const tested = getUpdate('december-2026').sections.find((s) => s.id === 'tested')
  assert.ok(tested.body[0].includes(sentence))
  assert.match(tested.body[2], /Levy also got 7 answers wrong/)
  assert.equal(t.levy.wrong, 7)
  assert.match(tested.note, /No advocate has reviewed the answer keys yet/)
})

test('growth is stated as measured, and the price as a plan', () => {
  const e = renderDecemberUpdateEmail()
  for (const part of [e.html, e.text]) {
    assert.ok(part.includes('Levy has grown from 42 accounts to 62 since my last update.'))
    assert.ok(part.includes('we are thinking of Levy Pro at about K100 a month, roughly 5 US dollars'))
    assert.ok(part.includes('I will write to you before anything changes.'))
    assert.ok(!/each day|every day|daily/i.test(part))
  }
  const next = getUpdate('december-2026').sections.find((s) => s.id === 'next')
  assert.match(next.body[1], /Nothing changes today/)
})

test('two ways in: the update and the test page', () => {
  const e = renderDecemberUpdateEmail()
  assert.equal(
    links(e.html).map((h) => h.replace(/^mailto:[^?]+/, 'mailto:')).join(' | '),
    [PAGE, 'https://www.levylegal.ai/benchmark', 'mailto:?subject=Unsubscribe%20from%20Levy%20updates', 'https://www.levylegal.ai/privacy'].join(' | '),
  )
  assert.ok(e.text.includes(`Read the full update: ${PAGE}`))
  assert.ok(e.text.includes('See every question and answer: https://www.levylegal.ai/benchmark'))
})

test('it stays short, has no em dash, and November is unchanged by the notes', () => {
  const e = renderDecemberUpdateEmail()
  const words = e.text.split(/\s+/).length
  assert.ok(words <= 200, `${words} words`)
  assert.ok(!(e.subject + e.html + e.text).includes('—'))
  assert.equal(links(renderNovemberUpdateEmail().html).length, 3)
})

test('the send route sends December unless told otherwise', () => {
  const route = read('../src/app/api/email/product-update/route.web.ts')
  assert.match(route, /'december-2026': renderDecemberUpdateEmail,/)
  assert.match(route, /const LATEST_EDITION: keyof typeof EDITIONS = 'december-2026'/)
  assert.match(route, /'november-2026': renderNovemberUpdateEmail,/)
})
