import { sql } from 'drizzle-orm'
import { publicQuery, rows } from '@/db/with-company'

export const dynamic = 'force-dynamic'

/**
 * 503 when a message should have left more than 5 minutes ago: the worker is stopped or stuck, or our account is
 * refused, or a provider is broken or not reached. app.message_delay() decides what counts.
 */
export async function GET() {
  try {
    const [row] = await publicQuery((tx) => rows<{ late: boolean }>(tx, sql`select app.message_delay() > interval '5 minutes' as late`))
    return row!.late ? new Response('messages are waiting', { status: 503 }) : new Response('ok')
  } catch {
    return new Response('database not reachable', { status: 503 })
  }
}
