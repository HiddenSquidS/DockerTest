import { sql } from 'drizzle-orm'
import { rows, withCompany } from '@/db/with-company'
import { googleIsOn } from '@/google/client'
import { requireOwner, type Member } from '@/lib/permissions'
import { formatDateTime } from '@/lib/time'
import type { CalendarKind } from './service'

export type CalendarState = {
  /** The Google account it is in */
  email: string
  sharesBusy: boolean
  /** When everything was last in place, looked at once a day at least, as text in the company's time zone; null: not yet */
  sentAt: string | null
  /**
   * refused: Google no longer accepts the permission, and only the person can give it again
   * trying: something went wrong, and the app tries again by itself
   * off: this server is not set up for Google any more
   */
  trouble: 'refused' | 'trying' | 'off' | null
}

/** The person's own calendar, or for an owner that of the company. null: not connected */
export async function calendarState(member: Member, kind: CalendarKind): Promise<CalendarState | null> {
  if (kind === 'company') requireOwner(member)
  const [c] = await withCompany(member.companyId, member.userId, (tx) =>
    rows<{ email: string; shares_busy: boolean; synced_at: Date | null; refused: boolean; trying: boolean; time_zone: string }>(tx, sql`
      select c.google_email as email, c.shares_busy, c.synced_at, c.refused_at is not null as refused, c.attempts > 0 as trying, m.time_zone
        from calendar_connections c join companies m on m.id = c.company_id
       where c.kind = ${kind} and c.ended_at is null and (c.kind = 'company' or c.employee_id = ${member.employeeId})`, ['synced_at']))
  if (!c) return null
  return {
    email: c.email, sharesBusy: c.shares_busy, sentAt: c.synced_at && formatDateTime(c.synced_at, c.time_zone),
    trouble: !googleIsOn() ? 'off' : c.refused ? 'refused' : c.trying ? 'trying' : null,
  }
}
