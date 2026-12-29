import { z } from 'zod'
import { AppError } from './errors'
import { occurrenceOf, toInstant, toLocal } from './time'

/** A date and time as typed, on the event's own clock. `which` only when the clocks go back and it happens twice. */
export const localTimeSchema = z.object({
  local: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
  which: z.enum(['earlier', 'later']).optional(),
})
export type LocalTime = z.infer<typeof localTimeSchema>

/** What a form's date and time say, in words and always with the year: "Sat 9 Jan 2027, 18:00". The day alone without a time. */
export function typedInWords(local: string): string {
  const [date = '', time = ''] = local.split('T')
  const day = new Date(`${date}T00:00Z`)
  if (!/^[12]\d{3}-/.test(date) || Number.isNaN(day.getTime())) return '' // a year is typed digit by digit: 0002, 0020 ...
  const words = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(day).replace(',', '')
  return time ? `${words}, ${time}` : words
}

const YEARS_AHEAD = 10
/** Every time that is typed comes through here, so a wrong year is found before it can be saved: `time_far_off`. */
export function readLocalTime(value: LocalTime, timeZone: string): Date {
  const at = toInstant(value.local, timeZone, value.which)
  const year = Number(value.local.slice(0, 4))
  if (year < 2000 || year > new Date().getFullYear() + YEARS_AHEAD) throw new AppError('time_far_off')
  return at
}
/** An event or a shift is over within a year. Anything longer is a wrong year: `time_too_long`. */
export const isTooLong = (from: Date, to: Date) => to.getTime() - from.getTime() > 366 * 86_400_000
export const writeLocalTime = (at: Date, timeZone: string): LocalTime => ({ local: toLocal(at, timeZone), which: occurrenceOf(at, timeZone) })
