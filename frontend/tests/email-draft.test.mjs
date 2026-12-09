import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const out = ts.transpileModule(fs.readFileSync(new URL('../src/lib/email-draft.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText
const m = {}
vm.runInNewContext(out, { exports: m, TextEncoder, btoa, String, Math, encodeURIComponent })
const { buildEml, mailtoHref, emailText, emailOf } = m

const email = { to: ['clerk@firm.co.zm'], cc: ['a@b.zm'], subject: 'Demand: Phiri v Banda – K12,000', body: 'Dear Sir,\n\nPlease find our letter attached.\n\nYours faithfully', attachment: null }
const decode = (b64) => Buffer.from(b64.replace(/\r\n/g, ''), 'base64').toString('utf8')

test('mailto carries to, cc, subject and a CRLF body', () => {
  const href = mailtoHref(email)
  assert.ok(href.startsWith('mailto:clerk%40firm.co.zm?cc=a%40b.zm&subject='))
  assert.ok(href.includes('body=Dear%20Sir%2C%0D%0A%0D%0APlease'))
  assert.ok(mailtoHref({ ...email, to: [], cc: [] }).startsWith('mailto:?subject='))
})

test('an .eml without a document is one plain part that Outlook opens as a draft', () => {
  const eml = buildEml(email)
  assert.match(eml, /^To: clerk@firm\.co\.zm\r\nCc: a@b\.zm\r\nSubject: =\?UTF-8\?B\?/)
  assert.ok(eml.includes('\r\nX-Unsent: 1\r\n'))
  const [, body] = eml.split('Content-Transfer-Encoding: base64\r\n\r\n')
  assert.equal(decode(body), 'Dear Sir,\r\n\r\nPlease find our letter attached.\r\n\r\nYours faithfully')
  const subject = /Subject: =\?UTF-8\?B\?([^?]+)\?=/.exec(eml)[1]
  assert.equal(decode(subject), email.subject)
})

test('an .eml with a document attaches it whole, lines under 78 characters', () => {
  const bytes = new Uint8Array(5000).map((_, i) => i % 256)
  const eml = buildEml(email, { name: 'Letter «demand».pdf', bytes }, 'B')
  assert.ok(eml.includes('Content-Type: multipart/mixed; boundary="B"'))
  assert.ok(eml.includes('Content-Disposition: attachment; filename="Letter demand.pdf"'))
  const part = eml.split('--B')[2].split('\r\n\r\n')[1]
  assert.deepEqual([...Buffer.from(part.replace(/\r\n/g, ''), 'base64')], [...bytes])
  assert.ok(eml.split('\r\n').every((l) => l.length <= 78))
  assert.ok(eml.trimEnd().endsWith('--B--'))
})

test('copy text and reading the saved fields', () => {
  assert.equal(emailText({ ...email, cc: [] }).split('\n\n')[0], 'To: clerk@firm.co.zm\nSubject: Demand: Phiri v Banda – K12,000')
  assert.equal(emailOf({ email: { subject: 'x', body: 'y' } }).to.length, 0)
  assert.equal(emailOf({}), null)
})
