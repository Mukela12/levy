// The draw_diagram tool: what a model sends, and the decisions about how to draw it.
// Levy draws timelines, shares, straight steps and party ledgers itself; branching
// diagrams are laid out by Graphviz in Levy's style. If the input cannot be drawn
// Levy's way, the same content is handed to Graphviz plain, and if Graphviz cannot
// run either, it is shown as an outline in words. Nothing a model sends is dropped.

export type DiagramKind = 'step' | 'decision' | 'outcome_good' | 'outcome_bad' | 'party' | 'court' | 'deadline' | 'thing' | 'outsider'
export interface DiagramNode { id: string; label: string; note?: string; kind?: DiagramKind; actor?: string; highlight?: boolean }
export interface DiagramEdge { from: string; to: string; label?: string }
export interface DiagramEvent { date: string; label: string; note?: string; kind?: 'deadline' }
export interface DiagramShare { label: string; percent: number; note?: string }
export interface DiagramSpec {
  type: 'flow' | 'timeline' | 'hierarchy' | 'relationship' | 'shares' | 'custom'
  title?: string
  /** 'up' when the arrows point from the lower rank to the higher, as appeals do. */
  direction?: 'down' | 'up'
  nodes?: DiagramNode[]
  edges?: DiagramEdge[]
  events?: DiagramEvent[]
  shares?: DiagramShare[]
  /** type 'custom' only: Graphviz DOT, for a diagram none of the other types can say. */
  dot?: string
}

export type DiagramView =
  | { view: 'timeline'; events: Array<DiagramEvent & { day: number; month: number; year: number }>; gaps: string[] }
  | { view: 'shares'; shares: DiagramShare[]; total: number }
  | { view: 'steps'; steps: Array<{ node: DiagramNode; via?: string }> }
  | { view: 'ledger'; parties: Array<{ node: DiagramNode; owes: Array<{ to: string; what: string }> }> }
  | { view: 'graph'; nodes: DiagramNode[]; edges: DiagramEdge[]; direction: 'down' | 'up'; plain: boolean }
  | { view: 'dot'; dot: string }
  | { view: 'outline'; lines: string[] }

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')
const KINDS = new Set(['step', 'decision', 'outcome_good', 'outcome_bad', 'party', 'court', 'deadline', 'thing', 'outsider'])

/** Keeps what can be used and drops what cannot, so one bad field never costs the whole diagram. */
export function cleanDiagram(input: unknown): DiagramSpec {
  const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const list = (v: unknown) => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Record<string, unknown>[]) : [])
  const nodes: DiagramNode[] = []
  const seen = new Set<string>()
  for (const n of list(raw.nodes)) {
    const id = str(n.id) || str(n.label)
    if (!id || seen.has(id)) continue
    seen.add(id)
    nodes.push({ id, label: str(n.label) || id, note: str(n.note) || undefined, kind: KINDS.has(str(n.kind)) ? (str(n.kind) as DiagramKind) : undefined, actor: str(n.actor) || undefined, highlight: n.highlight === true })
  }
  const once = new Set<string>()
  const edges = list(raw.edges).map((e) => ({ from: str(e.from), to: str(e.to), label: str(e.label) || undefined })).filter((e) => seen.has(e.from) && seen.has(e.to) && e.from !== e.to)
    // The same arrow sent twice is one arrow.
    .filter((e) => { const k = `${e.from}\u0000${e.to}\u0000${e.label || ''}`; if (once.has(k)) return false; once.add(k); return true })
  const events = list(raw.events).map((e) => ({ date: str(e.date), label: str(e.label), note: str(e.note) || undefined, kind: e.kind === 'deadline' ? ('deadline' as const) : undefined })).filter((e) => e.label)
  const shares = list(raw.shares).map((s) => ({ label: str(s.label), percent: Number(s.percent), note: str(s.note) || undefined })).filter((s) => s.label && Number.isFinite(s.percent) && s.percent >= 0)
  const type = ['flow', 'timeline', 'hierarchy', 'relationship', 'shares', 'custom'].includes(str(raw.type)) ? (str(raw.type) as DiagramSpec['type']) : 'flow'
  return { type, title: str(raw.title) || undefined, direction: raw.direction === 'up' ? 'up' : raw.direction === 'down' ? 'down' : undefined, nodes, edges, events, shares, dot: str(raw.dot) || undefined }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const monthName = (m: number) => MONTHS[m - 1] ?? ''

function parseDay(iso: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m) return null
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const at = new Date(Date.UTC(year, month - 1, day))
  if (at.getUTCMonth() !== month - 1 || at.getUTCDate() !== day) return null
  return { year, month, day, t: at.getTime() }
}

/** "3 years 1 month later": the wait between two dates, in the unit a person would use. */
export function gapBetween(a: string, b: string): string {
  const x = parseDay(a), y = parseDay(b)
  if (!x || !y) return ''
  const days = Math.round((y.t - x.t) / 86400000)
  if (days <= 0) return ''
  if (days < 14) return `${days} day${days === 1 ? '' : 's'} later`
  if (days < 75) return `${Math.round(days / 7)} weeks later`
  const months = (y.year - x.year) * 12 + (y.month - x.month) - (y.day < x.day ? 1 : 0)
  // Under a year, count from the days so that ninety days reads as 3 months, not 2.
  if (months < 12 && Math.round(days / 30.44) < 12) return `${Math.round(days / 30.44)} months later`
  if (months < 12) return '1 year later'
  const years = Math.floor(months / 12), rest = months % 12
  return `${years} year${years === 1 ? '' : 's'}${rest ? ` ${rest} month${rest === 1 ? '' : 's'}` : ''} later`
}

/**
 * A colour for each party, so that who does what can be seen at a glance. Parties are numbered in the order they
 * first appear; 'Both' or 'All parties' is not a party of its own and is drawn in the colours of the parties it means.
 * Returns nothing when there are fewer than two parties: one colour would say nothing.
 */
export const ACTOR_COLOURS = 6
const SHARED = /^(both|both parties|all|all parties|the parties|parties|everyone|each party)$/i
export function actorColours(nodes: DiagramNode[]): { of: Map<string, number>; shared: Map<string, number[]>; legend: Array<{ name: string; n: number }> } | null {
  const of = new Map<string, number>(), joint = new Map<string, string[]>()
  const key = (name: string) => name.trim().toLowerCase()
  const shown = new Map<string, string>()
  const add = (name: string) => { if (!of.has(key(name))) { of.set(key(name), of.size % ACTOR_COLOURS); shown.set(key(name), name.trim().replace(/^./, (c) => c.toUpperCase())) } }
  for (const n of nodes) {
    const a = n.actor
    if (!a) continue
    // 'Seller and buyer' is two parties acting together, not a third party.
    const parts = a.split(/\s+(?:and|&)\s+|\s*\/\s*/i).filter(Boolean)
    if (SHARED.test(a)) joint.set(a, [])
    else if (parts.length > 1) joint.set(a, parts)
    else add(a)
  }
  // The parties inside 'Seller and buyer' count, but after those named on their own, so a solo party keeps the first colours.
  for (const parts of joint.values()) parts.forEach(add)
  // More parties than colours would repeat a colour for two different parties, which is worse than none.
  if (of.size < 2 || of.size > ACTOR_COLOURS) return null
  const shared = new Map<string, number[]>()
  for (const [name, parts] of joint) shared.set(name, parts.length ? parts.map((p) => of.get(key(p)) as number) : of.size === 2 ? [0, 1] : [])
  const byName = new Map<string, number>()
  for (const n of nodes) if (n.actor && of.has(key(n.actor))) byName.set(n.actor, of.get(key(n.actor)) as number)
  return { of: byName, shared, legend: [...of].map(([k, n]) => ({ name: shown.get(k) as string, n })) }
}

/** A flow with no branches, in order, or null when it branches or loops. */
export function straightLine(nodes: DiagramNode[], edges: DiagramEdge[]): Array<{ node: DiagramNode; via?: string }> | null {
  if (nodes.length < 3 || edges.length !== nodes.length - 1) return null
  const out = new Map<string, DiagramEdge[]>(), into = new Map<string, number>()
  for (const e of edges) { out.set(e.from, [...(out.get(e.from) || []), e]); into.set(e.to, (into.get(e.to) || 0) + 1) }
  const starts = nodes.filter((n) => !into.get(n.id))
  if (starts.length !== 1) return null
  const order: Array<{ node: DiagramNode; via?: string }> = []
  const seen = new Set<string>()
  let at: DiagramNode | undefined = starts[0]
  while (at && !seen.has(at.id)) {
    seen.add(at.id)
    const next: DiagramEdge[] = out.get(at.id) || []
    if (next.length > 1) return null
    order.push({ node: at, via: next[0]?.label })
    at = next[0] ? nodes.find((n) => n.id === next[0].to) : undefined
  }
  return order.length === nodes.length ? order : null
}

/** Decides how a diagram is drawn. Each branch that cannot hold falls to the next, more general one. */
export function planDiagram(spec: DiagramSpec): DiagramView {
  const nodes = spec.nodes || [], edges = spec.edges || []
  if (spec.type === 'custom' && spec.dot) return { view: 'dot', dot: spec.dot }
  if (spec.type === 'timeline' && spec.events?.length) {
    const dated = spec.events.map((e) => ({ e, at: parseDay(e.date) }))
    if (dated.every((d) => d.at)) {
      const events = dated.sort((a, b) => a.at!.t - b.at!.t).map(({ e, at }) => ({ ...e, day: at!.day, month: at!.month, year: at!.year }))
      return { view: 'timeline', events, gaps: events.slice(1).map((e, i) => gapBetween(events[i].date, e.date)) }
    }
    // A date Levy cannot read: keep the order given and draw the events as plain steps.
    return { view: 'steps', steps: spec.events.map((e) => ({ node: { id: e.date + e.label, label: e.label, note: [e.date, e.note].filter(Boolean).join(' · ') || undefined, kind: e.kind } })) }
  }
  if (spec.type === 'shares' && spec.shares?.length) {
    const total = spec.shares.reduce((n, s) => n + s.percent, 0)
    if (total > 0) return { view: 'shares', shares: spec.shares, total }
  }
  if (nodes.length) {
    const line = straightLine(nodes, edges)
    if (line) return { view: 'steps', steps: line }
    const labelled = edges.filter((e) => e.label)
    // Many labelled arrows between parties crowd a phone screen: list what each one owes instead.
    // A few long labels crowd it just as much (they collide with the arrows), so those are listed too.
    const wordy = labelled.length >= 3 && labelled.some((e) => (e.label || '').length > 18)
    // So many arrows that no layout can untangle them: a list is the only readable form, whatever type was asked for.
    const tangled = edges.length > Math.max(24, nodes.length * 2.5)
    if (tangled && labelled.length !== edges.length) return { view: 'outline', lines: outlineOf(spec) }
    if ((tangled || (spec.type === 'relationship' && (labelled.length >= 5 || wordy))) && labelled.length === edges.length) {
      const name = new Map(nodes.map((n) => [n.id, n.label]))
      const parties = nodes.map((node) => ({ node, owes: edges.filter((e) => e.from === node.id).map((e) => ({ to: name.get(e.to) || e.to, what: e.label || '' })) }))
      // Something that only receives (the farm under a mortgage) is already named beside each arrow; a row of its own says nothing.
      return { view: 'ledger', parties: parties.filter((p) => p.owes.length || p.node.note) }
    }
    // Appeals are written from the lower court to the higher, so they are drawn climbing; 'binds' is written downwards and stays as it is.
    const appeals = edges.filter((e) => /appeal/i.test(e.label || '')).length * 2 > edges.length
    return { view: 'graph', nodes, edges, direction: spec.direction ?? (spec.type === 'hierarchy' && appeals ? 'up' : 'down'), plain: false }
  }
  // Nothing to place on a canvas: say it in words, losing nothing.
  const lines = [...(spec.events || []).map((e) => `${e.date}: ${e.label}`), ...(spec.shares || []).map((s) => `${s.label}: ${s.percent}%`)]
  return { view: 'outline', lines }
}

/**
 * The fallback drawing: whatever the diagram holds, as plain boxes and arrows for Graphviz.
 * Used when one of Levy's own drawings cannot be made. Null when there is nothing to draw.
 */
export function plainGraphOf(spec: DiagramSpec): Extract<DiagramView, { view: 'graph' }> | null {
  const direction = spec.direction ?? 'down'
  if (spec.nodes?.length) {
    const nodes = spec.nodes.map((n) => ({ id: n.id, label: [n.actor ? n.actor + ':' : '', n.label, n.note ? `(${n.note})` : ''].filter(Boolean).join(' ') }))
    return { view: 'graph', nodes, edges: spec.edges || [], direction, plain: true }
  }
  if (spec.events?.length) {
    const nodes = spec.events.map((e, i) => ({ id: `e${i}`, label: [e.date ? e.date + ':' : '', e.label, e.note ? `(${e.note})` : ''].filter(Boolean).join(' ') }))
    return { view: 'graph', nodes, edges: nodes.slice(1).map((n, i) => ({ from: nodes[i].id, to: n.id })), direction, plain: true }
  }
  if (spec.shares?.length) {
    const nodes = [{ id: 'all', label: spec.title || 'The whole' }, ...spec.shares.map((s, i) => ({ id: `s${i}`, label: `${s.label}: ${s.percent}%${s.note ? ` (${s.note})` : ''}` }))]
    return { view: 'graph', nodes, edges: nodes.slice(1).map((n) => ({ from: 'all', to: n.id })), direction, plain: true }
  }
  return null
}

/** The same content as an outline in words, for screen readers and for when no drawing is possible. */
export function outlineOf(spec: DiagramSpec): string[] {
  const name = new Map((spec.nodes || []).map((n) => [n.id, n.label]))
  return [
    ...(spec.events || []).map((e) => `${e.date}: ${e.label}${e.note ? ` (${e.note})` : ''}`),
    ...(spec.shares || []).map((s) => `${s.label}: ${s.percent}%${s.note ? ` (${s.note})` : ''}`),
    ...((spec.edges || []).length
      ? (spec.edges || []).map((e) => `${name.get(e.from)} → ${name.get(e.to)}${e.label ? `: ${e.label}` : ''}`)
      : (spec.nodes || []).map((n) => `${n.actor ? n.actor + ': ' : ''}${n.label}${n.note ? ` (${n.note})` : ''}`)),
  ]
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
function wrapWords(text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  // A word longer than a line (a reference number, a pasted URL) is cut into pieces, or its box would be as wide as the word.
  const words = text.split(/\s+/).filter(Boolean).flatMap((w) => (w.length > width ? (w.match(new RegExp(`.{1,${width}}`, 'gu')) as string[]) : [w]))
  for (const word of words) {
    if (line && (line + ' ' + word).length > width) { lines.push(line); line = word } else line = line ? line + ' ' + word : word
  }
  if (line) lines.push(line)
  return lines
}

export interface DiagramInk { text: string; muted: string; line: string; actors: string[]; fills: Record<string, [fill: string, edge: string]> }
export const INK_LIGHT: DiagramInk = {
  text: '#1d2a22', muted: '#55615a', line: '#7d8a82',
  actors: ['#2f6b4f', '#2c5f9e', '#a05a14', '#7a4a96', '#1f7a7a', '#a24a3c'],
  fills: { step: ['#ffffff', '#b9c7bd'], decision: ['#fbf3df', '#c9962f'], outcome_good: ['#e2f1e6', '#2f6b4f'], outcome_bad: ['#f8e4e1', '#a24a3c'], party: ['#eaf1ec', '#2f6b4f'], court: ['#ffffff', '#2f6b4f'], deadline: ['#fbf3df', '#c9962f'], thing: ['#eef0ee', '#8b958e'], outsider: ['#f6f7f6', '#8b958e'], highlight: ['#dcefe2', '#2f6b4f'] },
}
export const INK_DARK: DiagramInk = {
  text: '#e9efe9', muted: '#a9b4ac', line: '#8d9a91',
  actors: ['#8fd6aa', '#8fb8f0', '#e6b06a', '#c9a3e0', '#7fd0cf', '#e89c8f'],
  fills: { step: ['#252d28', '#56645b'], decision: ['#3a3220', '#c9a04a'], outcome_good: ['#1f3a2a', '#6fbf8f'], outcome_bad: ['#40231f', '#e08f82'], party: ['#22302a', '#6fbf8f'], court: ['#252d28', '#6fbf8f'], deadline: ['#3a3220', '#c9a04a'], thing: ['#2a2f2c', '#7c877f'], outsider: ['#232826', '#7c877f'], highlight: ['#254a35', '#8fd6aa'] },
}

/** Graphviz source for a branching diagram. `plain` is the fallback drawing: default boxes, nothing styled. */
/** A note longer than this would make its box tall and narrow, so it is numbered and set out under the picture instead. */
export const NOTE_IN_BOX = 34

/** The notes that are set out under the picture, numbered in the order the boxes were given. */
export function notesBelow(nodes: DiagramNode[]): Array<{ id: string; n: number; label: string; note: string }> {
  return nodes.filter((n) => (n.note || '').length > NOTE_IN_BOX).map((n, i) => ({ id: n.id, n: i + 1, label: n.label, note: n.note as string }))
}

export function toDot(view: Extract<DiagramView, { view: 'graph' }>, ink: DiagramInk, sideways: boolean, chars: number): string {
  const below = new Map(notesBelow(view.nodes).map((x) => [x.id, x.n]))
  const who = actorColours(view.nodes)
  // Graphviz never sees the model's ids, only n0, n1 and so on: an id with a quote or an arrow in it cannot change the drawing.
  const index = new Map(view.nodes.map((n, i) => [n.id, i]))
  const q = (id: string) => `n${index.get(id)}`
  const rank = sideways ? 'LR' : view.direction === 'up' ? 'BT' : 'TB'
  if (view.plain) {
    return `digraph G { rankdir=${rank}; bgcolor="transparent"; node [shape=box, style=rounded, fontname="Helvetica", fontsize=14, fontcolor="${ink.text}", color="${ink.line}"]; edge [fontname="Helvetica", fontsize=11.5, fontcolor="${ink.muted}", color="${ink.line}"];\n`
      + view.nodes.map((n) => `${q(n.id)} [label="${wrapWords(n.label, chars).join('\\n').replace(/"/g, '\\"')}"];`).join('\n')
      + view.edges.map((e) => `${q(e.from)} -> ${q(e.to)}${e.label ? ` [label="${e.label.replace(/"/g, '\\"')}"]` : ''};`).join('\n') + '}'
  }
  let dot = `digraph G { rankdir=${rank}; bgcolor="transparent"; nodesep=0.2; ranksep=0.3; pad=0.14;
node [shape=box, style="rounded,filled", fontname="Helvetica", fontsize=14, margin="0.16,0.09", penwidth=1.1, fontcolor="${ink.text}"];
edge [fontname="Helvetica", fontsize=11.5, fontcolor="${ink.muted}", color="${ink.line}", arrowsize=0.7, penwidth=1];\n`
  for (const n of view.nodes) {
    // A highlighted step keeps the colour of its kind and gains a heavy border: colour alone already means good or bad.
    const [fill, edge] = ink.fills[n.kind || 'step'] || ink.fills.step
    const label = [
      ...(n.actor ? [`<FONT POINT-SIZE="10.5" COLOR="${who?.of.has(n.actor) ? ink.actors[who.of.get(n.actor) as number] : ink.muted}"><B>${xml(n.actor.toUpperCase())}</B></FONT>`] : []),
      ...wrapWords(n.label, chars).map(xml),
      ...(n.note && !below.has(n.id) ? wrapWords(n.note, chars + 5).map((l) => `<FONT POINT-SIZE="11.5" COLOR="${ink.muted}">${xml(l)}</FONT>`) : []),
    ].join('<BR/>')
    const style = n.kind === 'outsider' ? ', style="rounded,filled,dashed"' : ''
    dot += `${q(n.id)} [label=<${label}>, fillcolor="${fill}", color="${edge}"${n.highlight ? `, penwidth=2.6, color="${ink.fills.highlight[1]}"` : n.kind === 'decision' ? ', penwidth=1.7' : ''}${style}${below.has(n.id) ? `, id="ldn${below.get(n.id)}"` : ''}];\n`
  }
  for (const e of view.edges) dot += `${q(e.from)} -> ${q(e.to)}${e.label ? ` [label=<${wrapWords(e.label, 16).map(xml).join('<BR/>')}>]` : ''};\n`
  return dot + '}'
}

/**
 * The number of a note, as a small disc on the corner of its box. It is placed from the box's own outline after
 * Graphviz has drawn it, so it can never run into the words (set inside the label, it did, because the page's
 * font is wider than the one Graphviz measures with).
 */
export function addNoteBadges(svg: string, ink: DiagramInk): string {
  return svg.replace(/<g id="ldn(\d+)" class="node">([\s\S]*?)<\/g>/g, (whole, n: string, inner: string) => {
    const outline = /<(?:path|polygon)[^>]*\s(?:d|points)="([^"]+)"/.exec(inner)
    if (!outline) return whole
    const pairs = [...outline[1].matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])])
    if (!pairs.length) return whole
    const cx = Math.max(...pairs.map((p) => p[0])) - 2, cy = Math.min(...pairs.map((p) => p[1])) + 2
    const r = n.length > 1 ? 9.5 : 8.5
    return `<g id="ldn${n}" class="node">${inner}<circle cx="${cx}" cy="${cy}" r="${r}" fill="${ink.text}"/><text x="${cx}" y="${cy + 3.7}" text-anchor="middle" font-family="Helvetica,sans-serif" font-size="10.5" font-weight="bold" fill="${ink.fills.step[0]}">${n}</text></g>`
  })
}

/** The shapes of one diagram that are tried; the one whose text stays largest on the screen is kept. */
export const GRAPH_TRIES: Array<[sideways: boolean, chars: number]> = [[false, 22], [false, 16], [false, 12], [false, 32], [true, 18], [true, 13], [true, 26]]

/**
 * How good one shape is on this screen: text as large as possible, and the whole picture in view.
 * `room` is the height available for the picture. A picture that needs scrolling loses more than one with slightly smaller text.
 */
export function shapeScore(scale: number, height: number, room: number, sideways: boolean, scrolls = false): number {
  if (scrolls) return -1 + scale - height / 100000
  const readable = scale >= 0.78 ? scale : scale - (0.78 - scale) * 2
  const spill = height > room ? Math.min(0.6, (height / room - 1) * 0.55) : 0
  return readable - spill - (sideways ? 0.03 : 0)
}

export function svgSize(svg: string): { w: number; h: number } | null {
  const m = /viewBox="[\d.\-]+ [\d.\-]+ ([\d.]+) ([\d.]+)"/.exec(svg)
  return m ? { w: Number(m[1]), h: Number(m[2]) } : null
}

/** Graphviz output made safe to place in the page: no links, scripts, images or handlers, and sized to fit. */
/** Text is never drawn smaller than this share of its size; a picture too wide for that scrolls sideways instead. */
export const SMALLEST = 0.62
/** Beyond this many screens of sideways scrolling, or this height, a picture helps nobody and the content is listed in words. */
const TOO_WIDE = 4, TOO_TALL = 3200

export function tidySvg(svg: string, width: number): { svg: string; scale: number; height: number; scrolls: boolean } | null {
  const size = svgSize(svg)
  if (!size) return null
  const scale = Math.max(SMALLEST, Math.min(1, width / size.w))
  if (size.w * scale > width * TOO_WIDE || size.h * scale > TOO_TALL) return null
  const safe = svg
    .replace(/<\?xml[^>]*>|<!DOCTYPE[^>]*>|<!--[\s\S]*?-->/g, '')
    .replace(/<title>[\s\S]*?<\/title>/g, '')
    .replace(/<(script|image|foreignObject|style)[\s\S]*?<\/\1>|<(script|image|foreignObject)[^>]*\/>/gi, '')
    .replace(/<a\b[^>]*>|<\/a>/gi, '')
    .replace(/\s(on\w+|xlink:href|href)="[^"]*"/gi, '')
    .replace(/<svg width="[^"]*" height="[^"]*"/, `<svg width="${Math.round(size.w * scale)}" height="${Math.round(size.h * scale)}"`)
  return { svg: safe, scale, height: Math.round(size.h * scale), scrolls: size.w * scale > width + 1 }
}
