import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { cache } from 'react'
import { ButtonLink } from '@/components/ui/button'
import { Empty } from '@/components/ui/feedback'
import { PageHeader, Panel, SectionHeader } from '@/components/ui/page'
import { EventList } from '@/features/events/event-list'
import { orNotFound } from '@/features/events/load'
import { listEvents } from '@/features/events/queries'
import { AddMembers } from '@/features/teams/add-members'
import { getTeam } from '@/features/teams/load'
import { MemberList } from '@/features/teams/member-list'
import { DeleteTeam, RenameTeam } from '@/features/teams/team-actions'
import { seesAll } from '@/lib/permissions'
import { managerPage } from '@/lib/session'

const EVENTS = 5

const load = cache(async (id: string) => {
  const member = await managerPage()
  if (!seesAll(member)) redirect('/people')
  return { member, team: await orNotFound(getTeam(member, id)) }
})

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  return { title: (await load((await params).id)).team.name }
}

export default async function TeamPage({ params }: { params: Promise<{ id: string }> }) {
  const { member, team } = await load((await params).id)
  const t = await getTranslations('teams')
  const { events } = await listEvents(member, { view: 'upcoming', team: team.id })
  return (
    <>
      <PageHeader title={team.name} back={{ href: '/people/teams', label: t('title') }} actions={<RenameTeam team={team} />} />
      <div className="grid gap-8">
        <Panel>
          <SectionHeader title={t('people.title')} actions={<AddMembers team={team} />} className="mb-2" />
          {team.members.length > 0 ? (
            <>
              <p className="mb-3 max-w-prose text-soft">{t('people.leaderText')}</p>
              <MemberList team={team} />
            </>
          ) : (
            <Empty title={t('people.emptyTitle')}>{t('people.emptyText')}</Empty>
          )}
        </Panel>
        <section>
          <SectionHeader title={t('events.title')} actions={events.length > 0 && <ButtonLink size="small" variant="secondary" href={`/events?team=${team.id}`}>{t('events.all')}</ButtonLink>} />
          {events.length > 0 ? <EventList events={events.slice(0, EVENTS)} headings={false} /> : <p className="text-soft">{t('events.none')}</p>}
        </section>
        <div><DeleteTeam team={team} /></div>
      </div>
    </>
  )
}
