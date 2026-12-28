import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getTranslations } from 'next-intl/server'
import { PageHeader } from '@/components/ui/page'
import { orNotFound } from '@/features/events/load'
import { MoveForm } from '@/features/events/move-form'
import { eventForm } from '@/features/events/queries'
import { timeZones } from '@/features/events/service'
import { managerPage } from '@/lib/session'

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations('events'))('move.title') }
}

export default async function MoveEventPage({ params }: { params: Promise<{ id: string }> }) {
  const member = await managerPage()
  const { id } = await params
  const { plan, name, closed, calledOff } = await orNotFound(eventForm(member, id))
  if (closed || calledOff || plan.status === 'cancelled') redirect(`/events/${id}`)
  const t = await getTranslations('events')
  return (
    <>
      <PageHeader title={t('move.title')} back={{ href: `/events/${id}`, label: name }} />
      <MoveForm plan={plan} zones={await timeZones(member)} now={new Date()} />
    </>
  )
}
