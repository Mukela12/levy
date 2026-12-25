'use client'

/**
 * The place behind a conversation: the same photograph the welcome screen
 * shows, out of focus from the first question to the last, so the words stay
 * in front and the place is left as colour. (It used to come into focus while
 * Levy worked; on a phone that read as the picture jumping forward each time
 * a question was sent, and it cost a large download per question.)
 *
 * It is the smallest copy of the photograph, blurred once and then only
 * faded, so nothing is blurred again while the page scrolls.
 */

import { useEffect, useState } from 'react'
import { photoSrc, type Scene } from './scene-collection'
import { useScene } from './scene-store'

export function ChatBackdrop() {
  const { scene, hydrated } = useScene()
  // The outgoing photograph stays for one crossfade when the hour changes it.
  const [shown, setShown] = useState<Scene | null>(null)
  const [previous, setPrevious] = useState<Scene | null>(null)

  useEffect(() => {
    if (!hydrated) return
    if (shown?.id === scene.id) return
    const outgoing = shown
    const swap = setTimeout(() => { setShown(scene); setPrevious(outgoing) }, 0)
    const clear = setTimeout(() => setPrevious(null), 950)
    return () => { clearTimeout(swap); clearTimeout(clear) }
  }, [scene, hydrated, shown])

  if (!shown) return <div className="cp-backdrop" aria-hidden="true" />
  return (
    <div className="cp-backdrop" aria-hidden="true" style={{ ['--photo-position' as string]: shown.focus, ['--photo-tone' as string]: `linear-gradient(${shown.tone[0]}, ${shown.tone[1]} 52%, ${shown.tone[2]})` }}>
      {previous && (
        // eslint-disable-next-line @next/next/no-img-element
        <img key={'out-' + previous.id} className="cp-backdrop-soft is-leaving" src={photoSrc(previous.id, 640)} alt="" draggable={false} />
      )}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img key={shown.id} className="cp-backdrop-soft" src={photoSrc(shown.id, 640)} alt="" decoding="async" draggable={false} onError={(e) => { e.currentTarget.style.visibility = 'hidden' }} />
      <div className="cp-backdrop-veil" />
    </div>
  )
}
