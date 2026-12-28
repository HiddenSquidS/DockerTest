import Link from '@/components/link'
import { useTranslations } from 'next-intl'
import { cn } from '@/lib/cn'
import { formatRange } from '@/lib/time'
import type { Overlap } from './overlaps'
import { overlapText } from './overlap-text'

/** Who is on two shifts at once, and on which. The other event is a link, if this person may see it. */
export function OverlapList({ overlaps, className }: { overlaps: Overlap[]; className?: string }) {
  const t = useTranslations('crew')
  return (
    <ul className={cn('divide-y divide-line', className)}>
      {overlaps.map((o) => (
        <li key={o.key} className="py-3 wrap-anywhere">
          <p className="font-medium">{o.employeeName}</p>
          <ul className="mt-1 list-disc pl-5">
            <li>{t('overlap.shift', { shift: o.shift.name, range: formatRange(o.shift.startsAt, o.shift.endsAt, o.shift.timeZone) })}</li>
            <li>{o.other.eventId === o.shift.eventId || !o.other.href ? overlapText(t, o) : <Link href={o.other.href} className="text-blue underline underline-offset-2">{overlapText(t, o)}</Link>}</li>
          </ul>
        </li>
      ))}
    </ul>
  )
}
