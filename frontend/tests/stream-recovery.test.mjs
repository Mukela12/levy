import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import vm from 'node:vm'

const src = readFileSync(new URL('../src/lib/stream-recovery.ts', import.meta.url), 'utf8')
const js = ts.transpileModule(src, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 },
}).outputText
const sandbox = { exports: {}, module: { exports: {} } }
vm.createContext(sandbox)
vm.runInContext(js, sandbox)
const { shouldWaitForAnswer } = sandbox.exports

test('a dropped stream waits: the run is still writing the answer', () => {
  assert.equal(shouldWaitForAnswer({ accepted: true, alreadyAnswering: false, signedIn: true }), true)
})

test('a refused duplicate waits for the run that is already going', () => {
  assert.equal(shouldWaitForAnswer({ accepted: false, alreadyAnswering: true, signedIn: true }), true)
})

test('a refusal before the run started reports straight away', () => {
  // Trial used up, rate limited, signed out: nothing is being written, so
  // locking the composer for three minutes would strand the reader.
  assert.equal(shouldWaitForAnswer({ accepted: false, alreadyAnswering: false, signedIn: true }), false)
})

test('a guest waits only when it holds the run id the answer is kept under', () => {
  assert.equal(shouldWaitForAnswer({ accepted: true, alreadyAnswering: false, signedIn: false }), false)
  assert.equal(shouldWaitForAnswer({ accepted: false, alreadyAnswering: true, signedIn: false }), false)
  assert.equal(shouldWaitForAnswer({ accepted: true, alreadyAnswering: false, signedIn: false, runId: 'a'.repeat(32) }), true)
  // Refused before a run began: nothing is held, whatever the id.
  assert.equal(shouldWaitForAnswer({ accepted: false, alreadyAnswering: false, signedIn: false, runId: 'a'.repeat(32) }), false)
})

test('recovery outlasts the slowest runs measured', () => {
  assert.ok(sandbox.exports.RECOVER_MS > 324_000)
})
