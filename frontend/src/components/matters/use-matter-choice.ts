'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { fileThreadInMatter, getThreadMatter, listMatterChoices, type MatterChoice } from '@/lib/matters'

export const NEW_MATTER = '__new'
export const NEW_MATTER_PATH = '/matters?new=1'

/**
 * Which Matter the chat works in. On a saved chat the choice files it at
 * once; on a new one it is kept until the chat is created.
 */
export function useMatterChoice(userId: string | undefined, sessionId?: string) {
  const router = useRouter()
  const [options, setOptions] = useState<MatterChoice[]>([])
  const [value, setValue] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!userId) return
    let live = true
    listMatterChoices(userId).then((o) => { if (live) setOptions(o) }).catch(() => {})
    if (sessionId) getThreadMatter(sessionId).then((m) => { if (live) setValue(m ?? '') }).catch(() => {})
    return () => { live = false }
  }, [userId, sessionId])

  const choose = useCallback(async (next: string) => {
    if (next === NEW_MATTER) { router.push(NEW_MATTER_PATH); return }
    const before = value
    setValue(next)
    setError(null)
    if (!sessionId) return
    try {
      await fileThreadInMatter(sessionId, next || null)
    } catch {
      setValue(before)
      setError('This chat could not be filed. Try again.')
    }
  }, [router, sessionId, value])

  return userId ? { options, value, onChange: choose, error } : undefined
}
