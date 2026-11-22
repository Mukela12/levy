// The question an ad promised, in the message box (src/lib/ad-landing.ts).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8')
const out = ts.transpileModule(read('../src/lib/ad-landing.ts'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const exported = {}
vm.runInNewContext(out, { exports: exported, URLSearchParams })
const { adSeed, AD_SEEDS_ENABLED } = exported

const link = (ad, campaign = 'lev-001') => `?utm_source=meta&utm_medium=paid&utm_campaign=${campaign}&utm_content=${ad}`

test('each of the four ads has its own question', () => {
  const seen = new Set()
  for (const ad of ['l1', 'l2', 's1', 's2']) {
    const q = adSeed(link(ad), true)
    assert.ok(q && q.length >= 40 && q.length <= 200, `${ad}: ${q}`)
    assert.match(q, /[.?]$/)
    assert.ok(!q.includes('—'), 'an em dash')
    seen.add(q)
  }
  assert.equal(seen.size, 4)
  assert.match(adSeed(link('l2'), true), /letter of demand/)
  assert.match(adSeed(link('s1'), true), /^Quiz me on /)
  assert.equal(adSeed(link('L2', 'LEV-001'), true), adSeed(link('l2'), true))      // tags are matched whatever their case
})

test('a visit with no ad tag, or one Levy does not know, gets nothing', () => {
  for (const search of ['', '?utm_source=meta', link('zz'), link('l1', 'other'), '?utm_content=l1', link('constructor'), link('l1', '__proto__')]) {
    assert.equal(adSeed(search, true), null, search)
  }
})

test('one switch turns every ad question off', () => {
  assert.equal(AD_SEEDS_ENABLED, true)
  assert.match(adSeed(link('l2')), /letter of demand/)
  assert.equal(adSeed(link('l2'), false), null)
})

test('the chat page fills the box, never sends, and keeps the tags of a ?q= link', () => {
  const page = read('../src/app/(dashboard)/chat/page.tsx')
  assert.match(page, /const fromAd = adSeed\(window\.location\.search\)/)
  assert.match(page, /setInputSeed\(\{ text: fromAd, nonce: Date\.now\(\) \}\)/)
  const tidy = page.indexOf("window.history.replaceState(null, '', '/chat')")
  const keep = page.indexOf('captureAttribution()')
  assert.ok(keep > 0 && keep < tidy, 'the tags are kept before the address is tidied')
})
