import { and, eq, exists, gt, ilike, inArray, isNotNull, isNull, ne, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { companies, equipmentCategories, equipmentItems, equipmentUnits, eventBulkItems, eventEquipment, events, eventUnits } from '@/db/schema'
import { rows, withCompany, type Tx } from '@/db/with-company'
import { hiddenNumber, ifSeen } from '@/features/events/hidden'
import { requireManager, type Member } from '@/lib/permissions'
import type { BookingLine } from './bookings'
import { compareLabels } from './labels'
import type { ItemFilter } from './schemas'

export const PAGE_SIZE = 50

const contains = (word: string) => `%${word.replace(/[\\%_]/g, '\\$&')}%`
const unitOfItem = (tx: Tx, ...conditions: (SQL | undefined)[]) =>
  exists(tx.select({ one: sql`1` }).from(equipmentUnits).where(and(eq(equipmentUnits.itemId, equipmentItems.id), ...conditions)))
const labelOrSerial = (word: string) => or(ilike(equipmentUnits.assetLabel, contains(word)), ilike(equipmentUnits.serialNumber, contains(word)))

/** One page of the inventory (FR-INV-5). Every word must occur in the name, brand, model, a label or a serial number. */
export async function listItems(member: Member, filter: ItemFilter) {
  requireManager(member)
  const words = filter.q.split(/\s+/).filter(Boolean)
  return withCompany(member.companyId, member.userId, async (tx) => {
    const where = and(
      filter.archived ? isNotNull(equipmentItems.archivedAt) : isNull(equipmentItems.archivedAt),
      filter.group ? eq(equipmentItems.itemGroup, filter.group) : undefined,
      filter.category ? eq(equipmentItems.categoryId, filter.category) : undefined,
      filter.status ? unitOfItem(tx, eq(equipmentUnits.status, filter.status)) : undefined,
      ...words.map((word) =>
        or(ilike(equipmentItems.name, contains(word)), ilike(equipmentItems.brand, contains(word)), ilike(equipmentItems.model, contains(word)), unitOfItem(tx, labelOrSerial(word))),
      ),
    )
    const total = await tx.$count(equipmentItems, where)
    const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
    const page = Math.min(filter.page, pages)
    const units = (status: SQL) => sql<number>`(select count(*)::int from ${equipmentUnits} where ${equipmentUnits.itemId} = ${equipmentItems.id} and ${equipmentUnits.status} ${status})`
    const items = await tx
      .select({
        id: equipmentItems.id, name: equipmentItems.name, brand: equipmentItems.brand, model: equipmentItems.model, itemGroup: equipmentItems.itemGroup,
        category: equipmentCategories.name, tracking: equipmentItems.tracking, bulkQuantity: equipmentItems.bulkQuantity,
        units: units(sql`<> 'retired'`), outOfService: units(sql`= 'out_of_service'`), retired: units(sql`= 'retired'`),
      })
      .from(equipmentItems)
      .leftJoin(equipmentCategories, eq(equipmentCategories.id, equipmentItems.categoryId))
      .where(where)
      .orderBy(sql`lower(${equipmentItems.name})`, equipmentItems.id)
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE)
    // Whoever searches for a label wants to see that unit, not only its item.
    const found = words.length && items.length
      ? await tx
          .select({ id: equipmentUnits.id, itemId: equipmentUnits.itemId, assetLabel: equipmentUnits.assetLabel, serialNumber: equipmentUnits.serialNumber, status: equipmentUnits.status })
          .from(equipmentUnits)
          .where(and(inArray(equipmentUnits.itemId, items.map((i) => i.id)), or(...words.map(labelOrSerial))))
          .orderBy(sql`lower(${equipmentUnits.assetLabel})`)
      : []
    const foundByName = (i: (typeof items)[number]) => {
      const text = [i.name, i.brand, i.model].join(' ').toLowerCase()
      return words.every((word) => text.includes(word.toLowerCase()))
    }
    return { total, page, pages, items: items.map((item) => ({ ...item, found: foundByName(item) ? [] : found.filter((u) => u.itemId === item.id) })) }
  })
}
export type ListedItem = Awaited<ReturnType<typeof listItems>>['items'][number]

export async function listCategories(member: Member) {
  requireManager(member)
  return withCompany(member.companyId, member.userId, (tx) =>
    tx
      .select({ id: equipmentCategories.id, name: equipmentCategories.name, items: sql<number>`count(${equipmentItems.id})::int` })
      .from(equipmentCategories)
      .leftJoin(equipmentItems, eq(equipmentItems.categoryId, equipmentCategories.id))
      .groupBy(equipmentCategories.id)
      .orderBy(sql`lower(${equipmentCategories.name})`),
  )
}
export type Category = Awaited<ReturnType<typeof listCategories>>[number]

/**
 * Lines of current and future events that are not cancelled (FR-INV-6), soonest first. The inventory is for every manager,
 * so also those of events that a limited one may not see: without what tells which event it is (BR-18).
 */
export function currentBookings(tx: Tx, member: Member, where: SQL | undefined): Promise<BookingLine[]> {
  const g = eventEquipment
  const event = sql`events.id`
  return tx
    .select({
      eventId: ifSeen<string>(member, event, event), hidden: hiddenNumber(member, event), eventName: ifSeen<string>(member, event, sql`events.name`), locationName: ifSeen<string>(member, event, sql`events.location_name`),
      status: events.status, calledOff: sql<boolean>`${events.calledOffAt} is not null`, timeZone: events.timeZone,
      gearOutAt: g.gearOutAt, gearBackAt: g.gearBackAt, unitId: g.unitId, assetLabel: g.assetLabel, quantity: g.quantity,
      state: sql<BookingLine['state']>`case when ${equipmentItems.archivedAt} is not null then 'archived' else coalesce(${equipmentUnits.status}, 'in_service') end`,
    })
    .from(g)
    .innerJoin(events, eq(events.id, g.eventId))
    .innerJoin(equipmentItems, eq(equipmentItems.id, g.itemId))
    .leftJoin(equipmentUnits, eq(equipmentUnits.id, g.unitId))
    .where(and(gt(g.gearBackAt, sql`now()`), ne(events.status, 'cancelled'), where))
    .orderBy(g.gearOutAt, g.gearBackAt, events.id)
}

/** Is this item, or any of its units, on any event: past, tentative or cancelled ones count too (FR-INV-7). */
export async function itemWasUsed(tx: Tx, itemId: string): Promise<boolean> {
  const [r] = await rows<{ used: boolean }>(tx, sql`select exists (select from ${eventBulkItems} where ${eventBulkItems.itemId} = ${itemId})
    or exists (select from ${eventUnits} join ${equipmentUnits} on ${equipmentUnits.id} = ${eventUnits.unitId} where ${equipmentUnits.itemId} = ${itemId}) as used`)
  return r!.used
}

/** Everything the item page shows; null if there is no such item in this company. */
export async function getItem(member: Member, id: string) {
  requireManager(member)
  if (!z.uuid().safeParse(id).success) return null
  return withCompany(member.companyId, member.userId, async (tx) => {
    const [item] = await tx
      .select({
        id: equipmentItems.id, name: equipmentItems.name, itemGroup: equipmentItems.itemGroup, categoryId: equipmentItems.categoryId, category: equipmentCategories.name,
        brand: equipmentItems.brand, model: equipmentItems.model, notes: equipmentItems.notes, tracking: equipmentItems.tracking, bulkQuantity: equipmentItems.bulkQuantity,
        archivedAt: equipmentItems.archivedAt, timeZone: companies.timeZone,
      })
      .from(equipmentItems)
      .innerJoin(companies, eq(companies.id, equipmentItems.companyId))
      .leftJoin(equipmentCategories, eq(equipmentCategories.id, equipmentItems.categoryId))
      .where(eq(equipmentItems.id, id))
    if (!item) return null
    const units = await tx
      .select({
        id: equipmentUnits.id, assetLabel: equipmentUnits.assetLabel, serialNumber: equipmentUnits.serialNumber, condition: equipmentUnits.condition,
        status: equipmentUnits.status, notes: equipmentUnits.notes,
        // Drizzle leaves the table out of ${equipmentUnits.id} here
        used: sql<boolean>`exists (select from ${eventUnits} b where b.unit_id = ${equipmentUnits}.id)`,
      })
      .from(equipmentUnits)
      .where(eq(equipmentUnits.itemId, id))
    // The most pieces booked at any moment from now on: by confirmed events, and with every tentative one
    const [peak] = await rows<{ firm: number; everyone: number }>(tx, sql`select app.bulk_peak(${id}, tstzrange(now(), null)) as firm, app.bulk_peak(${id}, tstzrange(now(), null), null, true) as everyone`)
    return {
      ...item,
      units: units.sort((a, b) => compareLabels(a.assetLabel, b.assetLabel)),
      bookings: await currentBookings(tx, member, eq(eventEquipment.itemId, id)),
      peak: peak!,
      used: await itemWasUsed(tx, id),
    }
  })
}
export type ItemPage = NonNullable<Awaited<ReturnType<typeof getItem>>>
export type Unit = ItemPage['units'][number]
