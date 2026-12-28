import { execFileSync } from 'node:child_process'
import { testUrls } from '../integration/database'
import type { Change, World } from './me-company'

const port = process.env.E2E_PORT ?? '3100'
const urls = testUrls(`backline_e2e_${port}`)
const run = (...args: string[]) =>
  execFileSync('npx', ['tsx', 'tests/e2e/me-company.ts', ...args], {
    encoding: 'utf8',
    env: { ...process.env, DATABASE_URL: urls.app, MIGRATOR_DATABASE_URL: urls.migrator, APP_URL: `http://localhost:${port}`, BETTER_AUTH_SECRET: 'e2e-secret-e2e-secret-e2e-secret-000' },
  })

/** A company of its own: Kim works two confirmed events and is planned for a tentative one; Lea works one with her. */
export const makeWorld = (): World => JSON.parse(run('create'))
export const meanwhile = (change: Change, world: World, id: string) => void run(change, world.companyId, id)
