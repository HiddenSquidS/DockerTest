import { z } from 'zod'
import { localTimeSchema } from '@/lib/local-time'

export const MAX_QUANTITY = 100_000

/** Own times of a line; null = the event's gear times. */
const times = z.object({ out: localTimeSchema, back: localTimeSchema }).nullable()
export type GearTimes = z.infer<typeof times>

const eventId = z.uuid()
/** The time that the page goes by, to notice gear that has left since. */
const asOf = z.date()
/** Far more than one item has on an event. It only keeps away what the database could not take in one query. */
const MAX_LINES = 10_000
const ids = z.array(z.uuid()).min(1).max(MAX_LINES)
const quantity = z.number().int().min(1).max(MAX_QUANTITY)

/** A quantity as typed, or null if it is not a whole number that can be booked (FR-EQP-3). Nothing typed is changed on the way. */
export function readQuantity(typed: string): number | null {
  const number = /^\d+$/.test(typed.trim()) ? quantity.safeParse(Number(typed)) : null
  return number?.success ? number.data : null
}

export const stockSchema = z.object({ eventId, times })
export const itemStockSchema = z.object({ eventId, itemId: z.uuid(), times })
export const lineSchema = z.object({ eventId, lineId: z.uuid() })

export const addGearSchema = z.object({ eventId, itemId: z.uuid(), quantity, times })
export const addUnitsSchema = z.object({ eventId, unitIds: ids, times })
export const replaceUnitSchema = z.object({ eventId, lineId: z.uuid(), unitId: z.uuid(), asOf })
export const setQuantitySchema = z.object({ eventId, lineId: z.uuid(), quantity, oldQuantity: z.number().int() })
export const setTimesSchema = z.object({
  eventId,
  /** Each line with the own times the form showed, to notice that someone else changed them. */
  lines: z.array(z.object({ id: z.uuid(), old: z.object({ out: z.date(), back: z.date() }).nullable() })).min(1).max(MAX_LINES),
  times,
  asOf,
})
export const removeGearSchema = z.object({ eventId, lineIds: ids, asOf })
