import { AsyncLocalStorage } from 'node:async_hooks'
import { and, eq, sql, type SQL } from 'drizzle-orm'
import { db, type Tx } from './client'
import { DbError, toSafeError } from './errors'
import { savedRequests } from './schema'

export type { Tx } from './client'

/** The press of a button that this code runs for. `saved`: what it changed is in the database. */
export const press = new AsyncLocalStorage<{ key: string; saved: boolean }>()

/**
 * The only way to business data. Sets the company and user for this transaction, so row-level security shows this
 * company and the change log names the right person. Runs again once after a deadlock, so `fn` must have no side
 * effects outside the database. Any database error comes out as DbError, without the values that were being saved.
 * The first change of a `press` is committed together with its key, so the same press cannot change anything twice.
 */
export async function withCompany<T>(companyId: string, userId: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const open = userId === null || press.getStore()?.saved ? undefined : press.getStore()
  for (let attempt = 1; ; attempt++) {
    try {
      let saved = false
      const result = await db.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.company_id', ${companyId}, true), set_config('app.user_id', ${userId ?? ''}, true)`)
        // Looked up first, because the change itself could be refused the second time: "this label is taken".
        if (open && (await tx.$count(savedRequests, and(eq(savedRequests.userId, userId!), eq(savedRequests.key, open.key))))) throw savedBefore
        const result = await fn(tx)
        if (open) saved = await saveKey(tx, companyId, userId!, open.key)
        return result
      })
      if (open && saved) open.saved = true
      return result
    } catch (error) {
      const safe = toSafeError(error)
      if (attempt === 1 && safe instanceof DbError && safe.code === '40P01') continue
      throw safe
    }
  }
}

/** What the table's own rule says when two of the same press run at the same moment */
const savedBefore = new DbError('23505', 'saved_requests_pkey')

/** Only if this transaction has changed or locked something: PostgreSQL gives it a number then. */
async function saveKey(tx: Tx, companyId: string, userId: string, key: string) {
  const { rowCount } = await tx.execute(sql`
    insert into saved_requests (company_id, user_id, key) select ${companyId}, ${userId}, ${key} where pg_current_xact_id_if_assigned() is not null`)
  return rowCount === 1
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

/**
 * PostgreSQL writes "2026-12-28 03:00:00+00"; JavaScript wants a T and minutes in the offset. A year of five digits, from
 * before the app refused wrong years, needs a sign and six digits.
 */
export function parseTimestamp(text: string): Date {
  return new Date(text.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00').replace(/^\d{5,}/, (year) => `+${year.padStart(6, '0')}`))
}
