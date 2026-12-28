import { z } from 'zod'
import { localTimeSchema } from '@/lib/local-time'

// Messages are keys of "fields" in messages/en/events.json.
const text = (max: number, missing: 'nameMissing' | 'placeMissing') => z.string().trim().min(1, missing).max(max, 'tooLong')
const optionalText = (max: number) => z.string().trim().max(max, 'tooLong').transform((s) => s || null)

const details = {
  name: text(200, 'nameMissing'),
  place: text(200, 'placeMissing'),
  address: optionalText(300),
  notes: optionalText(5000),
}
/** The browser checks these before sending, to mark every field at once. */
export const detailsSchema = z.object(details)
export const createEventSchema = z.object({
  ...details,
  timeZone: z.string(),
  start: localTimeSchema,
  end: localTimeSchema,
  /** Empty: worked out from the company's preparation and return time */
  gearOut: localTimeSchema.nullable(),
  gearBack: localTimeSchema.nullable(),
})

const eventRef = { eventId: z.string(), version: z.number().int() }
/** Overlaps the manager has seen and goes ahead with */
const overlapsSeen = z.array(z.string()).max(1000)

const times = {
  timeZone: z.string(),
  start: localTimeSchema,
  end: localTimeSchema,
  gearOut: localTimeSchema,
  gearBack: localTimeSchema,
  items: z
    .array(
      z.object({
        kind: z.enum(['shift', 'unit', 'bulk']),
        ids: z.array(z.string()).min(1),
        was: z.object({ from: z.string(), to: z.string() }),
        from: localTimeSchema,
        to: localTimeSchema,
      }),
    )
    .max(2000),
}
export const editEventSchema = z.object({ ...eventRef, ...details, ...times, overlapsSeen })
export const moveEventSchema = z.object({ ...eventRef, ...times, overlapsSeen })
export const confirmEventSchema = z.object({ ...eventRef, overlapsSeen })
/** `gearIsHere`: the manager says that gear which should have left by now is not out */
export const cancelEventSchema = z.object({ ...eventRef, gearIsHere: z.boolean().default(false) })
export const callOffSchema = z.object({ ...eventRef, gearBack: localTimeSchema })
export const eventRefSchema = z.object(eventRef)
export const saveNotesSchema = z.object({ ...eventRef, notes: optionalText(5000) })

export type CreateEvent = z.output<typeof createEventSchema>
export type EditEvent = z.output<typeof editEventSchema>
export type MoveEvent = z.output<typeof moveEventSchema>
