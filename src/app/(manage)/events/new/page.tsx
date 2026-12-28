import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { PageHeader } from '@/components/ui/page'
import { NewEventForm } from '@/features/events/new-event-form'
import { NoTeam } from '@/features/events/no-team'
import { eventTeamChoices, newEventDefaults } from '@/features/events/queries'
import { timeZones } from '@/features/events/service'
import { managerPage } from '@/lib/session'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('events'))('create.title') }
}

export default async function NewEventPage() {
  const member = await managerPage()
  const t = await getTranslations('events')
  return (
    <>
      <PageHeader title={t('create.title')} back={{ href: '/events', label: t('title') }}>{t('create.intro')}</PageHeader>
      {member.onlyTeams?.length === 0 ? <NoTeam /> : <NewEventForm company={await newEventDefaults(member)} zones={await timeZones(member)} teams={await eventTeamChoices(member)} teamNeeded={member.onlyTeams !== null} />}
    </>
  )
}
