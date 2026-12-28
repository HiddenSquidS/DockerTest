'use client'
import FullCalendar from '@fullcalendar/react'
import dayGrid from '@fullcalendar/react/daygrid'
import '@fullcalendar/react/skeleton.css'
import classicTheme from '@fullcalendar/react/themes/classic'
import '@fullcalendar/react/themes/classic/theme.css'
import './month-view.css'
import { useRouter } from 'next/navigation'
import { useTransition } from 'react'
import { Loading } from '@/components/loading'
import { cn } from '@/lib/cn'
import type { CalledOffMark, EventStatus } from './queries'

type Look = EventStatus | CalledOffMark
/** Times are clock times of each event, "2027-01-05T18:00". */
export type MonthEvent = { id: string; name: string; place: string; look: Look; statusText: string; start: string; end: string }

/** The calendar's theme draws the background itself, so it is given the colours; a class would lose. */
const looks: Record<Look, { color: string; contrastColor: string; className?: string }> = {
  tentative: { color: 'var(--color-field)', contrastColor: 'var(--color-ink)', className: 'tentative-fill' },
  confirmed: { color: 'var(--color-blue-pale)', contrastColor: 'var(--color-blue-deep)', className: 'confirmed' },
  cancelled: { color: 'var(--color-floor)', contrastColor: 'var(--color-soft)', className: 'off' },
  gearStillOut: { color: 'var(--color-wait-pale)', contrastColor: 'var(--color-wait-ink)', className: 'still-out' },
  calledOff: { color: 'var(--color-floor)', contrastColor: 'var(--color-soft)', className: 'off' },
}

/** One month as a grid. Moving between months is ordinary navigation, done by the page around it. */
export function MonthView({ month, today, events, label }: { month: string; today: string; events: MonthEvent[]; label: string }) {
  const router = useRouter()
  const [opening, start] = useTransition()
  return (
    <div role="region" aria-label={label} className="month-view">
      <FullCalendar
        key={month}
        plugins={[dayGrid, classicTheme]}
        initialView="dayGridMonth"
        initialDate={`${month}-01`}
        now={`${today}T12:00:00`}
        timeZone="UTC"
        locale="en-gb"
        firstDay={1}
        headerToolbar={false}
        height="auto"
        fixedWeekCount={false}
        eventDisplay="block"
        dayMaxEvents={4}
        nextDayThreshold="06:00:00"
        eventTimeFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
        events={events.map((e) => ({ id: e.id, title: e.name, start: e.start, end: e.end, url: `/events/${e.id}`, ...looks[e.look], extendedProps: { cancelled: e.look === 'cancelled', statusText: e.statusText, place: e.place } }))}
        eventContent={({ event, timeText, isStart, isEnd }) => (
          <span data-event={cn(!isStart && 'goes-on-before', !isEnd && 'goes-on-after')} title={event.title} className="line-clamp-2 min-w-0 px-1.5 text-sm wrap-anywhere max-sm:h-2.5">
            {timeText && <span className="max-sm:sr-only tabular-nums">{timeText} </span>}
            <span className={cn('font-medium max-sm:sr-only', event.extendedProps.cancelled && 'line-through')}>{event.title}</span>
            <span className="sr-only">, {event.extendedProps.place}, {event.extendedProps.statusText}</span>
          </span>
        )}
        eventClick={({ jsEvent, event }) => {
          if (jsEvent.metaKey || jsEvent.ctrlKey || jsEvent.shiftKey) return
          jsEvent.preventDefault()
          start(() => router.push(`/events/${event.id}`))
        }}
      />
      {opening && <Loading />}
    </div>
  )
}
