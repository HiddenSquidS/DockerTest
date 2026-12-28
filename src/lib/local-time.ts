import { z } from 'zod'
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

export const readLocalTime = (value: LocalTime, timeZone: string) => toInstant(value.local, timeZone, value.which)
export const writeLocalTime = (at: Date, timeZone: string): LocalTime => ({ local: toLocal(at, timeZone), which: occurrenceOf(at, timeZone) })
