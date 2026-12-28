import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { ZoneNote } from '@/components/zone-note'
import { PageHeader } from '@/components/ui/page'
import { EditForm } from '@/features/events/edit-form'
import { orNotFound } from '@/features/events/load'
import { eventForm } from '@/features/events/queries'
import { managerPage } from '@/lib/session'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('events'))('edit.title') }
}

export default async function EditEventPage({ params }: { params: Promise<{ id: string }> }) {
  const member = await managerPage()
  const { id } = await params
  const { plan, name, place, address, notes, closed, calledOff, teams, choices } = await orNotFound(eventForm(member, id))
  if (closed || plan.status === 'cancelled') redirect(`/events/${id}`)
  const t = await getTranslations('events')
  return (
    <>
      <PageHeader title={t('edit.title')} back={{ href: `/events/${id}`, label: name }}><ZoneNote timeZone={plan.timeZone} at={new Date(plan.start)} /></PageHeader>
      <EditForm plan={plan} saved={{ name, place, address: address ?? '', notes: notes ?? '' }} teams={teams.map((team) => team.id)} choices={choices} teamNeeded={member.onlyTeams !== null} calledOff={calledOff} now={new Date()} />
    </>
  )
}
