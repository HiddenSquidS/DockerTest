import { Shell } from '@/components/shell'
import { memberPage } from '@/lib/session'

export default async function MeLayout({ children }: { children: React.ReactNode }) {
  return <Shell member={await memberPage()}>{children}</Shell>
}
