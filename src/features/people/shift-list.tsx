import { useTranslations } from 'next-intl'
import Link from '@/components/link'
import { Tag } from '@/components/ui/feedback'
import { ZoneNote } from '@/components/zone-note'
import { formatRange } from '@/lib/time'
import type { HiddenShift, PersonShift } from './queries'

const looks = { notAsked: 'plain', pending: 'wait', accepted: 'go', declined: 'stop' } as const

/** `elsewhere`: on events the reader does not see, only as times when the person is busy */
export function ShiftList({ shifts, elsewhere = [] }: { shifts: PersonShift[]; elsewhere?: HiddenShift[] }) {
  const t = useTranslations('people.shifts')
  const common = useTranslations('common')
  const all = [...shifts, ...elsewhere].sort((a, b) => a.starts_at.getTime() - b.starts_at.getTime())
  return (
    <ul className="divide-y divide-line">
      {all.map((s, i) => s.id === undefined ? (
        <li key={i} className="py-3">
          <p className="num font-medium">{formatRange(s.starts_at, s.ends_at, s.time_zone)}</p>
          <p className="text-soft">{t('elsewhere')}</p>
          <ZoneNote timeZone={s.time_zone} at={s.starts_at} />
        </li>
      ) : (
        <li key={s.id} className="relative flex flex-wrap items-start justify-between gap-x-4 gap-y-1.5 py-3 hover:bg-floor">
          <div className="min-w-0 flex-1 basis-60">
            <p className="num font-medium">{formatRange(s.starts_at, s.ends_at, s.time_zone)}</p>
            <Link href={`/events/${s.event_id}`} className="font-medium wrap-anywhere text-blue hover:underline after:absolute after:inset-0">{s.event_name}</Link>
            <p className="wrap-anywhere text-soft">{s.duty ? t('duty', { shift: s.name, duty: s.duty }) : s.name}</p>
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
