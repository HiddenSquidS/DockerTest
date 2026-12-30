import { sql, type SQL } from 'drizzle-orm'
import { seesEvent, seesPerson } from '@/db/scope'
import { rows, type Tx } from '@/db/with-company'
import { planningNames } from '@/features/people/namesakes'
import { AppError } from '@/lib/errors'
import { isManager, type Member } from '@/lib/permissions'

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
/**
 * The shift on the other side. If this member may not see its event (BR-18), only when it is and whether it is a plan
 * are left, on the clock of the event that they do see. Its `id` stays, to store a permission; no page opens with it.
 */
type OtherShift = Omit<OverlapShift, 'name' | 'eventId' | 'eventName'> & {
  name: string | null
  eventId: string | null
  eventName: string | null
  /** The page of its event, for this member */
  href: string | null
}
/** One person expected on two shifts at the same time (BR-11) */
export type Overlap = {
  /** Names the person, both shifts and both times. A permission given for this key is worth nothing once a time changes. */
  key: string
  employeeId: string
  employeeName: string
  shift: OverlapShift
  other: OtherShift
  allowed: { by: string; at: Date } | null
}

type Place = { shiftId: string; employeeId: string }

/** What toOverlap() needs besides the person, from shifts `s` and `o` of events `se` and `oe` */
const shiftColumns = (member: Member) => sql`${seesEvent(member, sql`se.id`)} as s_seen, ${seesEvent(member, sql`oe.id`)} as o_seen,
  s.id as s_id, s.name as s_name, s.starts_at as s_starts_at, s.ends_at as s_ends_at, se.id as s_event_id,
  se.name as s_event_name, se.status as s_status, se.time_zone as s_time_zone,
  o.id as o_id, o.name as o_name, o.starts_at as o_starts_at, o.ends_at as o_ends_at, oe.id as o_event_id,
  oe.name as o_event_name, oe.status as o_status, oe.time_zone as o_time_zone`
const overlapDates = ['s_starts_at', 's_ends_at', 'o_starts_at', 'o_ends_at'] as const

type OverlapRow = { employee_id: string; full_name: string; allowed_by?: string | null; allowed_at?: Date | null } & Record<
  `${'s' | 'o'}_${'id' | 'name' | 'event_id' | 'event_name' | 'time_zone'}`, string
> & Record<`${'s' | 'o'}_seen`, boolean> & Record<`${'s' | 'o'}_${'starts_at' | 'ends_at'}`, Date> & Record<`${'s' | 'o'}_status`, 'tentative' | 'confirmed'>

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

const keyOf = (employeeId: string, ...shifts: Pick<OverlapShift, 'id' | 'startsAt' | 'endsAt'>[]) =>
  [employeeId, ...shifts.map((s) => `${s.id}@${s.startsAt.getTime()}-${s.endsAt.getTime()}`).sort()].join('/')

/** Seen from the shift `s`, or from the other one if the member sees only that. */
function toOverlap(member: Member, row: OverlapRow): Overlap {
  const [shift, other] = row.s_seen ? [shiftOf(row, 's'), shiftOf(row, 'o')] : [shiftOf(row, 'o'), shiftOf(row, 's')]
  const seen = row.s_seen && row.o_seen
  return {
    key: keyOf(row.employee_id, shift, other),
    employeeId: row.employee_id,
    employeeName: row.full_name,
    shift,
    other: seen
      ? { ...other, href: `${isManager(member) ? '' : '/team'}/events/${other.eventId}` }
      : { ...other, name: null, eventId: null, eventName: null, href: null, timeZone: shift.timeZone },
    allowed: row.allowed_by && row.allowed_at ? { by: row.allowed_by, at: row.allowed_at } : null,
  }
}

async function overlapsOf(tx: Tx, member: Member, found: OverlapRow[]) {
  if (!found.length) return []
  const nameOf = await planningNames(tx, member)
  return found.map((row) => toOverlap(member, { ...row, full_name: nameOf(row.employee_id, row.full_name) }))
}

/**
 * Overlaps of the people on some shifts, seen from there: `shifts` picks the shifts `s`, `people` their assignments `a`.
 * `ahead`: only shifts that are not over. Also tells who allowed each one (query 5.6). It looks for shifts at the same
 * time first and then for people on both, because starting from the people would read every shift they ever had.
 * Only people this member sees: the overlaps of others are for those who plan them, and stay open for them.
 */
export async function findOverlaps(tx: Tx, member: Member, shifts: SQL, { ahead = false, people = sql`true` } = {}): Promise<Overlap[]> {
  const endsAfter = sql`(select ${ahead ? sql`greatest(min(starts_at), now())` : sql`min(starts_at)`} from mine)` // the index is on the end
  const found = await rows<OverlapRow>(
    tx,
    sql`with mine as materialized (
          select s.* from event_shifts s where ${shifts} and ${seesEvent(member, sql`s.event_id`)}${ahead ? sql` and s.ends_at > now()` : sql``}
        ), pairs as materialized (
          select ${shiftColumns(member)}, s.period, o.period as other_period
            from mine s join events se on se.id = s.event_id and se.status <> 'cancelled'
            join event_shifts o on o.id <> s.id and o.period && s.period and o.ends_at > ${endsAfter}
            join events oe on oe.id = o.event_id and oe.status <> 'cancelled')
        select p.id as employee_id, p.full_name, pairs.*, m.full_name as allowed_by, c.confirmed_at as allowed_at
          from pairs
          join shift_assignments a on a.event_id = s_event_id and a.shift_id = s_id and a.response <> 'declined' and ${people}
          join shift_assignments b on b.event_id = o_event_id and b.shift_id = o_id and b.response <> 'declined' and b.employee_id = a.employee_id
          join employees p on p.id = a.employee_id and ${seesPerson(member, sql`p.id`)}
          left join crew_overlap_confirmations c on c.employee_id = a.employee_id
               and (c.shift_id, c.period, c.other_shift_id, c.other_period) in ((s_id, pairs.period, o_id, pairs.other_period), (o_id, pairs.other_period, s_id, pairs.period))
          left join employees m on m.id = c.confirmed_by
         order by p.full_name, p.id, s_starts_at, o_starts_at, o_id, s_id`,
    [...overlapDates, 'allowed_at'],
  )
  return overlapsOf(tx, member, found)
}

/** Nobody has allowed these yet. A pair is listed once, also if both its shifts were asked for. */
const open = (found: Overlap[]) => [...new Map(found.filter((o) => !o.allowed).map((o) => [o.key, o])).values()]

/** Overlaps of everyone on an event that a manager still has to allow */
export const openOverlaps = async (tx: Tx, member: Member, eventId: string) => open(await findOverlaps(tx, member, sql`s.event_id = ${eventId}`, { ahead: true }))

/**
 * Overlaps between confirmed events that nobody has allowed: those of one event, seen from there, or of the whole
 * company, each under the event of the earlier shift, or of the later one if the member sees only that. Everyone's
 * shifts at once need query 5.7 to be fast.
 */
export async function confirmedOverlaps(tx: Tx, member: Member, eventId?: string): Promise<Overlap[]> {
  if (eventId) return (await openOverlaps(tx, member, eventId)).filter((o) => o.shift.eventStatus === 'confirmed' && o.other.eventStatus === 'confirmed')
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
    select p.id as employee_id, p.full_name, ${shiftColumns(member)}
      from pairs join employees p on p.id = pairs.employee_id and ${seesPerson(member, sql`p.id`)}
      join event_shifts s on s.id = pairs.shift_id join events se on se.id = s.event_id
      join event_shifts o on o.id = pairs.other_shift_id join events oe on oe.id = o.event_id
     where ${seesEvent(member, sql`se.id`)} or ${seesEvent(member, sql`oe.id`)}
     order by p.full_name, p.id, s.starts_at, o.starts_at, o.id`, [...overlapDates])
  return overlapsOf(tx, member, found)
}

/** Call after saving: the overlaps these people now have on these shifts must all have been seen. */
export const settleOverlaps = async (tx: Tx, member: Member, places: Place[], allowed: string[]) => allowOverlaps(tx, member, open(await currentOverlaps(tx, member, places)), allowed)

/** Stores the overlaps the manager has seen and allowed. If there is any other, everything is undone and the manager is asked. */
export async function allowOverlaps(tx: Tx, member: Member, overlaps: Overlap[], allowed: string[]) {
  if (overlaps.some((o) => !allowed.includes(o.key))) throw new AppError('overlap_needs_confirmation', { overlaps })
  for (const o of overlaps) await storeAllowed(tx, member, o)
}

/** Allows one overlap that is already there. If a time has changed since the manager saw it, the key is no longer found. */
export async function allowPair(tx: Tx, member: Member, place: Place, key: string) {
  const overlap = (await currentOverlaps(tx, member, [place])).find((o) => o.key === key)
  if (!overlap) throw new AppError('reload')
  await storeAllowed(tx, member, overlap)
}

async function currentOverlaps(tx: Tx, member: Member, places: Place[]) {
  if (!places.length) return []
  const these = sql.join(places.map((p) => sql`(${p.shiftId}::uuid, ${p.employeeId}::uuid)`), sql`, `)
  return findOverlaps(tx, member, sql`s.id = any (${sql.param(places.map((p) => p.shiftId))}::uuid[])`, { ahead: true, people: sql`(a.shift_id, a.employee_id) in (${these})` })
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
