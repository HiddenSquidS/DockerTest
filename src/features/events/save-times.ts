import { and, eq, inArray, sql } from 'drizzle-orm'
import { eventBulkItems, events, eventShifts, eventUnits, shiftAssignments } from '@/db/schema'
import { rows, type Tx } from '@/db/with-company'
import { allowOverlaps, openOverlaps, type Overlap } from '@/features/event-crew/overlaps'
import { stopsMoving } from '@/features/event-gear/groups'
import { mergeEqualLines } from '@/features/event-gear/merge'
import { gearClashes, type Clash } from '@/features/event-gear/queries'
import { AppError } from '@/lib/errors'
import type { Member } from '@/lib/permissions'
import { editEvent, tryEdit, type EventNow, type Told } from './edit-event'
import { readPlan } from './plan'
import type { EditEvent, MoveEvent } from './schemas'
import { changeTeams } from './teams'
import { leftAlready, readTimes, type Changes, type EventPlan, type TimesInput } from './times'

type Input = TimesInput & { version: number; allowed: string[]; asOf: Date }
type Effect = { clashes: Clash[]; overlaps: Overlap[]; askAgain: number }

/**
 * Changes times all or nothing (BR-6, query 5.5). `whole` is Move event: every shift and every own gear time must have
 * been in the form, or it would be left behind. `trying`: overlaps are reported, not refused.
 */
async function saveTimes(tx: Tx, event: EventNow, input: Input, details: Partial<typeof events.$inferInsert>, how: { whole: boolean; trying: boolean; member: Member }): Promise<Effect> {
  if (event.version !== input.version) throw new AppError('reload')
  const plan = await readPlan(tx, event.id)
  checkNothingMissed(plan, input, how.whole)
  if (input.timeZone !== event.time_zone) {
    const [zone] = await rows<{ known: boolean }>(tx, sql`select app.is_time_zone(${input.timeZone}) as known`)
    if (!how.whole || !zone?.known) throw new AppError('invalid')
  }
  const now = new Date()
  const { changes, problems } = readTimes(plan, input, now)
  if (problems[0]) throw new AppError(problems[0].code, { key: problems[0].key, side: problems[0].side })
  const seen = leftAlready(plan, changes, input.asOf).map((l) => l.key)
  if (!how.trying && leftAlready(plan, changes, now).some((l) => !seen.includes(l.key))) throw new AppError('gear_just_left', { now })
  await refuseUnusableUnits(tx, event, changes)

  const accepted = await tx.select({ shiftId: shiftAssignments.shiftId, employeeId: shiftAssignments.employeeId }).from(shiftAssignments)
    .where(and(eq(shiftAssignments.eventId, event.id), eq(shiftAssignments.response, 'accepted')))

  await tx.execute(sql`set constraints all deferred`) // halfway, a line that has moved may collide with one that has not
  await tx.update(events)
    .set({ ...details, timeZone: input.timeZone, startsAt: changes.start, endsAt: changes.end, gearOutAt: changes.gearOut, gearBackAt: changes.gearBack })
    .where(eq(events.id, event.id))
  for (const { kind, ids, from, to } of changes.items) {
    if (kind === 'shift') await tx.update(eventShifts).set({ startsAt: from, endsAt: to }).where(inArray(eventShifts.id, ids))
    else {
      const lines = kind === 'unit' ? eventUnits : eventBulkItems
      await tx.update(lines).set({ ownGearOutAt: from, ownGearBackAt: to }).where(inArray(lines.id, ids))
    }
  }
  await mergeEqualLines(tx, event.id)

  const clashes = await gearClashes(tx, how.member, event.id)
  if (event.status === 'confirmed' && clashes.some(stopsMoving)) throw new AppError('gear_conflicts', { clashes: clashes.filter(stopsMoving) })

  const moved = new Set(changes.items.filter((i) => i.kind === 'shift').flatMap((i) => i.ids))
  const overlaps = (await openOverlaps(tx, how.member, event.id)).filter((o) => moved.has(o.shift.id) || moved.has(o.other.id))
  if (!how.trying) await allowOverlaps(tx, how.member, overlaps, input.allowed)

  const pending = new Set((await tx.select().from(shiftAssignments).where(and(eq(shiftAssignments.eventId, event.id), eq(shiftAssignments.response, 'pending')))).map((a) => `${a.shiftId} ${a.employeeId}`))
  const askAgain = new Set(accepted.filter((a) => pending.has(`${a.shiftId} ${a.employeeId}`)).map((a) => a.employeeId)).size
  return { clashes, overlaps, askAgain }
}

/** Compares with the times the form was opened with; the event is locked, so nothing changes after this. */
function checkNothingMissed(plan: EventPlan, input: Input, whole: boolean) {
  const now = new Map(plan.items.flatMap((i) => i.ids.map((id) => [id, i])))
  for (const item of input.items)
    for (const id of item.ids) {
      const saved = now.get(id)
      if (!saved || saved.kind !== item.kind || saved.from !== item.was.from || saved.to !== item.was.to) throw new AppError('reload')
      now.delete(id)
    }
  if (whole && now.size > 0) throw new AppError('reload')
}

/** A unit that is out of service may move along, but one that was retired, or whose booking was over, may not come back. */
async function refuseUnusableUnits(tx: Tx, event: EventNow, changes: Changes) {
  if (event.status !== 'confirmed') return
  const lines = await rows<{ line_id: string; item_name: string; asset_label: string | null; own: boolean; over: boolean; gone: boolean; back_at: Date; state: Clash['state'] }>(tx, sql`
    select b.id as line_id, i.name as item_name, u.asset_label, b.own_gear_out_at is not null as own, upper(b.booked_window) <= now() as over,
           u.status = 'retired' or i.archived_at is not null as gone, upper(b.booked_window) as back_at,
           case when i.archived_at is not null then 'archived' else u.status end as state
      from event_units b join equipment_units u on u.id = b.unit_id join equipment_items i on i.id = u.item_id
     where b.event_id = ${event.id} and (u.status <> 'in_service' or i.archived_at is not null) order by i.name, u.asset_label`, ['back_at'])
  const now = new Date()
  const refused = lines.filter((line) => {
    const change = line.own ? changes.items.find((i) => i.ids.includes(line.line_id)) : { from: changes.gearOut, to: changes.gearBack }
    const newTo = change?.to ?? line.back_at
    return (change?.from || change?.to) && (line.gone || line.over) && newTo > now
  })
  if (refused.length)
    throw new AppError('gear_conflicts', {
      clashes: refused.map((r): Clash => ({ eventId: event.id, lineId: r.line_id, itemName: r.item_name, assetLabel: r.asset_label, problem: 'not_in_service', state: r.state, planned: null, left: null, stock: null, otherEventId: null, otherEventName: null, otherOutAt: null, otherBackAt: null, otherQuantity: null })),
    })
}

const detailsOf = (input: EditEvent) => ({ name: input.name, locationName: input.place, locationAddress: input.address, notes: input.notes })

/** Two managers who change teams at once: the second is asked to reload, because saving always changes the event's version. */
async function saveForm(tx: Tx, event: EventNow, member: Member, input: EditEvent, trying: boolean): Promise<Effect> {
  const effect = await saveTimes(tx, event, input, detailsOf(input), { whole: false, trying, member })
  if (input.teams) await changeTeams(tx, member, event.id, input.teams)
  return effect
}

/** Edit: details, teams, and only the times the manager changes. */
export async function saveEdit(member: Member, input: EditEvent) {
  return editEvent(member, input.eventId, (tx, event) => saveForm(tx, event, member, input, false))
}
/** Move event: everything on it, to a new start or a new time zone. */
export async function saveMove(member: Member, input: MoveEvent) {
  return editEvent(member, input.eventId, (tx, event) => saveTimes(tx, event, input, {}, { whole: true, trying: false, member }))
}

/** What saving would do. `refused`: gear that stops it, on a confirmed event. `now`: the form goes by the server's clock. */
export type TimesPreview = Effect & { told: Told[]; refused: boolean; now: Date }
async function explain(run: () => Promise<{ result: Effect; told: Told[] }>): Promise<TimesPreview> {
  const now = new Date()
  try {
    const { result, told } = await run()
    return { ...result, told, refused: false, now }
  } catch (error) {
    if (error instanceof AppError && error.code === 'gear_conflicts') return { clashes: error.details!.clashes as Clash[], overlaps: [], askAgain: 0, told: [], refused: true, now }
    throw error
  }
}
export async function tryEditTimes(member: Member, input: EditEvent) {
  return explain(() => tryEdit(member, input.eventId, (tx, event) => saveForm(tx, event, member, input, true)))
}
export async function tryMove(member: Member, input: MoveEvent) {
  return explain(() => tryEdit(member, input.eventId, (tx, event) => saveTimes(tx, event, input, {}, { whole: true, trying: true, member })))
}
