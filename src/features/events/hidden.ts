import { sql, type SQL } from 'drizzle-orm'
import { seesEvent } from '@/db/scope'
import { plansFor, type Member } from '@/lib/permissions'

/**
 * Stands in for the id of an event that the member may not see (BR-18): 1, 2 and so on within one answer. It only
 * tells such events apart, so that two of them at the same time do not look like one. Null for any other event.
 */
export const hiddenNumber = (member: Member, eventId: SQL): SQL<number | null> =>
  plansFor(member) === null ? sql`null::integer` : sql`case when ${eventId} is not null and not ${seesEvent(member, eventId)} then dense_rank() over (order by ${eventId})::integer end`

/** The name, place or id of an event, or null if the member may not see that event. */
export const ifSeen = <T>(member: Member, eventId: SQL, value: SQL): SQL<T | null> =>
  plansFor(member) === null ? sql`${value}` : sql`case when ${seesEvent(member, eventId)} then ${value} end`
