'use client'
import FullCalendar from '@fullcalendar/react'
import dayGrid from '@fullcalendar/react/daygrid'
import '@fullcalendar/react/skeleton.css'
import classicTheme from '@fullcalendar/react/themes/classic'
import '@fullcalendar/react/themes/classic/theme.css'
import './month-view.css'
import { useRouter } from 'next/navigation'
import { useTransition, type MouseEvent } from 'react'
import { Loading } from '@/components/loading'
import { ZoneName } from '@/components/zone-note'
import { cn } from '@/lib/cn'
import { eventOn, NEXT_DAY_FROM, rowId } from './month-day'
import type { CalledOffMark, EventStatus } from './queries'

type Look = EventStatus | CalledOffMark
/** `start` and `end` are clock times of each event, "2027-01-05T18:00"; `at` is the moment it starts. */
export type MonthEvent = { id: string; name: string; place: string; look: Look; statusText: string; timeZone: string; at: Date; start: string; end: string }

/** The calendar's theme draws the background itself, so it is given the colours; a class would lose. */
const looks: Record<Look, { color: string; contrastColor: string; className?: string }> = {
  tentative: { color: 'var(--color-field)', contrastColor: 'var(--color-ink)', className: 'tentative-fill' },
  confirmed: { color: 'var(--color-blue-pale)', contrastColor: 'var(--color-blue-deep)', className: 'confirmed' },
  cancelled: { color: 'var(--color-floor)', contrastColor: 'var(--color-soft)', className: 'off' },
  gearStillOut: { color: 'var(--color-wait-pale)', contrastColor: 'var(--color-wait-ink)', className: 'still-out' },
  calledOff: { color: 'var(--color-floor)', contrastColor: 'var(--color-soft)', className: 'off' },
}

/**
 * One month as a grid. Moving between months is ordinary navigation, done by the page around it. On phones the bars are
 * too thin for a finger, so a whole day is what is tapped: it leads to that day in the list below the grid.
 */
export function MonthView({ month, today, events, label }: { month: string; today: string; events: MonthEvent[]; label: string }) {
  const router = useRouter()
  const [opening, start] = useTransition()
  const tapDay = (e: MouseEvent) => {
    // By place: the bar of an event that goes on belongs to the cell of its first day.
    const day = document.elementsFromPoint(e.clientX, e.clientY).find((element) => element.matches('[role=cell][data-date]'))?.getAttribute('data-date')
    const event = day && window.matchMedia('(width < 40rem)').matches && eventOn(events, day)
    if (!event) return
    const row = document.getElementById(rowId(event.id))
    if (!row) return start(() => router.push(`/events/${event.id}`)) // a day beside this month, which the list does not have
    row.scrollIntoView({ block: 'center' })
    row.querySelector('a')?.focus({ preventScroll: true })
  }
  return (
    <>
      {/* The list below has the same as links, for the keyboard and for screen readers. */}
      <div role="region" aria-label={label} className="month-grid" onClick={tapDay}>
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
          aspectRatio={1.35} // month-view.css counts with it
          scopeClass="month-view" // also around the window of "+N more", which stands outside the grid
          popoverClass="more-window"
          rowMoreLinkClass="more"
          dayRowClass="week"
          fixedWeekCount={false}
          eventDisplay="block"
          dayMaxEvents={4}
          nextDayThreshold={NEXT_DAY_FROM}
          eventTimeFormat={{ hour: '2-digit', minute: '2-digit', hour12: false }}
          events={events.map((e) => ({ id: e.id, title: e.name, start: e.start, end: e.end, url: `/events/${e.id}`, ...looks[e.look], extendedProps: { cancelled: e.look === 'cancelled', statusText: e.statusText, place: e.place, timeZone: e.timeZone, at: e.at } }))}
          eventContent={({ event, timeText, isStart, isEnd }) => (
            <span data-event={cn(!isStart && 'goes-on-before', !isEnd && 'goes-on-after')} title={event.title} className="line-clamp-2 has-[[data-zone]]:line-clamp-3 min-w-0 px-1.5 text-sm wrap-anywhere max-sm:h-2.5 sm:py-0.5">
              {timeText && <span className="max-sm:sr-only tabular-nums">{timeText}<ZoneName timeZone={event.extendedProps.timeZone} at={event.extendedProps.at} /> </span>}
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
      </div>
      {opening && <Loading />}
    </>
  )
}
