import { spawn } from 'node:child_process'
import { createECDH, randomBytes } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { Client } from 'pg'
import * as webpush from 'web-push'
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest'
import type { Channel } from '@/channels/outcome'
import { events, pushSubscriptions, shiftAssignments } from '@/db/schema'
import { createTestDatabase, dropTestDatabase } from './database'
import { fakeHttps, fakeSmtp } from './fake-providers'

/**
 * Real worker processes. They visit every company, so these tests have a database of their own: in the shared one
 * they would send the messages that other tests are looking at.
 */
const database = `backline_worker_test_${process.pid}`
const shared = { DATABASE_URL: process.env.DATABASE_URL, MIGRATOR_DATABASE_URL: process.env.MIGRATOR_DATABASE_URL }
let admin: Client
let provider: Awaited<ReturnType<typeof fakeHttps>>
let mail: Awaited<ReturnType<typeof fakeSmtp>>
let app: { world: typeof import('./world'); save: typeof import('@/db/save-event'); client: typeof import('@/db/client'); health: typeof import('@/app/health/messages/route') }

/** Message ids each provider has accepted, repeats included */
const accepted: Record<Channel, string[]> = { email: [], push: [], sms: [] }
let react: (channel: Channel) => Promise<'ok' | 'fail' | 'hang'>
const output: string[] = []
const running = new Set<ReturnType<typeof startWorker>>()

beforeAll(async () => {
  const urls = await createTestDatabase(database)
  Object.assign(process.env, { DATABASE_URL: urls.app, MIGRATOR_DATABASE_URL: urls.migrator })
  app = { world: await import('./world'), save: await import('@/db/save-event'), client: await import('@/db/client'), health: await import('@/app/health/messages/route') }
  admin = new Client({ connectionString: urls.admin })
  await admin.connect()

  provider = await fakeHttps()
  provider.react = async ({ path, headers, body }) => {
    const channel = path === '/sms/3/messages' ? 'sms' : 'push'
    const id = channel === 'sms' ? (JSON.parse(body.toString()).messages[0].webhooks.callbackData as string).split('_')[1]! : String(headers.topic)
    const answer = await react(channel)
    if (answer === 'ok') accepted[channel].push(id.replaceAll('-', ''))
    return answer === 'hang' ? 'hang' : { status: answer === 'ok' ? 200 : 503 }
  }
  mail = await fakeSmtp()
  mail.react = async (step, text) => {
    if (step !== 'message') return undefined
    const answer = await react('email')
    if (answer === 'ok') accepted.email.push(text.match(/^Message-ID: <([0-9a-f-]+)@/m)![1]!.replaceAll('-', ''))
    return answer === 'ok' ? undefined : answer === 'hang' ? 'hang' : '451 later'
  }
}, 60_000)
beforeEach(async () => {
  react = async () => 'ok'
  await admin.query('delete from notifications')
  accepted.email = []
  accepted.push = []
  accepted.sms = []
})
afterEach(async () => {
  for (const worker of running) worker.process.kill('SIGKILL')
  await Promise.all([...running].map((w) => w.exit))
})
afterAll(async () => {
  await app.client.closePool()
  await admin.end()
  await provider.close()
  await mail.close()
  await dropTestDatabase(database)
  Object.assign(process.env, shared)
})

const vapid = webpush.generateVAPIDKeys()
function startWorker() {
  // node itself, not a wrapper, so that signals reach the worker
  const child = spawn(process.execPath, ['--import', 'tsx', 'tests/integration/worker-child.ts'], {
    env: {
      ...process.env, LOG_LEVEL: 'debug', FAKE_HTTPS_PORT: String(provider.port), SMTP_PORT: String(mail.port),
      VAPID_SUBJECT: 'mailto:ops@example.com', VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey, SMS_SENDER: 'Backline', SMS_BASE_URL: 'x.api.infobip.com', SMS_API_KEY: 'k',
    },
  })
  let text = ''
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { text += chunk; output.push(String(chunk)) })
  const worker = { process: child, output: () => text, exit: new Promise<number | string | null>((done) => child.on('exit', (code, signal) => { running.delete(worker); done(signal ?? code) })) }
  running.add(worker)
  return worker
}

/** A company whose confirmed event in 24 hours has this many people, each with email, phone and a device. */
async function companyWithMessages(people: number) {
  const c = await app.world.makeCompany(`Company ${randomBytes(3).toString('hex')}`)
  const event = await c.event({ name: 'Secret Concert', inHours: 24 })
  const shift = await c.shift(event)
  for (let i = 0; i < people; i++) {
    const person = await c.person({ fullName: 'Hidden Person', email: `hidden-${randomBytes(4).toString('hex')}@example.com`, phone: '+38970777888' })
    await c.run(async (tx) => {
      const keys = createECDH('prime256v1')
      await tx.insert(pushSubscriptions).values({ companyId: c.companyId, employeeId: person.id, endpoint: `https://web.push.apple.com/${person.id}`, p256dh: keys.generateKeys('base64url'), auth: randomBytes(16).toString('base64url') })
      await tx.insert(shiftAssignments).values({ companyId: c.companyId, eventId: event.id, shiftId: shift.id, employeeId: person.id })
    })
  }
  await c.run((tx) => app.save.saveEvent(tx, event.id, () => tx.update(events).set({ status: 'confirmed' }).where(eq(events.id, event.id))))
}

const count = async (condition: string) => Number((await admin.query(`select count(*) from notification_deliveries where ${condition}`)).rows[0].count)
async function until(condition: () => Promise<boolean> | boolean, what: string) {
  for (const end = Date.now() + 20_000; Date.now() < end; await new Promise((r) => setTimeout(r, 25))) if (await condition()) return
  throw new Error(`Waited too long: ${what}`)
}

test('two workers, two companies, a quarter of all sends fail: nothing is lost, nothing is sent twice', async () => {
  await companyWithMessages(25)
  await companyWithMessages(25)
  react = async () => (Math.random() < 0.25 ? 'fail' : 'ok')
  startWorker()
  startWorker()
  await until(async () => {
    await admin.query("update notification_deliveries set next_attempt_at = now() where status = 'pending' and next_attempt_at > now()")
    return (await count("status = 'pending'")) === 0
  }, 'all messages are sent')
  expect(await count("status = 'sent'")).toBe(150)
  expect(await count('attempts > 1')).toBeGreaterThan(5)
  for (const channel of ['email', 'push', 'sms'] as const) expect([channel, accepted[channel].length, new Set(accepted[channel]).size]).toEqual([channel, 50, 50])
}, 40_000)

test('a hanging mail server does not hold up push and SMS', async () => {
  await companyWithMessages(5)
  react = async (channel) => (channel === 'email' ? 'hang' : 'ok')
  startWorker()
  await until(() => accepted.push.length === 5 && accepted.sms.length === 5, 'push and SMS are out')
  expect(await count("channel = 'email' and status = 'pending'")).toBeGreaterThanOrEqual(4)
})

test('killed after the provider said yes, before it is stored: sent again, never forgotten', async () => {
  await companyWithMessages(1)
  let release = () => {}
  react = (channel) => (channel === 'sms' ? new Promise((done) => { accepted.sms.push('first'); release = () => done('ok') }) : Promise.resolve('ok'))
  const worker = startWorker()
  await until(() => accepted.sms.length === 1, 'the SMS arrived')
  worker.process.kill('SIGKILL')
  expect(await worker.exit).toBe('SIGKILL')
  release()
  react = async () => 'ok'
  await until(async () => (await count("channel = 'sms' and status = 'pending' and attempts = 0")) === 1, 'the row is free again')
  accepted.sms = []
  startWorker()
  await until(async () => (await count("channel = 'sms' and status = 'sent'")) === 1, 'sent again')
  expect(accepted.sms).toHaveLength(1)
})

test('the database breaks all connections while a message is being sent: the worker goes on', async () => {
  await companyWithMessages(2)
  let release = () => {}
  react = (channel) => (channel === 'sms' && !accepted.sms.length ? new Promise((done) => { accepted.sms.push('first'); release = () => done('ok') }) : Promise.resolve('ok'))
  const worker = startWorker()
  await until(async () => accepted.sms.length === 1 && (await count("status = 'sent'")) === 4, 'only an SMS is still being sent')
  await admin.query("select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and usename = 'app'")
  await new Promise((r) => setTimeout(r, 300))
  release()
  await until(async () => (await count("status = 'pending'")) === 0, 'all messages are sent')
  expect(worker.process.exitCode).toBeNull()
  expect(await count("status = 'sent'")).toBe(6)
  expect(accepted.sms.filter((id) => id !== 'first')).toHaveLength(2) // what the provider has accepted is not sent again
})

test('a normal stop finishes the message being sent', async () => {
  await companyWithMessages(1)
  let arrived = false
  react = async (channel) => {
    if (channel === 'sms') {
      arrived = true
      await new Promise((r) => setTimeout(r, 600))
    }
    return 'ok'
  }
  const worker = startWorker()
  await until(() => arrived, 'the SMS arrived')
  worker.process.kill('SIGTERM')
  expect(await worker.exit).toBe(0)
  expect(worker.output()).toContain('stopped cleanly')
  expect(await count("channel = 'sms' and status = 'sent'")).toBe(1)
})

test('what has ended is deleted: sessions, reset links, counted sign-ins and the keys of saves', async () => {
  const { userId, companyId } = (await app.world.makeCompany()).owner
  for (const [name, until] of [['ended', '-1 minute'], ['open', '1 hour']] as const) {
    await admin.query("insert into auth.sessions (id, user_id, token, expires_at) values ($1, $2, $1, now() + $3::interval)", [name, userId, until])
    await admin.query("insert into auth.verifications (id, identifier, value, expires_at) values ($1, $1, $2, now() + $3::interval)", [name, userId, until])
  }
  await admin.query("insert into auth.login_attempts (email, window_started_at) values ('ended', now() - interval '16 minutes'), ('open', now() - interval '14 minutes')")
  await admin.query("insert into saved_requests (company_id, user_id, key, created_at) values ($1, 'ended', gen_random_uuid(), now() - interval '49 hours'), ($1, 'open', gen_random_uuid(), now() - interval '47 hours')", [companyId])
  startWorker()
  const left = async () => (await admin.query('select id from auth.sessions union all select id from auth.verifications union all select email from auth.login_attempts union all select user_id from saved_requests')).rows.map((r) => r.id)
  await until(async () => (await left()).length === 4, 'the worker has cleaned up')
  expect(await left()).toEqual(['open', 'open', 'open', 'open'])
})

test('/health/messages reports a stopped worker, and is well again once it runs', async () => {
  const health = async () => {
    const response = await app.health.GET()
    return `${response.status} ${await response.text()}`
  }
  await companyWithMessages(1)
  expect(await health()).toBe('200 ok')
  await admin.query("update notification_deliveries set next_attempt_at = now() - interval '6 minutes'")
  expect(await health()).toBe('503 messages are waiting')
  startWorker()
  await until(async () => (await health()) === '200 ok', 'the worker has caught up')
})

test('/health/messages reports messages that wait because our own account is refused, not those the provider wants later', async () => {
  const health = async () => (await app.health.GET()).status
  await companyWithMessages(1)
  const asBefore = mail.react
  mail.react = (step) => (step === 'MAIL' ? '535 wrong password' : undefined)
  startWorker()
  await until(async () => (await count("last_error = 'email_535' and next_attempt_at > now()")) === 1, 'the email was refused')
  await until(async () => (await count("status = 'pending'")) === 1, 'the rest is sent')
  expect(await health()).toBe(200)
  await admin.query("update notifications set created_at = now() - interval '6 minutes'")
  expect(await health()).toBe(503)
  await admin.query("update notification_deliveries set last_error = 'email_451' where status = 'pending'")
  expect(await health()).toBe(200)
  mail.react = asBefore
})

test('the logs of all these workers hold no name, address, phone number or event', () => {
  const text = output.join('')
  expect(text).toContain('"channel":"sms"')
  expect(text).toContain('email_451')
  expect(text).not.toMatch(/hidden|secret|concert|example\.com|70777888|company [0-9a-f]{6}/i)
})
