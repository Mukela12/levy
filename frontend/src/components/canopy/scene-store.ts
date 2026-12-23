'use client'

/**
 * Which photograph is showing. The welcome screen and the conversation both
 * read it from here, so the place a visitor starts in is the place their
 * answer arrives in. The stored preference is read through an external-store
 * subscription, so the server render (no storage) and the first client render
 * agree, and no state is set inside an effect.
 */

import { useEffect, useState, useSyncExternalStore } from 'react'
import { SCENES, type Scene } from './scene-collection'
import { nextSceneDelay, sceneAt, type ScenePreference } from './scene-clock'

const PREF_KEY = 'levy-canopy-scenery'
const PREF_EVENT = 'levy-canopy-scenery-change'
export const SERVER_PREFERENCE: ScenePreference = { index: 0, anchor: 0, auto: true }

let cachedRaw: string | null | undefined
let cachedPreference: ScenePreference = SERVER_PREFERENCE

export function readPreference(): ScenePreference {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(PREF_KEY)
  } catch {
    return cachedPreference
  }
  if (raw === cachedRaw) return cachedPreference
  cachedRaw = raw
  let next: ScenePreference = { index: 0, anchor: 0, auto: true }
  if (raw) {
    try {
      const p = JSON.parse(raw) as Partial<ScenePreference>
      if (typeof p.index === 'number' && Number.isFinite(p.index) && Number.isInteger(p.index) && typeof p.anchor === 'number' && Number.isFinite(p.anchor) && p.anchor >= 0) {
        next = { index: p.index, anchor: p.anchor, auto: p.auto !== false }
      }
    } catch {
      /* keep the default */
    }
  }
  cachedPreference = next
  return next
}

export function subscribePreference(cb: () => void) {
  window.addEventListener('storage', cb)
  window.addEventListener(PREF_EVENT, cb)
  return () => {
    window.removeEventListener('storage', cb)
    window.removeEventListener(PREF_EVENT, cb)
  }
}

export function writePreference(next: ScenePreference) {
  try {
    window.localStorage.setItem(PREF_KEY, JSON.stringify(next))
  } catch {
    /* storage unavailable: the choice lasts for this page only */
    cachedRaw = JSON.stringify(next)
    cachedPreference = next
  }
  window.dispatchEvent(new Event(PREF_EVENT))
}

export interface SceneState {
  preference: ScenePreference
  /** False on the server and during hydration, when storage has not been read. */
  hydrated: boolean
  now: number
  setNow: (now: number) => void
  index: number
  scene: Scene
}

/** The current photograph, kept in step with the hourly rotation. */
export function useScene(): SceneState {
  const preference = useSyncExternalStore(subscribePreference, readPreference, () => SERVER_PREFERENCE)
  const hydrated = useSyncExternalStore(subscribePreference, () => true, () => false)
  const [now, setNow] = useState(() => Date.now())

  // Hourly tick, paused when the tab is hidden and resumed on return.
  useEffect(() => {
    if (!hydrated) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const tick = () => {
      setNow(Date.now())
      if (preference.auto) timer = setTimeout(tick, nextSceneDelay(preference))
    }
    timer = setTimeout(tick, 0)
    const wake = () => {
      if (document.visibilityState === 'visible') {
        clearTimeout(timer)
        tick()
      }
    }
    document.addEventListener('visibilitychange', wake)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [preference, hydrated])

  const index = sceneAt(preference, SCENES.length, now)
  return { preference, hydrated, now, setNow, index, scene: SCENES[index] }
}
