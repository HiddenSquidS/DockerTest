import { Shell } from '@/components/shell'
import { managerPage } from '@/lib/session'

export default async function ManageLayout({ children }: { children: React.ReactNode }) {
  return <Shell member={await managerPage()}>{children}</Shell>
}
