import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'

// One pool per process; `next dev` reloads modules, so keep it on globalThis.
const store = globalThis as unknown as { backlinePool?: Pool }

function pool() {
  if (!store.backlinePool) {
    store.backlinePool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.DATABASE_POOL_SIZE ?? 10),
      connectionTimeoutMillis: 10_000,
    })
    // An idle connection that breaks (database restart) must not end the process.
    store.backlinePool.on('error', () => {})
  }
  return store.backlinePool
}

export const db = drizzle({ client: pool() }) // connects at the first query, not here
export type Db = typeof db
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
export const closePool = async () => {
  await store.backlinePool?.end()
  store.backlinePool = undefined
}
