import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'
import { addUnitsSchema, readQuantity, removeGearSchema, setTimesSchema } from './schemas'

test('a quantity is a whole number from 1 to 100,000, and nothing that was typed is left out', () => {
  expect(['1', '15', ' 7 ', '100000'].map(readQuantity)).toEqual([1, 15, 7, 100_000])
  expect(['', ' ', '0', '1.5', '1,5', '1e9', '-1', '+1', '12 cables', '100001', '1000000'].map(readQuantity)).toEqual(Array(11).fill(null))
})

test('more ids than the database takes in one query are refused as invalid', () => {
  const ids = Array<string>(70_000).fill(randomUUID())
  const [eventId, times, asOf] = [randomUUID(), null, new Date()]
  const accepted = (many: string[]) => [
    addUnitsSchema.safeParse({ eventId, unitIds: many, times }), removeGearSchema.safeParse({ eventId, lineIds: many, asOf }),
    setTimesSchema.safeParse({ eventId, lines: many.map((id) => ({ id, old: null })), times, asOf }),
  ].map((r) => r.success)
  expect(accepted(ids)).toEqual([false, false, false])
  expect(accepted(ids.slice(0, 2000))).toEqual([true, true, true])
})
