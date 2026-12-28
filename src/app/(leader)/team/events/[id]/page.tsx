import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { redirect } from 'next/navigation'
import { cache } from 'react'
import { MapLink } from '@/components/map-link'
import { Notice, Tag } from '@/components/ui/feedback'
import { PageHeader } from '@/components/ui/page'
import { ZoneNote } from '@/components/zone-note'
import { CrewSection } from '@/features/event-crew/section'
import { getTeamEvent } from '@/features/event-crew/team-queries'
import { Live } from '@/features/me/live'
import { toAppError } from '@/lib/errors'
import { leaderPage } from '@/lib/session'
import { formatRange } from '@/lib/time'

type Props = { params: Promise<{ id: string }> }

/** Links in old messages can lead to an event that is over or no longer one of the team: then "My team", whatever the reason. */
const load = cache(async (id: string) => {
  const member = await leaderPage()
  try {
    return { member, event: await getTeamEvent(member, id) }
  } catch (error) {
    if (toAppError(error).code === 'not_found') redirect('/team?gone=1')
    throw error
  }
})

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await load((await params).id)).event.name }
}

export default async function TeamEventPage({ params }: Props) {
  const { member, event } = await load((await params).id)
  const t = await getTranslations('crew.team')
  const nav = await getTranslations('common.nav')
  const status = await getTranslations('common.status')
  const where = [event.place, event.address].filter(Boolean).join(', ')
  const otherZone = event.timeZone !== event.companyZone
  return (
    <>
      <Live savedAt={new Date().toISOString()} />
      <PageHeader title={event.name} back={{ href: '/team', label: nav('team') }}>
        <div className="mt-2 grid justify-items-start gap-1">
          <Tag look={event.mark ?? event.status}>{status(event.mark ?? event.status)}</Tag>
          <p className="mt-1 tabular-nums text-base font-medium text-ink">
            {formatRange(event.startsAt, event.endsAt, event.timeZone)} {otherZone && <span className="font-normal text-soft">{event.timeZone.replaceAll('_', ' ')}</span>}
          </p>
          {!otherZone && <ZoneNote timeZone={event.timeZone} at={event.startsAt} />}
          <MapLink address={where} label={t('map', { place: where })} className="-ml-1 px-1">{where}</MapLink>
        </div>
      </PageHeader>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:gap-6">
        {event.status === 'tentative' && <Notice title={t('tentativeTitle')}>{t('tentativeText')}</Notice>}
        {event.mark && <Notice title={t('calledOffTitle')}>{t('calledOffText')}</Notice>}
        <CrewSection member={member} eventId={event.id} />
      </div>
    </>
  )
}
