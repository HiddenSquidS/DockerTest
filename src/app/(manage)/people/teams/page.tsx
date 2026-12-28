import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import Link from '@/components/link'
import { Empty } from '@/components/ui/feedback'
import { PageHeader, Panel } from '@/components/ui/page'
import { listTeams } from '@/features/teams/load'
import { NewTeam } from '@/features/teams/new-team'
import { PeopleTabs } from '@/features/teams/people-tabs'
import { seesAll } from '@/lib/permissions'
import { managerPage } from '@/lib/session'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('teams'))('title') }
}

export default async function TeamsPage() {
  const member = await managerPage()
  if (!seesAll(member)) redirect('/people')
  const t = await getTranslations('teams')
  const teams = await listTeams(member)
  return (
    <>
      <PageHeader title={t('title')} actions={<NewTeam />} />
      <PeopleTabs current="teams" />
      {teams.length > 0 ? (
        <Panel className="p-0 sm:p-0">
          <ul className="divide-y divide-line">
            {teams.map((team) => (
              <li key={team.id} className="relative grid gap-x-6 px-4 py-3 hover:bg-floor sm:grid-cols-[minmax(0,1fr)_10rem_minmax(0,1fr)] sm:items-center sm:px-6">
                <Link href={`/people/teams/${team.id}`} className="min-w-0 font-medium wrap-anywhere after:absolute after:inset-0">{team.name}</Link>
                <p className="text-soft tabular-nums">
                  {t('list.people', { count: team.people })}
                  {team.inactive > 0 && `, ${t('list.inactive', { count: team.inactive })}`}
                </p>
                <p className="min-w-0 wrap-anywhere text-soft">{team.leaders.length ? t('list.leaders', { count: team.leaders.length, names: team.leaders.join(', ') }) : t('list.noLeader')}</p>
              </li>
            ))}
          </ul>
        </Panel>
      ) : (
        <Empty title={t('list.emptyTitle')}>{t('list.emptyText')}</Empty>
      )}
    </>
  )
}
