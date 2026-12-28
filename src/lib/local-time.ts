import { z } from 'zod'
import { occurrenceOf, toInstant, toLocal } from './time'

/** A date and time as typed, on the event's own clock. `which` only when the clocks go back and it happens twice. */
export const localTimeSchema = z.object({
  local: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'Choose a date and a time.'),
  which: z.enum(['earlier', 'later']).optional(),
})
export type LocalTime = z.infer<typeof localTimeSchema>

export const readLocalTime = (value: LocalTime, timeZone: string) => toInstant(value.local, timeZone, value.which)
export const writeLocalTime = (at: Date, timeZone: string): LocalTime => ({ local: toLocal(at, timeZone), which: occurrenceOf(at, timeZone) })
