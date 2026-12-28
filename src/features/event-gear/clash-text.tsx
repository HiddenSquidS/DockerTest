'use client'
import { useTranslations } from 'next-intl'
import Link from '@/components/link'
import { cn } from '@/lib/cn'
import { formatRange } from '@/lib/time'
import type { ClashGroup } from './groups'
import type { EventInfo } from './section'

type ClashEvent = Pick<EventInfo, 'id' | 'timeZone' | 'confirmed'>

/**
 * One problem in words: which gear, which event has it, and when. `inRow`: the item's name is already on the row.
 * `tagged`: a tag beside it already says that the gear is out of service, retired or archived.
 */
export function ClashText({ clash, event, inRow, tagged }: { clash: ClashGroup; event: ClashEvent; inRow?: boolean; tagged?: boolean }) {
  const t = useTranslations('gear.clash')
  const labels = clash.labels.join(', ')
  const who = !labels ? clash.itemName : inRow ? labels : `${clash.itemName} ${labels}`
  const count = clash.labels.length
  const [other] = clash.others
  const about = (o: ClashGroup['others'][number]) => ({
    quantity: o.quantity ?? 0,
    times: formatRange(o.outAt, o.backAt, event.timeZone),
    seen: o.id ? 'yes' : 'no',
    event: () => <Link href={`/events/${o.id}`} className="font-medium text-blue underline underline-offset-2">{o.name}</Link>,
  })

  const archived = clash.state === 'archived' && (clash.problem === 'not_in_service' || !labels)
  if (archived || clash.problem === 'not_in_service') {
    const state = tagged ? '' : `${inRow && !labels ? t('itIsArchived') : t('state', { who, count: count || 1, state: clash.state })} `
    return state + (archived ? t('archived', { count: count || 1 }) : t(event.confirmed ? 'notInService' : 'notInServicePlan', { who: tagged ? who : t('it', { count: count || 1 }) }))
  }
  if (labels && other) {
    if (other.id === event.id) return t('twice', { who, count })
    return t.rich(clash.problem === 'booked' ? 'booked' : 'wanted', { who, count, ...about(other) })
  }
  const amounts = { who: inRow ? 'none' : who, planned: clash.planned ?? 0, left: clash.left ?? 0, stock: clash.stock ?? 0, others: clash.others.length }
  const short = clash.problem === 'too_few'
  return (
    <>
      {t(short ? 'tooFew' : 'wantedPieces', amounts)}
      {clash.others.map((o) => <span key={`${o.id ?? o.hidden}${+o.outAt}${+o.backAt}`} className="block">{t.rich(short ? 'alsoBooked' : 'alsoPlanned', about(o))}</span>)}
    </>
  )
}

/** The same as a list, with a row for each problem. */
export function ClashList({ clashes, event, className }: { clashes: ClashGroup[]; event: ClashEvent; className?: string }) {
  return (
    <ul className={cn('divide-y divide-line', className)}>
      {clashes.map((clash) => (
        <li key={clash.key} className="py-2.5 wrap-anywhere sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-4">
          <p className="font-medium">{clash.itemName}</p>
          <div className="min-w-0"><ClashText clash={clash} event={event} inRow /></div>
        </li>
      ))}
    </ul>
  )
}
