import type { Client } from 'pg'
import { asc, eq, getTableColumns, sql } from 'drizzle-orm'
import { employees, equipmentItems, equipmentUnits, eventEquipment, events, eventShifts, notifications, shiftAssignments } from '@/db/schema'
import { rows } from '@/db/with-company'
import type { makeCompany } from '../world'

export type Company = Awaited<ReturnType<typeof makeCompany>>
export type State = Awaited<ReturnType<typeof readState>>

/** Everything of one company that the rules are about */
export const readState = (company: Company) =>
  company.run(async (tx) => ({
    events: await tx.select().from(events).orderBy(asc(events.id)),
    shifts: await tx.select().from(eventShifts).orderBy(asc(eventShifts.id)),
    crew: await tx.select().from(shiftAssignments).orderBy(asc(shiftAssignments.shiftId), asc(shiftAssignments.employeeId)),
    gear: await tx.select().from(eventEquipment).orderBy(asc(eventEquipment.lineId)),
    people: await tx.select().from(employees).orderBy(asc(employees.id)),
    units: await tx.select().from(equipmentUnits).orderBy(asc(equipmentUnits.id)),
    items: await tx.select().from(equipmentItems).orderBy(asc(equipmentItems.id)),
    messages: await tx.select({ ...getTableColumns(notifications), live: sql<unknown[] | null>`app.live_changes(${notifications.id})` }).from(notifications)
      .innerJoin(events, eq(events.id, notifications.eventId)).orderBy(asc(notifications.createdAt), asc(notifications.id)),
    /** Overlaps a manager has allowed, as long as both shifts are still at the same times */
    allowed: await rows<{ employee_id: string; shift_id: string; other_shift_id: string }>(tx, sql`
      select c.employee_id, c.shift_id, c.other_shift_id from crew_overlap_confirmations c
        join event_shifts x on x.id = c.shift_id and x.period = c.period join event_shifts y on y.id = c.other_shift_id and y.period = c.other_period
       order by 1, 2, 3`),
    open: (await rows<{ id: string }>(tx, sql`select app.open_events() as id`)).map((e) => e.id),
  }))

export const byId = <T extends { id: string }>(list: T[], id: string) => list.find((x) => x.id === id)!

/** BR-15: when its last gear is back and its last shift is over */
export const closesAt = (state: State, event: { id: string; gearBackAt: Date }) =>
  Math.max(
    +event.gearBackAt,
    ...state.gear.filter((g) => g.eventId === event.id).map((g) => +g.gearBackAt),
    ...state.shifts.filter((s) => s.eventId === event.id).map((s) => +s.endsAt),
  )

/** Lets hours pass for one company, by moving everything it has into the past. Needs a superuser: no rule may react. */
export async function letHoursPass(admin: Client, companyId: string, hours: number) {
  const back = `interval '${hours} hours'`
  const earlier = (...columns: string[]) => columns.map((c) => `${c} = ${c} - ${back}`).join(', ')
  const range = (column: string) => `${column} = tstzrange(lower(${column}) - ${back}, upper(${column}) - ${back})`
  const tables = {
    events: earlier('starts_at', 'ends_at', 'gear_out_at', 'gear_back_at', 'called_off_at'),
    event_shifts: earlier('starts_at', 'ends_at'),
    event_units: `${earlier('own_gear_out_at', 'own_gear_back_at')}, ${range('event_window')}`,
    event_bulk_items: `${earlier('own_gear_out_at', 'own_gear_back_at')}, ${range('event_window')}`,
    shift_assignments: earlier('asked_at', 'responded_at', 'answered_at'),
    crew_overlap_confirmations: `${range('period')}, ${range('other_period')}`,
    notifications: `${earlier('created_at', 'shift_starts_at')}, data = jsonb_set(data, '{changes}', (
      select jsonb_agg(c || jsonb_strip_nulls(jsonb_build_object('old_starts_at', (c ->> 'old_starts_at')::timestamptz - ${back}, 'old_ends_at', (c ->> 'old_ends_at')::timestamptz - ${back})))
        from jsonb_array_elements(data -> 'changes') c))`,
    notification_deliveries: earlier('told_until', 'sent_at', 'next_attempt_at'),
    audit_log: `${earlier('at')}, changes = case jsonb_typeof(changes -> 'answered_at') when 'string'
      then jsonb_set(changes, '{answered_at}', to_jsonb((changes ->> 'answered_at')::timestamptz - ${back})) else changes end`,
  }
  await admin.query('begin')
  await admin.query('set local session_replication_role = replica')
  for (const [table, changes] of Object.entries(tables)) await admin.query(`update ${table} set ${changes} where company_id = $1`, [companyId])
  await admin.query('commit')
}
