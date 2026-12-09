import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

function load(file, requires = {}) {
  const output = ts.transpileModule(fs.readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText
  const exported = {}
  vm.runInNewContext(output, { exports: exported, URL, require: (name) => requires[name] })
  return exported
}
const model = load('../src/lib/source-model.ts')
const { authoritySheet, sheetHtml, BOUNDARY } = load('../src/lib/authority-sheet.ts', { './source-model': model })

const act = (extra = {}) => ({ kind: 'statute', text: 'Employment Code Act No. 3 of 2019', title: 'THE EMPLOYMENT CODE ACT, 2019', document_id: 'd1', status: 'verified', ...extra })
const kase = (extra = {}) => ({ kind: 'case', text: 'Banda v Mwale Transport Ltd (2019)', status: 'not_found', ...extra })
const one = (v) => authoritySheet([v]).rows[0]

test('an Act in the library with no repeal recorded is confirmed, without claiming more', () => {
  const r = one(act())
  assert.equal(r.tone, 'confirmed')
  assert.equal(r.label, 'In the library')
  assert.match(r.detail, /records no repeal/)
  assert.equal(r.open.documentId, 'd1')
  assert.equal(r.open.label, 'Open in the library')
  const applied = one(act({ text: 'Limitation Act 1939', title: 'Limitation Act 1939 (England, applied in Zambia)' }))
  assert.match(applied.detail, /English Act that applies in Zambia/)
})

test('a repealed Act is serious unless the document already says so', () => {
  const dead = { law_status: 'repealed', replaced_by: ['Employment Code Act, 2019'], text: 'Employment Act, Cap. 268', title: 'THE EMPLOYMENT ACT' }
  const r = one(act(dead))
  assert.equal(r.tone, 'review')
  assert.equal(r.serious, true)
  assert.equal(r.label, 'Repealed')
  assert.match(r.detail, /^The Employment Code Act, 2019 repealed this Act\./)
  const named = one(act({ ...dead, acknowledged: true }))
  assert.equal(named.tone, 'noted')
  assert.equal(named.serious, false)
})

test('a repealed section of a live Act is flagged with the amending Act', () => {
  const r = one(act({ text: 'Immigration and Deportation Act, 2010', title: 'The Immigration and Deportation Act 2010', section_status: [{ section: '24', status: 'repealed', by: 'Immigration and Deportation (Amendment) Act, 2016', acknowledged: false }] }))
  assert.equal(r.label, 'Section 24 repealed')
  assert.equal(r.serious, true)
  assert.match(r.detail, /Amendment\) Act, 2016 repealed section 24/)
})

test('an amended section asks for the current wording, unless the draft names the amendment', () => {
  const am = { section: '12', by: 'Companies (Amendment) Act, 2025 (23 of 2025)', year: 2025, acknowledged: false, read: false }
  const r = one(act({ text: 'Companies Act, 2017', title: 'THE COMPANIES ACT, 2017', section_amended: [am] }))
  assert.equal(r.tone, 'review')
  assert.equal(r.serious, false)
  assert.equal(r.label, 'Section 12 amended')
  assert.match(r.detail, /Companies \(Amendment\) Act, 2025 \(23 of 2025\) amended section 12\./)
  assert.equal(one(act({ text: 'Companies Act, 2017', title: 'THE COMPANIES ACT, 2017', section_amended: [{ ...am, acknowledged: true }] })).tone, 'confirmed')
})

test('a replacement that is passed but not commenced asks for a look, not a tick', () => {
  const r = one(act({ law_status: 'repeal pending', replaced_by: ['Immigration Control Act, 2026'] }))
  assert.equal(r.tone, 'review')
  assert.equal(r.serious, false)
  assert.equal(r.label, 'Replacement passed')
})

test('the later English Act of an applied name is called out, with the Act Zambia applies', () => {
  const r = one({ kind: 'statute', text: 'Limitation Act 1980', status: 'not_found', foreign: true, applied_instead: { document_id: 'lim', title: 'Limitation Act 1939' } })
  assert.equal(r.label, 'Not Zambian law')
  assert.match(r.detail, /Zambia applies the Limitation Act 1939/)
  assert.equal(r.open.documentId, 'lim')
  assert.equal(r.open.label, 'Open the Limitation Act 1939')
})

test('a case nothing can place is "Not found", and says what was searched only when the index was asked', () => {
  const plain = one(kase())
  assert.equal(plain.label, 'Not found')
  assert.equal(plain.serious, false)
  assert.match(plain.detail, /may exist elsewhere/)
  const asked = one(kase({ index_checked: true }))
  assert.equal(asked.serious, true)
  assert.match(asked.detail, /not listed on ZambiaLII/)
})

test('a case cited by held judgments is confirmed with the citation courts use', () => {
  const r = one(kase({ text: 'Attorney General v Mpundu (1984)', known: { name: 'Attorney General v Mpundu', cited_by: 10, citation: '(1984) ZR 6' } }))
  assert.equal(r.tone, 'confirmed')
  assert.equal(r.label, 'Cited by 10 judgments')
  assert.match(r.detail, /cite it as \(1984\) ZR 6\./)
  const single = one(kase({ known: { name: 'X v Y', cited_by: 1 } }))
  assert.equal(single.label, 'Cited by 1 judgment')
  assert.match(single.detail, /1 judgment in its library cites it\./)
})

test('a year that disagrees with how courts cite the case needs a look', () => {
  const r = one(kase({ known: { name: 'X v Y', cited_by: 4, citation: '(2002) ZR 23', year_conflict: true } }))
  assert.equal(r.tone, 'review')
  assert.equal(r.label, 'Check citation')
})

test('a ZambiaLII listing links out only over https', () => {
  const seen = { in: 'index', tool: 'case_index', title: 'A v B [2020] ZMSC 5', url: 'https://zambialii.org/akn/zm/judgment/zmsc/2020/5' }
  assert.equal(one(kase({ seen })).link.href, seen.url)
  assert.equal(one(kase({ seen: { ...seen, url: 'javascript:alert(1)' } })).link, undefined)
})

test('a foreign case with nothing behind it is a foreign authority, a leading case is confirmed', () => {
  assert.equal(one(kase({ text: 'Smith v Jones (1932)', foreign: true })).label, 'Foreign authority')
  const lead = one(kase({ text: 'Donoghue v Stevenson (1932)', foreign: true, seen: { in: 'leading', tool: 'leading_cases', title: 'Donoghue v Stevenson', citation: '[1932] AC 562', court: 'House of Lords' } }))
  assert.equal(lead.tone, 'confirmed')
  assert.match(lead.detail, /reported at \[1932\] AC 562/)
})

test('what needs a look comes first, and each group keeps the document order', () => {
  const sheet = authoritySheet([act(), kase({ text: 'A v B (2001)' }), act({ text: 'Juveniles Act, Cap. 53', document_id: 'd2', law_status: 'repealed', replaced_by: ['Children’s Code Act, 2022'] }), kase({ text: 'C v D (2002)', known: { name: 'C v D', cited_by: 2 } })])
  assert.deepEqual(Array.from(sheet.rows, (r) => r.cited), ['A v B (2001)', 'Juveniles Act, Cap. 53', 'Employment Code Act No. 3 of 2019', 'C v D (2002)'])
  assert.deepEqual([sheet.review, sheet.confirmed, sheet.noted], [2, 2, 0])
})

test('context and mention counts ride through, and bad input is an empty sheet', () => {
  const r = one(act({ context: 'contrary to section 52 of the Employment Code Act No. 3 of 2019.', mentions: 3 }))
  assert.equal(r.mentions, 3)
  assert.match(r.context, /section 52/)
  assert.equal(authoritySheet(null).rows.length, 0)
  assert.equal(authoritySheet(undefined).review, 0)
})

test('the printed sheet escapes the document, states the boundary and says when it is partial', () => {
  const sheet = authoritySheet([kase({ text: 'A <script>alert(1)</script> v B (2001)', context: '<img src=x onerror=1>' })])
  const html = sheetHtml(sheet, { source: 'draft "final" <2>.docx', date: '9 December 2026', found: 90, checked: 80 })
  assert.ok(!html.includes('<script>alert'))
  assert.ok(!html.includes('<img'))
  assert.ok(html.includes('&lt;script&gt;'))
  assert.ok(html.includes(BOUNDARY.replace(/’/g, '’')))
  assert.match(html, /first 80 of 90 authorities/)
  assert.match(html, /1 authority: 1 to look at, 0 confirmed\./)
})

test('no wording uses an em dash', () => {
  const all = authoritySheet([act(), act({ text: 'Old Act', document_id: 'o', law_status: 'repealed' }), kase(), kase({ text: 'E v F (2000)', index_checked: true }), kase({ text: 'G v H (1999)', foreign: true })])
  for (const r of all.rows) assert.ok(!/—/.test(r.label + r.detail), r.label)
  assert.ok(!/—/.test(BOUNDARY))
})
