import { z } from 'zod'
import { localTimeSchema } from '@/lib/local-time'

const id = z.uuid()
const duty = z.string().trim().max(60).transform((s) => s || null)
/** Keys of the overlaps the manager has seen and allowed */
const allowed = z.array(z.string()).default([])
const times = { startsAt: z.date(), endsAt: z.date() }

export const addShiftSchema = z.object({
  eventId: id,
  name: z.string().trim().min(1, 'Give the shift a name.').max(100),
  start: localTimeSchema,
  end: localTimeSchema,
})
/** `was` is the shift as the form showed it, to notice that someone else changed it meanwhile */
export const changeShiftSchema = addShiftSchema.extend({ shiftId: id, was: z.object({ name: z.string(), ...times }), allowed })
export const shiftSchema = z.object({ eventId: id, shiftId: id })
export const assignSchema = z.object({
  eventId: id,
  places: z.array(z.object({ shiftId: id, employeeId: id, duty })).min(1),
  allowed,
})
export const placeSchema = shiftSchema.extend({ employeeId: id })
export const askAgainSchema = placeSchema.extend({ allowed })
export const dutySchema = placeSchema.extend({ duty })
/** `was`: the times the person said yes or no to */
export const answerSchema = placeSchema.extend({ response: z.enum(['accepted', 'declined']), was: z.object(times), allowed })
export const allowOverlapSchema = placeSchema.extend({ key: z.string() })
