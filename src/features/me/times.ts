import { formatDateTime, formatDay, formatTime, toLocal } from '@/lib/time'

const DAY = 24 * 60 * 60 * 1000

/** "13:00–17:00", or with the day of the end if that is another one */
export function hours(from: string, to: string, timeZone: string): string {
  const [start, end] = [new Date(from), new Date(to)]
  const sameDay = toLocal(start, timeZone).slice(0, 10) === toLocal(end, timeZone).slice(0, 10)
  return sameDay ? `${formatTime(start, timeZone)}–${formatTime(end, timeZone)}` : `${formatTime(start, timeZone)} – ${formatDateTime(end, timeZone)}`
}

/** Which heading a shift belongs under, on the event's own calendar */
export function relativeDay(at: string, timeZone: string, now: number): { key: 'today' | 'tomorrow' | null; day: string } {
  const date = (ms: number) => toLocal(new Date(ms), timeZone).slice(0, 10)
  const that = date(Date.parse(at))
  return { key: that === date(now) ? 'today' : that === date(now + DAY) ? 'tomorrow' : null, day: formatDay(new Date(at), timeZone) }
}
