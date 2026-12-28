import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { cn } from '@/lib/cn'
import { formatRange } from '@/lib/time'
import type { Clash, Overlap } from './problems'

const eventLink = (id: string) => {
  const EventLink = (chunks: React.ReactNode) => <Link href={`/events/${id}`} className="font-semibold underline underline-offset-2">{chunks}</Link>
  return EventLink
}

/** What is wrong with which gear, and because of which event and when. Units with the same problem share a row. */
export function ClashList({ clashes, eventId, timeZone, className }: { clashes: Clash[]; eventId: string; timeZone: string; className?: string }) {
  const t = useTranslations('events.clash')
  const groups = new Map<string, Clash[]>()
  for (const c of clashes) {
    // A bulk line has one row per event that holds some of it; units of one item in the same trouble go together.
    const key = c.asset_label ? [c.item_name, c.problem, c.other_event_id, c.other_out_at?.getTime(), c.other_back_at?.getTime()].join() : c.line_id
    groups.set(key, [...(groups.get(key) ?? []), c])
  }
  const reason = (c: Clash) => {
    const other = c.other_event_id && c.other_out_at && c.other_back_at ? { event: eventLink(c.other_event_id), name: c.other_event_name!, times: formatRange(c.other_out_at, c.other_back_at, timeZone) } : null
    if (c.problem === 'not_in_service') return t('not_in_service')
    if (!other) return null
    if (c.asset_label === null) return t.rich('holds', other)
    if (c.problem === 'also_tentative') return t.rich('also', other)
    return c.other_event_id === eventId ? t('bookedTwice') : t.rich('booked', other)
  }
  return (
    <ul className={cn('divide-y divide-line', className)}>
      {[...groups.entries()].map(([key, group]) => {
        const [first] = group as [Clash, ...Clash[]]
        const labels = [...new Set(group.flatMap((c) => c.asset_label ?? []))]
        const bulk = first.asset_label === null
        return (
          <li key={key} className="py-2.5 sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:gap-4">
            <p className="font-semibold break-words">
              {first.item_name} {labels.length > 0 && <span className="font-condensed font-normal text-soft">{labels.join(', ')}</span>}
            </p>
            <div className="min-w-0 break-words">
              {bulk && <p>{t(first.problem === 'too_few' ? 'too_few' : 'alsoFew', { needed: first.needed!, stock: first.stock! })}</p>}
              {(bulk ? group : [first]).map((c, i) => <p key={i} className={cn(bulk && 'text-soft')}>{reason(c)}</p>)}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

export function OverlapList({ overlaps, eventId, timeZone, className }: { overlaps: Overlap[]; eventId: string; timeZone: string; className?: string }) {
  const t = useTranslations('events.overlap')
  return (
    <ul className={cn('divide-y divide-line', className)}>
      {overlaps.map((o) => {
        const here = o.other_event_id === eventId
        const notes = [o.other_tentative && !here && t('tentative'), o.agreed && t('agreed')].filter(Boolean)
        return (
          <li key={o.key} className="py-2.5 break-words">
            <p>{t.rich('row', { person: o.person, shift: o.shift, times: formatRange(o.from, o.to, timeZone), b: (chunks) => <strong>{chunks}</strong> })}</p>
            <p>
              {here
                ? t('otherHere', { shift: o.other_shift, times: formatRange(o.other_from, o.other_to, timeZone) })
                : t.rich('other', { shift: o.other_shift, name: o.other_event, times: formatRange(o.other_from, o.other_to, timeZone), event: eventLink(o.other_event_id) })}
              {notes.length > 0 && <span className="text-soft"> ({notes.join('; ')})</span>}
            </p>
          </li>
        )
      })}
    </ul>
  )
}
