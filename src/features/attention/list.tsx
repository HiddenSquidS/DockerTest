import { CircleCheck, Phone } from 'lucide-react'
import { getFormatter, getTranslations } from 'next-intl/server'
import type { ReactNode } from 'react'
import Link from '@/components/link'
import { ButtonLink } from '@/components/ui/button'
import { Tag } from '@/components/ui/feedback'
import { Panel } from '@/components/ui/page'
import { ZoneName } from '@/components/zone-note'
import { overlapText } from '@/features/event-crew/overlap-text'
import { AllowOverlapButton } from '@/features/event-crew/person-dialog'
import { ClashText } from '@/features/event-gear/clash-text'
import { cn } from '@/lib/cn'
import type { Member } from '@/lib/permissions'
import { formatRange, formatRangeWithZone } from '@/lib/time'
import { getAttention, type AttentionEvent, type Cause } from './queries'
import { ToldButton } from './told-button'

const EVENTS_AT_FIRST = 8

/**
 * "Needs attention" (FR-EVT-7): for one event, or for all open events on the home page. Reads its own data. An event
 * with nothing to solve shows nothing; the home page says that all is well.
 */
export async function AttentionList({ member, eventId, all = false }: { member: Member; eventId?: string; all?: boolean }) {
  const t = await getTranslations('crew.attention')
  const events = await getAttention(member, eventId)
  if (eventId && !events.length) return null
  if (!events.length)
    return (
      <Panel className="flex items-start gap-4">
        <CircleCheck aria-hidden className="mt-0.5 size-7 shrink-0 text-go-ink" />
        <div>
          <h2>{t('none')}</h2>
          <p className="mt-1 max-w-prose text-soft">{t('noneText')}</p>
        </div>
      </Panel>
    )
  const shown = all ? events : events.slice(0, EVENTS_AT_FIRST)
  return (
    <Panel aria-labelledby="attention-title">
      <h2 id="attention-title">{t('title')}</h2>
      <ul className="mt-3">
        {shown.map((event) => (
          <li key={event.id} className={eventId ? undefined : 'border-t border-line py-4 last:pb-0'}>
            {!eventId && <EventLine event={event} />}
            <ul className={eventId ? 'divide-y divide-line border-t border-line' : 'mt-1 divide-y divide-line'}>
              {event.causes.map((cause, i) => <CauseRow key={i} event={event} cause={cause} onItsPage={eventId === event.id} />)}
            </ul>
          </li>
        ))}
      </ul>
      {shown.length < events.length && (
        <ButtonLink href="/?attention=all" scroll={false} variant="secondary" className="mt-4">{t('showAll', { count: events.length - shown.length })}</ButtonLink>
      )}
    </Panel>
  )
}

async function EventLine({ event }: { event: AttentionEvent }) {
  const common = await getTranslations('common.status')
  return (
    <h3 className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <Link href={`/events/${event.id}`} className="tap-text min-w-0 wrap-anywhere text-blue hover:underline">{event.name}</Link>
      <span className="num text-sm font-normal text-soft">{formatRange(event.startsAt, event.endsAt, event.timeZone)}<ZoneName timeZone={event.timeZone} at={event.startsAt} /></span>
      {event.status !== 'confirmed' && <Tag look={event.status}>{common(event.status)}</Tag>}
    </h3>
  )
}

const looks = { message: 'stop', unreached: 'stop', declined: 'stop', replace: 'stop', clash: 'stop', overlap: 'wait', waiting: 'wait' } as const

async function CauseRow({ event, cause, onItsPage }: { event: AttentionEvent; cause: Cause; onItsPage: boolean }) {
  const t = await getTranslations('crew.attention')
  const crew = await getTranslations('crew')
  const format = await getFormatter()
  const range = (s: { startsAt: Date; endsAt: Date }) => formatRange(s.startsAt, s.endsAt, event.timeZone)
  /** New and old times, each with its clock if that changed */
  const moved = (shift: Parameters<typeof range>[0], old: Extract<Cause, { kind: 'message' }>['changes'][number]['old']) => ({
    range: old?.timeZone ? formatRangeWithZone(shift.startsAt, shift.endsAt, event.timeZone) : range(shift),
    old: old?.timeZone ? formatRangeWithZone(old.startsAt, old.endsAt, old.timeZone) : old ? range(old) : '',
  })
  const b = (chunks: ReactNode) => <b className="font-medium">{chunks}</b>
  const page = onItsPage ? '' : `/events/${event.id}`
  const openShift = (shift: { id: string; name: string }) => (
    <ButtonLink size="small" variant="secondary" href={`${page}#shift-${shift.id}`} aria-label={t('seeShiftNamed', { name: shift.name })}>{t('seeShift')}</ButtonLink>
  )
  const openGear = <ButtonLink size="small" variant="secondary" href={`${page}#gear`} aria-label={t('seeGearOf', { event: event.name })}>{t('seeGear')}</ButtonLink>

  let text: ReactNode
  let action: ReactNode
  switch (cause.kind) {
    case 'declined':
      text = t.rich('declined', { b, name: cause.name, shift: cause.shift.name, range: range(cause.shift) })
      action = openShift(cause.shift)
      break
    case 'waiting':
      text = t.rich('waiting', { b, names: format.list(cause.names), count: cause.names.length, shift: cause.shift.name, range: range(cause.shift) })
      action = openShift(cause.shift)
      break
    case 'overlap': {
      const { overlap: o } = cause
      text = t.rich('overlap', { b, name: o.employeeName, shift: o.shift.name, range: range(o.shift), other: overlapText(crew, o) })
      action = (
        <>
          {openShift(o.shift)}
          <AllowOverlapButton name={o.employeeName} overlap={{ key: o.key, eventId: event.id, shiftId: o.shift.id, employeeId: o.employeeId }} />
        </>
      )
      break
    }
    case 'replace':
      text = t('replace', { item: cause.item, labels: format.list(cause.labels), count: cause.labels.length })
      action = openGear
      break
    case 'clash':
      text = <ClashText clash={cause.clash} event={{ id: event.id, timeZone: event.timeZone, confirmed: false }} />
      action = openGear
      break
    case 'unreached':
      text = t('unreached', { name: cause.name })
      break
    case 'message':
      text = (
        <>
          <p>{t('message', { name: cause.name })} {cause.retrying && <span className="text-soft">{t('messageRetry')}</span>}</p>
          <ul className="mt-1">
            {cause.changes.map(({ change, shift, old }, i) => (
              <li key={i}>
                {change === 'times_changed'
                  ? t.rich('change.times_changed', { b, shift: shift.name, ...moved(shift, old) })
                  : t.rich(`change.${change}`, { b, shift: shift.name, range: change === 'cancelled' || change === 'removed' ? moved(shift, old).old || range(shift) : range(shift) })}
              </li>
            ))}
            {cause.oldPlace && <li>{t.rich('change.location_changed', { b, place: event.place, old: cause.oldPlace })}</li>}
          </ul>
          {cause.phone ? (
            <a href={`tel:${cause.phone.number}`} className="inline-flex tap items-center gap-2 font-medium text-blue hover:underline">
              <Phone aria-hidden className="size-4" />
              {crew('person.call', { phone: cause.phone.text })}
            </a>
          ) : (
            <Link href={`/people/${cause.employeeId}`} className="inline-flex tap items-center font-medium text-blue hover:underline">{t('addPhone')}</Link>
          )}
        </>
      )
      action = <ToldButton notificationIds={cause.notificationIds} name={cause.name} />
  }
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 last:pb-0 sm:grid sm:grid-cols-[7.5rem_minmax(0,1fr)_auto] sm:items-start">
      <div className="max-sm:grow"><Tag look={looks[cause.kind]}>{t(`tag.${cause.kind}`)}</Tag></div>
      <div className="min-w-0 wrap-anywhere max-sm:order-1 max-sm:w-full">{text}</div>
      {action && <div className={cn('flex flex-wrap items-start gap-2 sm:-my-1 sm:justify-end', cause.kind === 'overlap' && 'max-sm:order-1')}>{action}</div>}
    </li>
  )
}
