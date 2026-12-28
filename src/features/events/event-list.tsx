import { TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import Link from '@/components/link'
import { Tag } from '@/components/ui/feedback'
import { cn } from '@/lib/cn'
import { formatDay, formatRange, toLocal } from '@/lib/time'
import type { CalendarEvent, ListedEvent } from './queries'

type Row = CalendarEvent & Partial<Omit<ListedEvent, keyof CalendarEvent>>

const tile = { tentative: 'tentative-fill', confirmed: 'bg-congo text-white', cancelled: 'bg-line text-soft', gearStillOut: 'bg-wait text-ink' }
const monthOf = (e: Row) => toLocal(e.starts_at, e.time_zone).slice(0, 7)
const monthName = (month: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00Z`))

/** Events by month: the day as a tile that is solid for a promise and hatched for a plan, then what, where, and the crew. */
export function EventList({ events, headings = true }: { events: Row[]; headings?: boolean }) {
  const months = [...new Set(events.map(monthOf))]
  return (
    <div className="grid gap-6">
      {months.map((month) => (
        <section key={month}>
          {headings && <h2 className="mb-2 text-xl">{monthName(month)}</h2>}
          <ul className="divide-y divide-line rounded-panel bg-paper">
            {events.filter((e) => monthOf(e) === month).map((e) => <EventRow key={e.id} event={e} />)}
          </ul>
        </section>
      ))}
    </div>
  )
}

function EventRow({ event: e }: { event: Row }) {
  const t = useTranslations('events.list')
  const status = useTranslations('common.status')
  const [weekday, day, month] = formatDay(e.starts_at, e.time_zone).split(' ')
  const now = new Date()
  const running = e.status === 'confirmed' && !e.closed && !e.gear_still_out && e.starts_at <= now && e.ends_at > now
  const range = formatRange(e.starts_at, e.ends_at, e.time_zone)
  const oneDay = toLocal(e.starts_at, e.time_zone).slice(0, 10) === toLocal(e.ends_at, e.time_zone).slice(0, 10)
  return (
    <li className="relative flex items-center gap-4 p-3 first:rounded-t-panel last:rounded-b-panel focus-within:bg-floor/70 hover:bg-floor/70 sm:px-4">
      <div aria-hidden className={cn('grid h-17 w-14 shrink-0 content-center justify-items-center rounded-control border-[1.5px] border-transparent font-condensed leading-none', tile[e.gear_still_out ? 'gearStillOut' : e.status])}>
        <span className="text-sm">{weekday}</span>
        <span className="text-2xl leading-7 font-bold tabular-nums">{day}</span>
        <span className="text-sm">{month}</span>
      </div>
      <div className="min-w-0 flex-1 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,15rem)] lg:items-center lg:gap-4">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link href={`/events/${e.id}`} className={cn('text-lg leading-snug font-semibold break-words after:absolute after:inset-0', e.status === 'cancelled' && 'line-through')}>{e.name}</Link>
            {e.gear_still_out && <Tag look="wait">{status('gearStillOut')}</Tag>}
            {running && <Tag look="go">{t('running')}</Tag>}
            {e.status !== 'confirmed' && <Tag look={e.status}>{e.closed && e.status === 'tentative' ? t('neverConfirmed') : status(e.status)}</Tag>}
          </p>
          <p className="font-condensed text-lg leading-snug"><span className="sr-only">{oneDay ? `${range.split(' ').slice(0, -1).join(' ')} ` : ''}</span>{oneDay ? range.split(' ').at(-1) : range}</p>
          <p className="leading-snug break-words text-soft">{e.place}</p>
        </div>
        {e.accepted !== undefined && <Crew event={e} />}
      </div>
    </li>
  )
}

/** How the crew stands, and whether gear needs attention. A word stands beside every colour. */
function Crew({ event: e }: { event: Row }) {
  const t = useTranslations('events.list')
  if (e.status === 'cancelled') return null
  const tentative = e.status === 'tentative'
  const parts = [
    { count: e.accepted!, look: 'bg-go', text: t('accepted', { count: e.accepted! }) },
    { count: e.waiting!, look: tentative ? 'tentative-fill border' : 'bg-wait', text: t(tentative ? 'notAsked' : 'waiting', { count: e.waiting! }) },
    { count: e.declined!, look: 'bg-stop', text: t('declined', { count: e.declined! }) },
  ].filter((p) => p.count)
  return (
    <ul className="mt-1 flex flex-wrap gap-x-4 text-base lg:mt-0 lg:block">
      {parts.map((p) => <li key={p.look} className="flex items-center gap-2"><span aria-hidden className={cn('h-2 w-4 rounded-xs', p.look)} />{p.text}</li>)}
      {!parts.length && !e.closed && !e.gear_still_out && <li className="text-soft">{t('noCrew')}</li>}
      {e.gear_problem && <li className="flex items-center gap-1.5 font-semibold text-stop"><TriangleAlert aria-hidden className="size-4" />{t('gearProblem')}</li>}
    </ul>
  )
}
