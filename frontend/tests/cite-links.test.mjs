import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const output = ts.transpileModule(fs.readFileSync(new URL('../src/lib/cite-links.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText
const exported = {}
vm.runInNewContext(output, { exports: exported, require: () => ({}), Map, Set, RegExp, Number, Math })
const { buildCiteIndex, resolveCite, rehypeCiteLinks, abbreviates } = exported

const employment = { document_id: 'doc-emp', act_name: 'Employment Code Act, 2019 (No. 3 of 2019)', section: '53', page_start: 35, page_end: 35 }
const judgment = { document_id: 'doc-app', act_name: 'APP No. 36 of 2020', section: '', page_start: 16, page_end: 16 }
const sources = () => buildCiteIndex({ citations: [employment, judgment] })

const render = (text, srcs = sources()) => {
  const tree = { type: 'root', children: [{ type: 'element', tagName: 'p', children: [{ type: 'text', value: text }] }] }
  rehypeCiteLinks(srcs)()(tree)
  return tree.children[0].children
}
const links = (nodes) => nodes.filter((n) => n.type === 'element').map((n) => ({
  documentId: n.properties['data-cite'], page: n.properties['data-page'], text: n.children[0].value,
}))

test('a named Act with a section links to the passage page', () => {
  const [link] = links(render('The notice period is 30 days [Employment Code Act, Section 53].'))
  assert.equal(link.documentId, 'doc-emp')
  assert.equal(link.page, '35')
  assert.equal(link.text, '[Employment Code Act, Section 53]')
})

test('a bare section binds to the Act named earlier in the prose', () => {
  const [link] = links(render('Under the Employment Code Act, 2019 an employer must give notice [s. 53(1)].'))
  assert.equal(link.documentId, 'doc-emp')
})

test('a bare section with no Act in hand stays plain text', () => {
  assert.equal(links(render('The rule appears at [s. 132(2)] of that statute.')).length, 0)
})

test('a named Act the answer never used is not linked to the Act in hand', () => {
  const nodes = render('Under the Employment Code Act notice is due [Subordinate Courts Act, Section 38].')
  assert.equal(links(nodes).length, 0)
})

test('draft placeholders and bare years are never links', () => {
  for (const text of ['Signed by [FIRM NAME] for the plaintiff.', 'decided in [2007] by the court', 'pay [AMOUNT] within 14 days'])
    assert.equal(links(render(text)).length, 0, text)
})

test('a judgment citation links at its page', () => {
  const [link] = links(render('The court said so [APP No. 36 of 2020, p. 16].'))
  assert.equal(link.documentId, 'doc-app')
  assert.equal(link.page, '16')
})

test('code and existing links are left alone', () => {
  const tree = { type: 'root', children: [
    { type: 'element', tagName: 'code', children: [{ type: 'text', value: '[Employment Code Act, Section 53]' }] },
    { type: 'element', tagName: 'a', properties: { href: 'https://x.test' }, children: [{ type: 'text', value: '[Employment Code Act, Section 53]' }] },
  ] }
  rehypeCiteLinks(sources())()(tree)
  for (const node of tree.children) {
    assert.equal(node.children.length, 1)
    assert.equal(node.children[0].type, 'text')
  }
})

test('the surrounding sentence survives the split', () => {
  const nodes = render('See [Employment Code Act, Section 53] for notice.')
  assert.equal(nodes.map((n) => (n.type === 'text' ? n.value : n.children[0].value)).join(''),
    'See [Employment Code Act, Section 53] for notice.')
})

test('an audit verdict alone is enough to link', () => {
  const srcs = buildCiteIndex({ blocks: [{ kind: 'citation_audit', citations: [
    { text: 'Children’s Code Act No. 12 of 2022', kind: 'statute', status: 'verified', document_id: 'doc-child', title: 'The Children’s Code Act, 2022' },
  ] }] })
  const [link] = links(render('A child is under 18 [Children’s Code Act, Section 2].', srcs))
  assert.equal(link.documentId, 'doc-child')
})

test('resolveCite reports the section it matched', () => {
  const found = resolveCite('Employment Code Act, Section 53', sources())
  assert.equal(found.link.section, '53')
  assert.equal(found.link.documentId, 'doc-emp')
})

// Status pills after citations: found by the 5 Oct 2026 re-test, where a
// repealed section and an Act not yet in force were cited with no mark.
// Array.from: the module runs in its own VM realm, and strict deep-equal compares prototypes.
const statuses = (text, srcs) => Array.from(render(text, srcs).filter((n) => n.type === 'element'), (n) => n.properties['data-status'])
const immigration = (extra = {}) => ({ document_id: 'doc-imm', act_name: 'Immigration and Deportation Act, 2010', section: '24',
  page_start: 25, page_end: 25, law_status: 'repeal pending', section_state: 'repealed', ...extra })
const ica = { document_id: 'doc-ica', act_name: 'Immigration Control Act, 2026', section: '16', page_start: 9, page_end: 9, law_status: 'not in force' }

test('a repealed section is flagged where it is cited, though its Act is in force', () => {
  const srcs = buildCiteIndex({ citations: [immigration(), { ...immigration(), id: 'b', section: '12', section_state: undefined }] })
  assert.deepEqual(statuses('Permits [Immigration and Deportation Act, Section 24] and visas [s. 12].', srcs), ['section-repealed', undefined])
})
test('an Act not in force is flagged on every citation of it', () => {
  const srcs = buildCiteIndex({ citations: [ica] })
  assert.deepEqual(statuses('[Immigration Control Act, 2026, Section 16] and [s. 40]', srcs), ['not-in-force', 'not-in-force'])
})
test('the audit adds what retrieval did not carry, and a repeal outranks an amendment', () => {
  const srcs = buildCiteIndex({
    citations: [immigration({ section: '20', section_state: 'amended', law_status: undefined })],
    blocks: [{ kind: 'citation_audit', citations: [{ kind: 'statute', status: 'verified', document_id: 'doc-imm', text: 'Immigration and Deportation Act',
      title: 'Immigration and Deportation Act, 2010', section_status: [{ section: '20', status: 'repealed', by: 'X' }] }] }],
  })
  assert.deepEqual(statuses('[Immigration and Deportation Act, Section 20]', srcs), ['section-repealed'])
})
test('live law gets no pill', () => {
  assert.deepEqual(statuses('The notice period is 30 days [Employment Code Act, Section 53].'), [undefined])
})

test('a quotation the section does not bear out is flagged on that section only', () => {
  const srcs = buildCiteIndex({
    citations: [{ ...employment, section: '75' }],
    blocks: [{ kind: 'citation_audit', citations: [{ kind: 'statute', status: 'verified', document_id: 'doc-emp', text: 'Employment Code Act',
      title: 'Employment Code Act, 2019', quotes: [{ status: 'not_found', section: '75', quote: 'x' }, { status: 'close', section: '77', quote: 'y' }] }] }],
  })
  assert.deepEqual(statuses('[Employment Code Act, Section 75] and [s. 77]', srcs), ['quote-not-found', undefined])
})

test('a departed-from judgment carries its flag unless the answer names it', () => {
  const zubao = { document_id: 'doc-z', act_name: 'APP No. 102 of 2022', section: '', page_start: 3, page_end: 3 }
  const verdict = { kind: 'case', status: 'verified', document_id: 'doc-z', text: 'Zubao Harry Juma v First Quantum', title: 'APP No. 102 of 2022',
    treatment: [{ treatment: 'departed from', judgment: 'Kingfred Phiri v Life Master Ltd', court: 'CAZ', year: 2024 }] }
  const flag = (v) => statuses('[APP No. 102 of 2022, p. 3]', buildCiteIndex({ citations: [zubao], blocks: [{ kind: 'citation_audit', citations: [v] }] }))
  assert.deepEqual(flag(verdict), ['case-departed'])
  assert.deepEqual(flag({ ...verdict, treatment_acknowledged: true }), [undefined])
})


test('a short form links when it spells exactly one source', () => {
  const gbv = { document_id: 'doc-gbv', act_name: 'The Anti-Gender-Based Violence Act, 2011', section: '3', page_start: 9, page_end: 9 }
  const ect = { document_id: 'doc-ect', act_name: 'Electronic Communications and Transactions Act, 2021', section: '4', page_start: 12, page_end: 12 }
  const srcs = buildCiteIndex({ citations: [employment, gbv, ect] })
  assert.equal(links(render('Economic abuse counts [Anti-GBV Act, s.3].', srcs))[0].documentId, 'doc-gbv')
  assert.equal(links(render('A signature may be electronic [ECTA 2021, Section 4].', srcs))[0].documentId, 'doc-ect')
  assert.equal(links(render('See [ECT Act, s.4].', srcs))[0].documentId, 'doc-ect')
  // initials of only part of a name, or of nothing held, are not a match
  assert.equal(abbreviates(['ec', 'act'], ['electronic', 'communications', 'and', 'transactions', 'act']), false)
  assert.equal(links(render('See [PSA, s.4] and [FIRM NAME].', srcs)).length, 0)
})

test('an Order links only to rules of court', () => {
  const rules = { document_id: 'doc-hcr', act_name: 'The High Court Rules', section: '', page_start: 1, page_end: 1 }
  const withRules = buildCiteIndex({ citations: [employment, rules] })
  const [link] = links(render('Under the Employment Code Act, service follows [Order X r.3].', withRules))
  assert.equal(link.documentId, 'doc-hcr')
  assert.equal(links(render('Under the Employment Code Act, service follows [Order X r.3].')).length, 0)
})

test('a section with no retrieved passage carries its number for the page lookup', () => {
  const tree = { type: 'root', children: [{ type: 'element', tagName: 'p', children: [{ type: 'text', value: 'Notice [Employment Code Act, Section 54] and [Employment Code Act, Section 53].' }] }] }
  rehypeCiteLinks(sources())()(tree)
  const [a, b] = tree.children[0].children.filter((n) => n.type === 'element')
  assert.equal(a.properties['data-section'], '54')
  assert.equal(a.properties['data-page'], undefined)
  assert.equal(b.properties['data-section'], undefined)
  assert.equal(b.properties['data-page'], '35')
})

test('the section itself is opened, not its line in the contents page', () => {
  const contents = { document_id: 'doc-co', act_name: 'Companies Act', section: '12', page_start: 1, page_end: 1, content_preview: 'Companies Act - Section 12. Incorporation of company' }
  const body = { document_id: 'doc-co', act_name: 'Companies Act', section: '12', page_start: 29, page_end: 31, content_preview: 'Section 12. (1) Two or more persons may apply. '.repeat(8) }
  const srcs = buildCiteIndex({ citations: [contents, body] })
  assert.equal(links(render('Two people may apply [Companies Act, s.12(1)].', srcs))[0].page, '29')
})

test('an Order made under an Act is not linked to the Act itself', () => {
  assert.equal(links(render('The rate is set there [Employment Code (Shop Workers) Order, 2023 (SI No. 50 of 2023), Section 4].')).length, 0)
  const order = { document_id: 'doc-si50', act_name: 'The Employment Code (Shop Workers) Order, 2023', section: '4', page_start: 3, page_end: 3 }
  const srcs = buildCiteIndex({ citations: [employment, order] })
  assert.equal(links(render('The rate is set there [Employment Code (Shop Workers) Order, 2023, Section 4].', srcs))[0].documentId, 'doc-si50')
})

test('a bare section after a dated Act binds to that Act, not to a repealed one of the same name', () => {
  const now = { document_id: 'doc-co17', act_name: 'COMPANIES ACT', section: '48', page_start: 45, page_end: 46 }
  const old = { document_id: 'doc-co94', act_name: 'REPUBLIC OF ZAMBIA THE COMPANIES ACT', section: '139', page_start: 104, page_end: 104, law_status: 'repealed' }
  const blocks = [{ kind: 'citation_audit', citations: [{ text: 'Companies Act No. 10 of 2017', status: 'verified', document_id: 'doc-co17', title: 'COMPANIES ACT' }] }]
  const srcs = buildCiteIndex({ citations: [now, old], blocks })
  const got = links(render('Members must declare [Companies Act No. 10 of 2017, s.48]. A guarantee company has a guaranteed amount [s.139].', srcs))
  assert.deepEqual(Array.from(got, (l) => l.documentId), ['doc-co17', 'doc-co17'])
  // with no year in the prose, the Act in force still wins the tie
  assert.equal(links(render('Under the Companies Act, notice is needed [s.139].', srcs))[0].documentId, 'doc-co17')
})

