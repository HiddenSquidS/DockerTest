'use client'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { cn } from '@/lib/cn'
import { formatRange } from '@/lib/time'
import type { ClashGroup } from './groups'
import type { EventInfo } from './section'

type ClashEvent = Pick<EventInfo, 'id' | 'timeZone' | 'confirmed'>

/** One problem in words: which gear, which event has it, and when. `inRow`: the item's name is already on the row. */
export function ClashText({ clash, event, inRow }: { clash: ClashGroup; event: ClashEvent; inRow?: boolean }) {
  const t = useTranslations('gear.clash')
  const labels = clash.labels.join(', ')
  const who = !labels ? clash.itemName : inRow ? labels : `${clash.itemName} ${labels}`
  const count = clash.labels.length
  const [other] = clash.others
  const about = (o: ClashGroup['others'][number]) => ({
    times: formatRange(o.outAt, o.backAt, event.timeZone),
    event: () => <Link href={`/events/${o.id}`} className="font-semibold underline underline-offset-2">{o.name}</Link>,
  })

  if (clash.problem === 'not_in_service') return event.confirmed ? t('notInService', { who, count }) : t('notInServicePlan', { who, count })
  if (labels && other) {
    if (other.id === event.id) return t('twice', { who, count })
    return t.rich(clash.problem === 'booked' ? 'booked' : 'wanted', { who, count, ...about(other) })
  }
  const short = clash.problem === 'too_few'
  const [needed, stock, planned] = [clash.needed ?? 0, clash.stock ?? 0, clash.planned ?? 0]
  return (
    <>
      {!inRow && `${clash.itemName}: `}
      {t(short ? 'tooFew' : 'wantedPieces', { left: Math.max(0, planned - (needed - stock)), stock, planned })}
      {clash.others.map((o) => <span key={`${o.id}${+o.outAt}${+o.backAt}`} className="block">{t.rich(short ? 'has' : 'plans', { quantity: o.quantity ?? 0, ...about(o) })}</span>)}
    </>
  )
}

/** The same as a list, with a row for each problem. */
export function ClashList({ clashes, event, className }: { clashes: ClashGroup[]; event: ClashEvent; className?: string }) {
  return (
    <ul className={cn('divide-y divide-line', className)}>
      {clashes.map((clash) => (
        <li key={clash.key} className="py-2.5 break-words sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-4">
          <p className="font-semibold">{clash.itemName}</p>
          <div className="min-w-0"><ClashText clash={clash} event={event} inRow /></div>
        </li>
      ))}
    </ul>
  )
}
