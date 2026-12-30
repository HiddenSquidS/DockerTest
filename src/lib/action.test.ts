import { randomUUID } from 'node:crypto'
import { expect, test, vi } from 'vitest'
import { z } from 'zod'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/session', () => ({ memberAction: async () => ({ userId: 'u1', employeeId: 'e1', companyId: 'c1', role: 'owner', onlyTeams: false, leads: [] }) }))

import { action } from './action'

test('reusing an idempotency key across different actions does not collide in memory', async () => {
  const firstRun = vi.fn(async () => undefined)
  const secondRun = vi.fn(async () => undefined)
  const first = action(z.object({}), firstRun)
  const second = action(z.object({}), secondRun)
  const key = randomUUID()

  expect(await first({}, key)).toEqual({ ok: true, data: undefined })
  expect(await first({}, key)).toEqual({ ok: true, data: undefined, repeated: true })
  expect(await second({}, key)).toEqual({ ok: true, data: undefined })
  expect(firstRun).toHaveBeenCalledTimes(1)
  expect(secondRun).toHaveBeenCalledTimes(1)
})

test('in-memory action answer cache evicts oldest entries once full', async () => {
  let count = 0
  const act = action(z.object({}), async () => {
    count++
    return undefined
  })
  const firstKey = randomUUID()
  expect(await act({}, firstKey)).toEqual({ ok: true, data: undefined })
  for (let i = 0; i < 2_050; i++) await act({}, randomUUID())
  // First key should have been evicted from the bounded cache and re-executed.
  expect(await act({}, firstKey)).toEqual({ ok: true, data: undefined })
  expect(count).toBe(2_052)
})
