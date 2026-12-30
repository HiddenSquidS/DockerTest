import { TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import Link from '@/components/link'
import { Tag } from '@/components/ui/feedback'
import { ZoneName } from '@/components/zone-note'
import { TeamTags } from '@/features/teams/team-fields'
import { cn } from '@/lib/cn'
import { formatDay, formatRange, toLocal } from '@/lib/time'
import { rowId } from './month-day'
import type { CalendarEvent, ListedEvent } from './queries'

type Row = CalendarEvent & Partial<Omit<ListedEvent, keyof CalendarEvent>>

const tile = { tentative: 'border-dashed border-field bg-paper', confirmed: 'border-transparent bg-blue-pale text-blue-deep', cancelled: 'border-line bg-floor text-soft', gearStillOut: 'border-wait/50 bg-wait-pale text-wait-ink', calledOff: 'border-line bg-floor text-soft' }
const monthOf = (e: Row) => toLocal(e.starts_at, e.time_zone).slice(0, 7)
const monthName = (month: string) => new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00Z`))

/** Events by month: the day as a tile that is filled for a promise and with a dashed edge for a plan, then what, where, and the crew. */
export function EventList({ events, headings = true }: { events: Row[]; headings?: boolean }) {
  const months = [...new Set(events.map(monthOf))]
  return (
    <div className="grid gap-6">
      {months.map((month) => (
        <section key={month}>
          {headings && <h2 className="mb-2">{monthName(month)}</h2>}
          <ul className="divide-y divide-line rounded-panel border border-line bg-paper">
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
  const running = e.status === 'confirmed' && !e.closed && !e.mark && e.starts_at <= now && e.ends_at > now
  const range = formatRange(e.starts_at, e.ends_at, e.time_zone)
  const oneDay = toLocal(e.starts_at, e.time_zone).slice(0, 10) === toLocal(e.ends_at, e.time_zone).slice(0, 10)
  return (
    <li id={rowId(e.id)} className="relative flex flex-wrap items-center gap-x-[min(1rem,5vw)] gap-y-2 p-3 first:rounded-t-panel last:rounded-b-panel focus-within:bg-floor/70 hover:bg-floor/70 sm:px-4">
      <div aria-hidden className={cn('grid h-15 w-13 shrink-0 content-center justify-items-center rounded-control border tabular-nums', tile[e.mark ?? e.status])}>
        <span className="text-xs">{weekday}</span>
        <span className="text-lg leading-5 font-medium">{day}</span>
        <span className="text-xs">{month}</span>
      </div>
      <div className="min-w-[min(11rem,100%)] flex-1 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,15rem)] lg:items-center lg:gap-4">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Link href={`/events/${e.id}`} className={cn('min-w-0 text-base leading-snug font-medium wrap-anywhere after:absolute after:inset-0', e.status === 'cancelled' && 'line-through')}>{e.name}</Link>
            {e.mark && <Tag look={e.mark}>{status(e.mark)}</Tag>}
            {running && <Tag look="go">{t('running')}</Tag>}
            {e.status !== 'confirmed' && <Tag look={e.status}>{e.closed && e.status === 'tentative' ? t('neverConfirmed') : status(e.status)}</Tag>}
          </p>
          <p className="tabular-nums"><span className="sr-only">{oneDay ? `${range.split(' ').slice(0, -1).join(' ')} ` : ''}</span>{oneDay ? range.split(' ').at(-1) : range}<ZoneName timeZone={e.time_zone} at={e.starts_at} /></p>
          <p className="leading-snug wrap-anywhere text-soft">{e.place}</p>
          {e.teams.length > 0 && <div className="mt-1.5"><TeamTags teams={e.teams} /></div>}
        </div>
        {e.accepted !== undefined && <Crew event={e} />}
      </div>
    </li>
  )
}

/** How the crew stands, and whether gear needs attention. A word stands beside every colour. */
function Crew({ event: e }: { event: Row }) {
  const t = useTranslations('events.list')
  if (e.status === 'cancelled' || e.mark) return null
  const tentative = e.status === 'tentative'
  const parts = [
    { count: e.accepted!, look: 'bg-go', text: t('accepted', { count: e.accepted! }) },
    { count: e.waiting!, look: tentative ? 'tentative-fill border' : 'bg-wait', text: t(tentative ? 'notAsked' : 'waiting', { count: e.waiting! }) },
    { count: e.declined!, look: 'bg-stop', text: t('declined', { count: e.declined! }) },
  ].filter((p) => p.count)
  return (
    <ul className="mt-1 flex flex-wrap gap-x-4 text-sm lg:mt-0 lg:block">
      {parts.map((p) => <li key={p.look} className="flex items-center gap-2"><span aria-hidden className={cn('size-2 rounded-full', p.look)} />{p.text}</li>)}
      {!parts.length && !e.closed && !e.mark && <li className="text-soft">{t('noCrew')}</li>}
      {e.gear_problem && <li className="flex items-center gap-1.5 font-medium text-stop-ink"><TriangleAlert aria-hidden className="size-4" />{t('gearProblem')}</li>}
    </ul>
  )
}
