import { sql } from 'drizzle-orm'
import { saveEvent } from '@/db/save-event'
import { seesEvent, seesPerson } from '@/db/scope'
import { requireSameRights } from '@/db/turn'
import { rows, withCompany, type Tx } from '@/db/with-company'
import type { Phone } from '@/features/event-crew/queries'
import { planningNames } from '@/features/people/namesakes'
import { AppError } from '@/lib/errors'
import { requireManager, requirePlanner, type Member } from '@/lib/permissions'
import { formatPhone } from '@/lib/phone'
import { smsIsOn } from '@/lib/sms'

export type EventNow = {
  id: string
  status: 'tentative' | 'confirmed' | 'cancelled'
  version: number
  time_zone: string
  starts_at: Date
  ends_at: Date
  gear_out_at: Date
  gear_back_at: Date
  called_off_at: Date | null
  /** When its last gear is back and its last shift is over (BR-15) */
  closes_at: Date
}
type Allow = { cancelled?: boolean; closed?: boolean; leaders?: boolean }
type Change<T> = (tx: Tx, event: EventNow) => Promise<T>

const requireEditor = (member: Member, allow: Allow) => (allow.leaders ? requirePlanner(member) : requireManager(member))

/** The event as it is now, if this person may plan it */
export async function eventNow(tx: Tx, member: Member, eventId: string): Promise<EventNow> {
  const [event] = await rows<EventNow>(
    tx,
    sql`select id, status, version, time_zone, starts_at, ends_at, gear_out_at, gear_back_at, called_off_at, app.event_closes_at(id) as closes_at from events where id = ${eventId} and ${seesEvent(member, sql`events.id`)}`,
    ['starts_at', 'ends_at', 'gear_out_at', 'gear_back_at', 'called_off_at', 'closes_at'],
  )
  if (!event) throw new AppError('not_found')
  return event
}

const change = <T>(tx: Tx, member: Member, eventId: string, fn: Change<T>, allow: Allow) =>
  saveEvent(tx, eventId, async () => {
    // Both read after the lock
    await requireSameRights(tx, member)
    const event = await eventNow(tx, member, eventId)
    if (event.status === 'cancelled' && !allow.cancelled) throw new AppError('event_cancelled')
    if (event.closes_at <= new Date() && !allow.closed) throw new AppError('event_closed')
    return fn(tx, event)
  })

/**
 * Every change to an event by a manager goes through here: details, times, status, gear, shifts and crew. It checks
 * the role, locks the event, checks that the rights are still the same, refuses cancelled and closed events (BR-7, BR-15), and tells the crew what changed.
 * `allow` opens it for the few actions that are for exactly those events (restoring; notes of a closed event),
 * and with `leaders` for team leaders: the action must then check the person with requirePerson().
 * `told`: how many people get a message.
 */
export async function editEvent<T>(member: Member, eventId: string, fn: Change<T>, allow: Allow = {}): Promise<{ result: T; told: number }> {
  requireEditor(member, allow)
  return withCompany(member.companyId, member.userId, async (tx) => {
    const { result, told } = await change(tx, member, eventId, fn, allow)
    return { result, told: told && (await toldNow(tx, member, eventId)).filter((p) => p.reached).length }
  })
}

/**
 * Someone a save has something to tell. `reached`: the app has a way to do so (FR-CREW-3), if not, a manager has to
 * call. `sms`: an SMS is among them. `notMine`: someone whom others plan, so this member does not see their number (BR-18).
 */
export type Told = { name: string; reached: boolean; sms: boolean; phone: Phone | null; notMine?: true }

/** The people this transaction has a message for */
async function toldNow(tx: Tx, member: Member, eventId: string): Promise<Told[]> {
  const people = await rows<{ id: string; full_name: string; phone: string | null; direct: boolean; urgent: boolean; mine: boolean }>(tx, sql`
    select p.id, p.full_name, p.phone, n.is_urgent as urgent, ${seesPerson(member, sql`p.id`)} as mine,
           p.email is not null or exists (select from push_subscriptions d where d.employee_id = p.id) as direct
      from notifications n join employees p on p.id = n.employee_id
     where n.event_id = ${eventId} and n.xmin = pg_current_xact_id()::xid order by p.full_name, p.id`)
  const nameOf = await planningNames(tx, member)
  return people.map(({ id, full_name, phone, direct, urgent, mine }) => {
    const name = nameOf(id, full_name)
    const sms = urgent && phone !== null && smsIsOn()
    if (!mine) return { name, reached: direct || sms, sms, phone: null, notMine: true }
    return { name, reached: direct || sms, sms, phone: phone ? { number: phone, text: formatPhone(phone) } : null }
  })
}

/** What the same change would do: makes it, reads whom it would tell, and undoes everything. */
export async function tryEdit<T>(member: Member, eventId: string, fn: Change<T>, allow: Allow = {}): Promise<{ result: T; told: Told[] }> {
  requireEditor(member, allow)
  return preview((undo) =>
    withCompany(member.companyId, member.userId, async (tx) => {
      const { result } = await change(tx, member, eventId, fn, allow)
      undo({ result, told: await toldNow(tx, member, eventId) })
    }),
  )
}

/** For previews: runs `fn` and always undoes it. What it returns must be plain data. */
export async function preview<T>(run: (undo: (value: T) => never) => Promise<unknown>): Promise<T> {
  class Undo extends Error {
    constructor(readonly value: T) {
      super('undo')
    }
  }
  try {
    await run((value) => {
      throw new Undo(value)
    })
  } catch (error) {
    if (error instanceof Undo) return error.value
    throw error
  }
  throw new Error('preview() ended without undo()')
}
