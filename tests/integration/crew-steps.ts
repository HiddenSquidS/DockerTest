import { eq, sql } from 'drizzle-orm'
import { saveEvent } from '@/db/save-event'
import { events, eventShifts, notifications, shiftAssignments } from '@/db/schema'
import { rows, withCompany } from '@/db/with-company'
import * as crew from '@/features/event-crew/service'
import { crewNow } from '@/features/event-crew/time-change'
import type { Member } from '@/lib/permissions'
import { toLocal } from '@/lib/time'
import type { makeCompany } from './world'

type World = Awaited<ReturnType<typeof makeCompany>>
type Status = 'tentative' | 'confirmed' | 'cancelled'
export const zone = 'Europe/Skopje'
export const typed = (at: Date) => ({ local: toLocal(at, zone) })
export const plus = (at: Date, hours: number) => new Date(at.getTime() + hours * 3_600_000)

/** Deletes a shift as if the dialog had been opened just now */
export async function deleteShiftNow(member: Member, { eventId, shiftId }: { eventId: string; shiftId: string }) {
  const [shift, crewThen] = await withCompany(member.companyId, null, async (tx) => [
    (await tx.select().from(eventShifts).where(eq(eventShifts.id, shiftId)))[0], await tx.select().from(shiftAssignments).where(eq(shiftAssignments.shiftId, shiftId)),
  ] as const)
  const { name, startsAt, endsAt } = shift ?? { name: '', startsAt: new Date(), endsAt: new Date() }
  return crew.deleteShift(member, { eventId, shiftId, was: { name, startsAt, endsAt, crew: crewNow(crewThen) } })
}

/** Steps the crew tests share, in the words of the requirements */
export function crewSteps(a: World) {
  const setStatus = (eventId: string, status: Status) => a.run((tx) => saveEvent(tx, eventId, () => tx.update(events).set({ status }).where(eq(events.id, eventId))))
  return {
    setStatus,
    confirm: (eventId: string) => setStatus(eventId, 'confirmed'),
    assign: (shift: { id: string; eventId: string }, people: { id: string }[], allowed: string[] = []) =>
      crew.assign(a.owner, { eventId: shift.eventId, places: people.map((p) => ({ shiftId: shift.id, employeeId: p.id, duty: null })), allowed }),
    /** As the person would do in the app (query 5.9) */
    answer: (shiftId: string, employeeId: string, response: 'accepted' | 'declined') =>
      a.run((tx) => tx.execute(sql`update shift_assignments set response = ${response}, responded_at = now(), responded_by = ${employeeId} where shift_id = ${shiftId} and employee_id = ${employeeId}`)),
    crewOf: (shiftId: string) => a.run((tx) => tx.select().from(shiftAssignments).where(eq(shiftAssignments.shiftId, shiftId))),
    messagesTo: (employeeId: string) => a.run((tx) => tx.select().from(notifications).where(eq(notifications.employeeId, employeeId)).orderBy(notifications.createdAt)),
    /** What the worker would store for every waiting delivery of this person's messages, if each text named every shift */
    delivered: (employeeId: string, status: 'sent' | 'failed' | 'skipped', channel?: 'email' | 'push' | 'sms') =>
      a.run((tx) => tx.execute(sql`
        update notification_deliveries d set status = ${status}, sent_at = case when ${status} = 'sent' then now() end,
          told_until = case when ${status} = 'sent' then (select max(o.created_at) from notifications o where o.employee_id = n.employee_id and o.event_id = n.event_id) end,
          told_shifts = case when ${status} = 'sent' then (select array_agg((c ->> 'shift_id')::uuid) from jsonb_array_elements(n.data -> 'changes') c) end,
          told_place = case when ${status} = 'sent' then true end,
          last_error = case when ${status} = 'sent' then null else 'no_address' end
          from notifications n where n.id = d.notification_id and n.employee_id = ${employeeId} and d.status = 'pending' and (${channel ?? null}::text is null or d.channel = ${channel ?? null})`)),
    allowedPairs: (employeeId: string) => a.run((tx) => rows<{ confirmed_by: string }>(tx, sql`select confirmed_by from crew_overlap_confirmations where employee_id = ${employeeId}`)),
  }
}
