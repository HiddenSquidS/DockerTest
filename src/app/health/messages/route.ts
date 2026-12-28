import { sql } from 'drizzle-orm'
import { publicQuery, rows } from '@/db/with-company'

export const dynamic = 'force-dynamic'

/** 503 when a message has been due for more than 5 minutes: the worker is stopped, stuck or cannot sign in. */
export async function GET() {
  try {
    const [row] = await publicQuery((tx) => rows<{ late: boolean }>(tx, sql`select app.message_delay() > interval '5 minutes' as late`))
    return row!.late ? new Response('messages are waiting', { status: 503 }) : new Response('ok')
  } catch {
    return new Response('database not reachable', { status: 503 })
  }
}
