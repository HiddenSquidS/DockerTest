import { useTranslations } from 'next-intl'
import Link from '@/components/link'
import { Tag } from '@/components/ui/feedback'
import { ZoneNote } from '@/components/zone-note'
import { formatRange } from '@/lib/time'
import type { PersonShift } from './queries'

const looks = { notAsked: 'plain', pending: 'wait', accepted: 'go', declined: 'stop' } as const

export function ShiftList({ shifts }: { shifts: PersonShift[] }) {
  const t = useTranslations('people.shifts')
  const common = useTranslations('common')
  return (
    <ul className="divide-y divide-line">
      {shifts.map((s) => (
        <li key={s.id} className="relative flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5 py-3 hover:bg-floor">
          <div className="min-w-0 flex-1 basis-60">
            <p className="num font-condensed text-lg font-semibold">{formatRange(s.starts_at, s.ends_at, s.time_zone)}</p>
            <Link href={`/events/${s.event_id}`} className="font-medium break-words text-congo hover:underline after:absolute after:inset-0">{s.event_name}</Link>
            <p className="break-words text-soft">{s.duty ? t('duty', { shift: s.name, duty: s.duty }) : s.name}</p>
            <ZoneNote timeZone={s.time_zone} at={s.starts_at} />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {s.event_status !== 'confirmed' && <Tag look={s.event_status}>{common(`status.${s.event_status}`)}</Tag>}
            <Tag look={looks[s.answer]}>{common(`response.${s.answer}`)}</Tag>
          </div>
        </li>
      ))}
    </ul>
  )
}
