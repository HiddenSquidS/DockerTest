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
import type { EventStatus } from './queries'

/** Times are clock times of each event, "2027-01-05T18:00". */
export type MonthEvent = { id: string; name: string; place: string; status: EventStatus; statusText: string; start: string; end: string }

const look: Record<EventStatus, string> = {
  tentative: 'tentative-fill',
  confirmed: 'border-[1.5px] border-congo bg-congo text-white',
  cancelled: 'border-[1.5px] border-line bg-line text-soft line-through',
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
        events={events.map((e) => ({ id: e.id, title: e.name, start: e.start, end: e.end, url: `/events/${e.id}`, contrastColor: e.status === 'confirmed' ? 'white' : 'var(--color-ink)', extendedProps: { status: e.status, statusText: e.statusText, place: e.place } }))}
        eventClass={({ event }) => look[event.extendedProps.status as EventStatus]}
        eventContent={({ event, timeText }) => (
          <span title={event.title} className="line-clamp-2 min-w-0 px-1.5 text-sm break-words max-sm:h-2.5">
            {timeText && <span className="max-sm:sr-only font-condensed tabular-nums">{timeText} </span>}
            <span className="font-medium max-sm:sr-only">{event.title}</span>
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
