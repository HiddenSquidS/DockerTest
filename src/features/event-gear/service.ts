import { and, eq, inArray, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { equipmentItems, equipmentUnits, eventBulkItems, eventEquipment, eventUnits } from '@/db/schema'
import { requireEvent } from '@/db/scope'
import { withCompany, type Tx } from '@/db/with-company'
import { editEvent, eventNow, type EventNow } from '@/features/events/edit-event'
import { AppError } from '@/lib/errors'
import { readLocalTime, writeLocalTime, type LocalTime } from '@/lib/local-time'
import { requireManager, type Member } from '@/lib/permissions'
import { mergeEqualLines } from './merge'
import { gearClashes, stockInWindow, unitsInWindow, type Clash, type StockItem, type UnitChoice, type Window } from './queries'
import {
  MAX_QUANTITY, type addGearSchema, type addUnitsSchema, type GearTimes, type itemStockSchema, type lineSchema, type removeGearSchema,
  type replaceUnitSchema, type setQuantitySchema, type setTimesSchema, type stockSchema,
} from './schemas'

type Line = typeof eventEquipment.$inferSelect

/** How many tentative events also want a unit */
const planned = (unit: UnitChoice) => unit.wantedBy.length + unit.hiddenPlans.length

// ---- What is free -----------------------------------------------------------------------------------------------

/** For the picker: every item, and what is free in the event's window or in own times (FR-EQP-1). */
export async function stock(member: Member, input: z.output<typeof stockSchema>): Promise<{ window: Window; items: StockItem[] }> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    const window = windowOf(await eventNow(tx, member, input.eventId), input.times, new Date())
    return { window, items: await stockInWindow(tx, member, input.eventId, window) }
  })
}

/** Every unit of an item, and who has it. */
export async function units(member: Member, input: z.output<typeof itemStockSchema>): Promise<UnitChoice[]> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    const window = windowOf(await eventNow(tx, member, input.eventId), input.times, new Date())
    return unitsInWindow(tx, member, input.eventId, input.itemId, window)
  })
}

/** The other units of a line's item, and who has them in the time they would take over. Not those on this event then. */
export async function replacements(member: Member, input: z.output<typeof lineSchema>): Promise<UnitChoice[]> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    await requireEvent(tx, member, input.eventId)
    const line = await unitLine(tx, input.eventId, input.lineId)
    const all = await unitsInWindow(tx, member, input.eventId, line.itemId, takeover(line, new Date()).window)
    return all.filter((unit) => unit.heldBy?.eventId !== input.eventId && unit.id !== line.unitId)
  })
}

// ---- Changes ----------------------------------------------------------------------------------------------------

/** `clashes`: warnings about the lines just changed. Only a tentative event can have serious ones (BR-5). */
export type Added = { labels: string[]; quantity: number; clashes: Clash[]; item: StockItem }

/** Adds a number: pieces of a bulk item, or units that the app picks (FR-EQP-2, FR-EQP-3). */
export function addGear(member: Member, { eventId, itemId, quantity, times }: z.output<typeof addGearSchema>): Promise<Added> {
  return editGear(member, eventId, async (tx, event) => {
    const window = windowForNew(event, times)
    const [item] = await stockInWindow(tx, member, eventId, window, itemId)
    if (!item) throw new AppError('not_found')
    if (item.tracking === 'bulk') return added(tx, member, event, itemId, window, quantity, [await addPieces(tx, member, eventId, itemId, quantity, times && window)])

    const free = (await unitsInWindow(tx, member, eventId, itemId, window)).filter((unit) => unit.inService && !unit.heldBy)
    if (free.length < quantity) throw new AppError('not_enough_free', { itemName: item.name, wanted: quantity, free: free.length })
    // Units that a tentative event also wants come last, so that no clash is made without need.
    const chosen = free.sort((a, b) => planned(a) - planned(b)).slice(0, quantity)
    return added(tx, member, event, itemId, window, quantity, await insertUnits(tx, member, eventId, chosen.map((unit) => unit.id), times && window))
  })
}

/** Adds the units of one item that the manager chose. */
export function addUnits(member: Member, { eventId, unitIds, times }: z.output<typeof addUnitsSchema>): Promise<Added> {
  return editGear(member, eventId, async (tx, event) => {
    const window = windowForNew(event, times)
    const itemId = await requireBookable(tx, event, unitIds)
    return added(tx, member, event, itemId, window, unitIds.length, await insertUnits(tx, member, eventId, unitIds, times && window))
  })
}

/**
 * Another unit takes over a line. If the gear has already left, the old unit's line ends now and the new one has own
 * times from now until the old gear-back time (BR-9). If not, the new unit simply takes its place.
 */
export function replaceUnit(member: Member, { eventId, lineId, unitId, asOf }: z.output<typeof replaceUnitSchema>): Promise<{ clashes: Clash[] }> {
  return editGear(member, eventId, async (tx, event) => {
    const now = new Date()
    const line = await unitLine(tx, eventId, lineId)
    const { running, window } = takeover(line, now)
    requireSeenLeaving(line, asOf, now)
    if ((await requireBookable(tx, event, [unitId])) !== line.itemId) throw new AppError('invalid')
    if (running) await tx.update(eventUnits).set({ ownGearOutAt: line.gearOutAt, ownGearBackAt: now }).where(eq(eventUnits.id, lineId))
    else await tx.delete(eventUnits).where(eq(eventUnits.id, lineId))
    const lines = await insertUnits(tx, member, eventId, [unitId], running || line.hasOwnTimes ? window : null)
    return { clashes: await requireNoConflict(tx, member, event, lines) }
  })
}

export function setQuantity(member: Member, { eventId, lineId, quantity, oldQuantity }: z.output<typeof setQuantitySchema>): Promise<{ clashes: Clash[] }> {
  return editGear(member, eventId, async (tx, event) => {
    const [line] = await linesOf(tx, eventId, [lineId])
    if (line!.unitId) throw new AppError('invalid')
    if (line!.quantity !== oldQuantity) throw new AppError('reload')
    await tx.update(eventBulkItems).set({ quantity }).where(eq(eventBulkItems.id, lineId))
    return { clashes: await requireNoConflict(tx, member, event, [lineId]) }
  })
}

/** Own times for one or several lines, or back to the event's times (BR-1, FR-EQP-4). */
export function setTimes(member: Member, { eventId, lines: shown, times, asOf }: z.output<typeof setTimesSchema>): Promise<{ clashes: Clash[] }> {
  return editGear(member, eventId, async (tx, event) => {
    const now = new Date()
    const ids = shown.map((line) => line.id)
    for (const line of await linesOf(tx, eventId, ids)) {
      const { old } = shown.find((s) => s.id === line.lineId)!
      if (old ? !line.hasOwnTimes || +old.out !== +line.gearOutAt || +old.back !== +line.gearBackAt : line.hasOwnTimes) throw new AppError('reload')

      const window = windowOf(event, times, now, line)
      if (window.out > now) requireSeenLeaving(line, asOf, now)
      if (+window.back !== +line.gearBackAt) requireNotPast(window, now)
      const broughtBack = line.gearBackAt <= now && window.back > now
      if (line.unitId && broughtBack) await requireBookable(tx, event, [line.unitId])
      const table = line.unitId ? eventUnits : eventBulkItems
      await tx.update(table).set({ ownGearOutAt: times && window.out, ownGearBackAt: times && window.back }).where(eq(table.id, line.lineId))
    }
    const merged = await mergeEqualLines(tx, eventId)
    return { clashes: await requireNoConflict(tx, member, event, [...ids, ...merged]) }
  })
}

export function removeGear(member: Member, { eventId, lineIds, asOf }: z.output<typeof removeGearSchema>): Promise<void> {
  return editGear(member, eventId, async (tx, event) => {
    const now = new Date()
    const lines = await linesOf(tx, eventId, lineIds)
    if (event.status === 'confirmed') for (const line of lines) if (line.gearBackAt > now) requireSeenLeaving(line, asOf, now)
    await tx.delete(eventUnits).where(inArray(eventUnits.id, lineIds))
    await tx.delete(eventBulkItems).where(inArray(eventBulkItems.id, lineIds))
  })
}

// ---- Shared steps -----------------------------------------------------------------------------------------------

/**
 * Postpones the rules that compare bookings, so that requireNoConflict() can name the other event first. They are
 * still checked before the save ends.
 */
async function editGear<T>(member: Member, eventId: string, fn: (tx: Tx, event: EventNow) => Promise<T>): Promise<T> {
  const { result } = await editEvent(member, eventId, async (tx, event) => {
    await tx.execute(sql`set constraints all deferred`)
    return fn(tx, event)
  })
  return result
}

/** What clashes on the changed lines. A confirmed event refuses it and names the event that holds the gear (FR-EQP-5). */
async function requireNoConflict(tx: Tx, member: Member, event: EventNow, changed: string[]): Promise<Clash[]> {
  const clashes = await gearClashes(tx, member, event.id)
  const serious = clashes.filter((clash) => clash.problem === 'booked' || clash.problem === 'too_few')
  if (event.status === 'confirmed' && serious.length) throw new AppError('gear_conflicts', { clashes: serious })
  return clashes.filter((clash) => changed.includes(clash.lineId))
}

/**
 * Units of one item, for a new line or one that was over. None may be retired or archived. A confirmed event also needs
 * them in service (BR-2); a tentative one only gets a warning (BR-5). Returns the item.
 */
async function requireBookable(tx: Tx, event: EventNow, unitIds: string[]): Promise<string> {
  const found = await tx
    .select({ itemId: equipmentItems.id, itemName: equipmentItems.name, assetLabel: equipmentUnits.assetLabel, status: equipmentUnits.status, archivedAt: equipmentItems.archivedAt })
    .from(equipmentUnits).innerJoin(equipmentItems, eq(equipmentItems.id, equipmentUnits.itemId)).where(inArray(equipmentUnits.id, unitIds))
  if (found.length !== new Set(unitIds).size) throw new AppError('not_found')
  if (found.some((unit) => unit.itemId !== found[0]!.itemId)) throw new AppError('invalid')
  const bad = found.find((unit) => unit.archivedAt || unit.status === 'retired' || (event.status === 'confirmed' && unit.status !== 'in_service'))
  if (bad) throw new AppError('unit_not_bookable', { itemName: bad.itemName, assetLabel: bad.assetLabel, state: bad.archivedAt ? 'archived' : bad.status })
  return found[0]!.itemId
}

async function linesOf(tx: Tx, eventId: string, ids: string[]): Promise<Line[]> {
  const lines = await tx.select().from(eventEquipment).where(and(eq(eventEquipment.eventId, eventId), inArray(eventEquipment.lineId, ids)))
  if (lines.length !== new Set(ids).size) throw new AppError('not_found')
  return lines
}

async function unitLine(tx: Tx, eventId: string, lineId: string): Promise<Line> {
  const [line] = await linesOf(tx, eventId, [lineId])
  if (!line!.unitId) throw new AppError('invalid')
  return line!
}

/** When a replacement has to be there: from now on if the gear has already left. */
function takeover(line: Line, now: Date): { running: boolean; window: Window } {
  if (line.gearBackAt <= now) throw new AppError('gear_is_back')
  const running = line.gearOutAt < now
  return { running, window: { out: running ? now : line.gearOutAt, back: line.gearBackAt } }
}

async function insertUnits(tx: Tx, member: Member, eventId: string, unitIds: string[], own: Window | null): Promise<string[]> {
  const lines = await tx.insert(eventUnits)
    .values(unitIds.map((unitId) => ({ companyId: member.companyId, eventId, unitId, ownGearOutAt: own?.out, ownGearBackAt: own?.back })))
    .returning({ id: eventUnits.id })
  return lines.map((line) => line.id)
}

/** Adds to the line with the same times, if there is one. */
async function addPieces(tx: Tx, member: Member, eventId: string, itemId: string, quantity: number, own: Window | null): Promise<string> {
  const [line] = await tx.select({ id: eventBulkItems.id, quantity: eventBulkItems.quantity }).from(eventBulkItems).where(and(
    eq(eventBulkItems.eventId, eventId), eq(eventBulkItems.itemId, itemId),
    sql`${eventBulkItems.ownGearOutAt} is not distinct from ${own?.out ?? null}`, sql`${eventBulkItems.ownGearBackAt} is not distinct from ${own?.back ?? null}`,
  ))
  if (!line) {
    const [row] = await tx.insert(eventBulkItems).values({ companyId: member.companyId, eventId, itemId, quantity, ownGearOutAt: own?.out, ownGearBackAt: own?.back }).returning({ id: eventBulkItems.id })
    return row!.id
  }
  if (line.quantity + quantity > MAX_QUANTITY) throw new AppError('quantity_limit')
  await tx.update(eventBulkItems).set({ quantity: line.quantity + quantity }).where(eq(eventBulkItems.id, line.id))
  return line.id
}

async function added(tx: Tx, member: Member, event: EventNow, itemId: string, window: Window, quantity: number, lineIds: string[]): Promise<Added> {
  const clashes = await requireNoConflict(tx, member, event, lineIds)
  const labels = (await linesOf(tx, event.id, lineIds)).flatMap((line) => line.assetLabel ?? []).sort()
  const [item] = await stockInWindow(tx, member, event.id, window, itemId)
  return { labels, quantity, clashes, item: item! }
}

// ---- Times ------------------------------------------------------------------------------------------------------

const sameMinute = (a: Date, b: Date) => Math.floor(+a / 60_000) === Math.floor(+b / 60_000)

/** Forms have whole minutes. A time that was left as it was keeps its seconds. */
function readTime(typed: LocalTime, timeZone: string, saved?: Date): Date {
  const at = readLocalTime(typed, timeZone)
  return saved && +readLocalTime(writeLocalTime(saved, timeZone), timeZone) === +at ? saved : at
}

/** The window a form means: the event's, or own times on the event's clock. `saved`: the line as it is. */
function windowOf(event: EventNow, times: GearTimes, now: Date, saved?: Line): Window {
  if (!times) return { out: event.gear_out_at, back: event.gear_back_at }
  const out = readTime(times.out, event.time_zone, saved?.gearOutAt)
  const back = readTime(times.back, event.time_zone, saved?.gearBackAt)
  if (out >= back) throw new AppError('own_times_order')
  return { out, back: back < now && sameMinute(back, now) ? now : back } // "back now", typed without seconds
}

/** Gear that has left may be freed, but not by a page that still showed it as here (FR-EVT-4). */
function requireSeenLeaving(line: Line, asOf: Date, now: Date) {
  if (line.gearOutAt >= asOf && line.gearOutAt < now) throw new AppError('gear_just_left', { now, lineId: line.lineId })
}

function requireNotPast(window: Window, now: Date) {
  if (window.back < now) throw new AppError('gear_back_in_past')
}

function windowForNew(event: EventNow, times: GearTimes): Window {
  const now = new Date()
  const window = windowOf(event, times, now)
  requireNotPast(window, now)
  return window
}
