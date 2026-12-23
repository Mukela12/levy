'use client'

/**
 * The composer swallows a dropped document.
 *
 * Drag a file anywhere over the window and the composer turns from glass to
 * liquid: its rim lights, and when the file comes close it reaches out with a
 * neck. Let go and the file is pulled in, carried along the composer while it
 * uploads, then the composer settles and the attachment chip takes over.
 *
 * The liquid is the composer's outline and a blob drawn in one SVG group
 * under a "goo" filter (blur, then a hard alpha threshold), which fuses
 * nearby shapes into one outline. Two copies, one a rim's width larger, give
 * the border. A fixed-step spring moves the blob so it lags and stretches.
 * Only SVG attributes and transforms change; nothing animates layout.
 *
 * It sits inside the composer's form, covers it only while something is
 * being dragged or attached, and never takes pointer events.
 */

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Check, FileText } from 'lucide-react'
import { useReducedMotion } from 'framer-motion'

export type EngulfStatus = 'idle' | 'uploading' | 'done'
type Drag = 'none' | 'window' | 'near' | 'over'

const REACH = 150
const RIM = 1.5
const TICK = 1 / 240
const NECK = [[0.28, 0.95], [0.52, 0.72], [0.78, 0.8]] as const

/** The label keeps the left of a wide composer; the file travels the rest. A narrow one carries the file on the left and moves the label over. */
const WIDE = 520
const laneStart = (w: number) => (w >= WIDE ? 300 : 44)

const hasFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes('Files')

export function ComposerEngulf({ status, fileName, enabled, needsAccount, onFiles }: {
  status: EngulfStatus
  fileName?: string
  /** Files can be attached here. */
  enabled: boolean
  /** A guest: show that documents need an account instead of taking the file. */
  needsAccount: boolean
  onFiles: (files: File[]) => void
}) {
  const reduce = useReducedMotion() ?? false
  const [drag, setDrag] = useState<Drag>('none')
  const [box, setBox] = useState({ w: 0, h: 0, r: 24 })
  const rootRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<Drag>('none')
  const depth = useRef(0)
  const pointer = useRef({ x: 0, y: 0 })
  const filterId = useId().replace(/:/g, '')
  const parts = useRef<{ blob: (SVGEllipseElement | null)[]; neck: (SVGCircleElement | null)[][]; thumb: HTMLDivElement | null }>({ blob: [null, null], neck: [[], []], thumb: null })
  const sim = useRef({ bx: 0, by: 0, br: 0, vx: 0, vy: 0, vr: 0, tx: 0, ty: 0, tr: 0, frame: 0, carry: 0 })
  const live = useRef({ status, w: 0, h: 0, r: 24, reduce })

  const active = drag !== 'none' || status !== 'idle'

  const paint = useCallback(() => {
    const s = sim.current
    const { w, h, r } = live.current
    const stretchX = Math.min(9, Math.abs(s.vx) * 0.014)
    const stretchY = Math.min(9, Math.abs(s.vy) * 0.014)
    const rx = Math.max(0, s.br + stretchX - stretchY * 0.4)
    const ry = Math.max(0, s.br + stretchY - stretchX * 0.4)
    const ax = Math.min(Math.max(s.bx, r), Math.max(r, w - r))
    const ay = Math.min(Math.max(s.by, Math.min(r, h / 2)), Math.max(h / 2, h - r))
    ;[RIM, 0].forEach((pad, layer) => {
      const el = parts.current.blob[layer]
      if (el) {
        el.setAttribute('cx', s.bx.toFixed(2)); el.setAttribute('cy', s.by.toFixed(2))
        el.setAttribute('rx', (s.br < 0.5 ? 0 : rx + pad).toFixed(2)); el.setAttribute('ry', (s.br < 0.5 ? 0 : ry + pad).toFixed(2))
      }
      NECK.forEach(([t, k], i) => {
        const bead = parts.current.neck[layer][i]
        if (!bead) return
        bead.setAttribute('cx', (ax + (s.bx - ax) * t).toFixed(2)); bead.setAttribute('cy', (ay + (s.by - ay) * t).toFixed(2))
        bead.setAttribute('r', (s.br < 0.5 ? 0 : s.br * k + pad).toFixed(2))
      })
    })
    const thumb = parts.current.thumb
    if (thumb) thumb.style.transform = `translate(${(s.bx - 13).toFixed(2)}px, ${(s.by - 17).toFixed(2)}px) scale(${Math.min(1, Math.max(0.55, s.br / 30)).toFixed(3)})`
  }, [])

  const run = useCallback(() => {
    const s = sim.current
    if (s.frame) return
    let last = performance.now()
    const pull = (value: number, velocity: number, target: number, stiffness: number, damping: number): [number, number] => {
      const v = velocity + (stiffness * (target - value) - damping * velocity) * TICK
      return [value + v * TICK, v]
    }
    const step = (now: number) => {
      let budget = Math.min(0.034, (now - last) / 1000)
      const dt = budget
      last = now
      const { status: st, w, h } = live.current
      // No real progress is reported, so the file drifts along the composer and
      // slows as it goes: it never arrives before the upload does.
      if (st === 'uploading') {
        s.carry += (0.92 - s.carry) * Math.min(1, dt * 0.55)
        const lane = laneStart(w)
        s.tx = lane + s.carry * Math.max(0, w - 44 - lane)
        s.ty = h / 2
      }
      while (budget > 0) {
        ;[s.bx, s.vx] = pull(s.bx, s.vx, s.tx, 150, 19)
        ;[s.by, s.vy] = pull(s.by, s.vy, s.ty, 150, 19)
        ;[s.br, s.vr] = pull(s.br, s.vr, s.tr, 240, 23)
        budget -= TICK
      }
      paint()
      const moving = Math.abs(s.vx) + Math.abs(s.vy) + Math.abs(s.vr) > 2
      const away = Math.abs(s.tx - s.bx) + Math.abs(s.ty - s.by) + Math.abs(s.tr - s.br) > 0.1
      s.frame = moving || away || st === 'uploading' ? requestAnimationFrame(step) : 0
    }
    s.frame = requestAnimationFrame(step)
  }, [paint])

  const aim = useCallback(() => {
    const s = sim.current
    const { status: st, w, h, reduce: still } = live.current
    if (!w) return
    const mode = dragRef.current
    const bulge = Math.min(46, h / 2 + 12)
    if (st === 'uploading') {
      s.ty = h / 2; s.tr = bulge
    } else if (st === 'done') {
      s.ty = h / 2; s.tr = 0
    } else if (mode === 'over') {
      s.tx = Math.min(Math.max(pointer.current.x, laneStart(w)), w - 36)
      s.ty = Math.min(Math.max(pointer.current.y, h * 0.35), h * 0.65)
      s.tr = bulge
    } else if (mode === 'near') {
      s.tx = pointer.current.x; s.ty = pointer.current.y; s.tr = 20
    } else {
      s.tx = Math.min(Math.max(s.bx, 36), w - 36); s.ty = h / 2; s.tr = 0
    }
    if (still) {
      Object.assign(s, { bx: s.tx, by: s.ty, br: 0, tr: 0, vx: 0, vy: 0, vr: 0 })
      paint()
      return
    }
    run()
  }, [paint, run])

  // The form this sits in is the composer: follow its size and corner radius.
  useLayoutEffect(() => {
    const form = rootRef.current?.parentElement
    if (!form) return
    const measure = () => {
      const w = form.clientWidth, h = form.clientHeight
      const r = Math.min(parseFloat(getComputedStyle(form).borderTopLeftRadius) || 24, h / 2)
      if (!live.current.w) Object.assign(sim.current, { bx: w / 2, by: h / 2, tx: w / 2, ty: h / 2 })
      Object.assign(live.current, { w, h, r })
      setBox((b) => (b.w === w && b.h === h && b.r === r ? b : { w, h, r }))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(form)
    const s = sim.current
    return () => { observer.disconnect(); cancelAnimationFrame(s.frame); s.frame = 0 }
  }, [])

  useLayoutEffect(() => {
    const was = live.current.status
    live.current.status = status
    live.current.reduce = reduce
    // A file chosen with the picker was never dragged: it drips in from above.
    if (status === 'uploading' && was !== 'uploading') {
      sim.current.carry = 0
      if (sim.current.br < 1 && !reduce) Object.assign(sim.current, { bx: laneStart(live.current.w), by: -40, br: 12, vx: 0, vy: 0, vr: 0 })
    }
    aim()
  }, [status, reduce, aim, box])

  useEffect(() => {
    if (!enabled && !needsAccount) return
    const set = (next: Drag) => {
      if (dragRef.current === next) return
      dragRef.current = next
      setDrag(next)
    }
    const visible = () => { const form = rootRef.current?.parentElement; return !!form && form.offsetParent !== null }
    const locate = (event: DragEvent): Drag => {
      const form = rootRef.current?.parentElement
      if (!form) return 'window'
      const b = form.getBoundingClientRect()
      pointer.current = { x: event.clientX - b.left, y: event.clientY - b.top }
      const d = Math.hypot(Math.max(b.left - event.clientX, 0, event.clientX - b.right), Math.max(b.top - event.clientY, 0, event.clientY - b.bottom))
      return d === 0 ? 'over' : d <= REACH ? 'near' : 'window'
    }
    const free = () => live.current.status === 'idle'
    const enter = (event: DragEvent) => {
      if (!hasFiles(event) || !visible()) return
      depth.current++
      if (dragRef.current === 'none') set('window')
    }
    const leave = (event: DragEvent) => {
      if (!hasFiles(event)) return
      depth.current = Math.max(0, depth.current - 1)
      if (depth.current === 0) { set('none'); aim() }
    }
    const over = (event: DragEvent) => {
      if (!hasFiles(event) || !visible()) return
      // Always claimed, so a miss never makes the browser open the file.
      event.preventDefault()
      if (event.dataTransfer) event.dataTransfer.dropEffect = enabled && free() ? 'copy' : 'none'
      set(free() ? locate(event) : 'window')
      aim()
    }
    const drop = (event: DragEvent) => {
      if (!hasFiles(event) || !visible()) return
      event.preventDefault()
      const where = locate(event)
      depth.current = 0
      set('none')
      const files = Array.from(event.dataTransfer?.files ?? [])
      if (files.length && free()) {
        // The swallow starts from where the file was let go.
        if (enabled && !live.current.reduce) Object.assign(sim.current, { bx: pointer.current.x, by: pointer.current.y, br: Math.max(sim.current.br, where === 'window' ? 16 : 20) })
        onFiles(files)
      }
      aim()
    }
    // A drag that ends outside the window never sends dragleave for each enter.
    const end = () => { depth.current = 0; set('none'); aim() }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    window.addEventListener('dragend', end)
    window.addEventListener('blur', end)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
      window.removeEventListener('dragend', end)
      window.removeEventListener('blur', end)
    }
  }, [enabled, needsAccount, aim, onFiles])

  const reaching = drag === 'near' || drag === 'over'
  const refused = needsAccount && !enabled
  const done = status === 'done'
  const { w, h, r } = box
  const tone = done ? 'is-done' : refused && drag !== 'none' ? 'is-refused' : reaching ? 'is-reaching' : ''

  return (
    <div ref={rootRef} className={'cp-engulf ' + tone + (active ? ' is-active' : '') + (w > 0 && w < WIDE ? ' is-narrow' : '')} aria-hidden={!active}>
      {active && w > 0 && (
        <>
          <svg width={w} height={h} className="cp-engulf-liquid" aria-hidden="true">
            <defs>
              <filter id={filterId} filterUnits="userSpaceOnUse" x={-220} y={-420} width={w + 440} height={h + 640} colorInterpolationFilters="sRGB">
                <feGaussianBlur in="SourceGraphic" stdDeviation="7" />
                <feColorMatrix mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -11" />
              </filter>
            </defs>
            {[0, 1].map((layer) => (
              <g key={layer} filter={`url(#${filterId})`} className={layer === 0 ? 'cp-engulf-rim' : 'cp-engulf-body'}>
                <rect x={layer === 0 ? 0 : RIM} y={layer === 0 ? 0 : RIM} width={Math.max(0, w - (layer === 0 ? 0 : RIM * 2))} height={Math.max(0, h - (layer === 0 ? 0 : RIM * 2))} rx={Math.max(0, r - (layer === 0 ? 0 : RIM))} />
                <ellipse ref={(el) => void (parts.current.blob[layer] = el)} />
                {NECK.map((_, i) => <circle key={i} ref={(el) => void (parts.current.neck[layer][i] = el)} />)}
              </g>
            ))}
          </svg>
          {!reduce && !refused && (
            <div ref={(el) => void (parts.current.thumb = el)} className="cp-engulf-page" style={{ opacity: status === 'uploading' || reaching ? 1 : 0 }} aria-hidden="true">
              <span /><span /><i>{(fileName?.split('.').pop() || 'doc').slice(0, 4)}</i>
            </div>
          )}
          <div className="cp-engulf-label" role="status">
            {done ? (
              <><Check size={18} strokeWidth={2.6} aria-hidden="true" /><strong>Attached</strong></>
            ) : status === 'uploading' ? (
              <><strong className="cp-engulf-name">Attaching {fileName}</strong></>
            ) : refused ? (
              <><FileText size={18} aria-hidden="true" /><strong>Sign in to attach documents</strong></>
            ) : (
              <><FileText size={18} aria-hidden="true" /><strong>{reaching ? 'Release to attach' : 'Drop your document here'}</strong><span>PDF or Word</span></>
            )}
          </div>
        </>
      )}
    </div>
  )
}
