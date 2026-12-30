import { z } from 'zod'
import { localTimeSchema } from '@/lib/local-time'
import { text } from '@/lib/text'

const id = z.uuid()
const duty = text(60).transform((s) => s || null)
/** Keys of the overlaps the manager has seen and allowed */
const allowed = z.array(z.string().max(500)).max(10_000).default([])
const times = { startsAt: z.date(), endsAt: z.date() }

export const addShiftSchema = z.object({
  eventId: id,
  /** The messages are keys of crew.shift in messages/en, for readProblem(). */
  name: text(100).min(1, 'nameMissing'),
  start: localTimeSchema,
  end: localTimeSchema,
})
/** `was` is the shift as the form showed it, to notice that someone else changed it meanwhile */
export const changeShiftSchema = addShiftSchema.extend({ shiftId: id, was: z.object({ name: z.string(), ...times }), allowed })
const shiftSchema = z.object({ eventId: id, shiftId: id })
/** `was`: the shift and its crew as the dialog showed them, because it says who gets a message */
export const deleteShiftSchema = shiftSchema.extend({
  was: z.object({ name: z.string(), ...times, crew: z.array(z.object({ employeeId: id, expected: z.boolean() })).max(5000) }),
})
export const assignSchema = z.object({
  eventId: id,
  places: z.array(z.object({ shiftId: id, employeeId: id, duty })).min(1).max(1000),
  /** Whole teams that were chosen in the form: they work on the event too (FR-TEAM-2). `places` names their people one by one. */
  teams: z.array(id).max(1000).optional(),
  allowed,
})
export const placeSchema = shiftSchema.extend({ employeeId: id })
export const askAgainSchema = placeSchema.extend({ allowed })
export const dutySchema = placeSchema.extend({ duty })
/** `was`: the times the person said yes or no to */
export const answerSchema = placeSchema.extend({ response: z.enum(['accepted', 'declined']), was: z.object(times), allowed })
export const allowOverlapSchema = placeSchema.extend({ key: z.string().max(500) })
