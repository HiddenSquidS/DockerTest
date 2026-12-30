import { useTranslations } from 'next-intl'
import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { formatDay, formatRange, formatTime, toLocal } from '@/lib/time'
import type { Answer } from './queries'
import { groupByTimes, layoutAxis, type Axis, type Span, type Unit } from './timeline-layout'

export type TimelineProps = {
  timeZone: string
  status: 'tentative' | 'confirmed' | 'cancelled'
  show: Span
  /** The event's gear times; null leaves them out */
  gear: Span | null
  /** `answers`: one per person on the shift. Leave it out where answers are nobody's business. */
  shifts: (Span & { id: string; name: string; answers?: Answer[] })[]
  /** Gear lines with their own times */
  ownTimes: (Span & { name: string; quantity: number })[]
  now: Date
}

const tape: Record<Answer, string> = { accepted: 'bg-go', pending: 'bg-wait', declined: 'bg-stop' }
const ORDER: Answer[] = ['accepted', 'pending', 'declined']

/**
 * The event as bars on one clock: gear, the event itself, every shift with a strip per person in the
 * colour of their answer, and gear with its own times. A plan is hatched, a promise solid. Everything the picture says
 * also stands beside it as text, so the picture itself is hidden from screen readers.
 */
export function Timeline({ timeZone, status, show, gear, shifts, ownTimes, now }: TimelineProps) {
  const t = useTranslations('events.timeline')
  const lines = groupByTimes(ownTimes)
  const axis = layoutAxis([show, ...(gear ? [gear] : []), ...shifts, ...lines], timeZone)
  const nowAt = axis.x(now)

  const answersText = (answers: Answer[]) => {
    if (!answers.length) return t('nobody')
    return ORDER.map((a) => ({ a, count: answers.filter((x) => x === a).length })).filter((x) => x.count).map((x) => t(x.a === 'pending' && status === 'tentative' ? 'notAsked' : x.a, { count: x.count })).join(', ')
  }
  const namesOf = (items: { name: string; quantity: number }[]) => {
    const names = items.map((i) => (i.quantity > 1 ? t('times', { name: i.name, quantity: i.quantity }) : i.name))
    return names.length > 3 ? t('more', { names: names.slice(0, 2).join(', '), count: names.length - 2 }) : names.join(', ')
  }
  const row = (key: string, name: ReactNode, span: Span, bar: ReactNode, note?: string) => (
    <li key={key} className="border-t border-line py-2.5 lg:grid lg:grid-cols-[17rem_1fr] lg:py-0">
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 lg:mb-0 lg:block lg:py-2 lg:pr-4">
        <p className="min-w-0 leading-snug font-medium wrap-anywhere">{name}</p>
        <p className="text-sm text-soft tabular-nums">{formatRange(span.from, span.to, timeZone)}</p>
        {note && <p className="w-full text-sm leading-snug text-soft">{note}</p>}
      </div>
      <Track axis={axis} show={show} nowAt={nowAt}>
        <div className="absolute top-1/2 flex min-w-1 -translate-y-1/2" style={percent(axis.place(span))}>{bar}</div>
      </Track>
    </li>
  )
  const strip = (solid: string, height: string) =>
    <Bar className={cn(height, status === 'tentative' ? 'tentative-fill' : status === 'cancelled' ? 'bg-line' : solid)} />

  return (
    <div>
      <div aria-hidden className={cn('relative tabular-nums text-xs leading-5 mx-3 lg:mr-5 lg:ml-[17rem]', axis.hours.length ? 'lg:h-11' : 'lg:h-6', axis.hours.some((h) => h.narrow) ? 'h-11' : 'h-6')}>
        {axis.days.map((d) => (
          <span key={d.at.getTime()} style={{ left: `${d.x}%` }} className={cn('absolute top-0 font-medium whitespace-nowrap', d.x > 0 && 'pl-1.5', !d.narrow && !d.wide && 'hidden', d.narrow !== d.wide && (d.wide ? 'hidden lg:inline' : 'lg:hidden'))}>
            <DayLabel at={d.at} timeZone={timeZone} unit={axis.unit} />
          </span>
        ))}
        {axis.hours.filter((h) => h.named).map((h, i, { length }) => (
          <span key={h.at.getTime()} style={{ left: `${h.x}%` }} className={cn('absolute top-5 -translate-x-1/2 text-soft tabular-nums', !h.narrow && 'hidden lg:inline', length > 10 && i % 2 && 'lg:hidden xl:inline')}>
            {formatTime(h.at, timeZone)}
          </span>
        ))}
      </div>
      <ul>
        {row('show', t('show'), show, strip('bg-blue', 'h-6 rounded-input'))}
        {gear && row('gear', t('gear'), gear, strip('bg-gear', 'h-2.5'))}
        {shifts.map((s) => row(s.id, s.name, s, <ShiftBar status={status} answers={s.answers} />, s.answers && answersText(s.answers)))}
        {lines.map((l) => row(`${l.from.getTime()}-${l.to.getTime()}`, namesOf(l.items), l, strip('bg-gear', 'h-2.5'), t('gearOwn')))}
      </ul>
      {nowAt !== null && (
        <div aria-hidden className="relative h-5 tabular-nums text-sm font-medium mx-3 lg:mr-5 lg:ml-[17rem]">
          <span className={cn('absolute top-0.5 whitespace-nowrap', nowAt > 50 ? '-translate-x-full pr-1' : 'pl-1')} style={{ left: `${nowAt}%` }}>{t('now', { time: formatTime(now, timeZone) })}</span>
        </div>
      )}
    </div>
  )
}

/** "Fri 11", with the month where there is room; "14 Jun" for a week, "Jun" or "Jun 2028" for a month, "2028" for a year. */
function DayLabel({ at, timeZone, unit }: { at: Date; timeZone: string; unit: Unit }) {
  const [weekday, day, month, year] = formatDay(at, timeZone).split(' ')
  if (unit === 'year') return toLocal(at, timeZone).slice(0, 4)
  if (unit === 'month') return [month, year].filter(Boolean).join(' ')
  if (unit === 'week') return `${day} ${month}`
  return <>{weekday} {day}<span className="hidden xl:inline"> {month}</span></>
}

const percent = ({ left, width }: { left: number; width: number }): CSSProperties => ({ left: `${left}%`, width: `${width}%` })
const Bar = ({ className }: { className: string }) => <span className={cn('w-full rounded-full', className)} />

/** One strip per person; from nine people on, one per answer, as high as its share. */
function ShiftBar({ status, answers = [] }: { status: TimelineProps['status']; answers?: Answer[] }) {
  const height = Math.min(40, Math.max(10, answers.length * 8))
  if (status !== 'confirmed') return <span className={cn('w-full rounded-input', status === 'tentative' ? 'tentative-fill' : 'bg-line')} style={{ height }} />
  if (!answers.length) return <span className="w-full rounded-input border-2 border-blue bg-paper" style={{ height }} />
  const strips = ORDER.flatMap((a) => {
    const count = answers.filter((x) => x === a).length
    return answers.length > 8 ? (count ? [{ a, grow: count }] : []) : Array.from({ length: count }, () => ({ a, grow: 1 }))
  })
  return (
    <span className="flex w-full flex-col gap-0.5" style={{ height }}>
      {strips.map((s, i) => <span key={i} className={cn('rounded-input', tape[s.a])} style={{ flexGrow: s.grow }} />)}
    </span>
  )
}

/** One row of the picture: lines at midnight (or at weeks, months and years) and at the hours, the time of the event as a beam behind, and now. */
function Track({ axis, show, nowAt, children }: { axis: Axis; show: Span; nowAt: number | null; children: ReactNode }) {
  return (
    <div aria-hidden className="relative min-h-10 mx-3 lg:mr-5 lg:ml-0 lg:min-h-14">
      <div className="absolute inset-y-0 bg-blue-pale/40" style={percent(axis.place(show))} />
      {axis.hours.map((h) => <span key={h.at.getTime()} className={cn('absolute inset-y-0 w-px bg-line', !h.narrow && 'hidden lg:block')} style={{ left: `min(${h.x}%, calc(100% - 1px))` }} />)}
      {axis.days.slice(1).map((d) => <span key={d.at.getTime()} className="absolute inset-y-0 w-px bg-soft/40" style={{ left: `${d.x}%` }} />)}
      {children}
      {nowAt !== null && <span className="absolute inset-y-0 z-10 -ml-px w-0.5 bg-ink" style={{ left: `${nowAt}%` }} />}
    </div>
  )
}
