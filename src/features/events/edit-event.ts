import { sql } from 'drizzle-orm'
import { saveEvent } from '@/db/save-event'
import { rows, withCompany, type Tx } from '@/db/with-company'
import { AppError } from '@/lib/errors'
import { requireManager, type Member } from '@/lib/permissions'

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
type Allow = { cancelled?: boolean; closed?: boolean }
type Change<T> = (tx: Tx, event: EventNow) => Promise<T>

export async function eventNow(tx: Tx, eventId: string): Promise<EventNow> {
  const [event] = await rows<EventNow>(
    tx,
    sql`select id, status, version, time_zone, starts_at, ends_at, gear_out_at, gear_back_at, called_off_at, app.event_closes_at(id) as closes_at from events where id = ${eventId}`,
    ['starts_at', 'ends_at', 'gear_out_at', 'gear_back_at', 'called_off_at', 'closes_at'],
  )
  if (!event) throw new AppError('not_found')
  return event
}

const change = <T>(tx: Tx, eventId: string, fn: Change<T>, allow: Allow) =>
  saveEvent(tx, eventId, async () => {
    const event = await eventNow(tx, eventId) // read after the lock
    if (event.status === 'cancelled' && !allow.cancelled) throw new AppError('event_cancelled')
    if (event.closes_at <= new Date() && !allow.closed) throw new AppError('event_closed')
    return fn(tx, event)
  })

/**
 * Every change to an event by a manager goes through here: details, times, status, gear, shifts and crew. It checks
 * the role, locks the event, refuses cancelled and closed events (BR-7, BR-15), and tells the crew what changed.
 * `allow` opens it for the few actions that are for exactly those events (restoring; notes of a closed event).
 */
export async function editEvent<T>(member: Member, eventId: string, fn: Change<T>, allow: Allow = {}): Promise<{ result: T; told: number }> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, (tx) => change(tx, eventId, fn, allow))
}

/** Someone a save would send a message to. `urgent`: by SMS too. */
export type Told = { name: string; kind: string; urgent: boolean }

/** What the same change would do: makes it, reads the messages it would send, and undoes everything. */
export async function tryEdit<T>(member: Member, eventId: string, fn: Change<T>, allow: Allow = {}): Promise<{ result: T; told: Told[] }> {
  requireManager(member)
  return preview((undo) =>
    withCompany(member.companyId, member.userId, async (tx) => {
      const { result } = await change(tx, eventId, fn, allow)
      const told = await rows<Told>(tx, sql`
        select p.full_name as name, n.kind, n.is_urgent as urgent from notifications n join employees p on p.id = n.employee_id
        where n.event_id = ${eventId} and n.created_at = now() order by p.full_name`)
      undo({ result, told })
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
