import { sql, type SQL } from 'drizzle-orm'
import { rows, type Tx } from '@/db/with-company'
import { AppError } from '@/lib/errors'
import type { Member } from '@/lib/permissions'

type OverlapShift = {
  id: string
  name: string
  startsAt: Date
  endsAt: Date
  eventId: string
  eventName: string
  eventStatus: 'tentative' | 'confirmed'
  timeZone: string
}
/** One person expected on two shifts at the same time (BR-11) */
export type Overlap = {
  /** Names the person, both shifts and both times. A permission given for this key is worth nothing once a time changes. */
  key: string
  employeeId: string
  employeeName: string
  shift: OverlapShift
  other: OverlapShift
  allowed: { by: string; at: Date } | null
}

type Place = { shiftId: string; employeeId: string }

/** What toOverlap() needs, from shifts `s` and `o` of events `se` and `oe`, and person `p` */
const overlapColumns = sql`p.id as employee_id, p.full_name,
  s.id as s_id, s.name as s_name, s.starts_at as s_starts_at, s.ends_at as s_ends_at, se.id as s_event_id,
  se.name as s_event_name, se.status as s_status, se.time_zone as s_time_zone,
  o.id as o_id, o.name as o_name, o.starts_at as o_starts_at, o.ends_at as o_ends_at, oe.id as o_event_id,
  oe.name as o_event_name, oe.status as o_status, oe.time_zone as o_time_zone`
const overlapDates = ['s_starts_at', 's_ends_at', 'o_starts_at', 'o_ends_at'] as const

type OverlapRow = { employee_id: string; full_name: string; allowed_by?: string | null; allowed_at?: Date | null } & Record<
  `${'s' | 'o'}_${'id' | 'name' | 'event_id' | 'event_name' | 'time_zone'}`, string
> & Record<`${'s' | 'o'}_${'starts_at' | 'ends_at'}`, Date> & Record<`${'s' | 'o'}_status`, 'tentative' | 'confirmed'>

const shiftOf = (row: OverlapRow, side: 's' | 'o'): OverlapShift => ({
  id: row[`${side}_id`],
  name: row[`${side}_name`],
  startsAt: row[`${side}_starts_at`],
  endsAt: row[`${side}_ends_at`],
  eventId: row[`${side}_event_id`],
  eventName: row[`${side}_event_name`],
  eventStatus: row[`${side}_status`],
  timeZone: row[`${side}_time_zone`],
})

const keyOf = (employeeId: string, ...shifts: OverlapShift[]) =>
  [employeeId, ...shifts.map((s) => `${s.id}@${s.startsAt.getTime()}-${s.endsAt.getTime()}`).sort()].join('/')

function toOverlap(row: OverlapRow): Overlap {
  const [shift, other] = [shiftOf(row, 's'), shiftOf(row, 'o')]
  return {
    key: keyOf(row.employee_id, shift, other),
    employeeId: row.employee_id,
    employeeName: row.full_name,
    shift,
    other,
    allowed: row.allowed_by && row.allowed_at ? { by: row.allowed_by, at: row.allowed_at } : null,
  }
}

/** Overlaps of assignments `a`, seen from their side: `where` picks them. Also tells who allowed each one (query 5.6). */
export async function findOverlaps(tx: Tx, where: SQL): Promise<Overlap[]> {
  const found = await rows<OverlapRow>(
    tx,
    sql`select ${overlapColumns}, m.full_name as allowed_by, c.confirmed_at as allowed_at
          from shift_assignments a
          join event_shifts s on s.id = a.shift_id
          join events se on se.id = s.event_id and se.status <> 'cancelled'
          join employees p on p.id = a.employee_id
          join shift_assignments b on b.employee_id = a.employee_id and b.shift_id <> a.shift_id and b.response <> 'declined'
          join event_shifts o on o.id = b.shift_id and o.period && s.period
          join events oe on oe.id = o.event_id and oe.status <> 'cancelled'
          left join crew_overlap_confirmations c on c.employee_id = a.employee_id
               and (c.shift_id, c.period, c.other_shift_id, c.other_period) in ((s.id, s.period, o.id, o.period), (o.id, o.period, s.id, s.period))
          left join employees m on m.id = c.confirmed_by
         where a.response <> 'declined' and ${where}
         order by p.full_name, p.id, s.starts_at, o.starts_at, o.id`,
    [...overlapDates, 'allowed_at'],
  )
  return found.map(toOverlap)
}

/** Nobody has allowed these yet. A pair is listed once, also if both its shifts were asked for. */
const open = (found: Overlap[]) => [...new Map(found.filter((o) => !o.allowed).map((o) => [o.key, o])).values()]

/** Overlaps of everyone on an event that a manager still has to allow */
export const openOverlaps = async (tx: Tx, eventId: string) => open(await findOverlaps(tx, sql`a.event_id = ${eventId} and ${AHEAD}`))

/**
 * Overlaps between confirmed events that nobody has allowed: those of one event, seen from there, or of the whole
 * company, each under the event of the earlier shift. Everyone's shifts at once need query 5.7 to be fast.
 */
export async function confirmedOverlaps(tx: Tx, eventId?: string): Promise<Overlap[]> {
  if (eventId) return (await openOverlaps(tx, eventId)).filter((o) => o.shift.eventStatus === 'confirmed' && o.other.eventStatus === 'confirmed')
  const found = await rows<OverlapRow>(tx, sql`
    with busy as materialized (
      select a.employee_id, s.id as shift_id, s.event_id, s.period,
             max(s.ends_at) over (partition by a.employee_id order by s.starts_at, s.id rows between unbounded preceding and 1 preceding) > s.starts_at as clashes
        from shift_assignments a join event_shifts s on s.id = a.shift_id and s.ends_at > now()
        join events e on e.id = s.event_id and e.status = 'confirmed'
       where a.response <> 'declined'
    ), pairs as materialized (
      select y.employee_id, x.shift_id, y.shift_id as other_shift_id
        from busy y join busy x on x.employee_id = y.employee_id and x.period && y.period
                               and (lower(x.period), x.shift_id) < (lower(y.period), y.shift_id)
       where y.clashes and not exists (select from crew_overlap_confirmations c where c.employee_id = y.employee_id
         and (c.shift_id, c.period, c.other_shift_id, c.other_period)
             in ((x.shift_id, x.period, y.shift_id, y.period), (y.shift_id, y.period, x.shift_id, x.period))))
    select ${overlapColumns}
      from pairs join employees p on p.id = pairs.employee_id
      join event_shifts s on s.id = pairs.shift_id join events se on se.id = s.event_id
      join event_shifts o on o.id = pairs.other_shift_id join events oe on oe.id = o.event_id
     order by p.full_name, p.id, s.starts_at, o.starts_at, o.id`, [...overlapDates])
  return found.map(toOverlap)
}

/** Call after saving: the overlaps these people now have on these shifts must all have been seen. */
export const settleOverlaps = async (tx: Tx, member: Member, places: Place[], allowed: string[]) => allowOverlaps(tx, member, open(await currentOverlaps(tx, places)), allowed)

/** Stores the overlaps the manager has seen and allowed. If there is any other, everything is undone and the manager is asked. */
export async function allowOverlaps(tx: Tx, member: Member, overlaps: Overlap[], allowed: string[]) {
  if (overlaps.some((o) => !allowed.includes(o.key))) throw new AppError('overlap_needs_confirmation', { overlaps })
  for (const o of overlaps) await storeAllowed(tx, member, o)
}

/** Allows one overlap that is already there. If a time has changed since the manager saw it, the key is no longer found. */
export async function allowPair(tx: Tx, member: Member, place: Place, key: string) {
  const overlap = (await currentOverlaps(tx, [place])).find((o) => o.key === key)
  if (!overlap) throw new AppError('reload')
  await storeAllowed(tx, member, overlap)
}

/** Only shifts that are not over matter. */
const AHEAD = sql`s.ends_at > now() and o.ends_at > now()`

async function currentOverlaps(tx: Tx, places: Place[]) {
  if (!places.length) return []
  const these = sql.join(places.map((p) => sql`(${p.shiftId}::uuid, ${p.employeeId}::uuid)`), sql`, `)
  return findOverlaps(tx, sql`(a.shift_id, a.employee_id) in (${these}) and ${AHEAD}`)
}

/** Query 5.8 */
async function storeAllowed(tx: Tx, member: Member, { employeeId, shift, other }: Overlap) {
  await tx.execute(sql`
    insert into crew_overlap_confirmations (company_id, employee_id, shift_id, other_shift_id, period, other_period, confirmed_by)
    select x.company_id, ${employeeId}, x.id, y.id, x.period, y.period, ${member.employeeId}
      from event_shifts x, event_shifts y
     where x.id = least(${shift.id}::uuid, ${other.id}::uuid) and y.id = greatest(${shift.id}::uuid, ${other.id}::uuid)
    on conflict (company_id, employee_id, shift_id, other_shift_id) do update
      set period = excluded.period, other_period = excluded.other_period, confirmed_by = excluded.confirmed_by, confirmed_at = now()`)
}
