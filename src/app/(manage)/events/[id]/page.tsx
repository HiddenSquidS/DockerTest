import { CalendarClock, MapPin, Pencil } from 'lucide-react'
import type { Metadata } from 'next'
import { getTranslations } from 'next-intl/server'
import { cache } from 'react'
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
  const mapUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([event.place, event.address].filter(Boolean).join(', '))}`
  const gear = { from: event.gear_out_at, to: event.gear_back_at }
  const show = { from: event.starts_at, to: event.ends_at }
  const details: [string, React.ReactNode][] = [
    [t('page.showTimes'), formatRange(show.from, show.to, zone)],
    [t('page.gearTimes'), formatRange(gear.from, gear.to, zone)],
    [t('page.place'), [event.place, event.address].filter(Boolean).join(', ')],
    [t('page.timeZone'), zone.replaceAll('_', ' ')],
  ]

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
          <Tag look={event.status}>{status(event.closed && event.status === 'confirmed' ? 'closed' : event.status)}</Tag>
          <p className="mt-1 font-condensed text-xl font-semibold text-ink">{formatRange(show.from, show.to, zone)}</p>
          <ZoneNote timeZone={zone} at={event.starts_at} />
          <a href={mapUrl} target="_blank" rel="noreferrer" aria-label={t('page.map', { place: event.place })} className="-ml-1 inline-flex min-h-11 items-center gap-1.5 px-1 text-congo underline underline-offset-2">
            <MapPin aria-hidden className="size-5 shrink-0" />
            {[event.place, event.address].filter(Boolean).join(', ')}
          </a>
        </div>
      </PageHeader>

      <div className="grid gap-4 sm:gap-6">
        {event.status === 'cancelled' && (
          <Notice title={t('page.cancelledTitle')} action={!event.closed && !event.called_off && <RestoreEvent event={ref} />}>
            {t('page.cancelledText')} {event.called_off ? t('page.cancelledCalledOff') : event.closed && t('page.cancelledClosed')}
          </Notice>
        )}
        {open && event.called_off && <Notice title={t('page.calledOffTitle')}>{t('page.calledOffText', { closes: formatDateTime(event.closes_at, zone) })}</Notice>}
        {event.closed && event.status === 'confirmed' && <Notice title={t('page.finishedTitle')}>{t('page.finishedText')}</Notice>}
        {event.closed && event.status === 'tentative' && <Notice title={t('page.neverConfirmedTitle')}>{t('page.neverConfirmedText')} {t('page.finishedText')}</Notice>}
        {open && event.status === 'tentative' && <Planning event={event} eventRef={ref} />}

        {(event.notes || event.status !== 'cancelled') && (
          <Panel className="py-3 sm:py-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-xl">{t('page.notes')} <span className="font-sans text-base font-normal text-soft">{t('page.notesHint')}</span></h2>
                {event.notes && <p className="mt-1 max-w-prose break-words whitespace-pre-line">{event.notes}</p>}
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

        <Panel>
          <SectionHeader title={t('page.details')} />
          <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-[12rem_1fr]">
            {details.map(([name, value]) => (
              <div key={name} className="sm:contents">
                <dt className="text-soft">{name}</dt>
                <dd className="break-words">{value}</dd>
              </div>
            ))}
          </dl>
        </Panel>
      </div>
    </>
  )
}
