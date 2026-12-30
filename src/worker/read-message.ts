import { eq, sql } from 'drizzle-orm'
import type { Channel } from '@/channels/outcome'
import { pushSubscriptions, type NotificationChange, type NotificationKind } from '@/db/schema'
import { parseTimestamp, rows, type Tx } from '@/db/with-company'
import type { Role } from '@/lib/permissions'
import type { Change, Message, Place } from '@/messages/message'

type Row = {
  company_id: string
  changes: NotificationChange[] | null
  untold: Untold[] | null
  up_to: string
  employee_id: string
  full_name: string
  role: Role
  email: string | null
  phone: string | null
  has_login: boolean
  is_active: boolean
  subject_id: string
  declined_by: string | null
  event_id: string
  event_name: string
  location_name: string
  location_address: string | null
  time_zone: string
  starts_at: Date
  ends_at: Date
  sees_event: boolean
  company_name: string
  contact_phone: string
  contact_email: string | null
  company_time_zone: string
  urgent_notice_hours: number
}
type OldTimes = { old_starts_at: string | null; old_ends_at: string | null; old_time_zone: string | null }
type OldPlace = [string, string | null]
/** A row of app.untold(): what the person has not heard on any channel. `change` is null if there is nothing to say about it. */
type Untold = OldTimes & { shift_id: string | null; change: NotificationKind | null; old_place: OldPlace | null }
/**
 * How a shift of this message stood for the person before it was written, for a channel that repeats what another has told.
 * `said`: this channel has told it already. `expects`: they meant to come, at the old times. `question`: how they were asked
 * since. `yes_undone`: a change since then took back their yes.
 */
type Before = OldTimes & { shift_id: string; said: boolean; expects: boolean; question: NotificationKind; yes_undone: boolean }
type ShiftNow = { id: string; name: string; starts_at: Date; ends_at: Date; duty: string | null; response: string | null; asked_because: string | null }

/**
 * Reads what a message says at this moment on one channel. A retry can come hours later, so the database works out which
 * of its changes are still true and what else the person missed about these shifts. Names, places, addresses and new
 * times are read now.
 */
export async function readMessage(tx: Tx, id: string, channel: Channel): Promise<Message> {
  const [n] = await rows<Row>(
    tx,
    sql`select n.company_id, app.live_changes(n.id) as changes, n.employee_id,
               (select jsonb_agg(u) from app.untold(n.employee_id, n.event_id) u) as untold,
               greatest(n.created_at, (select max(o.created_at) from notifications o where o.employee_id = n.employee_id and o.event_id = n.event_id and (o.kind <> 'declined' or n.kind = 'declined')),
                        (select max(l.at) from audit_log l where l.subject_id = n.event_id and l.table_name = 'events')) as up_to, -- a new place is not always worth a message
               p.full_name, p.role, p.email, p.phone, p.user_id is not null as has_login, p.deactivated_at is null as is_active,
               coalesce(x.id, p.id) as subject_id, x.full_name as declined_by,
               e.id as event_id, e.name as event_name, e.location_name, e.location_address, e.time_zone, e.starts_at, e.ends_at,
               e.status <> 'tentative' and exists (select from shift_assignments a where a.event_id = e.id and a.employee_id = p.id and a.asked_at is not null) as sees_event,
               c.name as company_name, c.contact_phone, c.contact_email, c.time_zone as company_time_zone, c.urgent_notice_hours
        from notifications n
        join employees p on p.id = n.employee_id
        join events e on e.id = n.event_id
        join companies c on c.id = n.company_id
        left join employees x on x.id = (n.data ->> 'employee_id')::uuid
        where n.id = ${id}`,
    ['starts_at', 'ends_at'],
  )
  if (!n) throw new Error('The message is gone')

  const shifts = await rows<ShiftNow>(
    tx,
    sql`select s.id, s.name, s.starts_at, s.ends_at, a.duty, a.response, a.asked_because
        from event_shifts s left join shift_assignments a on a.shift_id = s.id and a.employee_id = ${n.subject_id}
        where s.event_id = ${n.event_id}`,
    ['starts_at', 'ends_at'],
  )
  const devices = await tx
    .select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint, p256dh: pushSubscriptions.p256dh, auth: pushSubscriptions.auth })
    .from(pushSubscriptions)
    .where(eq(pushSubscriptions.employeeId, n.employee_id))

  const before = await readBefore(tx, id, channel)
  const untold = n.untold ?? []
  const said = (n.changes ?? []).flatMap((entry) => {
    const shift = shifts.find((s) => s.id === entry.shift_id)
    if (!shift && !isOff(entry.change)) return [] // shift deleted between the two reads
    const still = stillToSay(entry, untold, before.shifts, shift)
    // Back at the times they know. The place can still be new to them: oldPlaceFor() decides.
    if (!still.length && entry.change === 'times_changed' && shift && shift.ends_at > new Date()) still.push({ shift_id: entry.shift_id, change: 'location_changed', name: entry.name })
    return still.map((change) => readChange(change, shift))
  })
  const oldPlace = oldPlaceFor(n, untold, before.places, said)
  const changes = said.filter((change) => change.kind !== 'location_changed' || oldPlace)
  return {
    id,
    companyId: n.company_id,
    isUrgent: changes.some((change) => isUrgent(change, n.urgent_notice_hours)),
    changes,
    person: { name: n.full_name, role: n.role, email: n.email, phone: n.phone, hasLogin: n.has_login, isActive: n.is_active, devices },
    event: { id: n.event_id, name: n.event_name, place: { name: n.location_name, address: n.location_address }, timeZone: n.time_zone, startsAt: n.starts_at, endsAt: n.ends_at },
    oldPlace,
    upTo: n.up_to,
    seesEvent: n.sees_event,
    declinedBy: n.declined_by ?? undefined,
    company: { name: n.company_name, phone: n.contact_phone, contactEmail: n.contact_email, timeZone: n.company_time_zone },
  }
}

/** Handed over, but no answer came: the person may have heard of it after all. */
const unclear = sql`d.attempts > 0 and d.last_error like '%unknown%'`

/**
 * People do not read every channel, so each one tells a change, even if they know it from another. It then says what it
 * would have said without the others: this is app.untold() as it was before the message was written. Each list has two
 * views. The second also counts what may have arrived, although no answer came.
 */
async function readBefore(tx: Tx, id: string, channel: Channel): Promise<{ shifts: Before[]; places: OldPlace[] }> {
  const known = sql`
    n as materialized (select * from notifications where id = ${id}),
    own as materialized (
      select o.id, o.created_at, o.handled_at, (c.entry ->> 'shift_id')::uuid as shift_id, c.entry
        from n join notifications o on o.employee_id = n.employee_id and o.event_id = n.event_id and (o.kind = 'declined') = (n.kind = 'declined')
                                   and o.data -> 'employee_id' is not distinct from n.data -> 'employee_id'
       cross join lateral jsonb_array_elements(o.data -> 'changes') c(entry)
    ), known as materialized (
      select s.id as shift_id, d.told_until as until, d.told_place as place, d.channel, false as maybe
        from notification_deliveries d left join unnest(d.told_shifts) s(id) on true where d.status = 'sent' and d.notification_id in (select id from own)
      union all select shift_id, max(created_at) over (partition by handled_at), true, null, false from own where handled_at is not null    -- one call says all of it
      union all select a.shift_id, a.answered_at, true, null, false from n join shift_assignments a on a.employee_id = n.employee_id and a.event_id = n.event_id
      union all select (l.changes ->> 'shift_id')::uuid, (l.changes ->> 'answered_at')::timestamptz, true, null, false    -- since taken off
                  from n join audit_log l on l.subject_id = n.event_id and l.table_name = 'shift_assignments' and l.action = 'delete' and l.changes ->> 'employee_id' = n.employee_id::text
      union all select shift_id, created_at, true, null, true from own where exists (select from notification_deliveries d where d.notification_id = own.id and ${unclear})
    ), views(maybe) as (values (false), (true))`
  const shifts = await rows<Before>(tx, sql`
    with ${known}
    select s.shift_id, k.said, f.yes_undone, case when f.old_time_zone <> e.time_zone then f.old_time_zone end as old_time_zone,
           f.first ->> 'old_starts_at' as old_starts_at, f.first ->> 'old_ends_at' as old_ends_at,
           k.until is not null and not f.asked and (f.first ->> 'old_ends_at') is not null
             and not (coalesce(a.response, 'pending') = 'pending' and (f.first ->> 'old_ends_at')::timestamptz <= f.since) as expects,
           case when f.asked then f.first ->> 'change' when k.until is null then 'assigned' else 'asked_again' end as question
      from views v cross join n join events e on e.id = n.event_id join own s on s.id = n.id
      left join shift_assignments a on a.event_id = n.event_id and a.shift_id = s.shift_id and a.employee_id = n.employee_id
     cross join lateral (select max(until) filter (where until < n.created_at and maybe <= v.maybe) as until, coalesce(bool_or(channel = ${channel} and until >= n.created_at), false) as said
                           from known where shift_id = s.shift_id) k
     cross join lateral (select o.*, first ->> 'change' in ('assigned', 'asked_again') as asked
                           from (select (array_agg(entry order by created_at))[1] as first, min(created_at) as since, bool_or(entry ? 'undid_yes') as yes_undone,
                                        (array_agg(entry ->> 'old_time_zone' order by created_at) filter (where entry ? 'old_time_zone'))[1] as old_time_zone
                                   from own where shift_id = s.shift_id and created_at > coalesce(k.until, '-infinity')) o) f
     order by v.maybe`)
  const places = await rows<{ place: OldPlace }>(tx, sql`
    with ${known}
    select jsonb_build_array(coalesce((array_agg(l.changes -> 'location_name' -> 0 order by l.id) filter (where l.changes ? 'location_name'))[1], to_jsonb(e.location_name)),
                             coalesce((array_agg(l.changes -> 'location_address' -> 0 order by l.id) filter (where l.changes ? 'location_address'))[1], to_jsonb(e.location_address))) as place
      from views v cross join n join events e on e.id = n.event_id
     cross join lateral (select coalesce(max(until) filter (where place), min(until)) as until from known where until < n.created_at and maybe <= v.maybe) k
      join audit_log l on l.subject_id = e.id and l.table_name = 'events' and l.action = 'update' and l.changes ?| array['location_name', 'location_address'] and l.at > k.until
     where not exists (select from known where channel = ${channel} and place and until >= n.created_at)
     group by v.maybe, e.id, e.location_name, e.location_address order by v.maybe`)
  return { shifts, places: places.map((p) => p.place) }
}

const isOff = (kind: NotificationKind) => kind === 'cancelled' || kind === 'removed'

/**
 * One change of the message, as it stands for this person and channel: what they have not heard anywhere; nothing, if this
 * channel has already said it; else what the channel would have said without the others.
 */
function stillToSay(entry: NotificationChange, untold: Untold[], before: Before[], shift?: ShiftNow): NotificationChange[] {
  const [sure, maybe] = before.filter((b) => b.shift_id === entry.shift_id) as [Before, Before]
  if (entry.change === 'declined') return sure.said ? [] : [entry] // to a manager, about someone else
  const missed = untold.find((u) => u.shift_id === entry.shift_id)
  if (missed?.change) return [{ ...entry, change: missed.change, ...timesIn(missed) }]
  if (sure.said) return entry.change === 'location_changed' ? [entry] : [] // whether the place has been said too, oldPlaceFor() knows
  const repeated = repeat(entry, sure, shift)
  return repeated.length ? repeated : repeat(entry, maybe, shift)
}

/** The rule of app.untold() for someone who knew a shift as in `before`. A cancellation is sent even if no question reached them as far as we know. */
function repeat(entry: NotificationChange, before: Before, shift?: ShiftNow): NotificationChange[] {
  const old = timesIn(before)
  const ends = before.expects && parseTimestamp(old.old_ends_at!)
  if (isOff(entry.change)) return [ends && ends > new Date() ? { ...entry, ...old } : entry]
  const isAsked = shift!.response === 'pending' && shift!.ends_at > new Date()
  if (!ends && isAsked) return [{ ...entry, change: entry.change === 'asked_again' ? 'asked_again' : before.question }]
  if (ends && (+parseTimestamp(old.old_starts_at!) !== +shift!.starts_at || +ends !== +shift!.ends_at)) return [{ ...entry, change: 'times_changed', ...old }]
  if (entry.change !== 'times_changed') return [entry]
  return ends && isAsked && before.yes_undone ? [{ ...entry, change: 'asked_again' }] : [] // changed back before they heard of it
}

const timesIn = (t: OldTimes) => ({ old_starts_at: t.old_starts_at ?? undefined, old_ends_at: t.old_ends_at ?? undefined, old_time_zone: t.old_time_zone ?? undefined })

/** The place the person knows, if they have to come to another one */
function oldPlaceFor(n: Row, untold: Untold[], before: OldPlace[], changes: Change[]): Place | undefined {
  if (n.declined_by || !changes.some((c) => !isOff(c.kind) && c.now!.endsAt > new Date())) return
  const missed = untold.find((u) => !u.shift_id && u.change)?.old_place
  const old = missed ?? before.find(([name, address]) => name !== n.location_name || address !== n.location_address)
  return old && { name: old[0], address: old[1] }
}

/** What justifies an SMS: cancellations and changed times always, being asked close to the shift, the rest never (BR-17). */
const isUrgent = ({ kind, now }: Change, hours: number) =>
  kind === 'cancelled' || kind === 'times_changed' || ((kind === 'assigned' || kind === 'asked_again') && hours > 0 && +now!.startsAt <= Date.now() + hours * 3_600_000)

const readChange = (change: NotificationChange, shift: ShiftNow | undefined): Change => ({
  shiftId: change.shift_id,
  kind: change.change,
  name: shift?.name ?? change.name ?? '',
  duty: shift?.duty ?? null,
  was: change.old_starts_at && change.old_ends_at ? { startsAt: parseTimestamp(change.old_starts_at), endsAt: parseTimestamp(change.old_ends_at), oldTimeZone: change.old_time_zone } : undefined,
  now: shift && { startsAt: shift.starts_at, endsAt: shift.ends_at },
  needsAnswer: shift?.response === 'pending' && shift.ends_at > new Date() && ['times_changed', 'assigned', 'asked_again'].includes(change.change),
  restored: shift?.asked_because === 'restored',
})
