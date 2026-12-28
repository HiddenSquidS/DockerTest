import { execFileSync, spawn } from 'node:child_process'
import { cpSync } from 'node:fs'
import { createTestDatabase, dropTestDatabase } from '../integration/database'

/** Fresh database, demo data, and the server as it runs in the image (`.next/standalone`). */
export default async function setup() {
  const port = process.env.E2E_PORT ?? '3100'
  const name = `backline_e2e_${port}`
  const urls = await createTestDatabase(name)
  const env = {
    ...process.env, DATABASE_URL: urls.app, MIGRATOR_DATABASE_URL: urls.migrator, APP_URL: `http://localhost:${port}`, PORT: port, HOSTNAME: '0.0.0.0',
    BETTER_AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret-000', AUTH_RATE_LIMIT: 'off', SMTP_HOST: 'localhost', SMTP_PORT: process.env.E2E_SMTP_PORT ?? '1', MAIL_FROM: 'Backline <no-reply@example.com>',
    VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY ?? 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  }
  execFileSync('npx', ['tsx', 'scripts/seed-demo.ts'], { stdio: 'inherit', env })
  cpSync('.next/static', '.next/standalone/.next/static', { recursive: true })
  cpSync('public', '.next/standalone/public', { recursive: true })
  const server = spawn('node', ['.next/standalone/server.js'], { stdio: ['ignore', 'inherit', 'inherit'], env: { ...env, NODE_ENV: 'production' } })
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
