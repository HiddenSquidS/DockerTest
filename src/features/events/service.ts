import { and, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm'
import { companies, eventBulkItems, events, eventShifts, eventUnits } from '@/db/schema'
import { rows, withCompany, type Tx } from '@/db/with-company'
import { allowOverlaps, openOverlaps, type Overlap } from '@/features/event-crew/overlaps'
import { stopsConfirming, stopsMoving } from '@/features/event-gear/groups'
import { gearClashes, type Clash } from '@/features/event-gear/queries'
import { AppError } from '@/lib/errors'
import { readLocalTime, writeLocalTime, type LocalTime } from '@/lib/local-time'
import { requireManager, type Member } from '@/lib/permissions'
import { translator } from '@/messages/translator'
import { editEvent, tryEdit, type EventNow, type Told } from './edit-event'
import type { CreateEvent } from './schemas'
import { changeTeams } from './teams'
import { readNewTimes } from './times'

type Ref = { eventId: string; version: number }
const sameVersion = (event: EventNow, ref: Ref) => {
  if (event.version !== ref.version) throw new AppError('reload')
}
const setStatus = (tx: Tx, event: EventNow, status: EventNow['status']) => tx.update(events).set({ status }).where(eq(events.id, event.id))

/** FR-EVT-1, FR-EVT-3: a new event is tentative. A limited manager gives it at least one of their teams (BR-18). */
export async function createEvent(member: Member, input: CreateEvent): Promise<{ id: string }> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    const [zone] = await rows<{ known: boolean }>(tx, sql`select app.is_time_zone(${input.timeZone}) as known`)
    if (!zone?.known) throw new AppError('invalid')
    const [company] = await tx.select().from(companies)
    const { times, problems } = readNewTimes(input, { prepMinutes: company!.defaultPrepMinutes, returnMinutes: company!.defaultReturnMinutes }, new Date())
    if (!times) throw new AppError(problems[0]!.code, { key: problems[0]!.key })
    const [event] = await tx.insert(events).values({
      companyId: member.companyId, name: input.name, locationName: input.place, locationAddress: input.address, notes: input.notes,
      timeZone: input.timeZone, startsAt: times.start, endsAt: times.end, gearOutAt: times.gearOut, gearBackAt: times.gearBack,
    }).returning({ id: events.id })
    await changeTeams(tx, member, event!.id, { add: input.teams ?? [], remove: [] })
    return event!
  })
}

async function confirm(tx: Tx, member: Member, event: EventNow, ref: Ref): Promise<{ overlaps: Overlap[] }> {
  sameVersion(event, ref)
  if (event.status !== 'tentative') throw new AppError('status_step')
  const clashes = (await gearClashes(tx, member, event.id)).filter(stopsConfirming)
  if (clashes.length) throw new AppError('gear_conflicts', { clashes })
  const overlaps = await openOverlaps(tx, member, event.id)
  await setStatus(tx, event, 'confirmed')
  return { overlaps }
}

/** Confirm (BR-5): all or nothing. Overlapping shifts go ahead only if the manager has seen exactly these. */
export async function confirmEvent(member: Member, input: Ref & { allowed: string[] }) {
  return editEvent(member, input.eventId, async (tx, event) => {
    const { overlaps } = await confirm(tx, member, event, input)
    await allowOverlaps(tx, member, overlaps, input.allowed)
  })
}

export type ConfirmPreview = { clashes: Clash[]; overlaps: Overlap[]; told: Told[] }
export async function tryConfirm(member: Member, input: Ref): Promise<ConfirmPreview> {
  try {
    const { result, told } = await tryEdit(member, input.eventId, (tx, event) => confirm(tx, member, event, input))
    return { clashes: [], overlaps: result.overlaps, told }
  } catch (error) {
    if (error instanceof AppError && error.code === 'gear_conflicts') return { clashes: error.details!.clashes as Clash[], overlaps: [], told: [] }
    throw error
  }
}

type OutLine = { name: string; label: string | null; quantity: number; back: Date }
/** Gear that has left by its times and is not back yet. Only a confirmed event holds any. */
const gearOutNow = (tx: Tx, eventId: string) =>
  rows<OutLine>(tx, sql`
    select item_name as name, asset_label as label, quantity, gear_back_at as back from event_equipment
     where event_id = ${eventId} and gear_out_at <= now() and gear_back_at > now() order by item_name, asset_label`, ['back'])

async function cancel(tx: Tx, event: EventNow, ref: Ref) {
  sameVersion(event, ref)
  await setStatus(tx, event, 'cancelled')
}
/** Cancel (BR-7). If gear has left, it would count as free while it is away, so that needs a second, explicit yes. */
export async function cancelEvent(member: Member, input: Ref & { gearIsHere: boolean }) {
  return editEvent(member, input.eventId, async (tx, event) => {
    if (event.status === 'confirmed' && !input.gearIsHere && (await gearOutNow(tx, event.id)).length) throw new AppError('gear_already_out')
    await cancel(tx, event, input)
  })
}

export type CancelPreview = { told: Told[]; out: OutLine[]; gearBack: LocalTime }
export async function tryCancel(member: Member, input: Ref): Promise<CancelPreview> {
  const { result, told } = await tryEdit(member, input.eventId, async (tx, event) => {
    const out = event.status === 'confirmed' ? await gearOutNow(tx, event.id) : []
    await cancel(tx, event, input)
    const last = new Date(Math.max(...out.map((o) => o.back.getTime())))
    return { out, gearBack: out.length ? writeLocalTime(last, event.time_zone) : { local: '' } }
  })
  return { ...result, told }
}

/**
 * "Call off, gear still out" (BR-7): the crew are told it is cancelled, gear that has not left is taken off, and the event
 * stays confirmed to hold the rest until it is back. Then it closes by itself.
 */
export async function callOffEvent(member: Member, input: Ref & { gearBack: LocalTime }) {
  return editEvent(member, input.eventId, async (tx, event) => {
    sameVersion(event, input)
    if (event.status !== 'confirmed' || !(await gearOutNow(tx, event.id)).length) throw new AppError('reload')
    const now = new Date()
    const back = readLocalTime(input.gearBack, event.time_zone)
    if (back <= now) throw new AppError('gear_back_in_past')

    await tx.execute(sql`set constraints all deferred`)
    await tx.delete(eventShifts).where(and(eq(eventShifts.eventId, event.id), gt(eventShifts.endsAt, now)))
    for (const lines of [eventUnits, eventBulkItems]) {
      const mine = eq(lines.eventId, event.id)
      const [followsEvent, hasOwnTimes] = [isNull(lines.ownGearOutAt), isNotNull(lines.ownGearOutAt)]
      if (event.gear_out_at > now) await tx.delete(lines).where(and(mine, followsEvent))
      // Gear that is back already must not be booked again by the event's new times.
      if (event.gear_back_at <= now) await tx.update(lines).set({ ownGearOutAt: sql`lower(booked_window)`, ownGearBackAt: sql`upper(booked_window)` }).where(and(mine, followsEvent))
      await tx.delete(lines).where(and(mine, hasOwnTimes, gt(lines.ownGearOutAt, now)))
      await tx.update(lines).set({ ownGearBackAt: back }).where(and(mine, hasOwnTimes, gt(lines.ownGearBackAt, now)))
    }
    await mergeEqualLines(tx, event.id)
    const [{ name }] = (await tx.select({ name: events.name }).from(events).where(eq(events.id, event.id))) as [{ name: string }]
    const calledOff = translator('events')('calledOffName', { name: '' }).trim()
    await tx.update(events).set({
      name: name.endsWith(calledOff) ? name : translator('events')('calledOffName', { name }),
      startsAt: event.starts_at > now ? now : undefined,
      gearOutAt: event.gear_out_at > now ? now : undefined,
      endsAt: back, gearBackAt: back,
      calledOffAt: event.called_off_at ?? now,
    }).where(eq(events.id, event.id))

    const clashes = (await gearClashes(tx, member, event.id)).filter(stopsMoving)
    if (clashes.length) throw new AppError('gear_conflicts', { clashes })
  })
}

/** Two lines of one bulk item that now have the same times become one: the same line twice is refused. */
const mergeEqualLines = (tx: Tx, eventId: string) =>
  tx.execute(sql`
    with g as (select min(id::text)::uuid as keep, array_agg(id) as ids, sum(quantity) as total from event_bulk_items
                where event_id = ${eventId} and own_gear_out_at is not null group by item_id, own_gear_out_at, own_gear_back_at having count(*) > 1),
         merged as (delete from event_bulk_items b using g where b.id = any (g.ids) and b.id <> g.keep)
    update event_bulk_items b set quantity = g.total from g where b.id = g.keep`)

/** Restore as tentative (BR-8), until the event would have closed. Never one that was called off (BR-7). */
export async function restoreEvent(member: Member, input: Ref) {
  return editEvent(member, input.eventId, async (tx, event) => {
    if (event.status !== 'cancelled') throw new AppError('status_step')
    if (event.called_off_at) throw new AppError('event_called_off')
    if (event.closes_at <= new Date()) throw new AppError('restore_too_late')
    sameVersion(event, input)
    await setStatus(tx, event, 'tentative')
  }, { cancelled: true, closed: true })
}

/** Notes stay editable after the event has closed (BR-15). */
export async function saveNotes(member: Member, input: Ref & { notes: string | null }) {
  return editEvent(member, input.eventId, async (tx, event) => {
    sameVersion(event, input)
    await tx.update(events).set({ notes: input.notes }).where(eq(events.id, event.id))
  }, { closed: true })
}

/** Names of time zones as this database knows them; browsers report some it does not. Read once per process. */
let zones: Promise<string[]> | undefined
export const timeZones = (member: Member) =>
  (zones ??= withCompany(member.companyId, member.userId, (tx) =>
    rows<{ name: string }>(tx, sql`select name from pg_timezone_names where app.is_time_zone(name) and name !~ '^(posix|right|Etc|SystemV|US|Canada|Brazil|Mexico|Chile)/' order by name`),
  ).then((r) => r.map((z) => z.name), (error) => { zones = undefined; throw error }))
