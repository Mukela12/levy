import '@/styles/updates.css'
import '@/styles/benchmark.css'
import { UpdatesShell } from '@/components/updates/updates-shell'

export default function BenchmarkLayout({ children }: { children: React.ReactNode }) {
  return <UpdatesShell>{children}</UpdatesShell>
}
