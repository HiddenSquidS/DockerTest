import { readLocalTime, writeLocalTime, type LocalTime } from '@/lib/local-time'
import { addLocal, localShift } from '@/lib/time'
import type { NewTimes } from './times'

// The times of a new event while they are typed. What the person has set stays as it is; the rest is worked out from it
// each time, so nothing adds up on the way, also not over the years 0002, 0020 and 0202 that come before 2027.

export type TypedTimes = {
  start: LocalTime
  /** The start without what is empty or half typed: what it said before */
  from: { date: string; time: string }
  /** Only what the person has set of the end, "" for what they have emptied */
  end: { date?: string; time?: string; which?: LocalTime['which'] }
  /** Null: the company's usual gear times. Else those the person has set. */
  gear: { out?: LocalTime; back?: LocalTime } | null
}

// Most jobs are an evening of three hours. Only the date is left to choose.
const usualLength = localShift('2000-01-01T20:00', '2000-01-01T23:00')
const oneDay = localShift('2000-01-01T00:00', '2000-01-02T00:00')
export const untouched: TypedTimes = { start: { local: 'T20:00' }, from: { date: '', time: '20:00' }, end: {}, gear: null }

const split = (at: LocalTime) => at.local.split('T') as [string, string?]
/** Empty in the way of DateTimeInput */
const join = (date: string, time: string) => (date || time ? `${date}T${time}` : '')

export function changeStart(typed: TypedTimes, start: LocalTime): TypedTimes {
  const [date, time = ''] = split(start)
  const next: TypedTimes = {
    ...typed,
    start,
    from: { date: /^[1-9]\d{3}-/.test(date) ? date : typed.from.date, time: time || typed.from.time },
    end: { ...typed.end, date: typed.end.date || undefined, time: typed.end.time || undefined }, // what was emptied can be filled in again
  }
  // Which of two equal clock times was meant holds only for that night.
  return endOf(next).local === endOf(typed).local ? next : { ...next, end: { ...next.end, which: undefined } }
}

export function changeEnd(typed: TypedTimes, end: LocalTime): TypedTimes {
  const [[date, time = ''], [oldDate, oldTime = '']] = [split(end), split(endOf(typed))]
  return { ...typed, end: { date: date === oldDate ? typed.end.date : date, time: time === oldTime ? typed.end.time : time, which: end.which } }
}

/** Three hours after the start, except for what was set. With a time alone it is the next moment the clock shows it. */
function endOf({ from, end }: TypedTimes): LocalTime {
  const usual = addLocal(`${from.date || '2000-01-01'}T${from.time}`, usualLength)
  const time = end.time ?? usual.slice(11)
  const nextDay = time !== '' && time <= from.time
  const day = from.date && (nextDay ? addLocal(`${from.date}T00:00`, oneDay).slice(0, 10) : from.date)
  return { local: join(end.date ?? day, time), which: end.which }
}

/** What the form shows and sends. Gear times that nobody has set stay the company's usual ones. */
export function timesOf(typed: TypedTimes, timeZone: string, company: { prepMinutes: number; returnMinutes: number }): NewTimes {
  const end = endOf(typed)
  if (!typed.gear) return { timeZone, start: typed.start, end, gearOut: null, gearBack: null }
  const later = (at: LocalTime, minutes: number): LocalTime => {
    try {
      return writeLocalTime(new Date(readLocalTime(at, timeZone).getTime() + minutes * 60_000), timeZone)
    } catch {
      return at // nothing to count from yet
    }
  }
  const start = { ...typed.start, local: join(typed.from.date, typed.from.time) }
  return { timeZone, start: typed.start, end, gearOut: typed.gear.out ?? later(start, -company.prepMinutes), gearBack: typed.gear.back ?? later(end, company.returnMinutes) }
}
