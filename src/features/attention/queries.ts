import { sql } from 'drizzle-orm'
import type { NotificationKind } from '@/db/schema'
import { seesEvent, seesPerson } from '@/db/scope'
import { rows, withCompany, type Tx } from '@/db/with-company'
import { confirmedOverlaps, type Overlap } from '@/features/event-crew/overlaps'
import { groupClashes, stopsConfirming, type ClashGroup } from '@/features/event-gear/groups'
import { planClashes } from '@/features/event-gear/queries'
import type { Phone } from '@/features/event-crew/queries'
import { planningNames } from '@/features/people/namesakes'
import { requireManager, type Member } from '@/lib/permissions'
import { formatPhone } from '@/lib/phone'
import { placeText } from '@/messages/message'

type Shift = { id: string; name: string; startsAt: Date; endsAt: Date }
/** `old`: the times they know, with the time zone if the event has since moved to another */
export type MessageChange = { change: Exclude<NotificationKind, 'declined' | 'location_changed'>; shift: Shift; old: { startsAt: Date; endsAt: Date; timeZone: string | null } | null }

/** What needs a manager (FR-EVT-7). One entry per thing to solve. */
export type Cause =
  | { kind: 'message'; notificationIds: string[]; employeeId: string; name: string; phone: Phone | null; retrying: boolean; changes: MessageChange[]; oldPlace: string | null }
  /** The same of someone on the crew whom the member may not plan: only that they do not know (BR-18) */
  | { kind: 'unreached'; employeeId: string; name: string; shiftIds: string[] }
  | { kind: 'declined'; shift: Shift; name: string }
  | { kind: 'overlap'; overlap: Overlap }
  | { kind: 'replace'; item: string; labels: string[] }
  | { kind: 'clash'; clash: ClashGroup }
  | { kind: 'waiting'; shift: Shift; names: string[] }
export type AttentionEvent = { id: string; name: string; place: string; status: 'tentative' | 'confirmed' | 'cancelled'; timeZone: string; startsAt: Date; endsAt: Date; causes: Cause[] }

const order: Cause['kind'][] = ['message', 'unreached', 'declined', 'overlap', 'replace', 'clash', 'waiting']

/**
 * Events with something to solve, soonest first; only `eventId` if given. What stands in the way of confirming a plan
 * is left out then, because the page of the event has a panel for it. Only events that the member may see (BR-18).
 */
export async function getAttention(member: Member, eventId?: string): Promise<AttentionEvent[]> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    const causes = new Map<string, Cause[]>()
    const nameOf = await planningNames(tx, member)
    const unreached = await messages(tx, member, eventId ?? null, nameOf)
    const found = [...unreached, ...(await answers(tx, member, eventId ?? null, unreached, nameOf)), ...(await overlaps(tx, member, eventId)), ...(await replacements(tx, member, eventId ?? null)), ...(eventId ? [] : await clashes(tx, member))]
    for (const { event, cause } of found) causes.set(event, [...(causes.get(event) ?? []), cause])
    if (!causes.size) return []

    const events = await rows<{ id: string; name: string; location_name: string; location_address: string | null; status: AttentionEvent['status']; time_zone: string; starts_at: Date; ends_at: Date }>(
      tx, sql`select id, name, location_name, location_address, status, time_zone, starts_at, ends_at from events where id = any (${sql.param([...causes.keys()])}::uuid[]) and ${seesEvent(member, sql`events.id`)} order by starts_at, id`, ['starts_at', 'ends_at'],
    )
    return events.map((e) => ({
      id: e.id, name: e.name, place: placeText({ name: e.location_name, address: e.location_address }), status: e.status, timeZone: e.time_zone, startsAt: e.starts_at, endsAt: e.ends_at,
      causes: causes.get(e.id)!.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind)),
    }))
  })
}

type NameOf = (id: string, name: string) => string
type Found<K extends Cause['kind'] = Cause['kind']> = { event: string; cause: Extract<Cause, { kind: K }> }[]

/**
 * Query 5.13: what people still have to be told because no message about it reached them, one entry per person and event.
 * app.untold() works out what that is, as it does for the messages themselves. An entry opens when a message is overdue:
 * every channel has given up, or it is urgent and older than 10 minutes, and no message of the last 10 minutes is about
 * to say the same. It then lists everything they do not know. Someone asked by "+ 2 more" in an SMS is not listed here:
 * their shifts stand under "No answer yet". Only open events are looked at, because old messages are many. Of people whom
 * others plan, only those on the crew now, whose name stands there: what to tell them is for those who may call.
 * `limit 1` makes the database look up each shift and place by itself, where it would read all of them for every person.
 */
async function messages(tx: Tx, member: Member, eventId: string | null, nameOf: NameOf): Promise<Found<'message' | 'unreached'>> {
  const onCrew = sql`exists (select from shift_assignments a where a.event_id = n.event_id and a.employee_id = n.employee_id)`
  const found = await rows<Unreached>(tx, sql`
    with overdue as materialized (
      select n.id, n.employee_id, n.event_id, exists (select from notification_deliveries d where d.notification_id = n.id and d.status = 'sent') as partly
        from notifications n
       where n.handled_at is null and n.kind <> 'declined' and n.event_id in (select app.open_events()) and ${seesEvent(member, sql`n.event_id`)} and (${seesPerson(member, sql`n.employee_id`)} or ${onCrew}) and (${eventId}::uuid is null or n.event_id = ${eventId})
         and not exists (select from notification_deliveries d where d.notification_id = n.id and d.status = 'sent' and cardinality(d.told_shifts) >= jsonb_array_length(n.data -> 'changes'))
         and (n.is_urgent and n.created_at < now() - interval '10 minutes'
              or not exists (select from notification_deliveries d where d.notification_id = n.id and d.status = 'pending'))
    ), people as materialized (select distinct employee_id, event_id from overdue)
    select t.event_id, t.employee_id, p.full_name, ${seesPerson(member, sql`p.id`)} as mine, p.phone, u.message_ids, u.change, u.shift_id, coalesce(s.name, u.name) as name, s.starts_at, s.ends_at,
           u.old_starts_at, u.old_ends_at, u.old_time_zone, u.old_place,
           exists (select from notification_deliveries d where d.notification_id = any (u.message_ids) and d.status = 'pending') as retrying,
           exists (select from overdue o where o.id = any (u.message_ids) and not (o.partly and a.response is not distinct from 'pending'))
             and not exists (select from notifications n join notification_deliveries d on d.notification_id = n.id and d.status = 'pending'
                              where n.employee_id = t.employee_id and n.event_id = t.event_id and n.kind <> 'declined' and n.created_at > now() - interval '10 minutes'
                                and (u.shift_id is null or n.data @> jsonb_build_object('changes', jsonb_build_array(jsonb_build_object('shift_id', u.shift_id))))) as overdue
      from people t join employees p on p.id = t.employee_id and p.deactivated_at is null
     cross join lateral app.untold(t.employee_id, t.event_id) u
      left join lateral (select * from event_shifts s where s.id = u.shift_id limit 1) s on true
      left join lateral (select * from shift_assignments a where a.event_id = t.event_id and a.shift_id = u.shift_id and a.employee_id = t.employee_id limit 1) a on true
     order by p.full_name, t.employee_id, t.event_id, coalesce(s.starts_at, u.old_starts_at), u.shift_id`, ['starts_at', 'ends_at', 'old_starts_at', 'old_ends_at'])
  return [...groupBy(found, (r) => `${r.event_id} ${r.employee_id}`).values()].filter((group) => group.some((r) => r.change && r.overdue)).map((group) => {
    const first = group[0]!
    const news = group.filter((r) => r.change)
    if (!first.mine) return { event: first.event_id, cause: { kind: 'unreached', employeeId: first.employee_id, name: first.full_name, shiftIds: news.flatMap((r) => r.shift_id ?? []) } }
    const place = news.find((r) => !r.shift_id)?.old_place
    return {
      event: first.event_id,
      cause: {
        kind: 'message', notificationIds: [...new Set(group.flatMap((r) => r.message_ids))], employeeId: first.employee_id, name: nameOf(first.employee_id, first.full_name), retrying: group.some((r) => r.retrying),
        phone: first.phone ? { number: first.phone, text: formatPhone(first.phone) } : null,
        changes: news.filter((r) => r.shift_id).map(changeOf), oldPlace: place ? placeText({ name: place[0], address: place[1] }) : null,
      },
    }
  })
}

type Unreached = {
  event_id: string; employee_id: string; full_name: string; mine: boolean; phone: string | null; retrying: boolean; overdue: boolean; message_ids: string[]
  change: MessageChange['change']; shift_id: string; name: string; starts_at: Date | null; ends_at: Date | null
  old_starts_at: Date | null; old_ends_at: Date | null; old_time_zone: string | null; old_place: [string, string | null] | null
}
/** A shift they no longer have to come to stands with the times they know, any other with those of now. */
function changeOf(r: Unreached): MessageChange {
  const old = r.old_starts_at && { startsAt: r.old_starts_at, endsAt: r.old_ends_at!, timeZone: r.old_time_zone }
  const now = r.change !== 'cancelled' && r.change !== 'removed' && r.starts_at ? { startsAt: r.starts_at, endsAt: r.ends_at! } : old!
  return { change: r.change, shift: { id: r.shift_id, name: r.name, startsAt: now.startsAt, endsAt: now.endsAt }, old }
}

/**
 * Declined shifts of any open event, and unanswered ones of confirmed events, until the shift is over. Someone who does
 * not know of the shift yet cannot answer: they are left out while their entry above is open.
 */
async function answers(tx: Tx, member: Member, eventId: string | null, unreached: Found<'message' | 'unreached'>, nameOf: NameOf): Promise<Found<'declined' | 'waiting'>> {
  const found = await rows<{ event_id: string; shift_id: string; employee_id: string; name: string; starts_at: Date; ends_at: Date; response: string; full_name: string }>(tx, sql`
    select s.event_id, a.shift_id, a.employee_id, s.name, s.starts_at, s.ends_at, a.response, p.full_name
      from shift_assignments a
      join event_shifts s on s.id = a.shift_id and s.ends_at > now()
      join events e on e.id = s.event_id and (e.status = 'confirmed' or e.status = 'tentative' and a.response = 'declined')
      join employees p on p.id = a.employee_id
     where a.response <> 'accepted' and ${seesEvent(member, sql`e.id`)} and (${eventId}::uuid is null or a.event_id = ${eventId})
     order by s.starts_at, s.id, p.full_name, p.id`, ['starts_at', 'ends_at'])
  const missing = new Set(unreached.flatMap(({ cause }) => (cause.kind === 'message' ? cause.changes.map((c) => c.shift.id) : cause.shiftIds).map((shift) => `${shift} ${cause.employeeId}`)))
  const declined = found.filter((r) => r.response === 'declined')
  const waiting = found.filter((r) => r.response === 'pending' && !missing.has(`${r.shift_id} ${r.employee_id}`))
  return [
    ...declined.map((r) => ({ event: r.event_id, cause: { kind: 'declined' as const, shift: shiftOf(r), name: nameOf(r.employee_id, r.full_name) } })),
    ...[...groupBy(waiting, (r) => r.shift_id).values()].map((group) => ({
      event: group[0]!.event_id, cause: { kind: 'waiting' as const, shift: shiftOf(group[0]!), names: group.map((r) => nameOf(r.employee_id, r.full_name)) },
    })),
  ]
}

/** Overlaps on confirmed events that nobody has allowed */
const overlaps = async (tx: Tx, member: Member, eventId?: string): Promise<Found<'overlap'>> =>
  (await confirmedOverlaps(tx, member, eventId)).map((overlap) => ({ event: overlap.shift.eventId, cause: { kind: 'overlap', overlap } }))

/** Gear of confirmed events that went out of service (BR-9). One that was called off needs no other unit. */
async function replacements(tx: Tx, member: Member, eventId: string | null): Promise<Found<'replace'>> {
  const found = await rows<{ event_id: string; item_id: string; item_name: string; asset_label: string | null }>(tx, sql`
    select g.event_id, g.item_id, g.item_name, g.asset_label from event_equipment g join events e on e.id = g.event_id and e.status = 'confirmed' and e.called_off_at is null
     where g.needs_replacement and ${seesEvent(member, sql`g.event_id`)} and g.event_id in (select app.open_events()) and (${eventId}::uuid is null or g.event_id = ${eventId})
     order by g.item_name, g.asset_label`)
  return [...groupBy(found, (r) => r.event_id + r.item_id).values()].map((group) => ({
    event: group[0]!.event_id,
    cause: { kind: 'replace', item: group[0]!.item_name, labels: labelsOf(group) },
  }))
}

/** Gear that would stop an open tentative event from being confirmed */
async function clashes(tx: Tx, member: Member): Promise<Found<'clash'>> {
  const found = (await planClashes(tx, member)).filter(stopsConfirming)
  return [...groupBy(found, (c) => c.eventId)].flatMap(([event, own]) => groupClashes(own).map((clash) => ({ event, cause: { kind: 'clash' as const, clash } })))
}

const shiftOf = (r: { shift_id: string; name: string; starts_at: Date; ends_at: Date }): Shift => ({ id: r.shift_id, name: r.name, startsAt: r.starts_at, endsAt: r.ends_at })
const labelsOf = (group: { asset_label: string | null }[]) => [...new Set(group.flatMap((r) => r.asset_label ?? []))]

function groupBy<R>(list: R[], key: (row: R) => string) {
  const groups = new Map<string, R[]>()
  for (const row of list) groups.set(key(row), [...(groups.get(key(row)) ?? []), row])
  return groups
}
