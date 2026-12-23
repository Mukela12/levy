// The seasonal touch on the empty new-chat screen (src/lib/season.ts) switches itself on and off by the date in Lusaka.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8')
const s = {}
vm.runInNewContext(ts.transpileModule(read('../src/lib/season.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, { exports: s })
const at = (iso) => s.seasonAt(new Date(iso))?.id ?? null

test('the hat from 15 December, New Year words from the 31st, gone on 3 January', () => {
  assert.equal(at('2026-12-14T12:00:00Z'), null)
  assert.equal(at('2026-12-15T12:00:00Z'), 'festive')
  assert.equal(at('2026-12-25T12:00:00Z'), 'festive')
  assert.equal(at('2026-12-30T12:00:00Z'), 'festive')
  assert.equal(at('2026-12-31T12:00:00Z'), 'newyear')
  assert.equal(at('2027-01-02T12:00:00Z'), 'newyear')
  assert.equal(at('2027-01-03T12:00:00Z'), null)
  assert.equal(at('2027-06-15T12:00:00Z'), null)
})

test('the day changes at midnight in Lusaka, not in London', () => {
  assert.equal(at('2026-12-14T21:59:00Z'), null)       // 23:59 on the 14th in Lusaka
  assert.equal(at('2026-12-14T22:00:00Z'), 'festive')  // 00:00 on the 15th
  assert.equal(at('2026-12-31T21:59:00Z'), 'newyear')  // still the 31st
  assert.equal(at('2027-01-02T22:00:00Z'), null)       // 00:00 on 3 January
})

test('it is decoration: a hat on the bird, hidden from screen readers, taking no space', () => {
  const tsx = read('../src/components/canopy/welcome-scene.tsx'), css = read('../src/styles/canopy.css')
  assert.match(tsx, /className="cp-season-hat"[^>]*aria-hidden="true"/)
  assert.match(tsx, /season\?\.id === 'festive' && <SeasonHat \/>/)
  assert.match(css, /\.cp-season-hat \{[^}]*position: absolute[^}]*pointer-events: none/)
  assert.match(css, /prefers-reduced-motion: reduce\) \{ \.cp-season-hat \{ animation: none/)
  assert.doesNotMatch(s.seasonAt(new Date('2026-12-25T12:00:00Z')).words, /\u2014/)
})
