import { sql } from 'drizzle-orm'
import { publicQuery } from '@/db/with-company'

export const dynamic = 'force-dynamic'

/** The app answers and reaches the database. Docker and the uptime monitor use this. */
export async function GET() {
  try {
    await publicQuery((tx) => tx.execute(sql`select 1`))
    return new Response('ok')
  } catch {
    return new Response('database not reachable', { status: 503 })
  }
}
