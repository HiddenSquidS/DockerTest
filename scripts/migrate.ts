import { readFileSync } from 'node:fs'
import { DrizzleQueryError } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Client } from 'pg'
import { toSafeError } from '@/db/errors'

// Runs as the role "migrator", which owns the tables. Safe to run again: only new migrations are applied.
const folder = process.env.MIGRATIONS_FOLDER ?? './drizzle'
const client = new Client({ connectionString: process.env.MIGRATOR_DATABASE_URL })
await client.connect()
// Two deployments at the same moment take turns.
await client.query("select pg_advisory_lock(hashtext('backline-migrate'))")
try {
  await migrate(drizzle({ client }), { migrationsFolder: folder })
  console.log('Database is up to date.')
} catch (error) {
  // PostgreSQL's own message can hold the row that did not fit, and this lands in the log.
  console.error(`Nothing was changed. Failed in ${migrationOf(error) ?? 'an unknown place'}: ${(toSafeError(error) as Error).message}`)
  process.exitCode = 1
}
await client.end()

function migrationOf(error: unknown): string | undefined {
  if (!(error instanceof DrizzleQueryError)) return undefined
  const { entries } = JSON.parse(readFileSync(`${folder}/meta/_journal.json`, 'utf8')) as { entries: { tag: string }[] }
  return entries.find(({ tag }) => readFileSync(`${folder}/${tag}.sql`, 'utf8').includes(error.query))?.tag
}
