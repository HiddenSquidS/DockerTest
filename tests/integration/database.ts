import { execFileSync } from 'node:child_process'
import { Client } from 'pg'

/** Superuser connection for tests only, e.g. the postgres:18 container of compose.dev.yaml or of CI. */
const admin = () => process.env.TEST_DATABASE_URL ?? 'postgres://app_dev:dev@localhost:5518/postgres'

export function testUrls(database: string) {
  const at = (user?: string) => {
    const url = new URL(admin())
    if (user) [url.username, url.password] = [user, 'dev']
    url.pathname = `/${database}`
    return url.toString()
  }
  return { admin: at(), app: at('app'), migrator: at('migrator') }
}

/** Builds an empty database the way production does: the roles script, then the migrations as "migrator". */
export async function createTestDatabase(name: string) {
  await dropTestDatabase(name)
  const client = new Client({ connectionString: admin() })
  await client.connect()
  await client.query("select pg_advisory_lock(hashtext('backline-tests'))") // roles belong to the whole server: runs take turns
  await client.query(`create database "${name}"`)
  const url = new URL(admin())
  const urls = testUrls(name)
  execFileSync('bash', ['db/init/01-roles.sh'], {
    stdio: 'pipe',
    env: { ...process.env, PGHOST: url.hostname, PGPORT: url.port, PGPASSWORD: url.password, POSTGRES_USER: url.username, POSTGRES_DB: name, MIGRATOR_PASSWORD: 'dev', APP_PASSWORD: 'dev' },
  })
  await client.end()
  execFileSync('npx', ['tsx', 'scripts/migrate.ts'], { stdio: 'pipe', env: { ...process.env, MIGRATOR_DATABASE_URL: urls.migrator } })
  return urls
}

export async function dropTestDatabase(name: string) {
  const client = new Client({ connectionString: admin() })
  await client.connect()
  await client.query(`drop database if exists "${name}" with (force)`)
  await client.end()
}
