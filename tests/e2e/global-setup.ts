import { execFileSync, spawn } from 'node:child_process'
import { cpSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { FAKE_CLIENT } from '../fake-google'
import { createTestDatabase, dropTestDatabase } from '../integration/database'

/** Settings of the server under test, without its database */
export const serverEnv = (port: string) => ({
  ...process.env, APP_URL: `http://localhost:${port}`, PORT: port, HOSTNAME: '0.0.0.0',
  BETTER_AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret-000', AUTH_RATE_LIMIT: 'off', SMS_PROVIDER: 'log', SMTP_HOST: 'localhost', SMTP_PORT: process.env.E2E_SMTP_PORT ?? '1', MAIL_FROM: 'Backline <no-reply@example.com>',
  VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY ?? 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  ...FAKE_CLIENT,
})
/** The server asks the fake Google of the tests, never the real one. What the browser sees of it is in google-visit.ts. */
const withFakeGoogle = { NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --import=${pathToFileURL('tests/fake-google-preload.mjs')}` }

/** Fresh database, demo data, and the server as it runs in the image (`.next/standalone`). */
export default async function setup() {
  const port = process.env.E2E_PORT ?? '3100'
  const name = `backline_e2e_${port}`
  const urls = await createTestDatabase(name)
  const env = { ...serverEnv(port), DATABASE_URL: urls.app, MIGRATOR_DATABASE_URL: urls.migrator }
  execFileSync('npx', ['tsx', 'scripts/seed-demo.ts'], { stdio: 'inherit', env })
  cpSync('.next/static', '.next/standalone/.next/static', { recursive: true })
  cpSync('public', '.next/standalone/public', { recursive: true })
  const server = spawn('node', ['.next/standalone/server.js'], { stdio: ['ignore', 'inherit', 'inherit'], env: { ...env, ...withFakeGoogle, NODE_ENV: 'production' } })
  for (let i = 0; ; i++) {
    if (await fetch(`http://localhost:${port}/health`).then((r) => r.ok, () => false)) break
    if (i > 100) throw new Error('The server did not start')
    await new Promise((r) => setTimeout(r, 200))
  }
  return async () => {
    server.kill()
    await dropTestDatabase(name)
  }
}
