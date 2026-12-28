import { Mail, Phone } from 'lucide-react'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { cache } from 'react'
import Link from '@/components/link'
import { ButtonLink } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { PageHeader, Panel, SectionHeader } from '@/components/ui/page'
import { DeactivatePerson, ReactivatePerson } from '@/features/people/deactivate-person'
import { EditPerson } from '@/features/people/edit-person'
import { LoginSection } from '@/features/people/login-section'
import { getPerson } from '@/features/people/queries'
import { ShiftList } from '@/features/people/shift-list'
import { offeredTeams } from '@/features/teams/load'
import { TeamTags } from '@/features/teams/team-fields'
import { toAppError } from '@/lib/errors'
import { seesAll } from '@/lib/permissions'
import { formatPhone } from '@/lib/phone'
import { managerPage } from '@/lib/session'

const load = cache(async (id: string) => {
  const member = await managerPage()
  try {
    return { member, person: await getPerson(member, id), teams: await offeredTeams(member) }
  } catch (error) {
    if (toAppError(error).code === 'not_found') notFound()
    throw error
  }
})

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  return { title: (await load((await params).id)).person.name }
}

export default async function PersonPage({ params }: { params: Promise<{ id: string }> }) {
  const { member, person, teams } = await load((await params).id)
  const t = await getTranslations('people')
  const common = await getTranslations('common')
  const isMe = person.id === member.employeeId
  const canManage = member.role === 'owner' || person.role === 'employee'
  const all = seesAll(member)
  const leads = person.teams.filter((team) => team.leader)
  const contact = 'inline-flex tap max-w-full min-w-0 items-center gap-2 text-blue hover:underline'
  return (
    <>
      <PageHeader title={person.name} back={{ href: '/people', label: t('title') }} actions={canManage && <EditPerson person={person} canSetRole={member.role === 'owner' && !person.only_owner} teams={teams} limited={!all} />}>
        {common(`role.${person.role}`)}
        {isMe && <p>{t.rich('person.ownProfile', { link: (text) => <Link href="/profile" className="font-medium text-blue hover:underline">{text}</Link> })}</p>}
        {!canManage && !isMe && <p>{t('person.onlyOwners')}</p>}
      </PageHeader>

      {person.inactive && (
        <Notice tone="warn" className="mb-4" title={t('person.inactiveTitle', { name: person.name })} action={canManage && all && <ReactivatePerson person={person} />}>{t('person.inactiveText')}</Notice>
      )}
      {all && person.sees_only_teams && !person.inactive && person.teams.length === 0 && (
        <Notice tone="warn" className="mb-4" title={t('person.seesNothingTitle', { name: person.name })}>{t('person.seesNothingText')}</Notice>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="grid gap-4">
          <Panel>
            <SectionHeader title={t('person.details')} className="mb-1" />
            <div className="grid justify-items-start">
              {person.phone ? <a href={`tel:${person.phone}`} className={contact}><Phone aria-hidden className="size-4.5 shrink-0" />{formatPhone(person.phone)}</a> : <p className="py-2 text-soft">{t('person.noPhone')}</p>}
              {person.email ? <a href={`mailto:${person.email}`} className={contact}><Mail aria-hidden className="size-4.5 shrink-0" /><span className="min-w-0 wrap-anywhere">{person.email}</span></a> : <p className="py-2 text-soft">{t('person.noEmail')}</p>}
              {person.notes && <p className="mt-2 w-full border-t border-line pt-3 wrap-anywhere whitespace-pre-line">{person.notes}</p>}
            </div>
            {person.teams.length > 0 && (
              <div className="mt-3 grid gap-1.5 border-t border-line pt-3">
                <h3>{t('person.teams')}</h3>
                <TeamTags teams={person.teams} />
                {leads.length > 0 && <p className="text-soft">{t('person.leads', { teams: leads.map((team) => team.name).join(', ') })}</p>}
                {person.sees_only_teams && <p className="text-soft">{t('person.seesTeams')}</p>}
              </div>
            )}
          </Panel>
          <Panel>
            <SectionHeader title={t('invite.title')} className="mb-2" />
            <LoginSection person={person} canManage={canManage} />
          </Panel>
        </div>
        <Panel>
          <SectionHeader title={t('shifts.title')}>{t('shifts.subtitle')}</SectionHeader>
          {person.shifts.length + person.elsewhere.length > 0 ? <ShiftList shifts={person.shifts} elsewhere={person.elsewhere} />
            : person.inactive ? <p>{t('shifts.noneInactive')}</p>
            : (
              <>
                <p className="mb-4">{t('shifts.none', { name: person.name })}</p>
                <ButtonLink variant="secondary" href="/events">{t('shifts.events')}</ButtonLink>
              </>
            )}
        </Panel>
      </div>
      {canManage && all && !person.inactive && (
        <div className="mt-8 max-w-prose">
          <p className="mb-3 text-soft">{person.only_owner ? t('deactivate.lastOwner', { name: person.name }) : t('deactivate.about')}</p>
          {!person.only_owner && <DeactivatePerson person={person} isMe={isMe} />}
        </div>
      )}
    </>
  )
}
