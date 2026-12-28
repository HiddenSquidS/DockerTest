import { sql } from 'drizzle-orm'
import { publicQuery, rows } from '@/db/with-company'

const MAX_FAILURES = 10
const normal = (email: string) => email.trim().toLowerCase().slice(0, 320)

/**
 * Counts a sign-in attempt before the password is checked, so that simultaneous guesses cannot slip through.
 * Unknown addresses count too: the limit does not show which accounts exist. Returns false when over the limit.
 */
export async function countAttempt(email: string): Promise<boolean> {
  const [row] = await publicQuery((tx) =>
    rows<{ attempts: number }>(
      tx,
      sql`insert into auth.login_attempts as l (email) values (${normal(email)})
          on conflict (email) do update set
            attempts = case when l.window_started_at < now() - interval '15 minutes' then 1 else l.attempts + 1 end,
            window_started_at = case when l.window_started_at < now() - interval '15 minutes' then now() else l.window_started_at end
          returning attempts`,
    ),
  )
  return row!.attempts <= MAX_FAILURES
}

export const clearAttempts = (email: string) => publicQuery((tx) => tx.execute(sql`delete from auth.login_attempts where email = ${normal(email)}`))
