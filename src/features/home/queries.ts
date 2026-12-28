import { sql } from 'drizzle-orm'
import { seesEvent, seesPerson } from '@/db/scope'
import { rows, withCompany } from '@/db/with-company'
import type { CrewCounts } from '@/features/event-crew/crew-strip'
import { calledOffMark, type CalledOffMark } from '@/features/events/queries'
import { requireManager, type Member } from '@/lib/permissions'

/** What has been set up so far, as far as the member sees it */
export async function getSetup(member: Member) {
  requireManager(member)
  const [setup] = await withCompany(member.companyId, member.userId, (tx) =>
    rows<{ timeZone: string; items: number; people: number; anyEvent: boolean }>(tx, sql`
      select c.time_zone as "timeZone", (select count(*)::int from equipment_items where archived_at is null) as items,
             (select count(*)::int from employees where deactivated_at is null and id <> ${member.employeeId} and ${seesPerson(member, sql`employees.id`)}) as people, exists (select from events where ${seesEvent(member, sql`events.id`)}) as "anyEvent"
        from companies c where c.id = ${member.companyId}`),
  )
  return setup!
}

export type NextEvent = { id: string; name: string; place: string; status: 'tentative' | 'confirmed'; mark: CalledOffMark | null; timeZone: string; startsAt: Date; endsAt: Date; shifts: number; crew: CrewCounts }

/** The next open events, those running now first (query 5.12), and how the crew of each stands. As in the event list, only shifts that are not over count for it. */
export async function getNextEvents(member: Member): Promise<NextEvent[]> {
  requireManager(member)
  type Row = Omit<NextEvent, 'timeZone' | 'startsAt' | 'endsAt' | 'crew'> & { time_zone: string; starts_at: Date; ends_at: Date; accepted: number; waiting: number; declined: number; not_asked: number }
  const next = await withCompany(member.companyId, member.userId, (tx) =>
    rows<Row>(tx, sql`
      with next as materialized (
        select e.*, ${calledOffMark} as mark from events e
         where status <> 'cancelled' and id in (select app.open_events()) and ${seesEvent(member, sql`e.id`)} order by starts_at, id limit 8)
      select e.id, e.name, e.location_name as place, e.status, e.mark, e.time_zone, e.starts_at, e.ends_at, (select count(*)::int from event_shifts s where s.event_id = e.id) as shifts, c.*
        from next e cross join lateral (
          select count(*) filter (where a.response = 'accepted')::int as accepted, count(*) filter (where a.response = 'pending' and a.asked_at is not null)::int as waiting,
                 count(*) filter (where a.response = 'declined')::int as declined, count(*) filter (where a.response = 'pending' and a.asked_at is null)::int as not_asked
            from shift_assignments a join event_shifts s on s.id = a.shift_id where a.event_id = e.id and s.ends_at > now()) c
       order by e.starts_at, e.id`, ['starts_at', 'ends_at']),
  )
  return next.map((e) => ({
    id: e.id, name: e.name, place: e.place, status: e.status, mark: e.mark, timeZone: e.time_zone, startsAt: e.starts_at, endsAt: e.ends_at, shifts: e.shifts,
    crew: { accepted: e.accepted, waiting: e.waiting, declined: e.declined, notAsked: e.not_asked },
  }))
}
