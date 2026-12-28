import { Shell } from '@/components/shell'
import { leaderPage } from '@/lib/session'

export default async function LeaderLayout({ children }: { children: React.ReactNode }) {
  return <Shell member={await leaderPage()}>{children}</Shell>
}
