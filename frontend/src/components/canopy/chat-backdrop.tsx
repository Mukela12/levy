'use client'

/**
 * The place behind a conversation: the same photograph the welcome screen
 * shows, held in two layers. While Levy is reading, the photograph is in
 * focus and the steps float over it. When the answer arrives it falls out of
 * focus, so the answer comes forward and the place is left as colour.
 *
 * The soft layer is the smallest copy of the photograph, blurred once and
 * then only faded, so nothing is blurred again while the page scrolls. The
 * sharp layer is fetched only when a question is actually being worked on:
 * a saved chat opened to read never downloads it.
 */

import { useEffect, useState } from 'react'
import { PHOTO_SIZES, photoSrc, photoSrcSet, type Scene } from './scene-collection'
import { useScene } from './scene-store'

export function ChatBackdrop({ reading }: { reading: boolean }) {
  const { scene, hydrated } = useScene()
  // The outgoing photograph stays for one crossfade when the hour changes it.
  const [shown, setShown] = useState<Scene | null>(null)
  const [previous, setPrevious] = useState<Scene | null>(null)
  const [wantSharp, setWantSharp] = useState(reading)
  const [sharpReady, setSharpReady] = useState<string | null>(null)

  useEffect(() => {
    if (!hydrated) return
    if (shown?.id === scene.id) return
    const outgoing = shown
    const swap = setTimeout(() => { setShown(scene); setPrevious(outgoing) }, 0)
    const clear = setTimeout(() => setPrevious(null), 950)
    return () => { clearTimeout(swap); clearTimeout(clear) }
  }, [scene, hydrated, shown])

  useEffect(() => {
    if (!reading) return
    const t = setTimeout(() => setWantSharp(true), 0)
    return () => clearTimeout(t)
  }, [reading])

  if (!shown) return <div className="cp-backdrop" aria-hidden="true" />
  const focused = reading && sharpReady === shown.id
  return (
    <div className={'cp-backdrop' + (focused ? ' is-focused' : '')} aria-hidden="true" style={{ ['--photo-position' as string]: shown.focus, ['--photo-tone' as string]: `linear-gradient(${shown.tone[0]}, ${shown.tone[1]} 52%, ${shown.tone[2]})` }}>
      {previous && (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={'out-' + previous.id} className="cp-backdrop-soft is-leaving" src={photoSrc(previous.id, 640)} alt="" draggable={false} />
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img key={shown.id} className="cp-backdrop-soft" src={photoSrc(shown.id, 640)} alt="" decoding="async" draggable={false} onError={(e) => { e.currentTarget.style.visibility = 'hidden' }} />
      {wantSharp && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={'sharp-' + shown.id}
          className="cp-backdrop-sharp"
          src={photoSrc(shown.id, 1600)}
          srcSet={photoSrcSet(shown.id)}
          sizes={PHOTO_SIZES}
          alt=""
          decoding="async"
          draggable={false}
          onLoad={() => setSharpReady(shown.id)}
          onError={(e) => { e.currentTarget.style.visibility = 'hidden' }}
        />
      )}
      <div className="cp-backdrop-veil" />
    </div>
  )
}
