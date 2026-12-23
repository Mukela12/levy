// draw_diagram (src/lib/diagram.ts): what a model sends is cleaned, a drawing is chosen,
// and when Levy's own drawing cannot be made the same content goes to Graphviz, plain.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { instance } from '@viz-js/viz'

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8')
const out = ts.transpileModule(read('../src/lib/diagram.ts'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText
const d = {}
vm.runInNewContext(out, { exports: d })
const viz = await instance()
const svgOf = (dot) => viz.renderString(dot, { format: 'svg' })
const wordsIn = (svg) => svg.replace(/<title>[^<]*<\/title>|<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ').replace(/&#45;/g, '-').replace(/\s+/g, ' ')

const timeline = { type: 'timeline', title: 'Dismissal', events: [
  { date: '2024-10-28', label: 'Appeal dismissed' }, { date: '2024-09-30', label: 'Dismissed' }, { date: '2025-01-26', label: 'Last day to file', kind: 'deadline' }] }
const tree = { type: 'flow', nodes: [{ id: 'a', label: 'Valid reason?', kind: 'decision' }, { id: 'b', label: 'Unfair', kind: 'outcome_bad' }, { id: 'c', label: 'Fair & "lawful" <ok>', kind: 'outcome_good', actor: 'Court', highlight: true }, { id: 'o', label: 'Union', kind: 'outsider' }],
  edges: [{ from: 'a', to: 'b', label: 'no' }, { from: 'a', to: 'c', label: 'yes' }, { from: 'o', to: 'a' }] }
const shares = { type: 'shares', title: 'Estate', shares: [{ label: 'Children', percent: 50 }, { label: 'Spouse', percent: 20 }, { label: 'Parents', percent: 20 }, { label: 'Dependants', percent: 10 }] }

test('a timeline is put in date order with the wait between events', () => {
  const view = d.planDiagram(d.cleanDiagram(timeline))
  assert.equal(view.view, 'timeline')
  assert.deepEqual(Array.from(view.events, (e) => e.label), ['Dismissed', 'Appeal dismissed', 'Last day to file'])
  assert.deepEqual(Array.from(view.gaps), ['4 weeks later', '3 months later'])
  assert.equal(d.gapBetween('2021-02-03', '2024-03-14'), '3 years 1 month later')
})

test('each kind of content gets its own drawing', () => {
  const plan = (x) => d.planDiagram(d.cleanDiagram(x)).view
  assert.equal(plan(shares), 'shares')
  assert.equal(plan(tree), 'graph')
  assert.equal(plan({ type: 'flow', nodes: [{ id: '1', label: 'Search' }, { id: '2', label: 'Sign' }, { id: '3', label: 'Register' }], edges: [{ from: '1', to: '2' }, { from: '2', to: '3' }] }), 'steps')
  const parties = ['Bank', 'Borrower', 'Guarantor'].map((label) => ({ id: label, label, kind: 'party' }))
  const owes = [['Bank', 'Borrower'], ['Borrower', 'Bank'], ['Guarantor', 'Bank'], ['Borrower', 'Guarantor'], ['Bank', 'Guarantor']].map(([from, to]) => ({ from, to, label: 'owes' }))
  assert.equal(plan({ type: 'relationship', nodes: parties, edges: owes }), 'ledger')
  assert.equal(plan({ type: 'custom', dot: 'digraph { a -> b }' }), 'dot')
})

test('courts are drawn lowest at the bottom unless the model says otherwise', () => {
  const courts = { type: 'hierarchy', nodes: [{ id: 'l', label: 'Local Court', kind: 'court' }, { id: 's', label: 'Subordinate Court', kind: 'court' }, { id: 'h', label: 'High Court', kind: 'court' }, { id: 'm', label: 'Magistrate', kind: 'court' }], edges: [{ from: 'l', to: 's', label: 'appeal' }, { from: 's', to: 'h', label: 'appeal' }, { from: 'm', to: 'h', label: 'appeal on law' }] }
  assert.equal(d.planDiagram(d.cleanDiagram(courts)).direction, 'up')
  assert.equal(d.planDiagram(d.cleanDiagram({ ...courts, direction: 'down' })).direction, 'down')
  // 'Binds' runs from the higher court to the lower: drawn as written, highest on top.
  assert.equal(d.planDiagram(d.cleanDiagram({ ...courts, edges: [{ from: 'h', to: 's', label: 'binds' }, { from: 's', to: 'l', label: 'binds' }] })).direction, 'down')
})

test('a bad field never costs the whole diagram', () => {
  const spec = d.cleanDiagram({ type: 'nonsense', nodes: [{ id: 'a', label: 'Constitution' }, { id: 'a', label: 'Twice' }, { label: 'Acts' }, null, 'x', { id: 'c', label: 'Rules', kind: 'wizard' }],
    edges: [{ from: 'a', to: 'Acts' }, { from: 'Acts', to: 'nowhere' }, { from: 'a', to: 'a' }, { from: 'Acts', to: 'c' }], shares: [{ label: 'x', percent: 'lots' }] })
  assert.equal(spec.type, 'flow')
  assert.deepEqual(Array.from(spec.nodes, (n) => n.id), ['a', 'Acts', 'c'])
  assert.equal(spec.edges.length, 2)
  assert.equal(spec.nodes[2].kind, undefined)
  assert.equal(spec.shares.length, 0)
  assert.equal(d.planDiagram(spec).view, 'steps')
  // Dates Levy cannot read: the events keep their order and are drawn as steps.
  assert.equal(d.planDiagram(d.cleanDiagram({ type: 'timeline', events: [{ date: 'March 2025', label: 'Judgment' }, { date: '', label: 'Appeal' }] })).view, 'steps')
  // Nothing at all: nothing is drawn.
  assert.deepEqual(Array.from(d.planDiagram(d.cleanDiagram(null)).lines), [])
  assert.equal(d.plainGraphOf(d.cleanDiagram({})), null)
})

test("Levy's styled drawing is valid Graphviz in both themes and every shape tried", () => {
  const view = d.planDiagram(d.cleanDiagram(tree))
  for (const ink of [d.INK_LIGHT, d.INK_DARK]) for (const [sideways, chars] of d.GRAPH_TRIES) {
    const svg = svgOf(d.toDot(view, ink, sideways, chars))
    assert.match(wordsIn(svg), /Valid reason\?/)
    assert.match(wordsIn(svg), /COURT/)
    assert.match(svg, /stroke-dasharray/, 'an outsider has a dashed border')
  }
})

test('Graphviz is the fallback: every kind of diagram can be drawn as plain boxes and arrows', () => {
  for (const [input, words] of [[timeline, '2025-01-26: Last day to file'], [tree, 'Court: Fair'], [shares, 'Children: 50%']]) {
    const plain = d.plainGraphOf(d.cleanDiagram(input))
    assert.equal(plain.plain, true)
    const svg = svgOf(d.toDot(plain, d.INK_LIGHT, false, 22))
    assert.ok(wordsIn(svg).includes(words), words + ' in ' + wordsIn(svg))
    assert.doesNotMatch(svg, /fill="#(?!ffffff)[0-9a-f]{6}"[^>]*stroke="#2f6b4f"/, 'the fallback carries no Levy styling')
  }
  // A timeline falls back with its events chained in the order given, shares hang off the title.
  assert.equal(d.plainGraphOf(d.cleanDiagram(timeline)).edges.length, 2)
  assert.equal(d.plainGraphOf(d.cleanDiagram(shares)).edges.length, 4)
})

test('when no drawing is possible the content is still there in words', () => {
  assert.deepEqual(Array.from(d.outlineOf(d.cleanDiagram(tree))), ['Valid reason? → Unfair: no', 'Valid reason? → Fair & "lawful" <ok>: yes', 'Union → Valid reason?'])
  assert.deepEqual(Array.from(d.outlineOf(d.cleanDiagram(shares))).slice(0, 1), ['Children: 50%'])
})

test("a model's own Graphviz is made safe before it reaches the page", () => {
  const svg = svgOf('digraph { a [URL="javascript:alert(1)", tooltip="x", label="Bill"]; a -> b [href="https://example.com"]; b [image="x.png"] }')
  const safe = d.tidySvg(svg + '<script>alert(1)</script><image href="https://example.com/x.png"/>', 358)
  assert.ok(safe)
  assert.doesNotMatch(safe.svg, /<a\b|href=|<script|<image|javascript:|onclick/i)
  assert.match(safe.svg, /Bill/)
  assert.ok(safe.scale <= 1)
  assert.equal(d.tidySvg('not an svg', 358), null)
})

test('a wide diagram is scaled to the screen, but its text never below a readable size', () => {
  const view = d.planDiagram(d.cleanDiagram(tree))
  const dot = d.toDot(view, d.INK_LIGHT, true, 18)
  const fit = d.tidySvg(svgOf(dot), 330)
  assert.ok(Number(/<svg width="(\d+)"/.exec(fit.svg)[1]) <= 330)
  assert.equal(fit.scrolls, false)
  // Too wide to read at this width: it keeps a readable size and scrolls sideways inside its card.
  const narrow = d.tidySvg(svgOf(dot), 120)
  assert.equal(narrow.scale, d.SMALLEST)
  assert.equal(narrow.scrolls, true)
  // Hundreds of boxes: no picture at all, the content is listed in words instead.
  const huge = 'digraph {' + Array.from({ length: 300 }, (_, i) => `n${i} -> n${(i * 7 + 3) % 300};`).join('') + '}'
  assert.equal(d.tidySvg(svgOf(huge), 330), null)
  // A shape that needs sideways scrolling always loses to one that fits.
  assert.ok(d.shapeScore(0.62, 300, 600, false, true) < d.shapeScore(0.7, 2000, 600, true, false))
})

test('ids, repeats and tangles from a careless or hostile model do no harm', () => {
  const odd = d.cleanDiagram({ type: 'flow', nodes: [{ id: 'a"b', label: 'Quote' }, { id: 'ab', label: 'Plain' }, { id: 'x -> y; evil [label="pwn"]', label: 'Arrow' }, { id: 'node', label: 'Word' }],
    edges: [{ from: 'a"b', to: 'ab' }, { from: 'a"b', to: 'ab' }, { from: 'x -> y; evil [label="pwn"]', to: 'node' }, { from: 'a"b', to: 'node' }] })
  assert.equal(odd.edges.length, 3, 'the repeated arrow is dropped')
  const dot = d.toDot(d.planDiagram(odd), d.INK_LIGHT, false, 22)
  assert.doesNotMatch(dot, /evil|pwn|a"b/)
  const words = wordsIn(svgOf(dot))
  for (const label of ['Quote', 'Plain', 'Arrow', 'Word']) assert.ok(words.includes(label))
  assert.equal((svgOf(dot).match(/class="edge"/g) || []).length, 3)
  // Ninety arrows among ten boxes: listed, never drawn as a knot.
  const ten = Array.from({ length: 10 }, (_, i) => ({ id: 'n' + i, label: 'Party ' + i }))
  const all = ten.flatMap((a) => ten.map((b) => ({ from: a.id, to: b.id, label: 'owes' })))
  assert.equal(d.planDiagram(d.cleanDiagram({ type: 'flow', nodes: ten, edges: all })).view, 'ledger')
  assert.equal(d.planDiagram(d.cleanDiagram({ type: 'flow', nodes: ten, edges: all.map(({ from, to }) => ({ from, to })) })).view, 'outline')
  // More parties than colours: no colours, so no two parties ever share one.
  assert.equal(d.actorColours(Array.from({ length: 8 }, (_, i) => ({ id: 'n' + i, label: 'x', actor: 'Office ' + i }))), null)
})

test('a very long word is cut to fit its box', () => {
  const view = d.planDiagram(d.cleanDiagram({ type: 'flow', nodes: [{ id: 'a', label: 'X'.repeat(120), kind: 'decision' }, { id: 'b', label: 'B' }, { id: 'c', label: 'C' }], edges: [{ from: 'a', to: 'b' }, { from: 'a', to: 'c' }] }))
  const size = d.svgSize(svgOf(d.toDot(view, d.INK_LIGHT, false, 16)))
  assert.ok(size.w < 330, 'width ' + size.w)
})

test('a long note leaves its box for a numbered list, so the picture stays short', () => {
  const long = 'File within thirty days of the judgment, with the record of proceedings attached'
  const spec = d.cleanDiagram({ type: 'flow', nodes: [{ id: 'a', label: 'Judgment', note: 'Short note' }, { id: 'b', label: 'Notice of appeal', note: long }, { id: 'c', label: 'Leave?', kind: 'decision' }, { id: 'e', label: 'End' }],
    edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'e', label: 'yes' }, { from: 'c', to: 'a', label: 'no' }] })
  const view = d.planDiagram(spec)
  const below = d.notesBelow(view.nodes)
  assert.deepEqual(Array.from(below, (x) => [x.n, x.label, x.note]), [[1, 'Notice of appeal', long]])
  const svg = d.addNoteBadges(svgOf(d.toDot(view, d.INK_LIGHT, false, 22)), d.INK_LIGHT)
  assert.match(wordsIn(svg), /Short note/)
  assert.doesNotMatch(wordsIn(svg), /thirty days/)
  // The number is a disc on the box's top right corner, clear of the words, never a character inside the label.
  const box = /<g id="ldn1" class="node">[\s\S]*?<\/g>/.exec(svg)[0]
  const xs = [.../<path[^>]*d="([^"]+)"/.exec(box)[1].matchAll(/(-?[\d.]+),(-?[\d.]+)/g)]
  const right = Math.max(...xs.map((m) => Number(m[1]))), top = Math.min(...xs.map((m) => Number(m[2])))
  const disc = /<circle cx="([-\d.]+)" cy="([-\d.]+)" r="([\d.]+)"/.exec(box)
  assert.ok(Math.abs(Number(disc[1]) - right) <= 3 && Math.abs(Number(disc[2]) - top) <= 3)
  assert.match(box, />1<\/text><\/g>$/)
  const words = [...box.matchAll(/<text [^>]*y="([-\d.]+)"[^>]*>(?!1<)/g)].map((m) => Number(m[1]))
  assert.ok(Math.min(...words) - 11 > Number(disc[2]) + Number(disc[3]) - 9, 'the first line of words starts below the disc')
  assert.ok(d.tidySvg(svg, 358).svg.includes('<circle'), 'the disc survives the safety pass')
})

test('each party gets its own colour, and Both is not a party', () => {
  const steps = [['1', 'Buyer'], ['2', 'Both'], ['3', 'Seller'], ['4', 'Seller'], ['5', 'Buyer']].map(([id, actor]) => ({ id, label: 'Step ' + id, actor }))
  const who = d.actorColours(steps)
  assert.deepEqual(Array.from(who.legend, (a) => [a.name, a.n]), [['Buyer', 0], ['Seller', 1]])
  assert.deepEqual(Array.from(who.shared.get('Both')), [0, 1])
  // 'Seller and buyer' is the two parties together, not a third colour.
  const car = d.actorColours([{ id: '1', label: 'Agree', actor: 'Seller and buyer' }, { id: '2', label: 'Check', actor: 'Buyer' }, { id: '3', label: 'Issue', actor: 'RTSA' }])
  assert.deepEqual(Array.from(car.legend, (a) => a.name), ['Buyer', 'RTSA', 'Seller'])
  assert.deepEqual(Array.from(car.shared.get('Seller and buyer')), [2, 0])
  assert.equal(d.actorColours(steps.filter((s) => s.actor !== 'Seller')), null, 'one party alone needs no colour key')
  assert.equal(d.INK_LIGHT.actors.length, d.ACTOR_COLOURS)
  assert.equal(d.INK_DARK.actors.length, d.ACTOR_COLOURS)
  // In a branching picture the party's name above each step is in that party's colour.
  const view = d.planDiagram(d.cleanDiagram({ type: 'flow', nodes: [{ id: 'a', label: 'Ask', actor: 'Buyer', kind: 'decision' }, { id: 'b', label: 'Agree', actor: 'Seller' }, { id: 'c', label: 'Refuse', actor: 'Seller' }], edges: [{ from: 'a', to: 'b', label: 'yes' }, { from: 'a', to: 'c', label: 'no' }] }))
  const svg = svgOf(d.toDot(view, d.INK_LIGHT, false, 22))
  assert.match(svg, new RegExp(`fill="${d.INK_LIGHT.actors[0]}"[^>]*>BUYER`))
  assert.match(svg, new RegExp(`fill="${d.INK_LIGHT.actors[1]}"[^>]*>SELLER`))
})

test('a shape that fits the screen beats one with slightly larger text that needs scrolling', () => {
  assert.ok(d.shapeScore(0.9, 500, 600, false) > d.shapeScore(1, 900, 600, false))
  assert.ok(d.shapeScore(1, 500, 600, false) > d.shapeScore(1, 500, 600, true))
  assert.ok(d.shapeScore(0.85, 500, 600, false) > d.shapeScore(0.6, 300, 600, false), 'never at the cost of unreadable text')
})
