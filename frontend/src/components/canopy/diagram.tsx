'use client'

import { Component, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { actorColours, addNoteBadges, cleanDiagram, GRAPH_TRIES, INK_DARK, INK_LIGHT, monthName, notesBelow, outlineOf, shapeScore, plainGraphOf, planDiagram, tidySvg, toDot, type DiagramView } from '@/lib/diagram'

type Viz = { renderString: (dot: string, options: { format: string }) => string }
let vizLoading: Promise<Viz> | null = null
// Graphviz is over a megabyte, so it is fetched the first time a branching diagram appears.
const loadViz = () => (vizLoading ??= import('@viz-js/viz').then((m) => m.instance() as Promise<Viz>).catch((e) => { vizLoading = null; throw e }))

// Development only: set window.__ldFail to 'levy' or 'graphviz' to watch each fallback take over.
const devFail = (): string | undefined => (process.env.NODE_ENV !== 'production' && typeof window !== 'undefined' ? (window as unknown as { __ldFail?: string }).__ldFail : undefined)

/** If one of Levy's own drawings throws, its content is handed to Graphviz instead. */
class Fallback extends Component<{ to: ReactNode; children: ReactNode }, { broken: boolean }> {
  state = { broken: false }
  static getDerivedStateFromError() { return { broken: true } }
  render() { return this.state.broken ? this.props.to : this.props.children }
}

const SWATCH = ['#2f6b4f', '#b7791f', '#3b6ea5', '#8a5a9e', '#6b7a70', '#a24a3c']

function useDark() {
  const [dark, setDark] = useState(false)
  useEffect(() => {
    const root = document.documentElement
    const sync = () => setDark(root.classList.contains('dark'))
    sync()
    const watch = new MutationObserver(sync)
    watch.observe(root, { attributes: true, attributeFilter: ['class'] })
    return () => watch.disconnect()
  }, [])
  return dark
}

/** A branching diagram: laid out by Graphviz in Levy's colours, then plain Graphviz, then words. */
function Graph({ view, outline }: { view: Extract<DiagramView, { view: 'graph' | 'dot' }>; outline: string[] }) {
  const box = useRef<HTMLDivElement>(null)
  const dark = useDark()
  const [width, setWidth] = useState(0)
  const [drawn, setDrawn] = useState<{ svg: string; how: 'levy' | 'plain'; scrolls: boolean } | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setWidth((w) => (Math.abs(w - el.clientWidth) > 12 ? el.clientWidth : w))
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  useEffect(() => {
    if (!width) return
    let live = true
    const ink = dark ? INK_DARK : INK_LIGHT
    loadViz().then((viz) => {
      const best = (plain: boolean) => {
        if (view.view === 'dot') { const out = tidySvg(viz.renderString(view.dot, { format: 'svg' }), width - 24); return out ? { svg: out.svg, scrolls: out.scrolls } : null }
        let pick: { svg: string; score: number; small: boolean; scrolls: boolean } | null = null
        for (const [sideways, chars] of GRAPH_TRIES) {
          const out = tidySvg(addNoteBadges(viz.renderString(toDot({ ...view, plain }, ink, sideways, chars), { format: 'svg' }), ink), width)
          if (!out) continue
          // Room for the picture: the screen, less the bars above and the composer below.
          const score = shapeScore(out.scale, out.height, Math.max(320, window.innerHeight - 230), sideways, out.scrolls)
          // Text under 70% of its size is too small to read: such a shape is kept only if every shape is that small.
          const small = out.scale < 0.7
          if (!pick || (pick.small && !small) || (pick.small === small && score > pick.score + 0.001)) pick = { svg: out.svg, score, small, scrolls: out.scrolls }
        }
        return pick ? { svg: pick.svg, scrolls: pick.scrolls } : null
      }
      let svg: { svg: string; scrolls: boolean } | null = null
      let how: 'levy' | 'plain' = 'levy'
      if (devFail() === 'graphviz') throw new Error('Graphviz switched off for a test')
      if (view.view === 'dot' || (!view.plain && devFail() !== 'levy')) { try { svg = best(false) } catch { svg = null } }
      // Levy's styled drawing could not be made: the same boxes and arrows, drawn plain.
      if (!svg && view.view === 'graph') { how = 'plain'; try { svg = best(true) } catch { svg = null } }
      if (!live) return
      if (svg) setDrawn({ ...svg, how }); else setFailed(true)
    }).catch(() => { if (live) setFailed(true) })
    return () => { live = false }
  }, [view, width, dark])
  if (failed) return <Outline lines={outline} />
  return (
    <>
      <div ref={box} className={'ld-graph' + (drawn ? '' : ' is-loading') + (view.view === 'dot' ? ' is-paper' : '') + (drawn?.scrolls ? ' is-wide' : '')} data-drawn={drawn?.how} tabIndex={drawn?.scrolls ? 0 : undefined}>
        {drawn ? <div role="img" aria-label={outline.slice(0, 40).join('. ')} dangerouslySetInnerHTML={{ __html: drawn.svg }} /> : <span className="ld-wait" aria-label="Drawing the diagram" />}
      </div>
      {drawn?.scrolls && <p className="ld-note">Swipe sideways to see the rest.</p>}
    </>
  )
}

/** The long notes, numbered as in the picture. Open on a wide screen; one tap away on a phone, where they would double the length. */
function Notes({ notes }: { notes: ReturnType<typeof notesBelow> }) {
  const box = useRef<HTMLDetailsElement>(null)
  useEffect(() => { if (box.current && window.matchMedia('(min-width: 701px) and (min-height: 820px)').matches) box.current.open = true }, [])
  return (
    <details ref={box} className="ld-foot">
      <summary>Notes on {notes.length === 1 ? 'one step' : `${notes.length} steps`}</summary>
      <ol>{notes.map((x) => <li key={x.id}><b>{x.n}</b><span><strong>{x.label}.</strong> {x.note}</span></li>)}</ol>
    </details>
  )
}

/** Which colour is which party. Shown only when a diagram has two or more. */
function Legend({ who }: { who: NonNullable<ReturnType<typeof actorColours>> }) {
  return <ul className="ld-legend" aria-label="Who does each step">{who.legend.map((a) => <li key={a.name} style={{ ['--ld-a' as string]: `var(--ld-c${a.n})` }}><i aria-hidden="true" />{a.name}</li>)}</ul>
}

function Outline({ lines }: { lines: string[] }) {
  const [all, setAll] = useState(false)
  if (!lines.length) return <p className="ld-note">This diagram could not be drawn. The answer above has the same information.</p>
  const shown = all ? lines : lines.slice(0, 24)
  return (
    <>
      <ul className="ld-outline">{shown.map((l, i) => <li key={i}>{l}</li>)}</ul>
      {lines.length > shown.length && <button type="button" className="ld-more" onClick={() => setAll(true)}>Show all {lines.length} lines</button>}
    </>
  )
}

/** A diagram several screens long is cut to about one, with a button for the rest, so the answer under it is not lost. */
function Clip({ children }: { children: ReactNode }) {
  const body = useRef<HTMLDivElement>(null)
  const [long, setLong] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const el = body.current
    if (!el) return
    const measure = () => setLong(el.scrollHeight > Math.max(1100, window.innerHeight * 1.6))
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el.firstElementChild || el)
    return () => watch.disconnect()
  }, [])
  const cut = long && !open
  return (
    <>
      <div ref={body} className={'ld-body' + (cut ? ' is-cut' : '')}><div>{children}</div></div>
      {long && <button type="button" className="ld-more" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? 'Show less' : 'Show the whole diagram'}</button>}
    </>
  )
}

export function DiagramCard({ input }: { input: unknown }) {
  const spec = useMemo(() => cleanDiagram(input), [input])
  const view = useMemo(() => planDiagram(spec), [spec])
  const outline = useMemo(() => outlineOf(spec), [spec])
  const plain = useMemo(() => plainGraphOf(spec), [spec])
  if (view.view === 'outline' && !view.lines.length) return null
  return (
    <figure className="cp-diagram ld" data-view={view.view}>
      {spec.title && <figcaption>{spec.title}</figcaption>}
      <Clip>
        <Fallback to={plain ? <Graph view={plain} outline={outline} /> : <Outline lines={outline} />}>
          <Drawing view={view} outline={outline} />
        </Fallback>
      </Clip>
    </figure>
  )
}

function Drawing({ view, outline }: { view: DiagramView; outline: string[] }) {
  if (devFail() && view.view !== 'graph' && view.view !== 'dot') throw new Error("Levy's own drawing switched off for a test")
  return (
    <>
      {view.view === 'timeline' && (
        <ol className="ld-timeline">
          {view.events.map((e, i) => (
            <li key={i} className={'ld-ev' + (e.kind === 'deadline' ? ' is-deadline' : '')}>
              <time dateTime={e.date}>{e.day} {monthName(e.month)}<b>{e.year}</b></time>
              <i aria-hidden="true" />
              <div>
                <strong>{e.label}</strong>
                {e.note && <p>{e.note}</p>}
                {view.gaps[i] && <em>{view.gaps[i].replace(' later', '')} to the next</em>}
              </div>
            </li>
          ))}
        </ol>
      )}
      {view.view === 'shares' && (
        <>
          <div className="ld-bar" aria-hidden="true">{view.shares.map((s, i) => <span key={i} style={{ flex: `${s.percent} 0 0`, background: SWATCH[i % SWATCH.length] }} />)}</div>
          <ul className="ld-shares">
            {view.shares.map((s, i) => (
              <li key={i}><i style={{ background: SWATCH[i % SWATCH.length] }} aria-hidden="true" /><div><strong>{s.label}</strong>{s.note && <p>{s.note}</p>}</div><b>{s.percent}%</b></li>
            ))}
          </ul>
          {Math.abs(view.total - 100) > 0.01 && <p className="ld-note">These shares add up to {view.total}%.</p>}
        </>
      )}
      {view.view === 'steps' && (() => {
        const who = actorColours(view.steps.map((s) => s.node))
        // A party's steps carry its colour; a step for 'Both' carries the two colours side by side.
        const paint = (actor?: string): React.CSSProperties | undefined => {
          if (!who || !actor) return undefined
          if (who.of.has(actor)) return { ['--ld-a' as string]: `var(--ld-c${who.of.get(actor)})` }
          const both = who.shared.get(actor)
          if (both) return { ['--ld-a' as string]: 'var(--cp-text)', ['--ld-disc' as string]: both.length === 2 ? `linear-gradient(90deg, var(--ld-c${both[0]}) 50%, var(--ld-c${both[1]}) 50%)` : 'var(--cp-muted)' }
          return undefined
        }
        return (<>
        {who && <Legend who={who} />}
        <ol className={'ld-steps' + (who ? ' has-parties' : '')}>
          {view.steps.map(({ node, via }, i) => (
            <li key={node.id} style={paint(node.actor)} className={`is-${node.kind || 'step'}` + (node.highlight ? ' is-highlight' : '')}>
              <b aria-hidden="true">{i + 1}</b>
              <div>
                {node.actor && <small>{node.actor}</small>}
                <strong>{node.label}</strong>
                {node.note && <p>{node.note}</p>}
                {via && <em>{via}</em>}
              </div>
            </li>
          ))}
        </ol>
        </>)
      })()}
      {view.view === 'ledger' && (
        <ul className="ld-ledger">
          {view.parties.map(({ node, owes }) => (
            <li key={node.id} className={(node.kind === 'thing' ? 'is-thing' : '') + (node.highlight ? ' is-highlight' : '')}>
              <strong>{node.label}</strong>
              {node.note && <p>{node.note}</p>}
              {owes.length > 0 && <ul>{owes.map((o, i) => <li key={i}><span>{o.what}</span><b><i aria-hidden="true">→ </i>{o.to}</b></li>)}</ul>}
            </li>
          ))}
        </ul>
      )}
      {view.view === 'graph' && actorColours(view.nodes) && <Legend who={actorColours(view.nodes)!} />}
      {(view.view === 'graph' || view.view === 'dot') && <Graph view={view} outline={outline} />}
      {view.view === 'graph' && notesBelow(view.nodes).length > 0 && (
        <Notes notes={notesBelow(view.nodes)} />
      )}
      {view.view === 'outline' && <Outline lines={view.lines} />}
    </>
  )
}
