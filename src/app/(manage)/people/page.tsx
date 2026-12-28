import { UserPlus } from 'lucide-react'
import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { ButtonLink } from '@/components/ui/button'
import { Empty } from '@/components/ui/feedback'
import { PageHeader } from '@/components/ui/page'
import { PeopleList } from '@/features/people/people-list'
import { listPeople } from '@/features/people/queries'
import { offeredTeams } from '@/features/teams/load'
import { PeopleTabs } from '@/features/teams/people-tabs'
import { seesAll } from '@/lib/permissions'
import { managerPage } from '@/lib/session'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('people'))('title') }
}

export default async function PeoplePage() {
  const member = await managerPage()
  const t = await getTranslations('people')
  const [people, teams] = await Promise.all([listPeople(member), offeredTeams(member)])
  if (member.onlyTeams?.length === 0)
    return (
      <>
        <PageHeader title={t('title')} />
        <Empty title={t('noTeam.title')}>{t('noTeam.text')}</Empty>
      </>
    )
  return (
    <>
      <PageHeader title={t('title')} actions={<ButtonLink href="/people/new"><UserPlus aria-hidden />{t('add')}</ButtonLink>} />
      {seesAll(member) && <PeopleTabs current="people" />}
      <PeopleList people={people} teams={teams} me={member.employeeId} limited={!seesAll(member)} />
    </>
  )
}
