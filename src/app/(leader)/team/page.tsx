import type { Metadata } from 'next'
import { getFormatter, getTranslations } from 'next-intl/server'
import { Notice } from '@/components/ui/feedback'
import { PageHeader } from '@/components/ui/page'
import { TeamEvents } from '@/features/event-crew/team-events'
import { getTeamEvents } from '@/features/event-crew/team-queries'
import { Live } from '@/features/me/live'
import { leaderPage } from '@/lib/session'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('common.nav'))('team') }
}

export default async function TeamPage({ searchParams }: { searchParams: Promise<{ gone?: string }> }) {
  const member = await leaderPage()
  const [{ teams, companyZone, events }, { gone }] = [await getTeamEvents(member), await searchParams]
  const t = await getTranslations('crew.team')
  const nav = await getTranslations('common.nav')
  const format = await getFormatter()
  return (
    <div className="max-w-4xl">
      <Live savedAt={new Date().toISOString()} />
      {gone && <Notice className="mb-4">{t('gone')}</Notice>}
      <PageHeader title={nav('team')}><span className="wrap-anywhere">{format.list(teams.map((team) => team.name))}</span></PageHeader>
      <TeamEvents events={events} companyZone={companyZone} severalTeams={teams.length > 1} />
    </div>
  )
}
