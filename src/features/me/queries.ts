import { asc, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { companies, employees, eventEquipment, events, eventShifts, shiftAssignments } from '@/db/schema'
import { users } from '@/db/schema/auth'
import { publicQuery, rows, withCompany, type Tx } from '@/db/with-company'
import { AppError } from '@/lib/errors'
import type { Member } from '@/lib/permissions'
import type { Company, GearRow, MyAnswer, MyEvent, SavedCopy } from './types'

/**
 * Which events a person may open (BR-5): confirmed ones they have a shift on, and cancelled ones they had been
 * asked for, until those would have closed. Tentative events do not exist here.
 */
const myAssignments = (member: Member, extra: SQL) => sql`
  from shift_assignments a join event_shifts s on s.id = a.shift_id join events e on e.id = a.event_id
  where a.employee_id = ${member.employeeId} and ${extra}
    and (e.status = 'confirmed' or e.status = 'cancelled' and a.asked_at is not null and app.event_closes_at(e.id) > now())`

/** Everything the crew app shows, online and from the saved copy. */
export function myEvents(member: Member): Promise<SavedCopy> {
  return withCompany(member.companyId, member.userId, async (tx) => {
    const found = await rows<{ id: string }>(tx, sql`select distinct e.id ${myAssignments(member, sql`(s.ends_at > now() or e.status = 'cancelled')`)}`)
    return {
      person: member.employeeId,
      savedAt: new Date().toISOString(),
      company: await contact(tx, member),
      events: await load(tx, member, found.map((e) => e.id)),
    }
  })
}

/** One event, also after its shifts are over. */
export function myEvent(member: Member, eventId: string): Promise<{ savedAt: string; company: Company; event: MyEvent }> {
  return withCompany(member.companyId, member.userId, async (tx) => {
    const found = await rows(tx, sql`select e.id ${myAssignments(member, sql`e.id = ${eventId}`)} limit 1`)
    if (!found.length) throw new AppError('not_found')
    const [event] = await load(tx, member, [eventId])
    return { savedAt: new Date().toISOString(), company: await contact(tx, member), event: event! }
  })
}

async function contact(tx: Tx, member: Member): Promise<Company> {
  const [company] = await tx.select({ name: companies.name, phone: companies.contactPhone }).from(companies).where(eq(companies.id, member.companyId))
  return company!
}

async function load(tx: Tx, member: Member, ids: string[]): Promise<MyEvent[]> {
  if (!ids.length) return []
  const found = await tx.select().from(events).where(inArray(events.id, ids)).orderBy(asc(events.startsAt), asc(events.id))
  const shifts = await tx.select().from(eventShifts).where(inArray(eventShifts.eventId, ids)).orderBy(asc(eventShifts.startsAt), asc(eventShifts.id))
  const crew = await tx
    .select({
      shiftId: shiftAssignments.shiftId, employeeId: employees.id, name: employees.fullName, duty: shiftAssignments.duty,
      response: shiftAssignments.response, askedAt: shiftAssignments.askedAt, askedBecause: shiftAssignments.askedBecause,
    })
    .from(shiftAssignments)
    .innerJoin(employees, eq(employees.id, shiftAssignments.employeeId))
    .where(inArray(shiftAssignments.eventId, ids))
    .orderBy(asc(employees.fullName), asc(employees.id))
  const gear = await tx.select().from(eventEquipment).where(inArray(eventEquipment.eventId, ids)).orderBy(asc(eventEquipment.itemName), asc(eventEquipment.gearOutAt), asc(eventEquipment.assetLabel))
  const old = await oldTimes(tx, member, ids)

  const answerOf = (shiftId: string, cancelled: boolean): MyAnswer | null => {
    const a = crew.find((c) => c.shiftId === shiftId && c.employeeId === member.employeeId)
    if (!a || (cancelled && !a.askedAt)) return null
    const again = a.response !== 'pending' || a.askedBecause === 'assigned' ? null : a.askedBecause === 'times_changed' ? 'times_changed' : 'asked_again'
    const before = again === 'times_changed' ? old.get(shiftId) : undefined
    return { answer: a.response, duty: a.duty, again, oldStartsAt: before?.starts.toISOString() ?? null, oldEndsAt: before?.ends.toISOString() ?? null, oldTimeZone: before?.time_zone ?? null }
  }

  return found.map((e) => ({
    id: e.id,
    name: e.name,
    cancelled: e.status === 'cancelled',
    place: e.locationName,
    address: e.locationAddress,
    timeZone: e.timeZone,
    startsAt: e.startsAt.toISOString(),
    endsAt: e.endsAt.toISOString(),
    gearOutAt: e.gearOutAt.toISOString(),
    gearBackAt: e.gearBackAt.toISOString(),
    notes: e.notes,
    shifts: shifts.filter((s) => s.eventId === e.id).map((s) => ({
      id: s.id,
      name: s.name,
      startsAt: s.startsAt.toISOString(),
      endsAt: s.endsAt.toISOString(),
      crew: crew.filter((c) => c.shiftId === s.id && c.response !== 'declined').map((c) => ({ name: c.name, duty: c.duty, me: c.employeeId === member.employeeId })),
      mine: answerOf(s.id, e.status === 'cancelled'),
    })),
    gear: gearRows(gear.filter((g) => g.eventId === e.id)),
  }))
}

/** Times before the latest change the person was told about, per shift. */
async function oldTimes(tx: Tx, member: Member, eventIds: string[]) {
  const found = await rows<{ shift_id: string; starts: Date; ends: Date; time_zone: string | null }>(
    tx,
    sql`select distinct on (x.shift_id) x.shift_id, x.old_starts_at as starts, x.old_ends_at as ends, x.old_time_zone as time_zone
        from notifications n, jsonb_to_recordset(n.data -> 'changes') as x(shift_id uuid, change text, old_starts_at timestamptz, old_ends_at timestamptz, old_time_zone text)
        where ${inArray(sql`n.event_id`, eventIds)} and n.employee_id = ${member.employeeId} and x.change = 'times_changed'
        order by x.shift_id, n.created_at desc`,
    ['starts', 'ends'],
  )
  return new Map(found.map((r) => [r.shift_id, r]))
}

/** Units of one item that leave and return together are one line, the way they are picked from the shelf. */
function gearRows(lines: (typeof eventEquipment.$inferSelect)[]): GearRow[] {
  const byKey = new Map<string, GearRow>()
  for (const line of lines) {
    const key = [line.itemId, line.gearOutAt.getTime(), line.gearBackAt.getTime()].join()
    const row = byKey.get(key) ?? { item: line.itemName, quantity: 0, labels: [], gearOutAt: line.gearOutAt.toISOString(), gearBackAt: line.gearBackAt.toISOString(), ownTimes: line.hasOwnTimes }
    row.quantity += line.quantity
    if (line.assetLabel) row.labels.push(line.assetLabel)
    byKey.set(key, row)
  }
  return [...byKey.values()]
}

export type Profile = { fullName: string; phone: string | null; email: string | null; signInEmail: string; company: Company }

export async function myProfile(member: Member): Promise<Profile> {
  const [login] = await publicQuery((tx) => tx.select({ email: users.email }).from(users).where(eq(users.id, member.userId)))
  return withCompany(member.companyId, member.userId, async (tx) => {
    const [me] = await tx.select({ fullName: employees.fullName, phone: employees.phone, email: employees.email }).from(employees).where(eq(employees.id, member.employeeId))
    return { ...me!, signInEmail: login!.email, company: await contact(tx, member) }
  })
}
