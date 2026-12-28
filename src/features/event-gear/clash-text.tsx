'use client'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { formatRange } from '@/lib/time'
import type { ClashGroup } from './groups'
import type { EventInfo } from './section'

/** One problem in words: which gear, which event has it, and when. `inRow`: the item's name is already on the row. */
export function ClashText({ clash, event, inRow }: { clash: ClashGroup; event: EventInfo; inRow?: boolean }) {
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
  const amounts = { who, needed: clash.needed ?? 0, stock: clash.stock ?? 0 }
  const short = clash.problem === 'too_few'
  return (
    <>
      {short ? t(inRow ? 'tooFewHere' : 'tooFew', amounts) : t(inRow ? 'wantedPiecesHere' : 'wantedPieces', amounts)}
      {clash.others.map((o) => <span key={o.id + o.outAt.getTime()} className="block">{t.rich(short ? 'alsoBooked' : 'alsoPlanned', about(o))}</span>)}
    </>
  )
}
