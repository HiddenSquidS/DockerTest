import { AppError } from '@/lib/errors'
import type { Member } from '@/lib/permissions'

/** What someone has just allowed at Google. `scopes` holds everything that `for` needs; `sub` and `email` say which account. */
export type CalendarGrant = { for: 'calendar' | 'busy' | 'company'; sub: string; email: string; refreshToken: string; scopes: string[] }

/** Called by /api/google/callback. The caller has checked the login, and that only an owner connects the company calendar. */
export async function connectCalendar(_member: Member, _grant: CalendarGrant): Promise<void> {
  throw new AppError('google_failed')
}
