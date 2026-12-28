import { drizzle } from 'drizzle-orm/node-postgres'
import { migrate } from 'drizzle-orm/node-postgres/migrator'
import { Client } from 'pg'

// Runs as the role "migrator", which owns the tables. Safe to run again: only new migrations are applied.
const client = new Client({ connectionString: process.env.MIGRATOR_DATABASE_URL })
await client.connect()
// Two deployments at the same moment take turns.
await client.query("select pg_advisory_lock(hashtext('backline-migrate'))")
await migrate(drizzle({ client }), { migrationsFolder: process.env.MIGRATIONS_FOLDER ?? './drizzle' })
await client.end()
console.log('Database is up to date.')
