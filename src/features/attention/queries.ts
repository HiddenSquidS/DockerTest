import { sql } from 'drizzle-orm'
import type { NotificationKind } from '@/db/schema'
import { rows, withCompany, type Tx } from '@/db/with-company'
import { confirmedOverlaps, type Overlap } from '@/features/event-crew/overlaps'
import { groupClashes, stopsConfirming, type ClashGroup } from '@/features/event-gear/groups'
import { planClashes } from '@/features/event-gear/queries'
import type { Phone } from '@/features/event-crew/queries'
import { requireManager, type Member } from '@/lib/permissions'
import { formatPhone } from '@/lib/phone'

type Shift = { id: string; name: string; startsAt: Date; endsAt: Date }
export type MessageChange = { change: Exclude<NotificationKind, 'declined'>; shift: Shift; old: { startsAt: Date; endsAt: Date; timeZone: string | null } | null }

/** What needs a manager (FR-EVT-7). One entry per thing to solve. */
export type Cause =
  | { kind: 'message'; notificationIds: string[]; employeeId: string; name: string; phone: Phone | null; retrying: boolean; changes: MessageChange[] }
  | { kind: 'declined'; shift: Shift; name: string }
  | { kind: 'overlap'; overlap: Overlap }
  | { kind: 'replace'; item: string; labels: string[] }
  | { kind: 'clash'; clash: ClashGroup }
  | { kind: 'waiting'; shift: Shift; names: string[] }
export type AttentionEvent = { id: string; name: string; place: string; status: 'tentative' | 'confirmed' | 'cancelled'; timeZone: string; startsAt: Date; endsAt: Date; causes: Cause[] }

const order: Cause['kind'][] = ['message', 'declined', 'overlap', 'replace', 'clash', 'waiting']

/**
 * Events with something to solve, soonest first; only `eventId` if given. What stands in the way of confirming a plan
 * is left out then, because the page of the event has a panel for it.
 */
export async function getAttention(member: Member, eventId?: string): Promise<AttentionEvent[]> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    const causes = new Map<string, Cause[]>()
    const unreached = await messages(tx, eventId ?? null)
    const found = [...unreached, ...(await answers(tx, eventId ?? null, unreached)), ...(await overlaps(tx, eventId)), ...(await replacements(tx, eventId ?? null)), ...(eventId ? [] : await clashes(tx))]
    for (const { event, cause } of found) causes.set(event, [...(causes.get(event) ?? []), cause])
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

type Found<K extends Cause['kind'] = Cause['kind']> = { event: string; cause: Extract<Cause, { kind: K }> }[]

/**
 * Query 5.13: messages that reached the person on no channel, one entry per person and event. A change no longer
 * matters once the person has answered for that shift after the message was written (whoever took the answer has spoken
 * with them), or once a newer message about that shift got through. That a shift is off matters only to someone who
 * knew of it. Only open events are looked at, because a company's old messages are many.
 */
async function messages(tx: Tx, eventId: string | null): Promise<Found<'message'>> {
  const found = await rows<Unreached>(tx, sql`
    with unsent as materialized (
      select n.id, n.employee_id, n.event_id, n.created_at, p.full_name, p.phone,
             exists (select from notification_deliveries d where d.notification_id = n.id and d.status = 'pending') as retrying
        from notifications n join employees p on p.id = n.employee_id and p.deactivated_at is null
       where n.handled_at is null and n.kind <> 'declined' and n.event_id in (select app.open_events()) and (${eventId}::uuid is null or n.event_id = ${eventId})
         and not exists (select from notification_deliveries d where d.notification_id = n.id and d.status = 'sent')
         and (n.is_urgent and n.created_at < now() - interval '10 minutes'
              or not exists (select from notification_deliveries d where d.notification_id = n.id and d.status = 'pending'))
    ), told as materialized (
      select u.*, (x.entry ->> 'shift_id')::uuid as shift_id, x.entry ->> 'change' as change, x.entry, x.nr
        from unsent u cross join lateral jsonb_array_elements(app.live_changes(u.id)) with ordinality x(entry, nr)
    )
    select t.id, t.employee_id, t.event_id, t.full_name, t.phone, t.retrying, t.change, t.shift_id, coalesce(heard.before, false) as heard, coalesce(a.response = 'pending', false) as pending,
           coalesce(s.name, t.entry ->> 'name') as name, coalesce(s.starts_at, (t.entry ->> 'old_starts_at')::timestamptz) as starts_at,
           coalesce(s.ends_at, (t.entry ->> 'old_ends_at')::timestamptz) as ends_at,
           (t.entry ->> 'old_starts_at')::timestamptz as old_starts_at, (t.entry ->> 'old_ends_at')::timestamptz as old_ends_at, t.entry ->> 'old_time_zone' as old_time_zone
      from told t
      left join event_shifts s on s.id = t.shift_id
      left join shift_assignments a on a.shift_id = t.shift_id and a.employee_id = t.employee_id
     cross join lateral (
       select bool_or(n.created_at < t.created_at) as before, bool_or(n.created_at > t.created_at) as since from notifications n
        where n.employee_id = t.employee_id and n.event_id = t.event_id and n.kind <> 'declined'
          and n.data @> jsonb_build_object('changes', jsonb_build_array(jsonb_build_object('shift_id', t.shift_id)))
          and (n.handled_at is not null or exists (select from notification_deliveries d where d.notification_id = n.id and d.status = 'sent'))) heard
     where heard.since is not true and (a.responded_at >= t.created_at) is not true
       and (t.change not in ('cancelled', 'removed') or heard.before or a.response <> 'pending' or a.asked_because <> 'assigned'
            or exists (select from audit_log l where l.table_name = 'shift_assignments' and l.subject_id = t.event_id and l.action = 'delete'
                          and l.changes ->> 'shift_id' = t.shift_id::text and l.changes ->> 'employee_id' = t.employee_id::text
                          and (l.changes ->> 'response' <> 'pending' or l.changes ->> 'asked_because' <> 'assigned')))
     order by t.created_at, t.id, t.nr`, ['starts_at', 'ends_at', 'old_starts_at', 'old_ends_at'])
  return [...groupBy(found, (r) => `${r.event_id} ${r.employee_id}`).values()].map((group) => {
    const first = group[0]!
    return {
      event: first.event_id,
      cause: {
        kind: 'message', notificationIds: [...new Set(group.map((r) => r.id))], employeeId: first.employee_id, name: first.full_name, retrying: group.some((r) => r.retrying),
        phone: first.phone ? { number: first.phone, text: formatPhone(first.phone) } : null,
        changes: [...groupBy(group, (r) => r.shift_id).values()].flatMap(inOne).sort((a, b) => +a.shift.startsAt - +b.shift.startsAt),
      },
    }
  })
}

type Unreached = {
  id: string; employee_id: string; event_id: string; full_name: string; phone: string | null; retrying: boolean; change: MessageChange['change']; heard: boolean; pending: boolean
  shift_id: string; name: string; starts_at: Date; ends_at: Date; old_starts_at: Date | null; old_ends_at: Date | null; old_time_zone: string | null
}
/** What to tell someone about one shift after one or more messages that never arrived, oldest first */
function inOne(missed: Unreached[]): MessageChange[] {
  const last = missed.at(-1)!
  const say = (change: MessageChange['change'], old: MessageChange['old'] = null) => ({ change, shift: shiftOf(last), old })
  if (last.change === 'cancelled' || last.change === 'removed') return [say(last.change)]
  const asked = missed.findLast((r) => r.change === 'assigned' || r.change === 'asked_again')
  if (asked) return [say(asked.change)]
  if (!missed[0]!.heard && last.pending) return [say('assigned')] // they do not know the shift, so new times or a new place mean nothing to them
  const moved = missed.find((r) => r.change === 'times_changed') // the oldest has the times they know
  return [
    ...(moved ? [say('times_changed', { startsAt: moved.old_starts_at!, endsAt: moved.old_ends_at!, timeZone: moved.old_time_zone })] : []),
    ...(missed.some((r) => r.change === 'location_changed') ? [say('location_changed')] : []),
  ]
}

/**
 * Declined shifts of any open event, and unanswered ones of confirmed events, until the shift is over. Someone who does
 * not know of the shift yet cannot answer: they are left out while their entry above is open.
 */
async function answers(tx: Tx, eventId: string | null, unreached: Found<'message'>): Promise<Found<'declined' | 'waiting'>> {
  const found = await rows<{ event_id: string; shift_id: string; employee_id: string; name: string; starts_at: Date; ends_at: Date; response: string; full_name: string }>(tx, sql`
    select s.event_id, a.shift_id, a.employee_id, s.name, s.starts_at, s.ends_at, a.response, p.full_name
      from shift_assignments a
      join event_shifts s on s.id = a.shift_id and s.ends_at > now()
      join events e on e.id = s.event_id and (e.status = 'confirmed' or e.status = 'tentative' and a.response = 'declined')
      join employees p on p.id = a.employee_id
     where a.response <> 'accepted' and (${eventId}::uuid is null or a.event_id = ${eventId})
     order by s.starts_at, s.id, p.full_name, p.id`, ['starts_at', 'ends_at'])
  const missing = new Set(unreached.flatMap(({ cause }) => cause.changes.map((c) => `${c.shift.id} ${cause.employeeId}`)))
  const declined = found.filter((r) => r.response === 'declined')
  const waiting = found.filter((r) => r.response === 'pending' && !missing.has(`${r.shift_id} ${r.employee_id}`))
  return [
    ...declined.map((r) => ({ event: r.event_id, cause: { kind: 'declined' as const, shift: shiftOf(r), name: r.full_name } })),
    ...[...groupBy(waiting, (r) => r.shift_id).values()].map((group) => ({
      event: group[0]!.event_id, cause: { kind: 'waiting' as const, shift: shiftOf(group[0]!), names: group.map((r) => r.full_name) },
    })),
  ]
}

/** Overlaps on confirmed events that nobody has allowed */
const overlaps = async (tx: Tx, eventId?: string): Promise<Found<'overlap'>> =>
  (await confirmedOverlaps(tx, eventId)).map((overlap) => ({ event: overlap.shift.eventId, cause: { kind: 'overlap', overlap } }))

/** Gear of confirmed events that went out of service (BR-9). One that was called off needs no other unit. */
async function replacements(tx: Tx, eventId: string | null): Promise<Found<'replace'>> {
  const found = await rows<{ event_id: string; item_id: string; item_name: string; asset_label: string | null }>(tx, sql`
    select g.event_id, g.item_id, g.item_name, g.asset_label from event_equipment g join events e on e.id = g.event_id and e.status = 'confirmed' and e.called_off_at is null
     where g.needs_replacement and g.event_id in (select app.open_events()) and (${eventId}::uuid is null or g.event_id = ${eventId})
     order by g.item_name, g.asset_label`)
  return [...groupBy(found, (r) => r.event_id + r.item_id).values()].map((group) => ({
    event: group[0]!.event_id,
    cause: { kind: 'replace', item: group[0]!.item_name, labels: labelsOf(group) },
  }))
}

/** Gear that would stop an open tentative event from being confirmed */
async function clashes(tx: Tx): Promise<Found<'clash'>> {
  const found = (await planClashes(tx)).filter(stopsConfirming)
  return [...groupBy(found, (c) => c.eventId)].flatMap(([event, own]) => groupClashes(own).map((clash) => ({ event, cause: { kind: 'clash' as const, clash } })))
}

const shiftOf = (r: { shift_id: string; name: string; starts_at: Date; ends_at: Date }): Shift => ({ id: r.shift_id, name: r.name, startsAt: r.starts_at, endsAt: r.ends_at })
const labelsOf = (group: { asset_label: string | null }[]) => [...new Set(group.flatMap((r) => r.asset_label ?? []))]

function groupBy<R>(list: R[], key: (row: R) => string) {
  const groups = new Map<string, R[]>()
  for (const row of list) groups.set(key(row), [...(groups.get(key(row)) ?? []), row])
  return groups
}
