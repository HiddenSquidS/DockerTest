import { eq, sql } from 'drizzle-orm'
import { pushSubscriptions, type NotificationChange, type NotificationKind } from '@/db/schema'
import { parseTimestamp, rows, type Tx } from '@/db/with-company'
import type { Role } from '@/lib/permissions'
import type { Change, Message, Place } from '@/messages/message'

type Row = {
  company_id: string
  is_urgent: boolean
  data: { old_place?: [string, string | null] }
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
}
/**
 * A row of app.untold(): `change` is null if there are changes the person has not heard of, but nothing to say about them.
 * `unclear`: one of these messages was handed over, but no answer came, so they may have heard of it after all.
 */
type Untold = { shift_id: string | null; change: NotificationKind | null; message_ids: string[]; unclear: boolean; old_starts_at: string | null; old_ends_at: string | null; old_time_zone: string | null; old_place: [string, string | null] | null }
type ShiftNow = { id: string; name: string; starts_at: Date; ends_at: Date; duty: string | null; response: string | null; asked_because: string | null }

/**
 * Reads what a message says at this moment. A retry can come hours later, so the database works out which of its
 * changes are still true and what else the person missed about these shifts. Names, places, addresses and new times
 * are read now.
 */
export async function readMessage(tx: Tx, id: string): Promise<Message> {
  const [n] = await rows<Row>(
    tx,
    sql`select n.company_id, n.is_urgent, n.data, app.live_changes(n.id) as changes, n.employee_id,
               (select jsonb_agg(to_jsonb(u) || jsonb_build_object('unclear', exists (
                  select from notification_deliveries d where d.notification_id = any (u.message_ids) and d.attempts > 0 and (d.last_error like '%unknown' or d.last_error = 'outdated'))))
                  from app.untold(n.employee_id, n.event_id) u) as untold,
               greatest(n.created_at, (select max(o.created_at) from notifications o where o.employee_id = n.employee_id and o.event_id = n.event_id and o.kind <> 'declined'),
                        (select max(l.at) from audit_log l where l.subject_id = n.event_id and l.table_name = 'events')) as up_to, -- a new place is not always worth a message
               p.full_name, p.role, p.email, p.phone, p.user_id is not null as has_login, p.deactivated_at is null as is_active,
               coalesce(x.id, p.id) as subject_id, x.full_name as declined_by,
               e.id as event_id, e.name as event_name, e.location_name, e.location_address, e.time_zone, e.starts_at, e.ends_at,
               e.status <> 'tentative' and exists (select from shift_assignments a where a.event_id = e.id and a.employee_id = p.id and a.asked_at is not null) as sees_event,
               c.name as company_name, c.contact_phone, c.contact_email, c.time_zone as company_time_zone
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

  const untold = (n.untold ?? []).filter((u) => u.change || (u.message_ids.includes(id) && !u.unclear))
  const oldPlace = oldPlaceFor(n, untold)
  return {
    id,
    companyId: n.company_id,
    isUrgent: n.is_urgent,
    changes: (n.changes ?? [])
      .flatMap((change) => stillToSay(change, untold))
      .filter((change) => change.change !== 'location_changed' || oldPlace)
      .map((change) => readChange(change, shifts.find((s) => s.id === change.shift_id)))
      .filter(({ kind, was, now }) => !(kind === 'times_changed' && was && now && +was.startsAt === +now.startsAt && +was.endsAt === +now.endsAt)), // back at the old times
    person: { name: n.full_name, role: n.role, email: n.email, phone: n.phone, hasLogin: n.has_login, isActive: n.is_active, devices },
    event: { id: n.event_id, name: n.event_name, place: { name: n.location_name, address: n.location_address }, timeZone: n.time_zone, startsAt: n.starts_at, endsAt: n.ends_at },
    oldPlace,
    upTo: n.up_to,
    seesEvent: n.sees_event,
    declinedBy: n.declined_by ?? undefined,
    company: { name: n.company_name, phone: n.contact_phone, contactEmail: n.contact_email, timeZone: n.company_time_zone },
  }
}

/**
 * One change of the message, as it stands for this person. If they already know it, from another channel, the message
 * repeats what it was written for: people do not read every channel. A cancellation is sent even if no question reached
 * them as far as we know.
 */
function stillToSay(change: NotificationChange, untold: Untold[]): NotificationChange[] {
  if (change.change === 'declined') return [change] // to a manager, about someone else
  const missed = untold.find((u) => u.shift_id === change.shift_id)
  if (missed?.change) return [{ ...change, change: missed.change, old_starts_at: missed.old_starts_at ?? undefined, old_ends_at: missed.old_ends_at ?? undefined, old_time_zone: missed.old_time_zone ?? undefined }]
  return missed && change.change === 'times_changed' ? [] : [change] // changed back before they heard of it
}

/** The place the person knows, if they have to come to another one */
function oldPlaceFor(n: Row, untold: Untold[]): Place | undefined {
  if (n.declined_by) return
  const missed = untold.find((u) => !u.shift_id)
  const old = missed ? missed.change && missed.old_place : n.changes?.some((c) => c.change !== 'cancelled' && c.change !== 'removed') && n.data.old_place
  return old && isElsewhere(n, old) ? { name: old[0], address: old[1] } : undefined
}
const isElsewhere = (n: Row, [name, address]: [string, string | null]) => name !== n.location_name || address !== n.location_address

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
