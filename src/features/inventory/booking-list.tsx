import { useTranslations } from 'next-intl'
import { Fragment } from 'react'
import Link from '@/components/link'
import { Tag } from '@/components/ui/feedback'
import { ZoneNote } from '@/components/zone-note'
import { cn } from '@/lib/cn'
import { formatRange } from '@/lib/time'
import { groupBookings, type BookingLine } from './bookings'

const SHOWN = 8

/** Events that have an item or unit booked: when, which event, and how much of it. */
export function BookingList({ lines, now, className }: { lines: BookingLine[]; now?: Date; className?: string }) {
  const t = useTranslations('inventory.bookings')
  const status = useTranslations('common.status')
  const state = useTranslations('inventory.status')
  return (
    <ul className={cn('divide-y divide-line', className)}>
      {groupBookings(lines).map((b) => (
        <li key={b.key} className="grid gap-1 py-3 first:pt-0 last:pb-0">
          <time dateTime={b.gearOutAt.toISOString()} className="tabular-nums font-medium text-balance">{formatRange(b.gearOutAt, b.gearBackAt, b.timeZone)}</time>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {b.eventId ? <Link href={`/events/${b.eventId}`} className="tap-text min-w-0 font-medium wrap-anywhere text-blue underline-offset-2 hover:underline">{b.eventName}</Link> : <span>{t('anotherEvent')}</span>}
            {b.calledOff ? <Tag look="gearStillOut">{status('gearStillOut')}</Tag> : <Tag look={b.status}>{status(b.status)}</Tag>}
            {now && b.gearOutAt <= now && !b.calledOff && <Tag>{t('now')}</Tag>}
          </div>
          <p className="text-soft">
            {b.labels.length === 0 && t('pieces', { count: b.quantity })}
            {b.labels.length > 1 && `${t('units', { count: b.labels.length })}: `}
            {b.labels.slice(0, SHOWN).map((label, i) => (
              <Fragment key={label}><span className="inline-block max-w-full wrap-anywhere">{label}{i < b.labels.length - 1 && ','}</span> </Fragment>
            ))}
            {b.labels.length > SHOWN && t('moreLabels', { count: b.labels.length - SHOWN })}
          </p>
          {b.unusable.map((u) => <Tag key={u.state} look="stop" className="justify-self-start whitespace-normal">{[state(u.state), u.labels.length < b.labels.length && u.labels.join(', ')].filter(Boolean).join(': ')}</Tag>)}
          <ZoneNote timeZone={b.timeZone} at={b.gearOutAt} />
        </li>
      ))}
    </ul>
  )
}
