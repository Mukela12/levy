import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const load = (file, deps = {}) => {
  const out = ts.transpileModule(fs.readFileSync(new URL(file, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exported = {}
  vm.runInNewContext(out, { exports: exported, require: (m) => deps[m] ?? {}, Map, Set, RegExp, Number, Math, String, Array })
  return exported
}
const links = load('../src/lib/cite-links.ts')
const { supportClaims, sentenceBefore } = load('../src/lib/support-claims.ts', { '@/lib/cite-links': links })

const emp = { document_id: 'doc-emp', act_name: 'Employment Code Act, 2019', section: '53', page_start: 35, page_end: 35 }
const srcs = () => links.buildCiteIndex({ citations: [emp] })
const ANSWER = [
  '**Notice.** An employer must give notice of termination in writing [Employment Code Act, Section 53].',
  'The notice period depends on how the employee is paid under the contract [Employment Code Act, Section 53].',
  'Short [Employment Code Act, Section 53].',
  '[FIRM NAME] signs here.',
].join('\n')

test('each cited sentence becomes a claim with the section its link opens', () => {
  const claims = supportClaims(ANSWER, srcs())
  assert.equal(claims.length, 2)
  assert.equal(claims[0].sentence, 'An employer must give notice of termination in writing')
  assert.equal(claims[0].section, '53')
  assert.equal(claims[0].document_id, 'doc-emp')
  assert.notEqual(claims[0].key, claims[1].key)
})

test('a flag lands on its own citation when the answer is drawn in several blocks', () => {
  const claims = supportClaims(ANSWER, srcs())
  const support = { flags: new Map([[claims[1].key, 'Section 53 does not tie notice to pay.']]), seen: new Map() }
  const marks = []
  for (const block of ANSWER.split('\n')) {
    const tree = { type: 'root', children: [{ type: 'element', tagName: 'p', children: [{ type: 'text', value: block }] }] }
    links.rehypeCiteLinks(srcs(), support)()(tree)
    for (const n of tree.children[0].children) if (n.type === 'element') marks.push(n.properties['data-support'] ?? null)
  }
  assert.deepEqual(Array.from(marks), [null, 'Section 53 does not tie notice to pay.', null])
})

test('the sentence stops at the previous full stop or citation', () => {
  assert.equal(sentenceBefore('First point [s.2]. Then the employer must pay double for work on a public holiday '), 'Then the employer must pay double for work on a public holiday')
  assert.equal(sentenceBefore('- **Section 75(3):** Double the hourly rate is due ('), 'Section 75(3): Double the hourly rate is due')
})
