import { expect, test } from 'vitest'
import { newTeamSchema, pickedTeamsSchema } from '@/features/teams/schemas'
import { deactivateSchema } from '@/features/people/schemas'
import { addShiftSchema, assignSchema, dutySchema } from './schemas'

const id = '5f1d7c1e-3c55-4f0e-9a51-0d0a1b2c3d4e'
const ids = (count: number) => Array.from({ length: count }, () => id)

test('lists of ids have a limit: the database takes only so many values at once', () => {
  const places = (count: number) => ids(count).map((shiftId) => ({ shiftId, employeeId: id, duty: '' }))
  expect(assignSchema.safeParse({ eventId: id, places: places(1000) }).success).toBe(true)
  expect(assignSchema.safeParse({ eventId: id, places: places(1001) }).success).toBe(false)
  expect(assignSchema.safeParse({ eventId: id, places: places(1), teams: ids(1001) }).success).toBe(false)
  expect(pickedTeamsSchema.safeParse({ shown: [], chosen: ids(70_000) }).success).toBe(false)
  expect(deactivateSchema.safeParse({ id, shiftIds: ids(70_000) }).success).toBe(false)
})

test('a name that is too long names its limit, one that cannot be seen is missing', () => {
  const shift = (name: string) => addShiftSchema.shape.name.safeParse(name).error?.issues[0]?.message
  expect([shift('x'.repeat(100)), shift('x'.repeat(101)), shift(' \u200B')]).toEqual([undefined, 'tooLong:100', 'nameMissing'])
  const team = (name: string) => newTeamSchema.safeParse({ name }).error?.issues[0]?.message
  expect([team('x'.repeat(80)), team('x'.repeat(81)), team('\u200B')]).toEqual([undefined, 'tooLong:80', 'name'])
  expect(dutySchema.parse({ eventId: id, shiftId: id, employeeId: id, duty: '\u0000 ' }).duty).toBeNull()
})
