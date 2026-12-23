import { Suspense } from 'react'
import { notFound } from 'next/navigation'
import { GlassLab } from '@/components/canopy/lab/glass-lab'

/**
 * A sample conversation for checking the chat screen by eye (see GlassLab).
 * It exists in development only: the samples are not Levy answers, so a
 * visitor must never be able to open them.
 */
export default function ChatLabPage() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <Suspense fallback={null}><GlassLab /></Suspense>
}
