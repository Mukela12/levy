import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const output = ts.transpileModule(fs.readFileSync(new URL('../src/lib/scope-note.ts', import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText
const exported = {}
vm.runInNewContext(output, { exports: exported })
const { scopeLines } = exported
const did = (n) => Array.from(scopeLines(n).did)

test('a library-only answer says where it looked and what it read', () => {
  assert.deepEqual(did({ searched: ['library'], library_docs: 4 }), ['Searched Levy’s library.', 'Read passages from 4 library documents.'])
  assert.deepEqual(did({ searched: ['library'], library_docs: 1 }), ['Searched Levy’s library.', 'Read passages from 1 library document.'])
})

test('places are listed in the order used, with a plain "and"', () => {
  assert.equal(did({ searched: ['library', 'index', 'official'], library_docs: 2, official_pages: 1 })[0], 'Searched Levy’s library, ZambiaLII’s index of judgments and official sites.')
  assert.equal(did({ searched: ['library', 'official'], library_docs: 2, official_pages: 1 })[1], 'Read passages from 2 library documents and 1 official page.')
})

test('a summary is never called a judgment, and a search that read nothing says so', () => {
  assert.deepEqual(did({ searched: ['index'], summaries: 2 }), ['Searched ZambiaLII’s index of judgments.', '2 cases were read as a ZambiaLII summary, not the full judgment.'])
  assert.deepEqual(did({ searched: ['web'] }), ['Searched the web.', 'Nothing was read in full.'])
  assert.match(did({ searched: ['official'], failed_reads: 1 }).join(' '), /1 page could not be opened\./)
})

test('gaps come through as written, and bad input gives no note', () => {
  const lines = scopeLines({ searched: ['library'], library_docs: 3, gaps: [{ id: 'a', text: 'The Arbitration Act, 2000 is not in Levy’s library.' }, { id: 'b', text: ' ' }] })
  assert.deepEqual(Array.from(lines.gaps), ['The Arbitration Act, 2000 is not in Levy’s library.'])
  for (const bad of [null, undefined, {}, { searched: [] }, { searched: ['moon'] }]) assert.equal(scopeLines(bad), null)
})

test('no em dash in any line', () => {
  const lines = scopeLines({ searched: ['library', 'index', 'official', 'web'], library_docs: 3, official_pages: 2, other_pages: 1, summaries: 1, failed_reads: 2 })
  assert.ok(!/—/.test(lines.did.join(' ')))
})
