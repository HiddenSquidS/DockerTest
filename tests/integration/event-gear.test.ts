import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'
import { equipmentItems, equipmentUnits, events, eventUnits, notifications, shiftAssignments } from '@/db/schema'
import { rows } from '@/db/with-company'
import * as gear from '@/features/event-gear/service'
import { crewGearList, eventGear, gearClashes, type Clash } from '@/features/event-gear/queries'
import { editEvent } from '@/features/events/edit-event'
import { toAppError } from '@/lib/errors'
import { writeLocalTime } from '@/lib/local-time'
import type { Member } from '@/lib/permissions'
import { hoursFromNow, makeCompany } from './world'

type Company = Awaited<ReturnType<typeof makeCompany>>
const zone = 'Europe/Skopje'
const own = (out: Date, back: Date) => ({ out: writeLocalTime(out, zone), back: writeLocalTime(back, zone) })
const after = (at: Date, hours: number) => new Date(+at + hours * 3_600_000)

const refusal = async (run: Promise<unknown>) => {
  const e = toAppError(await run.then(() => 'was not refused', (error: unknown) => error))
  return { code: e.code, details: e.details, clashes: e.details?.clashes as Clash[] | undefined }
}
const code = async (run: Promise<unknown>) => (await refusal(run)).code
const confirm = (member: Member, eventId: string) => editEvent(member, eventId, (tx) => tx.update(events).set({ status: 'confirmed' }).where(eq(events.id, eventId)))
const linesOf = async (c: Company, eventId: string) => (await c.run((tx) => eventGear(tx, eventId))).flatMap((g) => g.lines)
const confirmedEvent = async (c: Company, over: Parameters<Company['event']>[0] = {}) => {
  const event = await c.event(over)
  await confirm(c.owner, event.id)
  return event
}
const setUnit = (c: Company, id: string, status: 'in_service' | 'out_of_service' | 'retired') => c.run((tx) => tx.update(equipmentUnits).set({ status }).where(eq(equipmentUnits.id, id)))

describe('who may do it', () => {
  test('employees are refused everywhere', async () => {
    const c = await makeCompany()
    const { member } = await c.person({ role: 'employee' })
    const event = await c.event()
    const item = await c.unitItem()
    const id = randomUUID()
    const calls = [
      gear.stock(member, { eventId: event.id, times: null }),
      gear.units(member, { eventId: event.id, itemId: item.id, times: null }),
      gear.replacements(member, { eventId: event.id, lineId: id }),
      gear.addGear(member, { eventId: event.id, itemId: item.id, quantity: 1, times: null }),
      gear.addUnits(member, { eventId: event.id, unitIds: [item.units[0]!.id], times: null }),
      gear.replaceUnit(member, { eventId: event.id, lineId: id, unitId: item.units[0]!.id, asOf: new Date() }),
      gear.setQuantity(member, { eventId: event.id, lineId: id, quantity: 1, oldQuantity: 1 }),
      gear.setTimes(member, { eventId: event.id, lines: [{ id, old: null }], times: null, asOf: new Date() }),
      gear.removeGear(member, { eventId: event.id, lineIds: [id], asOf: new Date() }),
    ]
    expect(await Promise.all(calls.map(code))).toEqual(Array(9).fill('forbidden'))
    expect(await linesOf(c, event.id)).toEqual([])
  })

  test('a manager may, and another company’s ids are "not found"', async () => {
    const [a, b] = [await makeCompany('A'), await makeCompany('B')]
    const { member } = await a.person({ role: 'manager' })
    const [event, item] = [await a.event(), await a.unitItem('Amp', 3)]
    const [theirEvent, theirItem, theirBulk] = [await b.event(), await b.unitItem('Their amp', 2), await b.bulkItem()]
    await gear.addGear(b.owner, { eventId: theirEvent.id, itemId: theirItem.id, quantity: 1, times: null })
    await gear.addGear(b.owner, { eventId: theirEvent.id, itemId: theirBulk.id, quantity: 5, times: null })
    await gear.addGear(member, { eventId: event.id, itemId: item.id, quantity: 1, times: null })
    const [mine] = await linesOf(a, event.id)
    const [theirUnitLine, theirPieces] = await linesOf(b, theirEvent.id)
    const [unitId, eventId] = [theirItem.units[1]!.id, event.id]

    const calls = [
      gear.stock(member, { eventId: theirEvent.id, times: null }),
      gear.addGear(member, { eventId: theirEvent.id, itemId: item.id, quantity: 1, times: null }),
      gear.addGear(member, { eventId, itemId: theirItem.id, quantity: 1, times: null }),
      gear.addGear(member, { eventId, itemId: theirBulk.id, quantity: 1, times: null }),
      gear.addUnits(member, { eventId, unitIds: [unitId], times: null }),
      gear.replacements(member, { eventId, lineId: theirUnitLine!.id }),
      gear.replaceUnit(member, { eventId, lineId: mine!.id, unitId, asOf: new Date() }),
      gear.replaceUnit(member, { eventId, lineId: theirUnitLine!.id, unitId: item.units[1]!.id, asOf: new Date() }),
      gear.setQuantity(member, { eventId, lineId: theirPieces!.id, quantity: 1, oldQuantity: 5 }),
      gear.setTimes(member, { eventId, lines: [{ id: theirUnitLine!.id, old: null }], times: null, asOf: new Date() }),
      gear.removeGear(member, { eventId, lineIds: [theirUnitLine!.id], asOf: new Date() }),
      gear.removeGear(member, { eventId, lineIds: [mine!.id, theirPieces!.id], asOf: new Date() }),
    ]
    expect(await Promise.all(calls.map(code))).toEqual(Array(calls.length).fill('not_found'))
    expect(await gear.units(member, { eventId, itemId: theirItem.id, times: null })).toEqual([])
    expect((await a.run((tx) => crewGearList(tx, [theirEvent.id]))).get(theirEvent.id)).toEqual([])
    expect(await linesOf(b, theirEvent.id)).toHaveLength(2)
    expect(await linesOf(a, event.id)).toHaveLength(1)
  })

  test('cancelled and finished events cannot be changed', async () => {
    const c = await makeCompany()
    const item = await c.unitItem()
    const cancelled = await c.event()
    await editEvent(c.owner, cancelled.id, (tx) => tx.update(events).set({ status: 'cancelled' }).where(eq(events.id, cancelled.id)))
    const finished = await c.event({ inHours: -10, hours: 4 })
    const add = (eventId: string) => gear.addGear(c.owner, { eventId, itemId: item.id, quantity: 1, times: null })
    expect(await code(add(cancelled.id))).toBe('event_cancelled')
    expect(await code(add(finished.id))).toBe('event_closed')
  })
})

describe('what is free', () => {
  test('counts units in service that no confirmed event has, and names tentative events that also want them', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('Amp', 6)
    const [here, holder, planner] = [await c.event(), await confirmedEvent(c), await c.event({ name: 'Maybe party' })]
    const ids = item.units.map((u) => u.id)
    await setUnit(c, ids[4]!, 'out_of_service')
    await setUnit(c, ids[5]!, 'retired')
    await gear.addUnits(c.owner, { eventId: holder.id, unitIds: [ids[0]!], times: null })
    await gear.addUnits(c.owner, { eventId: planner.id, unitIds: [ids[0]!, ids[1]!], times: null })
    await gear.addUnits(c.owner, { eventId: here.id, unitIds: [ids[2]!], times: null })

    const { items } = await gear.stock(c.owner, { eventId: here.id, times: null })
    expect(items).toEqual([expect.objectContaining({ id: item.id, total: 4, free: 2, freeIfAll: 1, wantedBy: ['Maybe party'] })])
    // Directly after the event everything is free again (BR-4).
    const next = await gear.stock(c.owner, { eventId: here.id, times: own(here.gearBackAt, after(here.gearBackAt, 2)) })
    expect(next.items[0]).toMatchObject({ total: 4, free: 4, freeIfAll: 4, wantedBy: [] })

    const units = await gear.units(c.owner, { eventId: here.id, itemId: item.id, times: null })
    const unit = (i: number) => units.find((u) => u.id === ids[i])
    expect(unit(0)).toMatchObject({ heldBy: { eventId: holder.id, outAt: holder.gearOutAt }, wantedBy: ['Maybe party'] })
    expect(unit(1)).toMatchObject({ heldBy: null, wantedBy: ['Maybe party'], inService: true })
    expect(unit(2)).toMatchObject({ heldBy: { eventId: here.id } })
    expect(unit(4)).toMatchObject({ heldBy: null, inService: false })
    expect(unit(5)).toBeUndefined()
  })

  test('bulk counts the busiest moment, and archived items are left out', async () => {
    const c = await makeCompany()
    const cable = await c.bulkItem('Cable', 10)
    const archived = await c.bulkItem('Old cable', 10)
    await c.run((tx) => tx.update(equipmentItems).set({ archivedAt: new Date() }).where(eq(equipmentItems.id, archived.id)))
    const day = hoursFromNow(1000)
    const booked = async (from: number, to: number, quantity: number) => {
      const event = await confirmedEvent(c, { startsAt: after(day, from), endsAt: after(day, to) })
      await gear.addGear(c.owner, { eventId: event.id, itemId: cable.id, quantity, times: null })
    }
    await booked(9, 12, 6)
    await booked(13, 16, 6)
    const event = await confirmedEvent(c, { startsAt: after(day, 9), endsAt: after(day, 16) })
    const { items } = await gear.stock(c.owner, { eventId: event.id, times: null })
    expect(items).toEqual([expect.objectContaining({ id: cable.id, total: 10, free: 4 })])
    const refused = await refusal(gear.addGear(c.owner, { eventId: event.id, itemId: cable.id, quantity: 5, times: null }))
    expect(refused).toMatchObject({ code: 'gear_conflicts', clashes: [{ itemName: 'Cable', problem: 'too_few', planned: 5, left: 4, stock: 10, otherQuantity: 6, otherEventName: 'Summer Stage' }, {}] })
    expect((await gear.addGear(c.owner, { eventId: event.id, itemId: cable.id, quantity: 4, times: null })).item.free).toBe(0)
    expect(await code(gear.addGear(c.owner, { eventId: event.id, itemId: archived.id, quantity: 1, times: null }))).toBe('not_found')
  })
})

describe('adding', () => {
  test('a number of units: free ones are picked, those nobody else plans first', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('Mic', 3)
    const byLabel = [...item.units].sort((a, b) => a.assetLabel.localeCompare(b.assetLabel))
    const planner = await c.event()
    await gear.addUnits(c.owner, { eventId: planner.id, unitIds: [byLabel[0]!.id], times: null })
    const event = await confirmedEvent(c)
    const added = await gear.addGear(c.owner, { eventId: event.id, itemId: item.id, quantity: 2, times: null })
    expect(new Set(added.labels)).toEqual(new Set([byLabel[1]!.assetLabel, byLabel[2]!.assetLabel]))
    expect(added).toMatchObject({ clashes: [], item: { free: 1, total: 3 } })
    expect(await refusal(gear.addGear(c.owner, { eventId: event.id, itemId: item.id, quantity: 2, times: null }))).toMatchObject({ code: 'not_enough_free', details: { itemName: 'Mic', wanted: 2, free: 1 } })
    expect(await linesOf(c, event.id)).toHaveLength(2)
  })

  test('a confirmed event is refused with the item, the unit and the event that has it', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('Mixer', 1)
    const holder = await confirmedEvent(c, { name: 'Jazz night' })
    await gear.addGear(c.owner, { eventId: holder.id, itemId: item.id, quantity: 1, times: null })
    const event = await confirmedEvent(c)
    const refused = await refusal(gear.addUnits(c.owner, { eventId: event.id, unitIds: [item.units[0]!.id], times: null }))
    expect(refused).toMatchObject({
      code: 'gear_conflicts',
      clashes: [{ itemName: 'Mixer', assetLabel: item.units[0]!.assetLabel, problem: 'booked', otherEventId: holder.id, otherEventName: 'Jazz night', otherOutAt: holder.gearOutAt, otherBackAt: holder.gearBackAt }],
    })
    expect(await linesOf(c, event.id)).toEqual([])
  })

  test('a tentative event is warned but may list what is not available', async () => {
    const c = await makeCompany()
    const [item, cable] = [await c.unitItem('Mixer', 1), await c.bulkItem('Cable', 10)]
    const holder = await confirmedEvent(c)
    await gear.addGear(c.owner, { eventId: holder.id, itemId: item.id, quantity: 1, times: null })
    await gear.addGear(c.owner, { eventId: holder.id, itemId: cable.id, quantity: 8, times: null })
    const event = await c.event()
    expect((await gear.addUnits(c.owner, { eventId: event.id, unitIds: [item.units[0]!.id], times: null })).clashes).toMatchObject([{ problem: 'booked', otherEventId: holder.id }])
    expect((await gear.addGear(c.owner, { eventId: event.id, itemId: cable.id, quantity: 3, times: null })).clashes).toMatchObject([{ problem: 'too_few', planned: 3, left: 2, stock: 10, otherQuantity: 8 }])
    expect(await linesOf(c, event.id)).toHaveLength(2)
  })

  test('out of service: refused on a confirmed event, a warning on a tentative one. Retired: always refused', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('Amp', 2)
    const [broken, retired] = item.units.map((u) => u.id)
    await setUnit(c, broken!, 'out_of_service')
    await setUnit(c, retired!, 'retired')
    const [plan, sure] = [await c.event(), await confirmedEvent(c)]
    const add = (eventId: string, unitId: string) => gear.addUnits(c.owner, { eventId, unitIds: [unitId], times: null })
    expect(await refusal(add(sure.id, broken!))).toMatchObject({ code: 'unit_not_bookable', details: { itemName: 'Amp', assetLabel: item.units[0]!.assetLabel, state: 'out_of_service' } })
    expect((await add(plan.id, broken!)).clashes).toMatchObject([{ problem: 'not_in_service', state: 'out_of_service', left: null }])
    expect(await code(add(plan.id, retired!))).toBe('unit_not_bookable')
    await setUnit(c, broken!, 'retired')
    expect(await c.run((tx) => gearClashes(tx, c.owner, plan.id))).toMatchObject([{ problem: 'not_in_service', state: 'retired' }])
    await c.run((tx) => tx.update(equipmentItems).set({ archivedAt: new Date() }).where(eq(equipmentItems.id, item.id)))
    expect(await c.run((tx) => gearClashes(tx, c.owner, plan.id))).toMatchObject([{ problem: 'not_in_service', state: 'archived' }])
  })

  test('pieces with the same times join one line; other times make another line', async () => {
    const c = await makeCompany()
    const cable = await c.bulkItem('Cable', 100_000)
    const event = await c.event()
    const add = (quantity: number, times = null as ReturnType<typeof own> | null) => gear.addGear(c.owner, { eventId: event.id, itemId: cable.id, quantity, times })
    await add(10)
    await add(5)
    await add(3, own(after(event.startsAt, -2), event.startsAt))
    expect((await linesOf(c, event.id)).map((l) => [l.quantity, l.ownTimes])).toEqual([[3, true], [15, false]])
    expect(await code(add(100_000))).toBe('quantity_limit')
  })

  test('units of different items in one step are refused', async () => {
    const c = await makeCompany()
    const [a, b] = [await c.unitItem('A', 1), await c.unitItem('B', 1)]
    const event = await c.event()
    expect(await code(gear.addUnits(c.owner, { eventId: event.id, unitIds: [a.units[0]!.id, b.units[0]!.id], times: null }))).toBe('invalid')
  })
})

describe('own times', () => {
  test('need not lie inside the event’s times, must be in order, and gear back cannot be in the past', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('PA', 4)
    const event = await confirmedEvent(c, { inHours: -2, hours: 10 })
    const add = (out: Date, back: Date) => gear.addGear(c.owner, { eventId: event.id, itemId: item.id, quantity: 1, times: own(out, back) })
    await add(after(event.startsAt, -24), after(event.endsAt, 24))
    expect(await code(add(event.endsAt, event.startsAt))).toBe('own_times_order')
    expect(await code(add(hoursFromNow(-3), hoursFromNow(-1)))).toBe('gear_back_in_past')
    // "Back now", typed without seconds
    await add(hoursFromNow(-3), new Date(Math.floor(Date.now() / 60_000) * 60_000))
    const [line] = await linesOf(c, event.id)
    expect(await code(gear.setTimes(c.owner, { eventId: event.id, lines: [{ id: line!.id, old: { out: line!.outAt, back: line!.backAt } }], times: own(hoursFromNow(-3), hoursFromNow(-1)), asOf: new Date() }))).toBe('gear_back_in_past')
  })

  test('a local time that the clocks skip is refused', async () => {
    const c = await makeCompany()
    const item = await c.unitItem()
    const event = await c.event()
    const times = { out: { local: '2027-03-28T02:30' }, back: { local: '2027-03-28T12:00' } }
    expect(await code(gear.addGear(c.owner, { eventId: event.id, itemId: item.id, quantity: 1, times }))).toBe('local_time_missing')
  })

  test('the same unit goes out twice, but not at overlapping times', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('PA', 1)
    const event = await confirmedEvent(c, { hours: 60 })
    const add = (from: number, to: number) => gear.addUnits(c.owner, { eventId: event.id, unitIds: [item.units[0]!.id], times: own(after(event.startsAt, from), after(event.startsAt, to)) })
    await add(0, 12)
    await add(48, 60)
    expect(await refusal(add(11, 20))).toMatchObject({ code: 'gear_conflicts', clashes: [{ otherEventId: event.id }, { otherEventId: event.id }] })
    await add(12, 20)
    expect(await linesOf(c, event.id)).toHaveLength(3)
  })

  test('all units of an item together, and back to the event’s times', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('PA', 3)
    const event = await confirmedEvent(c)
    await gear.addGear(c.owner, { eventId: event.id, itemId: item.id, quantity: 3, times: null })
    const lines = await linesOf(c, event.id)
    const early = [after(event.startsAt, -20), after(event.startsAt, -10)] as const
    await gear.setTimes(c.owner, { eventId: event.id, lines: lines.map((l) => ({ id: l.id, old: null })), times: own(...early), asOf: new Date() })
    expect((await linesOf(c, event.id)).map((l) => [l.ownTimes, +l.outAt, +l.backAt])).toEqual(Array(3).fill([true, +early[0], +early[1]]))
    await gear.setTimes(c.owner, { eventId: event.id, lines: lines.map((l) => ({ id: l.id, old: { out: early[0], back: early[1] } })), times: null, asOf: new Date() })
    expect((await linesOf(c, event.id)).every((l) => !l.ownTimes && +l.outAt === +event.gearOutAt)).toBe(true)
  })

  test('two managers change the same line: the second is asked to reload', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('PA', 2)
    const event = await c.event()
    await gear.addGear(c.owner, { eventId: event.id, itemId: item.id, quantity: 2, times: null })
    const lines = await linesOf(c, event.id)
    const save = (which: typeof lines, hours: number) => gear.setTimes(c.owner, { eventId: event.id, lines: which.map((l) => ({ id: l.id, old: null })), times: own(event.startsAt, after(event.startsAt, hours)), asOf: new Date() })
    const results = await Promise.all([save(lines, 1), save([lines[1]!], 2)].map((run) => run.then(() => 'saved', (e) => toAppError(e).code)))
    expect(results.sort()).toEqual(['reload', 'saved'])
    // All or nothing: the refused save changed neither line.
    const old = { out: event.startsAt, back: after(event.startsAt, 9) }
    expect(await code(gear.setTimes(c.owner, { eventId: event.id, lines: lines.map((l) => ({ id: l.id, old })), times: null, asOf: new Date() }))).toBe('reload')
  })

  test('new times that clash with another confirmed event change nothing', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('PA', 1)
    const [event, later] = [await confirmedEvent(c), await confirmedEvent(c, { inHours: 24 * 31, name: 'Next day' })]
    for (const e of [event, later]) await gear.addGear(c.owner, { eventId: e.id, itemId: item.id, quantity: 1, times: null })
    const [line] = await linesOf(c, event.id)
    const change = gear.setTimes(c.owner, { eventId: event.id, lines: [{ id: line!.id, old: null }], times: own(event.startsAt, after(later.startsAt, 1)), asOf: new Date() })
    expect(await refusal(change)).toMatchObject({ code: 'gear_conflicts', clashes: [{ otherEventName: 'Next day' }] })
    expect((await linesOf(c, event.id))[0]!.ownTimes).toBe(false)
  })

  test('lines of one bulk item that end up with the same times become one with all the pieces', async () => {
    const c = await makeCompany()
    const cable = await c.bulkItem('Cable', 10)
    const event = await confirmedEvent(c)
    const times = [after(event.startsAt, -2), event.startsAt] as const
    const add = (quantity: number, at: ReturnType<typeof own> | null) => gear.addGear(c.owner, { eventId: event.id, itemId: cable.id, quantity, times: at })
    const lines = async () => (await linesOf(c, event.id)).map((l) => [l.quantity, l.ownTimes])
    const setTimes = async (from: boolean, at: ReturnType<typeof own> | null) => {
      const line = (await linesOf(c, event.id)).find((l) => l.ownTimes === from)!
      return gear.setTimes(c.owner, { eventId: event.id, lines: [{ id: line.id, old: line.ownTimes ? { out: line.outAt, back: line.backAt } : null }], times: at, asOf: new Date() })
    }
    await add(4, null)
    await add(3, own(...times))
    await setTimes(true, null)
    expect(await lines()).toEqual([[7, false]])
    await add(8, own(...times))
    // Never more than there are (BR-3): 8 before the event and 7 at it are fine, 15 at once are not.
    expect(await refusal(setTimes(true, null))).toMatchObject({ code: 'gear_conflicts', clashes: [{ problem: 'too_few' }] })
    expect(await code(setTimes(false, own(...times)))).toBe('gear_conflicts')
    expect(await lines()).toEqual([[8, true], [7, false]])
    // Two lines with own times, and both chosen at once
    await gear.setQuantity(c.owner, { eventId: event.id, lineId: (await linesOf(c, event.id))[0]!.id, quantity: 3, oldQuantity: 8 })
    const old = await linesOf(c, event.id)
    const later = own(event.startsAt, after(event.startsAt, 1))
    await gear.setTimes(c.owner, { eventId: event.id, lines: old.map((l) => ({ id: l.id, old: l.ownTimes ? { out: l.outAt, back: l.backAt } : null })), times: later, asOf: new Date() })
    expect(await lines()).toEqual([[10, true]])
  })

  test('the pieces of lines that become one stay within the limit of a line', async () => {
    const c = await makeCompany()
    const cable = await c.bulkItem('Cable', 100_000)
    const event = await c.event()
    const times = [after(event.startsAt, -2), event.startsAt] as const
    await gear.addGear(c.owner, { eventId: event.id, itemId: cable.id, quantity: 60_000, times: null })
    await gear.addGear(c.owner, { eventId: event.id, itemId: cable.id, quantity: 60_000, times: own(...times) })
    const line = (await linesOf(c, event.id)).find((l) => l.ownTimes)!
    expect(await code(gear.setTimes(c.owner, { eventId: event.id, lines: [{ id: line.id, old: { out: times[0], back: times[1] } }], times: null, asOf: new Date() }))).toBe('quantity_limit')
    expect(await linesOf(c, event.id)).toHaveLength(2)
  })
})

describe('changing lines', () => {
  test('quantity: compared with what the form showed, and never above stock on a confirmed event', async () => {
    const c = await makeCompany()
    const cable = await c.bulkItem('Cable', 10)
    const event = await confirmedEvent(c)
    await gear.addGear(c.owner, { eventId: event.id, itemId: cable.id, quantity: 4, times: null })
    const [line] = await linesOf(c, event.id)
    const set = (quantity: number, oldQuantity: number) => gear.setQuantity(c.owner, { eventId: event.id, lineId: line!.id, quantity, oldQuantity })
    await set(10, 4)
    expect(await code(set(5, 4))).toBe('reload')
    expect(await refusal(set(11, 10))).toMatchObject({ code: 'gear_conflicts', clashes: [{ problem: 'too_few', planned: 11, left: 10, stock: 10 }] })
    expect((await linesOf(c, event.id))[0]!.quantity).toBe(10)
  })

  test('swapping before the gear has left keeps the line’s times, also for a unit out of service', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('Amp', 3)
    const other = await c.unitItem('Other', 1)
    const event = await confirmedEvent(c)
    const times = own(after(event.startsAt, -5), event.startsAt)
    await gear.addUnits(c.owner, { eventId: event.id, unitIds: [item.units[0]!.id], times })
    const [line] = await linesOf(c, event.id)
    await setUnit(c, item.units[0]!.id, 'out_of_service')
    await setUnit(c, item.units[2]!.id, 'out_of_service')
    expect((await linesOf(c, event.id))[0]!.needsReplacement).toBe(true)
    const swap = (unitId: string) => gear.replaceUnit(c.owner, { eventId: event.id, lineId: line!.id, unitId, asOf: new Date() })
    expect((await gear.replacements(c.owner, { eventId: event.id, lineId: line!.id })).map((u) => [u.id, u.inService])).toEqual(expect.arrayContaining([[item.units[1]!.id, true], [item.units[2]!.id, false]]))
    expect(await code(swap(other.units[0]!.id))).toBe('invalid')
    expect(await code(swap(item.units[2]!.id))).toBe('unit_not_bookable')
    await swap(item.units[1]!.id)
    expect(await linesOf(c, event.id)).toMatchObject([{ unitId: item.units[1]!.id, ownTimes: true, outAt: after(event.startsAt, -5), needsReplacement: false }])
    expect(await code(swap(item.units[0]!.id))).toBe('not_found') // the old line is gone: a second click does no harm
  })

  test('swap from now: the old line ends, the spare goes on until gear back, and was busy elsewhere until just now', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('Mixer', 2)
    const [broken, spare] = item.units.map((u) => u.id)
    const festival = await confirmedEvent(c, { inHours: -24, hours: 48 })
    await gear.addUnits(c.owner, { eventId: festival.id, unitIds: [broken!], times: null })
    const job = await confirmedEvent(c, { inHours: -30, hours: 40 })
    await gear.addUnits(c.owner, { eventId: job.id, unitIds: [spare!], times: null })
    const [line] = await linesOf(c, festival.id)
    await setUnit(c, broken!, 'out_of_service')

    const replace = () => gear.replaceUnit(c.owner, { eventId: festival.id, lineId: line!.id, unitId: spare!, asOf: new Date() })
    expect(await refusal(replace())).toMatchObject({ code: 'gear_conflicts', clashes: [{ otherEventId: job.id }] })
    // The other job brings it back early.
    const [spareLine] = await linesOf(c, job.id)
    await gear.setTimes(c.owner, { eventId: job.id, lines: [{ id: spareLine!.id, old: null }], times: own(job.startsAt, new Date()), asOf: new Date() })
    await replace()

    const [first, second] = await linesOf(c, festival.id)
    expect(first).toMatchObject({ unitId: broken, outAt: festival.gearOutAt, needsReplacement: false })
    expect(second).toMatchObject({ unitId: spare, ownTimes: true, outAt: first!.backAt, backAt: festival.gearBackAt })
    expect(Math.abs(+first!.backAt - Date.now())).toBeLessThan(5000)
    await setUnit(c, broken!, 'retired') // its booking is over
    expect(await code(gear.replaceUnit(c.owner, { eventId: festival.id, lineId: first!.id, unitId: spare!, asOf: new Date() }))).toBe('gear_is_back')

    // A form shows 14:05 for 14:05:33; saving only the gear back must not look like a change by someone else, nor move the start.
    const earlier = after(festival.gearBackAt, -1)
    await gear.setTimes(c.owner, { eventId: festival.id, lines: [{ id: second!.id, old: { out: second!.outAt, back: second!.backAt } }], times: own(second!.outAt, earlier), asOf: new Date() })
    expect((await linesOf(c, festival.id))[1]).toMatchObject({ outAt: second!.outAt, backAt: earlier })
  })

  test('gear that left while the page was open is not freed unseen: the server goes by its own clock', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('Desk', 3)
    const leaves = hoursFromNow(-0.05)
    const event = await confirmedEvent(c, { inHours: 3, gearOutAt: leaves })
    await gear.addGear(c.owner, { eventId: event.id, itemId: item.id, quantity: 2, times: null })
    const lines = await linesOf(c, event.id)
    const opened = after(leaves, -0.05)
    const later = (asOf: Date) => gear.setTimes(c.owner, { eventId: event.id, lines: [{ id: lines[0]!.id, old: null }], times: own(event.startsAt, event.gearBackAt), asOf })
    const remove = (asOf: Date) => gear.removeGear(c.owner, { eventId: event.id, lineIds: [lines[1]!.id], asOf })
    expect(await refusal(later(opened))).toMatchObject({ code: 'gear_just_left', details: { now: expect.any(Date) } })
    expect(await refusal(remove(opened))).toMatchObject({ code: 'gear_just_left', details: { now: expect.any(Date), lineId: lines[1]!.id } })
    // A swap would enter the old unit as back.
    const swap = gear.replaceUnit(c.owner, { eventId: event.id, lineId: lines[0]!.id, unitId: item.units.find((u) => !lines.some((l) => l.unitId === u.id))!.id, asOf: opened })
    expect(await refusal(swap)).toMatchObject({ code: 'gear_just_left', details: { now: expect.any(Date) } })
    expect(await linesOf(c, event.id)).toEqual(lines)
    // Bringing it back sooner does not free it while it is away.
    await gear.setTimes(c.owner, { eventId: event.id, lines: [{ id: lines[0]!.id, old: null }], times: own(event.gearOutAt, event.startsAt), asOf: opened })
    const [line] = (await linesOf(c, event.id)).filter((l) => l.ownTimes)
    await gear.setTimes(c.owner, { eventId: event.id, lines: [{ id: line!.id, old: { out: line!.outAt, back: line!.backAt } }], times: null, asOf: opened })
    await later(new Date()) // seen, and still wanted
    await remove(new Date())
    expect(await linesOf(c, event.id)).toMatchObject([{ id: lines[0]!.id, outAt: event.startsAt }])
  })

  test('gear of a tentative event is taken off without a question', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('Desk', 1)
    const event = await c.event({ inHours: 3, gearOutAt: hoursFromNow(-0.05) })
    await gear.addGear(c.owner, { eventId: event.id, itemId: item.id, quantity: 1, times: null })
    await gear.removeGear(c.owner, { eventId: event.id, lineIds: (await linesOf(c, event.id)).map((l) => l.id), asOf: hoursFromNow(-1) })
    expect(await linesOf(c, event.id)).toEqual([])
  })

  test('a line that is over can be brought back only with a unit in service', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('Mixer', 1)
    const event = await confirmedEvent(c, { inHours: -24, hours: 48 })
    await gear.addGear(c.owner, { eventId: event.id, itemId: item.id, quantity: 1, times: own(event.startsAt, new Date()) })
    await setUnit(c, item.units[0]!.id, 'out_of_service')
    const [line] = await linesOf(c, event.id)
    const bringBack = () => gear.setTimes(c.owner, { eventId: event.id, lines: [{ id: line!.id, old: { out: line!.outAt, back: line!.backAt } }], times: null, asOf: new Date() })
    expect(await code(bringBack())).toBe('unit_not_bookable')
    await setUnit(c, item.units[0]!.id, 'in_service')
    await bringBack()
  })

  test('removing several lines, and nobody is written to about gear', async () => {
    const c = await makeCompany()
    const [item, cable] = [await c.unitItem(), await c.bulkItem()]
    const event = await c.event()
    const shift = await c.shift(event)
    const person = await c.person()
    await c.run((tx) => tx.insert(shiftAssignments).values({ companyId: c.companyId, eventId: event.id, shiftId: shift.id, employeeId: person.id }))
    await confirm(c.owner, event.id)
    const messages = () => c.run((tx) => tx.$count(notifications, eq(notifications.eventId, event.id)))
    expect(await messages()).toBe(1)
    await gear.addGear(c.owner, { eventId: event.id, itemId: item.id, quantity: 2, times: null })
    await gear.addGear(c.owner, { eventId: event.id, itemId: cable.id, quantity: 2, times: null })
    await gear.removeGear(c.owner, { eventId: event.id, lineIds: (await linesOf(c, event.id)).map((l) => l.id), asOf: new Date() })
    expect(await linesOf(c, event.id)).toEqual([])
    expect(await messages()).toBe(1)
  })
})

test('the list for crew: one entry per item and times, for several events', async () => {
  const c = await makeCompany()
  const [mic, cable] = [await c.unitItem('Mic', 3), await c.bulkItem('Cable', 50)]
  const [one, two, empty] = [await c.event(), await c.event({ inHours: 2000 }), await c.event()]
  await gear.addGear(c.owner, { eventId: one.id, itemId: mic.id, quantity: 2, times: null })
  await gear.addGear(c.owner, { eventId: one.id, itemId: mic.id, quantity: 1, times: own(after(one.startsAt, -9), after(one.startsAt, -8)) })
  await gear.addGear(c.owner, { eventId: two.id, itemId: cable.id, quantity: 20, times: null })
  const lists = await c.run((tx) => crewGearList(tx, [one.id, two.id, empty.id]))
  expect(lists.get(one.id)).toEqual([
    { itemName: 'Mic', quantity: 1, labels: [expect.any(String)], outAt: after(one.startsAt, -9), backAt: after(one.startsAt, -8), ownTimes: true },
    { itemName: 'Mic', quantity: 2, labels: [expect.any(String), expect.any(String)], outAt: one.gearOutAt, backAt: one.gearBackAt, ownTimes: false },
  ])
  expect(lists.get(two.id)).toEqual([{ itemName: 'Cable', quantity: 20, labels: [], outAt: two.gearOutAt, backAt: two.gearBackAt, ownTimes: false }])
  expect(lists.get(empty.id)).toEqual([])
})

describe('at the same moment (FR-EQP-5)', () => {
  const twenty = <T>(make: (i: number) => Promise<T>) => Promise.all(Array.from({ length: 20 }, (_, i) => make(i)))
  const outcome = (run: Promise<unknown>) => run.then(() => 'saved', (e: unknown) => toAppError(e).code)
  const tally = (list: string[]) => Object.fromEntries([...new Set(list)].sort().map((x) => [x, list.filter((y) => y === x).length]))

  test('20 events want the same unit: exactly 1 gets it', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('Mixer', 1)
    const list = await twenty((i) => confirmedEvent(c, { inHours: 1000 + i / 10 }))
    expect(tally(await twenty((i) => outcome(gear.addUnits(c.owner, { eventId: list[i]!.id, unitIds: [item.units[0]!.id], times: null }))))).toEqual({ gear_conflicts: 19, saved: 1 })
  })

  test('20 events ask for "any 2" of 10 units: 5 get two different ones each', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('Mic', 10)
    const list = await twenty(() => confirmedEvent(c))
    expect(tally(await twenty((i) => outcome(gear.addGear(c.owner, { eventId: list[i]!.id, itemId: item.id, quantity: 2, times: null }))))).toEqual({ not_enough_free: 15, saved: 5 })
    expect(await c.run((tx) => rows<{ n: number }>(tx, sql`select count(distinct unit_id)::int as n from event_units`))).toEqual([{ n: 10 }])
  })

  test('20 events each want 1 of 10 pieces: exactly 10 get one', async () => {
    const c = await makeCompany()
    const cable = await c.bulkItem('Cable', 10)
    const list = await twenty(() => confirmedEvent(c))
    expect(tally(await twenty((i) => outcome(gear.addGear(c.owner, { eventId: list[i]!.id, itemId: cable.id, quantity: 1, times: null }))))).toEqual({ gear_conflicts: 10, saved: 10 })
  })

  test('20 tentative events hold one unit and are confirmed together: exactly 1 succeeds', async () => {
    const c = await makeCompany()
    const item = await c.unitItem('Mixer', 1)
    const list = await twenty(() => c.event())
    for (const event of list) await gear.addUnits(c.owner, { eventId: event.id, unitIds: [item.units[0]!.id], times: null })
    expect(tally(await twenty((i) => outcome(confirm(c.owner, list[i]!.id))))).toEqual({ saved: 1, unit_double_booked: 19 })
  })

  test('adding pieces to one line twenty times at once loses none', async () => {
    const c = await makeCompany()
    const cable = await c.bulkItem('Cable', 100)
    const event = await confirmedEvent(c)
    await twenty(() => gear.addGear(c.owner, { eventId: event.id, itemId: cable.id, quantity: 3, times: null }))
    expect((await linesOf(c, event.id)).map((l) => l.quantity)).toEqual([60])
  })

  test('bookings race with moves, new times, replacements, retirements and a smaller count: nothing is ever booked twice', async () => {
    const c = await makeCompany()
    const [item, cable] = [await c.unitItem('Amp', 4), await c.bulkItem('Cable', 12)]
    const list = await Promise.all(Array.from({ length: 8 }, (_, i) => confirmedEvent(c, { inHours: (i % 4) * 3 - 5, hours: 12 })))
    const pick = <T>(from: T[]) => from[Math.floor(Math.random() * from.length)]!
    const between = () => own(hoursFromNow(Math.floor(Math.random() * 5) - 5), hoursFromNow(1 + Math.floor(Math.random() * 12)))
    const step = async (): Promise<unknown> => {
      const eventId = pick(list).id
      const lines = await linesOf(c, eventId)
      const line = lines.length ? pick(lines) : undefined
      const times = Math.random() < 0.5 ? null : between()
      const choice = Math.floor(Math.random() * 8)
      if (choice === 0) return gear.addGear(c.owner, { eventId, itemId: item.id, quantity: 1, times })
      if (choice === 1) return gear.addUnits(c.owner, { eventId, unitIds: [pick(item.units).id], times })
      if (choice === 2) return gear.addGear(c.owner, { eventId, itemId: cable.id, quantity: 1 + Math.floor(Math.random() * 6), times })
      if (choice === 3) return c.run((tx) => tx.update(equipmentItems).set({ bulkQuantity: 6 + Math.floor(Math.random() * 8) }).where(eq(equipmentItems.id, cable.id)))
      if (choice === 4) return setUnit(c, pick(item.units).id, pick(['in_service', 'in_service', 'out_of_service', 'retired'] as const))
      if (choice === 5) {
        const by = pick([-2, 1, 3])
        return editEvent(c.owner, eventId, (tx, e) => tx.update(events).set({ startsAt: after(e.starts_at, by), endsAt: after(e.ends_at, by), gearOutAt: after(e.gear_out_at, by), gearBackAt: after(e.gear_back_at, by) }).where(eq(events.id, eventId)))
      }
      if (!line) return
      if (choice === 6 && line.unitId) return gear.replaceUnit(c.owner, { eventId, lineId: line.id, unitId: pick(item.units).id, asOf: new Date() })
      if (Math.random() < 0.2) return gear.removeGear(c.owner, { eventId, lineIds: [line.id], asOf: new Date() })
      return gear.setTimes(c.owner, { eventId, lines: [{ id: line.id, old: line.ownTimes ? { out: line.outAt, back: line.backAt } : null }], times, asOf: new Date() })
    }
    const results: string[] = []
    await Promise.all(Array.from({ length: 12 }, async () => {
      for (let i = 0; i < 25; i++) results.push(await outcome(step()))
    }))
    const seen = tally(results)
    expect(seen.saved).toBeGreaterThan(50)
    expect(seen.unexpected).toBeUndefined()
    // Judged without the schema's own functions: every pair of unit lines, and the pieces at every start of a line from now on.
    const wrong = await c.run((tx) => rows(tx, sql`
      select 'unit twice' from event_units a join event_units b on a.unit_id = b.unit_id and a.id < b.id and a.booked_window && b.booked_window
       where a.event_status = 'confirmed' and b.event_status = 'confirmed'
      union all
      select 'too many pieces' from (select greatest(lower(booked_window), now()) as at from event_bulk_items) m
       where (select sum(quantity) from event_bulk_items where booked_window @> m.at and event_status = 'confirmed') > (select bulk_quantity from equipment_items where id = ${cable.id})
      union all
      select 'retired but booked' from event_units b join equipment_units u on u.id = b.unit_id where u.status = 'retired' and upper(b.booked_window) > now()`))
    expect(wrong).toEqual([])
    expect(await c.run((tx) => tx.$count(eventUnits))).toBeGreaterThan(0)
  })
})
