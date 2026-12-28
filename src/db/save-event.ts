import { sql } from 'drizzle-orm'
import { AppError } from '@/lib/errors'
import { rows, type Tx } from './with-company'

type EventStatus = 'tentative' | 'confirmed' | 'cancelled'

/**
 * The frame of every save on an event, whatever it changes: details, times, status, gear, shifts or crew.
 * It locks the event, runs `fn`, and tells the crew what changed for them (one message per person, or none).
 * Call it inside withCompany(). To undo everything, throw.
 */
export async function saveEvent<T>(tx: Tx, eventId: string, fn: (status: EventStatus) => Promise<T>): Promise<{ result: T; told: number }> {
  const [start] = await rows<{ before: { status: EventStatus } | null }>(tx, sql`select app.start_change(${eventId}) as before`)
  if (!start?.before) throw new AppError('not_found')
  const result = await fn(start.before.status)
  const [end] = await rows<{ told: number }>(tx, sql`select app.tell_crew(${eventId}, ${JSON.stringify(start.before)}::jsonb) as told`)
  // Postponed gear rules are checked now, so that their error has a name and is not lost in the commit.
  await tx.execute(sql`set constraints all immediate`)
  return { result, told: end?.told ?? 0 }
}
