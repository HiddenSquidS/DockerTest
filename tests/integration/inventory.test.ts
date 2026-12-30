import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { beforeAll, describe, expect, test } from 'vitest'
import { saveEvent } from '@/db/save-event'
import { equipmentItems, equipmentUnits, eventBulkItems, events, eventUnits } from '@/db/schema'
import { groupBookings, type BookingLine } from '@/features/inventory/bookings'
import { getItem, listCategories, listItems } from '@/features/inventory/queries'
import { addUnitsSchema, editUnitSchema, itemFilterSchema, newCategorySchema, newItemSchema, setCountSchema, type ItemFilter } from '@/features/inventory/schemas'
import * as service from '@/features/inventory/service'
import { type AppError, toAppError } from '@/lib/errors'
import type { Member } from '@/lib/permissions'
import { hoursFromNow, makeCompany } from './world'

type Company = Awaited<ReturnType<typeof makeCompany>>
let a: Company
let owner: Member
beforeAll(async () => {
  a = await makeCompany()
  owner = a.owner
})

const details = { name: 'Vox AC30', itemGroup: 'musical' as const, categoryId: null, newCategory: null, brand: null, model: null, notes: null }
/** Many items here have the same name, which the form asks about. */
const createItem = (m: Member, input: Parameters<typeof service.createItem>[1]) => service.createItem(m, { sameName: true, ...input })
const { newCategory: _, ...savedItem } = details
const savedUnit = { assetLabel: 'x', serialNumber: null, condition: 'good' as const, notes: null, status: 'in_service' as const }
const filter = (over: Partial<Record<keyof ItemFilter, string>> = {}) => itemFilterSchema.parse(over)
const refusal = (p: Promise<unknown>): Promise<AppError> => p.then(() => { throw new Error('was not refused') }, toAppError)
const label = () => `L-${randomUUID().slice(0, 8)}`

/** Puts gear on an event: unit ids, or [bulk item, quantity]. `own` gives the lines their own times, in hours from now. */
async function book(c: Company, eventId: string, gear: string[] | [string, number], own?: [number, number]) {
  const times = own ? { ownGearOutAt: hoursFromNow(own[0]), ownGearBackAt: hoursFromNow(own[1]) } : {}
  await c.run(async (tx) => {
    if (typeof gear[1] === 'number') await tx.insert(eventBulkItems).values({ companyId: c.companyId, eventId, itemId: gear[0] as string, quantity: gear[1], ...times })
    else await tx.insert(eventUnits).values((gear as string[]).map((unitId) => ({ companyId: c.companyId, eventId, unitId, ...times })))
  })
}
const setStatus = (c: Company, eventId: string, status: 'confirmed' | 'cancelled') =>
  c.run((tx) => saveEvent(tx, eventId, async () => { await tx.update(events).set({ status }).where(eq(events.id, eventId)) }))
async function bookedEvent(c: Company, gear: string[] | [string, number], over: Parameters<Company['event']>[0] & { own?: [number, number] } = {}) {
  const { own, ...rest } = over
  const event = await c.event(rest)
  await book(c, event.id, gear, own)
  await setStatus(c, event.id, 'confirmed')
  return event
}
const unitNow = async (id: string) => (await a.run((tx) => tx.select().from(equipmentUnits).where(eq(equipmentUnits.id, id))))[0]
const itemNow = async (id: string) => (await a.run((tx) => tx.select().from(equipmentItems).where(eq(equipmentItems.id, id))))[0]

describe('who may do it', () => {
  test('a manager may, an employee is refused everything, and ids of another company do not exist', async () => {
    const b = await makeCompany()
    const theirs = { units: await b.unitItem('Theirs', 1), bulk: await b.bulkItem(), category: await service.createCategory(b.owner, { name: 'Theirs' }) }
    const mine = await a.unitItem('Mine', 1)
    const calls = (item: string, bulk: string, unit: string, category: string): [string, (m: Member) => Promise<unknown>][] => [
      ['updateItem', (m) => service.updateItem(m, { id: item, was: savedItem, ...details })],
      ['changeTracking', (m) => service.changeTracking(m, { id: item, tracking: 'bulk', quantity: 3 })],
      ['setCount', (m) => service.setCount(m, { id: bulk, quantity: 3, oldQuantity: 10 })],
      ['archiveItem', (m) => service.archiveItem(m, { id: item })],
      ['restoreItem', (m) => service.restoreItem(m, { id: item })],
      ['addUnits', (m) => service.addUnits(m, { itemId: item, units: [{ assetLabel: label(), serialNumber: null }] })],
      ['updateUnit', (m) => service.updateUnit(m, { id: unit, assetLabel: label(), serialNumber: null, condition: 'good', notes: null, was: savedUnit })],
      ['takeOutOfService', (m) => service.takeOutOfService(m, { id: unit, condition: 'good', notes: 'x', was: savedUnit })],
      ['returnToService', (m) => service.returnToService(m, { id: unit, condition: 'good', notes: null, was: savedUnit })],
      ['retireUnit', (m) => service.retireUnit(m, { id: unit })],
      ['deleteUnit', (m) => service.deleteUnit(m, { id: unit })],
      ['deleteItem', (m) => service.deleteItem(m, { id: item })],
      ['renameCategory', (m) => service.renameCategory(m, { id: category, name: 'x' })],
      ['deleteCategory', (m) => service.deleteCategory(m, { id: category })],
    ]
    for (const [name, call] of calls(theirs.units.id, theirs.bulk.id, theirs.units.units[0]!.id, theirs.category.id)) expect([name, (await refusal(call(owner))).code]).toEqual([name, 'not_found'])
    expect((await refusal(createItem(owner, { ...details, tracking: 'individual', categoryId: theirs.category.id }))).code).toBe('not_found')
    expect((await refusal(service.updateItem(owner, { id: mine.id, was: { ...savedItem, name: 'Mine' }, ...details, categoryId: theirs.category.id }))).code).toBe('not_found')
    expect(await getItem(owner, theirs.units.id)).toBeNull()
    expect(await getItem(owner, 'no-id')).toBeNull()
    expect((await listItems(owner, filter({ q: 'Theirs' }))).total).toBe(0)
    expect((await listCategories(owner)).map((c) => c.name)).not.toContain('Theirs')
    expect((await getItem(b.owner, theirs.units.id))!.units).toMatchObject([{ status: 'in_service' }]) // nothing was changed

    const employee = (await a.person()).member
    const reads: [string, (m: Member) => Promise<unknown>][] = [
      ['createItem', (m) => createItem(m, { ...details, tracking: 'individual' })],
      ['createCategory', (m) => service.createCategory(m, { name: label() })],
      ['listItems', (m) => listItems(m, filter())], ['getItem', (m) => getItem(m, mine.id)], ['listCategories', (m) => listCategories(m)],
    ]
    const bulk = await a.bulkItem()
    const category = await service.createCategory(owner, { name: label() })
    const all = [...calls(mine.id, bulk.id, mine.units[0]!.id, category.id), ...reads]
    for (const [name, call] of all) expect([name, (await refusal((async () => call(employee))())).code]).toEqual([name, 'forbidden'])

    const manager = (await a.person({ role: 'manager' })).member
    const { id } = await createItem(manager, { ...details, tracking: 'bulk', quantity: 4 })
    await service.setCount(manager, { id, quantity: 5, oldQuantity: 4 })
    expect((await getItem(manager, id))!.bulkQuantity).toBe(5)
  })
})

describe('items', () => {
  test('what the form sends is checked', () => {
    const form = { name: ' SM58 ', itemGroup: 'musical', categoryId: '', newCategory: '', brand: '', model: ' ', notes: '', quantity: '' }
    expect(newItemSchema.parse({ ...form, tracking: 'individual' })).toEqual({ ...details, name: 'SM58', tracking: 'individual' })
    const wrong = newItemSchema.safeParse({ ...form, name: ' ', tracking: 'bulk' })
    expect(wrong.error!.issues.map((i) => [i.path.join('.'), i.message])).toEqual([['name', 'nameMissing'], ['quantity', 'count']])
    for (const quantity of ['-1', '1.5', '100001', 'ten']) expect(setCountSchema.safeParse({ id: randomUUID(), quantity, oldQuantity: 10 }).success).toBe(false)
    for (const quantity of ['0', '100000']) expect(setCountSchema.safeParse({ id: randomUUID(), quantity, oldQuantity: 10 }).success).toBe(true)
  })

  test('a name that nobody can see is no name, and a text that is too long says how long it may be', () => {
    const problem = (result: { error?: { issues: { message: string }[] } }) => result.error?.issues.map((i) => i.message)
    const form = { ...details, categoryId: '', newCategory: '', brand: '', model: '', notes: '', tracking: 'individual' }
    for (const name of ['\u200B', '\u200B\u200B', '\0', ' \u00AD ']) {
      expect(problem(newItemSchema.safeParse({ ...form, name }))).toEqual(['nameMissing'])
      expect(problem(newCategorySchema.safeParse({ name }))).toEqual(['categoryMissing'])
      expect(problem(addUnitsSchema.safeParse({ itemId: randomUUID(), units: [{ assetLabel: name, serialNumber: '' }] }))).toEqual(['labelMissing'])
    }
    expect(newItemSchema.parse({ ...form, name: 'SM\0 58' }).name).toBe('SM 58')
    expect(problem(newItemSchema.safeParse({ ...form, name: 'x'.repeat(201), notes: 'x'.repeat(5001) }))).toEqual(['tooLong:200', 'tooLong:5000'])
    expect(problem(editUnitSchema.safeParse({ ...savedUnit, id: randomUUID(), serialNumber: '', notes: '', assetLabel: 'x'.repeat(101), was: savedUnit }))).toEqual(['tooLong:100'])
  })

  test('a second item with the same name is only made once the person has seen that there is one', async () => {
    const c = await makeCompany()
    const item = { ...details, name: 'XLR 10 m', tracking: 'individual' as const }
    const { id } = await service.createItem(c.owner, item)
    expect(await refusal(service.createItem(c.owner, { ...item, name: 'xlr 10 M' }))).toMatchObject({ code: 'item_exists', details: { id, name: 'XLR 10 m' } })
    expect((await listItems(c.owner, filter())).total).toBe(1)
    const { id: second } = await service.createItem(c.owner, { ...item, sameName: true })
    // An archived one is often replaced by one with the same name.
    for (const old of [id, second]) await service.archiveItem(c.owner, { id: old })
    await service.createItem(c.owner, item)
  })

  test('two people edit the same item: the second is asked to reload, and nothing is lost', async () => {
    const { id } = await createItem(owner, { ...details, tracking: 'individual' })
    const form = { ...details, id, was: savedItem }
    const saves = [{ ...form, notes: 'Hums' }, { ...form, brand: 'Vox' }].map((input) => service.updateItem(owner, input).then(() => 'saved', (e) => toAppError(e).code))
    expect((await Promise.all(saves)).sort()).toEqual(['reload', 'saved'])
    // Going on from what was saved works, also with the same form again.
    const saved = await service.updateItem(owner, { ...details, id, was: (await itemNow(id))!, notes: 'Hums' })
    await service.updateItem(owner, { ...details, id, was: saved, notes: 'Hums', brand: 'Vox' })
    expect(await itemNow(id)).toMatchObject({ notes: 'Hums', brand: 'Vox' })
  })

  test('an item and its units are created together, or not at all', async () => {
    const [first, taken] = [label(), label()]
    const unit = (assetLabel: string) => ({ assetLabel, serialNumber: null })
    const item = { ...details, name: `Kit ${first}`, tracking: 'individual' as const }
    const { id } = await createItem(owner, { ...item, units: [unit(first), unit(taken)] })
    expect((await getItem(owner, id))!.units.map((u) => u.assetLabel).sort()).toEqual([first, taken].sort())
    const other = { ...item, name: `Other ${first}`, newCategory: `New ${first}` }
    expect((await refusal(createItem(owner, { ...other, units: [unit(label()), unit(taken)] }))).code).toBe('label_taken')
    expect((await listItems(owner, filter({ q: other.name }))).total).toBe(0)
    expect((await listCategories(owner)).map((c) => c.name)).not.toContain(other.newCategory)
  })

  test('tracking can change only without units and bookings', async () => {
    const item = await a.unitItem('Unsure', 0)
    await service.changeTracking(owner, { id: item.id, tracking: 'bulk', quantity: 7 })
    expect(await itemNow(item.id)).toMatchObject({ tracking: 'bulk', bulkQuantity: 7 })
    await service.changeTracking(owner, { id: item.id, tracking: 'individual' })
    expect(await itemNow(item.id)).toMatchObject({ tracking: 'individual', bulkQuantity: null })
    await service.addUnits(owner, { itemId: item.id, units: [{ assetLabel: label(), serialNumber: null }] })
    expect((await refusal(service.changeTracking(owner, { id: item.id, tracking: 'bulk', quantity: 1 }))).code).toBe('tracking_locked')

    const bulk = await a.bulkItem()
    const cancelled = await a.event()
    await book(a, cancelled.id, [bulk.id, 1])
    await setStatus(a, cancelled.id, 'cancelled')
    expect((await refusal(service.changeTracking(owner, { id: bulk.id, tracking: 'individual' }))).code).toBe('tracking_locked')
  })

  test('adding units while the tracking changes: one of the two is refused', async () => {
    for (let i = 0; i < 10; i++) {
      const item = await a.unitItem('Race', 0)
      const results = await Promise.allSettled([
        service.addUnits(owner, { itemId: item.id, units: [{ assetLabel: label(), serialNumber: null }] }),
        service.changeTracking(owner, { id: item.id, tracking: 'bulk', quantity: 1 }),
      ])
      const refused = results.filter((r) => r.status === 'rejected')
      expect(refused.map((r) => toAppError(r.reason).code)).toEqual(['tracking_locked'])
    }
  })

  test('archiving names the confirmed events that still need it; tentative, cancelled and past ones do not count', async () => {
    const item = await a.unitItem('PA element', 2)
    const [one, two] = item.units.map((u) => u.id) as [string, string]
    await bookedEvent(a, [one], { inHours: -48 })
    await book(a, (await a.event()).id, [one])
    const gone = await bookedEvent(a, [two])
    await setStatus(a, gone.id, 'cancelled')
    const next = await bookedEvent(a, [one, two], { name: 'Ohrid Summer Stage' })
    const refused = await refusal(service.archiveItem(owner, { id: item.id }))
    expect(refused.code).toBe('equipment_still_booked')
    const groups = groupBookings(refused.details!.bookings as BookingLine[])
    expect(groups).toMatchObject([{ eventId: next.id, eventName: 'Ohrid Summer Stage', quantity: 2, gearOutAt: next.gearOutAt }])
    expect(new Set(groups[0]!.labels)).toEqual(new Set(item.units.map((u) => u.assetLabel)))

    await setStatus(a, next.id, 'cancelled')
    await service.archiveItem(owner, { id: item.id })
    expect((await getItem(owner, item.id))!.archivedAt).toBeInstanceOf(Date)
    await service.restoreItem(owner, { id: item.id })
    expect((await itemNow(item.id))!.archivedAt).toBeNull()

    const bulk = await a.bulkItem()
    await bookedEvent(a, [bulk.id, 1])
    expect((await refusal(service.archiveItem(owner, { id: bulk.id }))).code).toBe('equipment_still_booked')
  })

  test('only what was never on an event can be deleted', async () => {
    const fresh = await a.unitItem('Typing error', 2)
    await service.deleteItem(owner, { id: fresh.id })
    expect(await itemNow(fresh.id)).toBeUndefined()
    expect((await refusal(service.deleteItem(owner, { id: fresh.id }))).code).toBe('not_found')

    const used = await a.unitItem('Used', 2)
    await book(a, (await a.event()).id, [used.units[0]!.id])
    expect((await refusal(service.deleteItem(owner, { id: used.id }))).code).toBe('has_history')
    expect((await refusal(service.deleteUnit(owner, { id: used.units[0]!.id }))).code).toBe('has_history')
    expect((await getItem(owner, used.id))!).toMatchObject({ used: true })
    expect(Object.fromEntries((await getItem(owner, used.id))!.units.map((u) => [u.id, u.used]))).toEqual({ [used.units[0]!.id]: true, [used.units[1]!.id]: false })
    await service.deleteUnit(owner, { id: used.units[1]!.id })
    expect((await getItem(owner, used.id))!.units).toHaveLength(1)

    const bulk = await a.bulkItem()
    await book(a, (await a.event()).id, [bulk.id, 1])
    expect((await refusal(service.deleteItem(owner, { id: bulk.id }))).code).toBe('has_history')
  })
})

describe('units', () => {
  test('several at once, all or none; a taken label is named with its item', async () => {
    const [item, other] = [await a.unitItem('New one', 0), await a.unitItem('Other', 0)]
    const [l1, l2, l3] = [label(), label(), label()]
    const units = (...labels: string[]) => labels.map((assetLabel) => ({ assetLabel, serialNumber: null }))
    expect(await service.addUnits(owner, { itemId: item.id, units: [{ assetLabel: l1, serialNumber: 'SN-1' }, ...units(l2)] })).toEqual({ added: 2 })
    const refused = await refusal(service.addUnits(owner, { itemId: other.id, units: units(l3, l1.toLowerCase()) }))
    expect(refused).toMatchObject({ code: 'label_taken', details: { taken: [{ assetLabel: l1, itemName: 'New one' }] } })
    expect((await getItem(owner, other.id))!.units).toEqual([])
    expect((await refusal(service.addUnits(owner, { itemId: other.id, units: units(l3, l3.toLowerCase()) }))).code).toBe('invalid')
    expect(addUnitsSchema.safeParse({ itemId: item.id, units: [] }).success).toBe(false)

    const [first] = (await getItem(owner, item.id))!.units
    const edit = { id: first!.id, serialNumber: 'SN-9', condition: 'worn' as const, notes: 'Dent', was: (await unitNow(first!.id))! }
    expect((await refusal(service.updateUnit(owner, { ...edit, assetLabel: first!.assetLabel === l1 ? l2 : l1 }))).code).toBe('label_taken')
    await service.updateUnit(owner, { ...edit, assetLabel: first!.assetLabel.toLowerCase() }) // its own label is not taken
    expect(await unitNow(first!.id)).toMatchObject({ serialNumber: 'SN-9', condition: 'worn', notes: 'Dent', status: 'in_service' })
    // the same label in another company is no problem
    const b = await makeCompany()
    await service.addUnits(b.owner, { itemId: (await b.unitItem('B', 0)).id, units: units(l1) })
  })

  test('two people add the same labels at the same moment: one succeeds', async () => {
    const item = await a.unitItem('Same', 0)
    const units = Array.from({ length: 5 }, () => ({ assetLabel: label(), serialNumber: null }))
    const results = await Promise.allSettled([1, 2, 3, 4].map((i) => service.addUnits(owner, { itemId: item.id, units: i % 2 ? units : units.toReversed() })))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    for (const r of results) if (r.status === 'rejected') expect(toAppError(r.reason).code).toBe('label_taken')
    expect((await getItem(owner, item.id))!.units).toHaveLength(5)
  })

  test('out of service is always possible; its bookings stay and are marked', async () => {
    const item = await a.unitItem('Mixer', 1)
    const unit = item.units[0]!.id
    const event = await bookedEvent(a, [unit])
    await service.takeOutOfService(owner, { id: unit, condition: 'damaged', notes: 'At the repair shop', was: (await unitNow(unit))! })
    expect(await unitNow(unit)).toMatchObject({ status: 'out_of_service', condition: 'damaged', notes: 'At the repair shop' })
    expect((await getItem(owner, item.id))!.bookings).toMatchObject([{ eventId: event.id, state: 'out_of_service' }])
    await service.returnToService(owner, { id: unit, condition: 'good', notes: null, was: (await unitNow(unit))! })
    expect((await getItem(owner, item.id))!.bookings).toMatchObject([{ state: 'in_service' }])
    expect(await unitNow(unit)).toMatchObject({ status: 'in_service', notes: null })
  })

  test('a form that was opened before a unit broke does not put back the old condition and note', async () => {
    const { id } = (await a.unitItem('PAR light', 1)).units[0]!
    const was = (await unitNow(id))!
    const { assetLabel } = was
    const broken = { condition: 'damaged' as const, notes: 'Fuse blown, at the repair shop' }
    await service.takeOutOfService(owner, { id, was, ...broken })
    const code = async (run: Promise<unknown>) => (await refusal(run)).code
    expect(await code(service.updateUnit(owner, { id, was, assetLabel, serialNumber: 'SN9', condition: 'good', notes: null }))).toBe('reload')
    expect(await code(service.takeOutOfService(owner, { id, was, condition: 'good', notes: 'Missing' }))).toBe('reload')
    expect(await code(service.returnToService(owner, { id, was: { ...was, status: 'out_of_service' }, condition: 'good', notes: null }))).toBe('reload')
    expect(await unitNow(id)).toMatchObject({ ...broken, serialNumber: null, status: 'out_of_service' })
    await service.updateUnit(owner, { id, was: (await unitNow(id))!, assetLabel, serialNumber: 'SN9', ...broken })
    expect(await unitNow(id)).toMatchObject({ ...broken, serialNumber: 'SN9', status: 'out_of_service' })
  })

  test('retiring is refused with the events; a line that has ended does not prevent it, nor do tentative events', async () => {
    const item = await a.unitItem('Amp', 1)
    const unit = item.units[0]!.id
    // a festival that is running, whose unit was replaced an hour ago
    await bookedEvent(a, [unit], { inHours: -10, hours: 30, own: [-10, -1] })
    await book(a, (await a.event()).id, [unit])
    const event = await bookedEvent(a, [unit], { inHours: 100, name: 'Jazz Evening' })
    const refused = await refusal(service.retireUnit(owner, { id: unit }))
    expect(refused).toMatchObject({ code: 'equipment_still_booked', details: { bookings: [{ eventId: event.id, eventName: 'Jazz Evening' }] } })
    await setStatus(a, event.id, 'cancelled')
    await service.retireUnit(owner, { id: unit })
    expect((await unitNow(unit))!.status).toBe('retired')
    await service.returnToService(owner, { id: unit, condition: 'good', notes: null, was: (await unitNow(unit))! }) // retired by mistake
  })

  test('retire, archive and delete against a confirmation at the same moment: never both', async () => {
    const tries: [string, (unit: string, item: string) => Promise<unknown>][] = [
      ['retire', (id) => service.retireUnit(owner, { id })],
      ['archive', (_, id) => service.archiveItem(owner, { id })],
    ]
    for (const [name, change] of tries)
      for (let i = 0; i < 10; i++) {
        const item = await a.unitItem(name, 1)
        const unit = item.units[0]!.id
        const event = await a.event()
        await book(a, event.id, [unit])
        const results = await Promise.allSettled([change(unit, item.id), setStatus(a, event.id, 'confirmed')])
        expect([name, results.filter((r) => r.status === 'fulfilled').length]).toEqual([name, 1])
      }
    for (let i = 0; i < 10; i++) {
      const item = await a.unitItem('delete', 1)
      const event = await a.event()
      const results = await Promise.allSettled([service.deleteUnit(owner, { id: item.units[0]!.id }), book(a, event.id, [item.units[0]!.id])])
      const codes = results.flatMap((r) => (r.status === 'rejected' ? [toAppError(r.reason).code] : []))
      expect(codes).toHaveLength(1)
      expect(['has_history', 'not_found']).toContain(codes[0])
    }
  })
})

describe('counts (BR-10)', () => {
  test('down to the peak and no further, and only the events at the peak are named', async () => {
    const item = await a.bulkItem('Cable', 50)
    await bookedEvent(a, [item.id, 25], { inHours: 100, hours: 10, name: 'Friday' })
    await bookedEvent(a, [item.id, 20], { inHours: 105, hours: 10, name: 'Overlaps Friday' })
    await bookedEvent(a, [item.id, 30], { inHours: 200, name: 'Alone' })
    await bookedEvent(a, [item.id, 50], { inHours: -100, name: 'Past' })
    await book(a, (await a.event({ inHours: 100, name: 'Tentative' })).id, [item.id, 40])

    const names = async (quantity: number) => {
      const e = await refusal(service.setCount(owner, { id: item.id, quantity, oldQuantity: 50 }))
      return [e.code, e.details!.minimum, (e.details!.bookings as BookingLine[]).map((b) => b.eventName)]
    }
    expect(await names(44)).toEqual(['bulk_not_enough', 45, ['Friday', 'Overlaps Friday']])
    expect(await names(29)).toEqual(['bulk_not_enough', 45, ['Friday', 'Overlaps Friday', 'Alone']])
    expect((await getItem(owner, item.id))!).toMatchObject({ bulkQuantity: 50, peak: { firm: 45, everyone: 65 } })
    await service.setCount(owner, { id: item.id, quantity: 45, oldQuantity: 50 })
    expect((await refusal(service.setCount(owner, { id: item.id, quantity: 46, oldQuantity: 50 }))).code).toBe('reload')
    await service.setCount(owner, { id: item.id, quantity: 100_000, oldQuantity: 45 })
    expect((await itemNow(item.id))!.bulkQuantity).toBe(100_000)
    expect((await refusal(service.setCount(owner, { id: (await a.unitItem()).id, quantity: 1, oldQuantity: 0 }))).code).toBe('invalid')
  })

  test('a booking that is running counts, one that is over does not', async () => {
    const item = await a.bulkItem('Deck', 10)
    await bookedEvent(a, [item.id, 6], { inHours: -20, hours: 40, own: [-20, -2] })
    await bookedEvent(a, [item.id, 4], { inHours: -3, hours: 5 })
    expect(await refusal(service.setCount(owner, { id: item.id, quantity: 3, oldQuantity: 10 }))).toMatchObject({ details: { minimum: 4 } })
    await service.setCount(owner, { id: item.id, quantity: 4, oldQuantity: 10 })
  })

  test('reducing while events are being confirmed: never fewer than booked', async () => {
    for (let i = 0; i < 10; i++) {
      const item = await a.bulkItem('Race', 10)
      const wanted = await Promise.all([6, 4].map(async (quantity) => {
        const event = await a.event()
        await book(a, event.id, [item.id, quantity])
        return event.id
      }))
      await Promise.allSettled([service.setCount(owner, { id: item.id, quantity: 5, oldQuantity: 10 }), ...wanted.map((id) => setStatus(a, id, 'confirmed'))])
      const now = (await getItem(owner, item.id))!
      expect(now.peak.firm).toBeLessThanOrEqual(now.bulkQuantity!)
    }
  })
})

test('the item page lists current and future bookings, tentative ones too, with their own times (FR-INV-6)', async () => {
  const item = await a.unitItem('Listed', 1)
  const unit = [item.units[0]!.id]
  await bookedEvent(a, unit, { inHours: -100, name: 'Over' })
  await bookedEvent(a, unit, { inHours: -1, name: 'Running' })
  await bookedEvent(a, unit, { inHours: 50, name: 'Own times', own: [40, 45] })
  await book(a, (await a.event({ inHours: 60, name: 'Plan' })).id, unit)
  await setStatus(a, (await bookedEvent(a, unit, { inHours: 70, name: 'Off' })).id, 'cancelled')
  const bookings = (await getItem(owner, item.id))!.bookings
  expect(bookings.map((b) => [b.eventName, b.status])).toEqual([['Running', 'confirmed'], ['Own times', 'confirmed'], ['Plan', 'tentative']])
  expect(bookings[1]!.gearOutAt).toEqual(hoursFromNow(40))
})

test('categories: no doubles, rename, and deleting one keeps its items', async () => {
  const c = await makeCompany()
  const cables = await service.createCategory(c.owner, { name: 'Cables' })
  expect((await refusal(service.createCategory(c.owner, { name: 'cables' }))).code).toBe('category_taken')
  const { id } = await createItem(c.owner, { ...details, categoryId: cables.id, tracking: 'individual' })
  await service.renameCategory(c.owner, { id: cables.id, name: 'Leads' })
  // made while saving an item; a name that exists already means that category, also for two people at once
  const made = await Promise.all(['leads', 'Mixers', 'MIXERS'].map((newCategory) => createItem(c.owner, { ...details, newCategory, tracking: 'individual' })))
  const [one, two] = await Promise.all(made.slice(1).map((i) => getItem(c.owner, i.id)))
  expect(one!.categoryId).toBe(two!.categoryId)
  expect((await listCategories(c.owner)).map((x) => [x.name.toLowerCase(), x.items])).toEqual([['leads', 2], ['mixers', 2]])
  await service.deleteCategory(c.owner, { id: cables.id })
  expect(await getItem(c.owner, id)).toMatchObject({ categoryId: null, category: null })
})

describe('finding items (FR-INV-5)', () => {
  test('by name, brand, model, label and serial number, and with filters', async () => {
    const c = await makeCompany()
    const mics = await service.createCategory(c.owner, { name: 'Microphones' })
    const sm58 = await createItem(c.owner, { ...details, name: 'Vocal mic', brand: 'Shure', model: 'SM58', categoryId: mics.id, tracking: 'individual' })
    await service.addUnits(c.owner, { itemId: sm58.id, units: [{ assetLabel: 'V-01', serialNumber: 'XK4471' }, { assetLabel: 'V-02', serialNumber: null }, { assetLabel: 'V-03', serialNumber: null }] })
    const amp = await createItem(c.owner, { ...details, name: '100% valve amp', tracking: 'individual' })
    const cable = await createItem(c.owner, { ...details, name: 'Кабел 10 м', itemGroup: 'miscellaneous', tracking: 'bulk', quantity: 60 })
    const find = async (over: Parameters<typeof filter>[0]) => (await listItems(c.owner, filter(over))).items.map((i) => i.id)

    expect(await find({ q: 'shure sm58' })).toEqual([sm58.id])
    expect(await find({ q: 'xk44' })).toEqual([sm58.id])
    expect(await find({ q: 'mic v-02' })).toEqual([sm58.id])
    expect(await find({ q: 'кабел' })).toEqual([cable.id])
    expect(await find({ q: '100%' })).toEqual([amp.id])
    expect(await find({ q: '_' })).toEqual([])
    expect((await listItems(c.owner, filter({ q: 'V-02' }))).items[0]!.found.map((u) => u.assetLabel)).toEqual(['V-02'])
    expect(await find({ group: 'miscellaneous' })).toEqual([cable.id])
    expect(await find({ category: mics.id })).toEqual([sm58.id])

    const [v1, v2] = (await getItem(c.owner, sm58.id))!.units
    await service.takeOutOfService(c.owner, { id: v1!.id, condition: 'good', notes: 'Missing', was: v1! })
    await service.retireUnit(c.owner, { id: v2!.id })
    expect((await listItems(c.owner, filter({ status: 'out_of_service' }))).items).toMatchObject([{ id: sm58.id, units: 2, outOfService: 1, retired: 1 }])
    await service.archiveItem(c.owner, { id: sm58.id })
    expect(await find({})).toEqual([amp.id, cable.id])
    expect(await find({ archived: '1' })).toEqual([sm58.id])
    expect(filter({ group: 'x', page: '-2', category: 'y' })).toEqual({ q: '', page: 1 })
    expect(await find({ q: '\0' })).toEqual([amp.id, cable.id]) // a damaged address
  })

  test('2,000 items stay fast, and no item is missing or shown twice between pages', async () => {
    const c = await makeCompany()
    await c.run(async (tx) => {
      await tx.execute(sql`insert into equipment_items (company_id, name, item_group, tracking) select ${c.companyId}, 'Item ' || i / 10, 'musical', 'individual' from generate_series(1, 2000) i`)
      await tx.execute(sql`insert into equipment_units (company_id, item_id, asset_label) select company_id, id, 'U-' || id || '-' || n from equipment_items, generate_series(1, 3) n`)
    })
    const first = await listItems(c.owner, filter())
    expect([first.total, first.pages, first.items.length]).toEqual([2000, 40, 50])
    const ids = new Set<string>()
    for (let page = 1; page <= 40; page++) for (const i of (await listItems(c.owner, filter({ page: String(page) }))).items) ids.add(i.id)
    expect(ids.size).toBe(2000)
    expect((await listItems(c.owner, filter({ page: '99' }))).page).toBe(40)
    const start = performance.now()
    await listItems(c.owner, filter({ q: 'item u-' }))
    expect(performance.now() - start).toBeLessThan(400)
  })
})
