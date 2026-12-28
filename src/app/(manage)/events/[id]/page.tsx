import { ArrowDown, CalendarClock, Pencil } from 'lucide-react'
import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { cache } from 'react'
import { MapLink } from '@/components/map-link'
import { ZoneNote } from '@/components/zone-note'
import { ButtonLink } from '@/components/ui/button'
import { Notice, Tag } from '@/components/ui/feedback'
import { PageHeader, Panel, SectionHeader } from '@/components/ui/page'
import { AttentionList } from '@/features/attention/list'
import { CrewSection } from '@/features/event-crew/section'
import { GearSection } from '@/features/event-gear/section'
import { formatDateTime, formatRange } from '@/lib/time'
import { orNotFound } from '@/features/events/load'
import { Planning } from '@/features/events/planning'
import { eventPage } from '@/features/events/queries'
import { CancelEvent, EditNotes, RestoreEvent, type EventRef } from '@/features/events/status-actions'
import { Timeline } from '@/features/events/timeline'
import { TeamTags } from '@/features/teams/team-fields'
import { managerPage } from '@/lib/session'

type Props = { params: Promise<{ id: string }> }

const load = cache(async (id: string) => orNotFound(eventPage(await managerPage(), id)))

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const event = await load((await params).id)
  return { title: event.name }
}

export default async function EventPage({ params }: Props) {
  const member = await managerPage()
  const event = await load((await params).id)
  const t = await getTranslations('events')
  const status = await getTranslations('common.status')
  const zone = event.time_zone
  const open = !event.closed && event.status !== 'cancelled'
  const ref: EventRef = { id: event.id, version: event.version, name: event.name, status: event.status, timeZone: zone, closesAt: event.closes_at, calledOff: event.called_off, pieces: event.pieces }
  const where = [event.place, event.address].filter(Boolean).join(', ')
  const gear = { from: event.gear_out_at, to: event.gear_back_at }
  const show = { from: event.starts_at, to: event.ends_at }

  return (
    <>
      <PageHeader
        title={event.name}
        back={{ href: '/events', label: t('title') }}
        actions={open && (
          <>
            <ButtonLink variant="secondary" href={`/events/${event.id}/edit`}><Pencil aria-hidden />{t('page.edit')}</ButtonLink>
            {!event.called_off && <ButtonLink variant="secondary" href={`/events/${event.id}/move`}><CalendarClock aria-hidden />{t('page.move')}</ButtonLink>}
            <CancelEvent event={ref} />
          </>
        )}
      >
        <div className="mt-2 grid justify-items-start gap-1">
          <Tag look={event.mark ?? event.status}>{status(event.mark ?? (event.closed && event.status === 'confirmed' ? 'closed' : event.status))}</Tag>
          <p className="mt-1 tabular-nums text-base font-medium text-ink">
            {formatRange(show.from, show.to, zone)} {zone !== event.company_zone && <span className="font-normal text-soft">{zone.replaceAll('_', ' ')}</span>}
          </p>
          {zone === event.company_zone && <ZoneNote timeZone={zone} at={event.starts_at} />}
          <MapLink address={where} label={t('page.map', { place: where })} className="-ml-1 px-1">{where}</MapLink>
          <TeamTags teams={event.teams} />
          <nav aria-label={t('page.parts')} className="-ml-1 flex flex-wrap gap-x-4">
            {([['#crew', 'page.crew', event.people], ['#gear', 'page.gear', event.items]] as const).map(([href, text, count]) => (
              <a key={href} href={href} className="inline-flex tap items-center gap-1.5 px-1 font-medium text-blue hover:underline"><ArrowDown aria-hidden className="size-4" />{t(text, { count })}</a>
            ))}
          </nav>
        </div>
      </PageHeader>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 sm:gap-6">
        {event.status === 'cancelled' && (
          <Notice title={t('page.cancelledTitle')} action={!event.closed && !event.called_off && <RestoreEvent event={ref} />}>
            {t('page.cancelledText')} {event.called_off ? t('page.cancelledCalledOff') : event.closed && t('page.cancelledClosed')}
          </Notice>
        )}
        {open && event.called_off && <Notice title={t('page.calledOffTitle')}>{t(event.mark === 'calledOff' ? 'page.calledOffEmpty' : 'page.calledOffText', { closes: formatDateTime(event.closes_at, zone) })}</Notice>}
        {event.closed && event.status === 'confirmed' && <Notice title={t('page.finishedTitle')}>{t('page.finishedText')}</Notice>}
        {event.closed && event.status === 'tentative' && <Notice title={t('page.neverConfirmedTitle')}>{t('page.neverConfirmedText')} {t('page.finishedText')}</Notice>}
        {open && event.status === 'tentative' && <Planning event={event} eventRef={ref} />}

        {(event.notes || event.status !== 'cancelled') && (
          <Panel className="py-3 sm:py-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2>{t('page.notes')} <span className="text-sm font-normal text-soft">{t('page.notesHint')}</span></h2>
                {event.notes && <p className="mt-1 max-w-prose wrap-anywhere whitespace-pre-line">{event.notes}</p>}
              </div>
              {event.status !== 'cancelled' && <EditNotes event={ref} notes={event.notes} />}
            </div>
          </Panel>
        )}

        <Panel>
          <SectionHeader title={t('timeline.title')} />
          <Timeline timeZone={zone} status={event.status} show={show} gear={event.pieces > 0 || gear.from < show.from || gear.to > show.to ? gear : null} shifts={event.shifts} ownTimes={event.ownTimes} now={new Date()} />
        </Panel>

        <AttentionList member={member} eventId={event.id} />
        <CrewSection member={member} eventId={event.id} />
        <GearSection member={member} eventId={event.id} />
      </div>
    </>
  )
}
