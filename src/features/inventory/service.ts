import { and, eq, inArray, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { equipmentCategories, equipmentItems, equipmentUnits, eventEquipment, events, eventUnits } from '@/db/schema'
import { takeTurn } from '@/db/turn'
import { rows, withCompany, type Tx } from '@/db/with-company'
import { AppError } from '@/lib/errors'
import { requireManager, type Member } from '@/lib/permissions'
import { requireUnchanged } from '@/lib/unchanged'
import { repeatedLabels } from './labels'
import { currentBookings, itemWasUsed } from './queries'
import type * as s from './schemas'

type Id = z.output<typeof s.idSchema>

async function save<T>(member: Member, fn: (tx: Tx) => Promise<T>): Promise<T> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, fn)
}
/** For changes to stock, and to what several people edit: waits its turn first, so that nothing slips in between the check and the change. */
const saveStock = <T>(member: Member, fn: (tx: Tx) => Promise<T>) =>
  save(member, async (tx) => {
    await takeTurn(tx, member)
    return fn(tx)
  })

async function itemById(tx: Tx, id: string) {
  const [item] = await tx.select().from(equipmentItems).where(eq(equipmentItems.id, id))
  if (!item) throw new AppError('not_found')
  return item
}
async function unitById(tx: Tx, id: string) {
  const [unit] = await tx.select().from(equipmentUnits).where(eq(equipmentUnits.id, id))
  if (!unit) throw new AppError('not_found')
  return unit
}
const changed = ({ rowCount }: { rowCount: number | null }) => {
  if (!rowCount) throw new AppError('not_found')
}
const confirmed = eq(events.status, 'confirmed')

// Items

/** The chosen category, or a new one by name. If one with that name exists already, that one is meant. */
async function categoryOf(tx: Tx, member: Member, input: { categoryId: string | null; newCategory: string | null }) {
  if (!input.newCategory) return input.categoryId
  const c = equipmentCategories
  await tx.insert(c).values({ companyId: member.companyId, name: input.newCategory }).onConflictDoNothing()
  const [category] = await tx.select({ id: c.id }).from(c).where(sql`lower(${c.name}) = lower(${input.newCategory})`)
  return category!.id
}

/**
 * Individual units can come along, so that an item and its labels are one step (FR-INV-1). A name that the inventory
 * has already is refused until `sameName` says that it is meant, because the stock would be split over two entries.
 */
export const createItem = (member: Member, input: z.output<typeof s.newItemSchema>) =>
  save(member, async (tx) => {
    const { itemGroup, name, brand, model, notes, tracking } = input
    if (!input.sameName) {
      const i = equipmentItems
      const [same] = await tx.select({ id: i.id, name: i.name }).from(i).where(and(sql`lower(${i.name}) = lower(${name})`, isNull(i.archivedAt))).limit(1)
      if (same) throw new AppError('item_exists', same)
    }
    const categoryId = await categoryOf(tx, member, input)
    const [item] = await tx
      .insert(equipmentItems)
      .values({ companyId: member.companyId, categoryId, itemGroup, name, brand, model, notes, tracking, bulkQuantity: input.tracking === 'bulk' ? input.quantity : null })
      .returning({ id: equipmentItems.id })
    if (input.tracking === 'individual' && input.units?.length) await insertUnits(tx, member, item!.id, input.units)
    return item!
  })

/** Returns what is saved now: the `was` of the next save. */
export const updateItem = (member: Member, input: z.output<typeof s.editItemSchema>) =>
  saveStock(member, async (tx) => {
    const now = await itemById(tx, input.id)
    requireUnchanged(input.was, { name: now.name, itemGroup: now.itemGroup, categoryId: now.categoryId, brand: now.brand, model: now.model, notes: now.notes })
    const { itemGroup, name, brand, model, notes } = input
    const details = { categoryId: await categoryOf(tx, member, input), itemGroup, name, brand, model, notes }
    await tx.update(equipmentItems).set(details).where(eq(equipmentItems.id, input.id))
    return details
  })

/** Only while the item has no units and was never booked (FR-INV-2). */
export const changeTracking = (member: Member, input: z.output<typeof s.changeTrackingSchema>) =>
  saveStock(member, async (tx) => {
    await itemById(tx, input.id)
    if ((await tx.$count(equipmentUnits, eq(equipmentUnits.itemId, input.id))) || (await itemWasUsed(tx, input.id))) throw new AppError('tracking_locked')
    await tx
      .update(equipmentItems)
      .set({ tracking: input.tracking, bulkQuantity: input.tracking === 'bulk' ? input.quantity : null })
      .where(eq(equipmentItems.id, input.id))
  })

/** BR-10: never below what confirmed events need at any moment from now on. The refusal gives that minimum and the events. */
export const setCount = (member: Member, { id, quantity }: z.output<typeof s.setCountSchema>) =>
  saveStock(member, async (tx) => {
    const item = await itemById(tx, id)
    if (item.tracking !== 'bulk') throw new AppError('invalid')
    const [peak] = await rows<{ minimum: number }>(tx, sql`select app.bulk_peak(${id}, tstzrange(now(), null)) as minimum`)
    if (quantity < peak!.minimum) {
      // Only bookings during which more than the new number is out
      const g = eventEquipment
      const during = sql`app.bulk_peak(${id}, tstzrange(${g.gearOutAt}, ${g.gearBackAt}) * tstzrange(now(), null)) > ${quantity}`
      throw new AppError('bulk_not_enough', { minimum: peak!.minimum, bookings: await currentBookings(tx, member, and(eq(g.itemId, id), confirmed, during)) })
    }
    await tx.update(equipmentItems).set({ bulkQuantity: quantity }).where(eq(equipmentItems.id, id))
  })

/** Refused while a confirmed event books it now or later (BR-9). */
export const archiveItem = (member: Member, { id }: Id) =>
  saveStock(member, async (tx) => {
    await itemById(tx, id)
    const bookings = await currentBookings(tx, member, and(eq(eventEquipment.itemId, id), confirmed))
    if (bookings.length) throw new AppError('equipment_still_booked', { bookings })
    await tx.update(equipmentItems).set({ archivedAt: new Date() }).where(eq(equipmentItems.id, id))
  })

export const restoreItem = (member: Member, { id }: Id) =>
  saveStock(member, async (tx) => changed(await tx.update(equipmentItems).set({ archivedAt: null }).where(eq(equipmentItems.id, id))))

/** With its units. Only if none of it was ever on an event (FR-INV-7). */
export const deleteItem = (member: Member, { id }: Id) =>
  saveStock(member, async (tx) => {
    if (await itemWasUsed(tx, id)) throw new AppError('has_history')
    await tx.delete(equipmentUnits).where(eq(equipmentUnits.itemId, id))
    changed(await tx.delete(equipmentItems).where(eq(equipmentItems.id, id)))
  })

// Units

/** Refuses labels that another unit of the company has, and says which item has them. */
async function requireFreeLabels(tx: Tx, labels: string[], exceptUnit?: string) {
  const taken = await tx
    .select({ id: equipmentUnits.id, assetLabel: equipmentUnits.assetLabel, itemName: equipmentItems.name })
    .from(equipmentUnits)
    .innerJoin(equipmentItems, eq(equipmentItems.id, equipmentUnits.itemId))
    .where(inArray(sql`lower(${equipmentUnits.assetLabel})`, labels.map((l) => sql`lower(${l})`)))
    .orderBy(equipmentUnits.assetLabel)
  const others = taken.filter((u) => u.id !== exceptUnit).map(({ assetLabel, itemName }) => ({ assetLabel, itemName }))
  if (others.length) throw new AppError('label_taken', { taken: others })
}

async function insertUnits(tx: Tx, member: Member, itemId: string, units: { assetLabel: string; serialNumber: string | null }[]) {
  const labels = units.map((u) => u.assetLabel)
  if (repeatedLabels(labels).length) throw new AppError('invalid')
  await requireFreeLabels(tx, labels)
  await tx.insert(equipmentUnits).values(units.map((u) => ({ ...u, companyId: member.companyId, itemId })))
}

export const addUnits = (member: Member, { itemId, units }: z.output<typeof s.addUnitsSchema>) =>
  save(member, async (tx) => {
    await itemById(tx, itemId)
    await insertUnits(tx, member, itemId, units)
    return { added: units.length }
  })

/** Returns what is saved now, like the next two: the `was` of the next save. */
export const updateUnit = (member: Member, { id, was, ...unit }: z.output<typeof s.editUnitSchema>) =>
  saveStock(member, async (tx) => {
    const now = await unitById(tx, id)
    requireUnchanged(was, { assetLabel: now.assetLabel, serialNumber: now.serialNumber, condition: now.condition, notes: now.notes })
    await requireFreeLabels(tx, [unit.assetLabel], id)
    await tx.update(equipmentUnits).set(unit).where(eq(equipmentUnits.id, id))
    return unit
  })

/** Both forms save the condition and the note, so neither may put back what somebody else changed meanwhile. */
const changeService = (member: Member, { id, was, ...unit }: z.output<typeof s.returnToServiceSchema>, status: 'in_service' | 'out_of_service') =>
  saveStock(member, async (tx) => {
    const now = await unitById(tx, id)
    requireUnchanged(was, { status: now.status, condition: now.condition, notes: now.notes })
    await tx.update(equipmentUnits).set({ ...unit, status }).where(eq(equipmentUnits.id, id))
    return { ...unit, status }
  })

/** Always allowed, because it records a fact. Its bookings stay and are marked "out of service" (BR-9). */
export const takeOutOfService = (member: Member, input: z.output<typeof s.outOfServiceSchema>) => changeService(member, input, 'out_of_service')
export const returnToService = (member: Member, input: z.output<typeof s.returnToServiceSchema>) => changeService(member, input, 'in_service')

/** Refused while a confirmed event books it now or later (BR-9). */
export const retireUnit = (member: Member, { id }: Id) =>
  saveStock(member, async (tx) => {
    const bookings = await currentBookings(tx, member, and(eq(eventEquipment.unitId, id), confirmed))
    if (bookings.length) throw new AppError('equipment_still_booked', { bookings })
    changed(await tx.update(equipmentUnits).set({ status: 'retired' }).where(eq(equipmentUnits.id, id)))
  })

export const deleteUnit = (member: Member, { id }: Id) =>
  saveStock(member, async (tx) => {
    if (await tx.$count(eventUnits, eq(eventUnits.unitId, id))) throw new AppError('has_history')
    changed(await tx.delete(equipmentUnits).where(eq(equipmentUnits.id, id)))
  })

// Categories

export const createCategory = (member: Member, { name }: z.output<typeof s.newCategorySchema>) =>
  save(member, async (tx) => (await tx.insert(equipmentCategories).values({ companyId: member.companyId, name }).returning({ id: equipmentCategories.id, name: equipmentCategories.name }))[0]!)

export const renameCategory = (member: Member, { id, name }: z.output<typeof s.renameCategorySchema>) =>
  save(member, async (tx) => changed(await tx.update(equipmentCategories).set({ name }).where(eq(equipmentCategories.id, id))))

/** Its items stay, without a category. */
export const deleteCategory = (member: Member, { id }: Id) =>
  save(member, async (tx) => changed(await tx.delete(equipmentCategories).where(eq(equipmentCategories.id, id))))
