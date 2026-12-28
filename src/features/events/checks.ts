import { sql } from 'drizzle-orm'
import { rows, type Tx } from '@/db/with-company'
import type { Clash, Overlap } from './problems'

export const gearClashes = (tx: Tx, eventId: string) =>
  rows<Clash>(tx, sql`select * from app.gear_clashes(${eventId}) order by item_name, asset_label, other_out_at`, ['other_out_at', 'other_back_at'])

export const crewOverlaps = (tx: Tx, eventId: string) =>
  rows<Overlap>(
    tx,
    sql`
    select concat_ws('/', a.employee_id, s.id, o.id, extract(epoch from s.starts_at), extract(epoch from s.ends_at), extract(epoch from o.starts_at), extract(epoch from o.ends_at)) as key,
           a.employee_id, p.full_name as person, s.id as shift_id, s.name as shift, s.starts_at as "from", s.ends_at as "to",
           o.id as other_shift_id, o.name as other_shift, o.starts_at as other_from, o.ends_at as other_to,
           e.id as other_event_id, e.name as other_event, e.status = 'tentative' as other_tentative,
           exists (select from crew_overlap_confirmations c where c.employee_id = a.employee_id
                     and (c.shift_id, c.period, c.other_shift_id, c.other_period)
                         in ((s.id, s.period, o.id, o.period), (o.id, o.period, s.id, s.period))) as agreed
      from shift_assignments a
      join event_shifts s on s.id = a.shift_id and s.ends_at > now()
      join shift_assignments b on b.employee_id = a.employee_id and b.shift_id <> a.shift_id and b.response <> 'declined'
      join event_shifts o on o.id = b.shift_id and o.period && s.period and o.ends_at > now()
      join events e on e.id = o.event_id and e.status <> 'cancelled'
      join employees p on p.id = a.employee_id
     where a.event_id = ${eventId} and a.response <> 'declined' and (o.event_id <> s.event_id or s.id < o.id)
     order by p.full_name, s.starts_at, o.starts_at`,
    ['from', 'to', 'other_from', 'other_to'],
  )

/** Stores that this manager goes ahead with these overlaps (query 5.8). */
export async function agreeToOverlaps(tx: Tx, overlaps: Overlap[], managerId: string) {
  for (const o of overlaps)
    await tx.execute(sql`
      insert into crew_overlap_confirmations (company_id, employee_id, shift_id, other_shift_id, period, other_period, confirmed_by)
      select x.company_id, ${o.employee_id}, x.id, y.id, x.period, y.period, ${managerId}
        from event_shifts x, event_shifts y where x.id = least(${o.shift_id}::uuid, ${o.other_shift_id}::uuid) and y.id = greatest(${o.shift_id}::uuid, ${o.other_shift_id}::uuid)
      on conflict (company_id, employee_id, shift_id, other_shift_id) do update
        set period = excluded.period, other_period = excluded.other_period, confirmed_by = excluded.confirmed_by, confirmed_at = now()`)
}
