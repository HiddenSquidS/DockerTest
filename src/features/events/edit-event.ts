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
  /** When its last gear is back and its last shift is over (BR-15) */
  closes_at: Date
}

export async function eventNow(tx: Tx, eventId: string): Promise<EventNow> {
  const [event] = await rows<EventNow>(
    tx,
    sql`select id, status, version, time_zone, starts_at, ends_at, gear_out_at, gear_back_at, app.event_closes_at(id) as closes_at from events where id = ${eventId}`,
    ['starts_at', 'ends_at', 'gear_out_at', 'gear_back_at', 'closes_at'],
  )
  if (!event) throw new AppError('not_found')
  return event
}

/**
 * Every change to an event by a manager goes through here: details, times, status, gear, shifts and crew. It checks
 * the role, locks the event, refuses cancelled and closed events (BR-7, BR-15), and tells the crew what changed.
 * `allow` opens it for the few actions that are for exactly those events (restoring; notes of a closed event).
 */
export function editEvent<T>(
  member: Member,
  eventId: string,
  fn: (tx: Tx, event: EventNow) => Promise<T>,
  allow: { cancelled?: boolean; closed?: boolean } = {},
): Promise<{ result: T; told: number }> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, (tx) =>
    saveEvent(tx, eventId, async () => {
      const event = await eventNow(tx, eventId) // read after the lock
      if (event.status === 'cancelled' && !allow.cancelled) throw new AppError('event_cancelled')
      if (event.closes_at <= new Date() && !allow.closed) throw new AppError('event_closed')
      return fn(tx, event)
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
