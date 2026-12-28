import { sql, type SQL } from 'drizzle-orm'
import { db, type Tx } from './client'
import { DbError, toSafeError } from './errors'

export type { Tx } from './client'

/**
 * The only way to business data. Sets the company and user for this transaction, so row-level security shows this
 * company and the change log names the right person. Runs again once after a deadlock, so `fn` must have no side
 * effects outside the database. Any database error comes out as DbError, without the values that were being saved.
 */
export async function withCompany<T>(companyId: string, userId: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.company_id', ${companyId}, true), set_config('app.user_id', ${userId ?? ''}, true)`)
        return await fn(tx)
      })
    } catch (error) {
      const safe = toSafeError(error)
      if (attempt === 1 && safe instanceof DbError && safe.code === '40P01') continue
      throw safe
    }
  }
}

/** For what must work before a company is known: login tables and the five open functions of the schema. */
export async function publicQuery<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await db.transaction(fn)
  } catch (error) {
    throw toSafeError(error)
  }
}

/**
 * Raw query. Columns named in `dates` become Date (Drizzle leaves timestamps of raw queries as text).
 * Prefer the typed `tx.select()` where it can express the query.
 */
export async function rows<T>(tx: Tx, query: SQL, dates: (keyof T & string)[] = []): Promise<T[]> {
  const result = await tx.execute(query)
  return result.rows.map((row) => {
    const out: Record<string, unknown> = { ...row }
    for (const key of dates) if (out[key] != null) out[key] = parseTimestamp(String(out[key]))
    return out as T
  })
}

/** PostgreSQL writes "2026-12-28 03:00:00+00"; JavaScript wants a T and minutes in the offset. */
export function parseTimestamp(text: string): Date {
  return new Date(text.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'))
}
