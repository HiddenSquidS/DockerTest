import { eq, sql } from 'drizzle-orm'
import { pushSubscriptions, type NotificationChange } from '@/db/schema'
import { parseTimestamp, rows, type Tx } from '@/db/with-company'
import type { Change, Message, Place } from '@/messages/message'

type Row = {
  company_id: string
  is_urgent: boolean
  data: { old_place?: [string, string | null] }
  changes: NotificationChange[] | null
  employee_id: string
  full_name: string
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
type ShiftNow = { id: string; name: string; starts_at: Date; ends_at: Date; duty: string | null; response: string | null; asked_because: string | null }

/**
 * Reads what a message says at this moment. A retry can come hours later, so the database works out which of its
 * changes are still true, and names, places, addresses and new times are read now.
 */
export async function readMessage(tx: Tx, id: string): Promise<Message> {
  const [n] = await rows<Row>(
    tx,
    sql`select n.company_id, n.is_urgent, n.data, app.live_changes(n.id) as changes, n.employee_id,
               p.full_name, p.email, p.phone, p.user_id is not null as has_login, p.deactivated_at is null as is_active,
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

  return {
    id,
    companyId: n.company_id,
    isUrgent: n.is_urgent,
    changes: (n.changes ?? []).map((change) => readChange(change, shifts.find((s) => s.id === change.shift_id))),
    person: { name: n.full_name, email: n.email, phone: n.phone, hasLogin: n.has_login, isActive: n.is_active, devices },
    event: { id: n.event_id, name: n.event_name, place: { name: n.location_name, address: n.location_address }, timeZone: n.time_zone, startsAt: n.starts_at, endsAt: n.ends_at },
    oldPlace: n.data.old_place && readPlace(n.data.old_place),
    seesEvent: n.sees_event,
    declinedBy: n.declined_by ?? undefined,
    company: { name: n.company_name, phone: n.contact_phone, contactEmail: n.contact_email, timeZone: n.company_time_zone },
  }
}

const readPlace = ([name, address]: [string, string | null]): Place => ({ name, address })

const readChange = (change: NotificationChange, shift: ShiftNow | undefined): Change => ({
  kind: change.change,
  name: shift?.name ?? change.name ?? '',
  duty: shift?.duty ?? null,
  was: change.old_starts_at && change.old_ends_at ? { startsAt: parseTimestamp(change.old_starts_at), endsAt: parseTimestamp(change.old_ends_at), oldTimeZone: change.old_time_zone } : undefined,
  now: shift && { startsAt: shift.starts_at, endsAt: shift.ends_at },
  needsAnswer: shift?.response === 'pending' && shift.ends_at > new Date() && ['times_changed', 'assigned', 'asked_again'].includes(change.change),
  restored: shift?.asked_because === 'restored',
})
