import { and, eq, isNull } from 'drizzle-orm'
import { calendarConnections as connections } from '@/db/schema'
import { withCompany } from '@/db/with-company'
import { isRefusal } from '@/google/calendar'
import { GoogleError, refreshAccessToken } from '@/google/client'
import { open } from '@/lib/secret-box'

/** The stored permission turned into a key for about an hour. One that cannot be opened counts as refused (secret-box.ts). */
export async function accessWith(sealed: string): Promise<{ accessToken: string; expiresAt: Date }> {
  const refreshToken = open('calendar-permission', sealed)
  if (!refreshToken) throw new GoogleError('invalid_grant')
  return refreshAccessToken(refreshToken)
}

/** Google does not accept it any more: the app stops asking and shows "Connect again". Not if a new one has come meanwhile. */
export async function markRefused(companyId: string, connection: { id: string; sealed: string }, error: unknown): Promise<void> {
  if (!isRefusal(error)) return
  await withCompany(companyId, null, (tx) =>
    tx.update(connections).set({ refusedAt: new Date(), attempts: 0, lastError: `google_${(error as GoogleError).code}` })
      .where(and(eq(connections.id, connection.id), eq(connections.refreshToken, connection.sealed), isNull(connections.endedAt))))
}
