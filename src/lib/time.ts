import { Temporal } from 'temporal-polyfill'
import common from '#messages/en/common.json'
import { AppError } from './errors'

// Events keep real moments (timestamptz) plus their own time zone. Forms and screens use the local clock of that
// zone, written "2027-03-12T18:00".

/** When clocks go back, a local time happens twice. The form asks which one is meant. */
export type Occurrence = 'earlier' | 'later'

/**
 * Local time in a zone to a moment. Refuses times skipped when clocks go forward (`local_time_missing`), and
 * times that occur twice unless `which` says which one (`local_time_twice`).
 */
export function toInstant(local: string, timeZone: string, which?: Occurrence): Date {
  const { plain, earlier, later } = readClock(local, timeZone)
  if (!earlier.toPlainDateTime().equals(plain)) throw new AppError('local_time_missing', { local })
  if (earlier.epochMilliseconds !== later.epochMilliseconds && !which) throw new AppError('local_time_twice', { local })
  return new Date((which === 'later' ? later : earlier).epochMilliseconds)
}

/** Both moments a local time can mean. A date or a zone that does not exist is `invalid`. */
function readClock(local: string, timeZone: string) {
  try {
    const plain = Temporal.PlainDateTime.from(local)
    return { plain, earlier: plain.toZonedDateTime(timeZone, { disambiguation: 'earlier' }), later: plain.toZonedDateTime(timeZone, { disambiguation: 'later' }) }
  } catch {
    throw new AppError('invalid')
  }
}

/** Moment to the local clock of a zone, "2027-03-12T18:00", as date and time inputs want it. */
export function toLocal(at: Date, timeZone: string): string {
  return Temporal.Instant.fromEpochMilliseconds(at.getTime()).toZonedDateTimeISO(timeZone).toPlainDateTime().toString({ smallestUnit: 'minute' })
}

/** Which of the two a moment is, if its local time occurs twice. Lets a form send back what it was given. */
export function occurrenceOf(at: Date, timeZone: string): Occurrence | undefined {
  const plain = Temporal.PlainDateTime.from(toLocal(at, timeZone))
  const earlier = plain.toZonedDateTime(timeZone, { disambiguation: 'earlier' }).epochMilliseconds
  const later = plain.toZonedDateTime(timeZone, { disambiguation: 'later' }).epochMilliseconds
  if (earlier === later) return undefined
  return at.getTime() >= later ? 'later' : 'earlier'
}

/** Difference between two local times, to move others by the same amount on the local clock. */
export function localShift(from: string, to: string): Temporal.Duration {
  return Temporal.PlainDateTime.from(from).until(Temporal.PlainDateTime.from(to), { largestUnit: 'day' })
}

/** Moves a local time. A result that clocks skip or repeat is reported by toInstant() when it is saved. */
export function addLocal(local: string, by: Temporal.Duration): string {
  return Temporal.PlainDateTime.from(local).add(by).toString({ smallestUnit: 'minute' })
}

const formatters = new Map<string, Intl.DateTimeFormat>()
function format(at: Date, timeZone: string, options: Intl.DateTimeFormatOptions, locale: string) {
  const key = JSON.stringify([locale, timeZone, options])
  let f = formatters.get(key)
  if (!f) formatters.set(key, (f = new Intl.DateTimeFormat(locale, { ...options, timeZone, hourCycle: 'h23' })))
  return f.format(at)
}

const LOCALE = 'en-GB'
const thisYear = (at: Date, timeZone: string) => toLocal(at, timeZone).slice(0, 4) === toLocal(new Date(), timeZone).slice(0, 4)

const day = (at: Date, timeZone: string, year: boolean, locale: string) =>
  format(at, timeZone, { weekday: 'short', day: 'numeric', month: 'short', ...(year && { year: 'numeric' }) }, locale).replaceAll(',', '')

/** "Fri 12 Mar", with the year if it is not the current one */
export const formatDay = (at: Date, timeZone: string, locale = LOCALE) => day(at, timeZone, !thisYear(at, timeZone), locale)

/** "18:00" */
export const formatTime = (at: Date, timeZone: string, locale = LOCALE) => format(at, timeZone, { hour: '2-digit', minute: '2-digit' }, locale)

/** "Fri 12 Mar 18:00" */
export const formatDateTime = (at: Date, timeZone: string, locale = LOCALE) => `${formatDay(at, timeZone, locale)} ${formatTime(at, timeZone, locale)}`

/** "Fri 12 Mar 18:00–23:00", or "Fri 12 Mar 18:00 – Sat 13 Mar 02:00". A year other than the current one stands once, with the last date. */
export function formatRange(from: Date, to: Date, timeZone: string, locale = LOCALE): string {
  const year = !thisYear(from, timeZone) || !thisYear(to, timeZone)
  const [start, end] = [from, to].map((at) => formatTime(at, timeZone, locale))
  const sameDay = toLocal(from, timeZone).slice(0, 10) === toLocal(to, timeZone).slice(0, 10)
  if (sameDay) return `${day(from, timeZone, year, locale)} ${start}–${end}`
  return `${day(from, timeZone, false, locale)} ${start} – ${day(to, timeZone, year, locale)} ${end}`
}

/** "Europe/Skopje" to "Skopje time" */
export const zoneName = (timeZone: string) => common.time.zoneClock.replace('{city}', timeZone.split('/').at(-1)!.replaceAll('_', ' '))

/** "Fri 12 Mar 18:00–23:00 (Skopje time)", where more than one clock is in play */
export const formatRangeWithZone = (from: Date, to: Date, timeZone: string) => `${formatRange(from, to, timeZone)} (${zoneName(timeZone)})`
