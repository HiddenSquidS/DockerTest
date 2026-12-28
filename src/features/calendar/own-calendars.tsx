'use client'
import { useFormatter, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { loaded } from '@/lib/send-action'
import { formatRange, formatTime, toLocal } from '@/lib/time'
import { busyTimes } from './actions'
import type { BusyAnswer } from './busy'

/** Someone a form offers. `sharesBusy`: agreed that planners see when they are busy */
type Person = { id: string; name: string; sharesBusy: boolean }
type Shift = { id: string; startsAt: Date; endsAt: Date }

/**
 * When the people of a form are busy in their own calendars (FR-CAL-3). Asked once when the form opens, which does not wait
 * for it. null until it is known.
 */
export function useOwnCalendars(eventId: string, shifts: Shift[], people: Person[]): BusyAnswer | null {
  const [answer, setAnswer] = useState<BusyAnswer | null>(null)
  const [asked] = useState(() => ({ eventId, shiftIds: shifts.map((s) => s.id), sharers: people.filter((p) => p.sharesBusy).map((p) => p.id) }))
  useEffect(() => {
    const { sharers, ...input } = asked
    if (!sharers.length) return
    let isOpen = true
    void loaded(busyTimes(input)).then((result) => isOpen && setAnswer(result.ok ? result.data : { busy: [], unchecked: sharers }))
    return () => void (isOpen = false)
  }, [asked])
  return answer
}

/** "Busy 14:00–16:00 in their own calendar", on the event's clock. null if they are free, or nothing is known. */
export function ownCalendarNote(answer: BusyAnswer | null, employeeId: string, shift: Shift, timeZone: string) {
  const times = answer?.busy.filter((b) => b.employeeId === employeeId && b.shiftId === shift.id)
  return times?.length ? <BusyNote times={times} shift={shift} timeZone={timeZone} /> : null
}

function BusyNote({ times, shift, timeZone }: { times: { startsAt: Date; endsAt: Date }[]; shift: Shift; timeZone: string }) {
  const t = useTranslations('google.busy')
  const format = useFormatter()
  const day = (at: Date) => toLocal(at, timeZone).slice(0, 10)
  // The day is left out if it is the one the shift is on, as the form shows that already.
  const text = times.map((b) => (day(b.startsAt) === day(shift.startsAt) && day(b.endsAt) === day(shift.startsAt) ? `${formatTime(b.startsAt, timeZone)}–${formatTime(b.endsAt, timeZone)}` : formatRange(b.startsAt, b.endsAt, timeZone)))
  return <span className="num font-medium text-wait-ink">{t('note', { times: format.list(text) })}</span>
}

/** A quiet line if some of these people's calendars could not be read. Planning goes on without them. */
export function OwnCalendarsUnchecked({ answer, people }: { answer: BusyAnswer | null; people: Person[] }) {
  const t = useTranslations('google.busy')
  const names = people.filter((p) => answer?.unchecked.includes(p.id)).map((p) => p.name)
  return <p role="status" className={names.length ? 'mb-3 text-sm text-soft' : 'sr-only'}>{names.length > 0 && t('unchecked', { count: names.length, name: names[0]! })}</p>
}
