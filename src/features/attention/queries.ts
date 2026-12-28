import { sql } from 'drizzle-orm'
import type { NotificationKind } from '@/db/schema'
import { rows, withCompany, type Tx } from '@/db/with-company'
import { overlapColumns, overlapDates, toOverlap, type Overlap, type OverlapRow } from '@/features/event-crew/overlaps'
import { requireManager, type Member } from '@/lib/permissions'
import { formatPhone } from '@/lib/phone'

type Shift = { id: string; name: string; startsAt: Date; endsAt: Date }
export type MessageChange = { change: Exclude<NotificationKind, 'declined'>; shift: Shift; old: { startsAt: Date; endsAt: Date; timeZone: string | null } | null }

/** What needs a manager (FR-EVT-7). One entry per thing to solve. */
export type Cause =
  | { kind: 'message'; notificationId: string; employeeId: string; name: string; phone: { number: string; text: string } | null; retrying: boolean; changes: MessageChange[] }
  | { kind: 'declined'; shift: Shift; name: string }
  | { kind: 'overlap'; overlap: Overlap }
  | { kind: 'replace'; item: string; labels: string[] }
  | { kind: 'clash'; problem: 'booked' | 'too_few' | 'not_in_service'; item: string; labels: string[]; needed: number; stock: number; others: { id: string; name: string; outAt: Date; backAt: Date }[] }
  | { kind: 'waiting'; shift: Shift; names: string[] }
export type AttentionEvent = { id: string; name: string; place: string; status: 'tentative' | 'confirmed' | 'cancelled'; timeZone: string; startsAt: Date; endsAt: Date; causes: Cause[] }

const order: Cause['kind'][] = ['message', 'declined', 'overlap', 'replace', 'clash', 'waiting']

/** Events with something to solve, soonest first; only `eventId` if given. */
export async function getAttention(member: Member, eventId?: string): Promise<AttentionEvent[]> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    const causes = new Map<string, Cause[]>()
    for (const find of [messages, answers, overlaps, replacements, clashes])
      for (const { event, cause } of await find(tx, eventId ?? null)) causes.set(event, [...(causes.get(event) ?? []), cause])
    if (!causes.size) return []

    const events = await rows<{ id: string; name: string; location_name: string; status: AttentionEvent['status']; time_zone: string; starts_at: Date; ends_at: Date }>(
      tx, sql`select id, name, location_name, status, time_zone, starts_at, ends_at from events where id = any (${sql.param([...causes.keys()])}::uuid[]) order by starts_at, id`, ['starts_at', 'ends_at'],
    )
    return events.map((e) => ({
      id: e.id, name: e.name, place: e.location_name, status: e.status, timeZone: e.time_zone, startsAt: e.starts_at, endsAt: e.ends_at,
      causes: causes.get(e.id)!.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)),
    }))
  })
}

type Found = { event: string; cause: Cause }[]

/**
 * Query 5.13: messages that reached the person on no channel. A change also stops mattering once the person has
 * answered for that shift after the message was written: whoever took the answer has spoken with them. Only open
 * events are looked at, because a company's old messages are many.
 */
async function messages(tx: Tx, eventId: string | null): Promise<Found> {
  type Row = {
    id: string; employee_id: string; event_id: string; full_name: string; phone: string | null; retrying: boolean; change: MessageChange['change']
    shift_id: string; name: string; starts_at: Date; ends_at: Date; old_starts_at: Date | null; old_ends_at: Date | null; old_time_zone: string | null
  }
  const found = await rows<Row>(tx, sql`
    with unsent as materialized (
      select n.id, n.employee_id, n.event_id, n.created_at, p.full_name, p.phone,
             exists (select from notification_deliveries d where d.notification_id = n.id and d.status = 'pending') as retrying
        from notifications n join employees p on p.id = n.employee_id and p.deactivated_at is null
       where n.handled_at is null and n.kind <> 'declined' and n.event_id in (select app.open_events()) and (${eventId}::uuid is null or n.event_id = ${eventId})
         and not exists (select from notification_deliveries d where d.notification_id = n.id and d.status = 'sent')
         and (n.is_urgent and n.created_at < now() - interval '10 minutes'
              or not exists (select from notification_deliveries d where d.notification_id = n.id and d.status = 'pending'))
    ), told as materialized (
      select u.*, (x.entry ->> 'shift_id')::uuid as shift_id, x.entry, x.nr
        from unsent u cross join lateral jsonb_array_elements(app.live_changes(u.id)) with ordinality x(entry, nr)
    )
    select t.id, t.employee_id, t.event_id, t.full_name, t.phone, t.retrying, t.entry ->> 'change' as change, t.shift_id,
           coalesce(s.name, t.entry ->> 'name') as name, coalesce(s.starts_at, (t.entry ->> 'old_starts_at')::timestamptz) as starts_at,
           coalesce(s.ends_at, (t.entry ->> 'old_ends_at')::timestamptz) as ends_at,
           (t.entry ->> 'old_starts_at')::timestamptz as old_starts_at, (t.entry ->> 'old_ends_at')::timestamptz as old_ends_at,
           t.entry ->> 'old_time_zone' as old_time_zone
      from told t
      left join event_shifts s on s.id = t.shift_id
     where not exists (select from shift_assignments a where a.shift_id = t.shift_id and a.employee_id = t.employee_id and a.responded_at >= t.created_at)
     order by t.created_at, t.id, t.nr`, ['starts_at', 'ends_at', 'old_starts_at', 'old_ends_at'])
  return [...groupBy(found, (r) => r.id).values()].map((group) => {
    const first = group[0]!
    return {
      event: first.event_id,
      cause: {
        kind: 'message', notificationId: first.id, employeeId: first.employee_id, name: first.full_name, retrying: first.retrying,
        phone: first.phone ? { number: first.phone, text: formatPhone(first.phone) } : null,
        changes: group.map((r) => ({ change: r.change, shift: shiftOf(r), old: r.old_starts_at && r.old_ends_at ? { startsAt: r.old_starts_at, endsAt: r.old_ends_at, timeZone: r.old_time_zone } : null })),
      },
    }
  })
}

/** Declined shifts of any open event, and unanswered ones of confirmed events, until the shift is over */
async function answers(tx: Tx, eventId: string | null): Promise<Found> {
  const found = await rows<{ event_id: string; shift_id: string; name: string; starts_at: Date; ends_at: Date; response: string; full_name: string }>(tx, sql`
    select s.event_id, a.shift_id, s.name, s.starts_at, s.ends_at, a.response, p.full_name
      from shift_assignments a
      join event_shifts s on s.id = a.shift_id and s.ends_at > now()
      join events e on e.id = s.event_id and (e.status = 'confirmed' or e.status = 'tentative' and a.response = 'declined')
      join employees p on p.id = a.employee_id
     where a.response <> 'accepted' and (${eventId}::uuid is null or a.event_id = ${eventId})
     order by s.starts_at, s.id, p.full_name, p.id`, ['starts_at', 'ends_at'])
  const [declined, waiting] = [found.filter((r) => r.response === 'declined'), found.filter((r) => r.response === 'pending')]
  return [
    ...declined.map((r) => ({ event: r.event_id, cause: { kind: 'declined' as const, shift: shiftOf(r), name: r.full_name } })),
    ...[...groupBy(waiting, (r) => r.shift_id).values()].map((group) => ({
      event: group[0]!.event_id, cause: { kind: 'waiting' as const, shift: shiftOf(group[0]!), names: group.map((r) => r.full_name) },
    })),
  ]
}

/**
 * Query 5.7: overlaps on confirmed events that nobody has allowed. Each is listed once, under the event of the earlier
 * shift; on the page of the other event it is seen from there.
 */
async function overlaps(tx: Tx, eventId: string | null): Promise<Found> {
  const found = await rows<OverlapRow>(tx, sql`
    with busy as materialized (
      select a.employee_id, s.id as shift_id, s.event_id, s.period,
             max(s.ends_at) over (partition by a.employee_id order by s.starts_at, s.id rows between unbounded preceding and 1 preceding) > s.starts_at as clashes
        from shift_assignments a join event_shifts s on s.id = a.shift_id and s.ends_at > now()
        join events e on e.id = s.event_id and e.status = 'confirmed'
       where a.response <> 'declined'
         and (${eventId}::uuid is null or a.employee_id in (select employee_id from shift_assignments where event_id = ${eventId}))
    ), open as materialized (
      select y.employee_id, x.event_id, x.shift_id, y.event_id as other_event_id, y.shift_id as other_shift_id
        from busy y join busy x on x.employee_id = y.employee_id and x.period && y.period
                               and (lower(x.period), x.shift_id) < (lower(y.period), y.shift_id)
       where y.clashes and not exists (select from crew_overlap_confirmations c where c.employee_id = y.employee_id
         and (c.shift_id, c.period, c.other_shift_id, c.other_period)
             in ((x.shift_id, x.period, y.shift_id, y.period), (y.shift_id, y.period, x.shift_id, x.period))))
    select ${overlapColumns}
      from open join employees p on p.id = open.employee_id
      join event_shifts s on s.id = case when open.other_event_id = ${eventId} and open.event_id <> ${eventId} then open.other_shift_id else open.shift_id end
      join event_shifts o on o.id = case when s.id = open.shift_id then open.other_shift_id else open.shift_id end
      join events se on se.id = s.event_id
      join events oe on oe.id = o.event_id
     where ${eventId}::uuid is null or s.event_id = ${eventId}
     order by s.starts_at, s.id, o.starts_at, o.id, p.id`, [...overlapDates])
  return found.map(toOverlap).map((overlap) => ({ event: overlap.shift.eventId, cause: { kind: 'overlap', overlap } }))
}

/** Gear of confirmed events that went out of service (BR-9) */
async function replacements(tx: Tx, eventId: string | null): Promise<Found> {
  const found = await rows<{ event_id: string; item_id: string; item_name: string; asset_label: string | null }>(tx, sql`
    select g.event_id, g.item_id, g.item_name, g.asset_label from event_equipment g join events e on e.id = g.event_id and e.status = 'confirmed'
     where g.needs_replacement and g.event_id in (select app.open_events()) and (${eventId}::uuid is null or g.event_id = ${eventId})
     order by g.item_name, g.asset_label`)
  return [...groupBy(found, (r) => r.event_id + r.item_id).values()].map((group) => ({
    event: group[0]!.event_id,
    cause: { kind: 'replace', item: group[0]!.item_name, labels: labelsOf(group) },
  }))
}

/** Query 5.3 for every open tentative event: gear that would stop it from being confirmed */
async function clashes(tx: Tx, eventId: string | null): Promise<Found> {
  type Row = {
    event_id: string; item_name: string; asset_label: string | null; problem: 'booked' | 'too_few' | 'not_in_service'; needed: number | null; stock: number | null
    other_event_id: string | null; other_event_name: string; other_out_at: Date; other_back_at: Date
  }
  const found = await rows<Row>(tx, sql`
    with planned as materialized (
      select id from events where status = 'tentative' and (${eventId}::uuid is null or id = ${eventId}) and id in (select app.open_events()))
    select p.id as event_id, g.* from planned p cross join lateral app.gear_clashes(p.id) g
     where g.problem <> 'also_tentative' order by g.item_name, g.asset_label, g.other_out_at`, ['other_out_at', 'other_back_at'])
  const key = (r: Row) => [r.event_id, r.problem, r.item_name, r.problem === 'booked' ? `${r.other_event_id}${r.other_out_at.getTime()}${r.other_back_at.getTime()}` : ''].join('/')
  return [...groupBy(found, key).values()].map((group) => {
    const first = group[0]!
    const others = new Map(group.filter((r) => r.other_event_id).map((r) => [r.other_event_id!, { id: r.other_event_id!, name: r.other_event_name, outAt: r.other_out_at, backAt: r.other_back_at }]))
    return {
      event: first.event_id,
      cause: { kind: 'clash', problem: first.problem, item: first.item_name, labels: labelsOf(group), needed: first.needed ?? 0, stock: first.stock ?? 0, others: [...others.values()] },
    }
  })
}

const shiftOf = (r: { shift_id: string; name: string; starts_at: Date; ends_at: Date }): Shift => ({ id: r.shift_id, name: r.name, startsAt: r.starts_at, endsAt: r.ends_at })
const labelsOf = (group: { asset_label: string | null }[]) => [...new Set(group.flatMap((r) => r.asset_label ?? []))]

function groupBy<R>(list: R[], key: (row: R) => string) {
  const groups = new Map<string, R[]>()
  for (const row of list) groups.set(key(row), [...(groups.get(key(row)) ?? []), row])
  return groups
}
