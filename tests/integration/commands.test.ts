import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { eq, sql } from 'drizzle-orm'
import { Client } from 'pg'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { POST } from '@/app/api/auth/[...all]/route'
import { auditLog, calendarConnections, employees, pushSubscriptions, shiftAssignments, teamMembers } from '@/db/schema'
import { publicQuery, rows } from '@/db/with-company'
import { invitePerson } from '@/features/people/invitations'
import { createLogin } from '@/lib/create-login'
import { changeLoginEmail } from '../../scripts/lib/change-login-email'
import { erasePerson } from '../../scripts/lib/erase-person'
import { makeCompany } from './world'

const password = 'a long enough password'
const signIn = async (email: string, secret = password) =>
  (await POST(new Request('http://localhost:3000/api/auth/sign-in/email', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' }, body: JSON.stringify({ email, password: secret }) }))).status

let db: Client
let dir: string
beforeAll(async () => {
  db = new Client({ connectionString: process.env.MIGRATOR_DATABASE_URL })
  await db.connect()
  // As in the image: one plain file per command, run by Node alone, with the settings of `migrate` in compose.yaml.
  dir = mkdtempSync(join(tmpdir(), 'backline-commands-'))
  execFileSync('node', ['scripts/bundle.mjs', dir], { stdio: 'pipe' })
})
afterAll(async () => {
  await db.end()
  rmSync(dir, { recursive: true })
})
const command = (name: string, answers: string[]) => {
  const { PATH, APP_URL, MIGRATOR_DATABASE_URL, DATABASE_URL, BETTER_AUTH_SECRET } = process.env
  const env = { NODE_ENV: 'production', PATH, APP_URL, MIGRATOR_DATABASE_URL, DATABASE_URL, BETTER_AUTH_SECRET } as NodeJS.ProcessEnv
  const { status, stdout, stderr } = spawnSync('node', [join(dir, `${name}.mjs`)], { input: `${answers.join('\n')}\n`, encoding: 'utf8', env })
  return { status, text: stdout + stderr }
}

/** Someone with everything there is to erase: login, session, device, invitation, reset link, failed sign-ins, a shift. */
async function formerEmployee(over: { fullName?: string } = {}) {
  const a = await makeCompany()
  const p = await a.person({ notes: `Allergic to nuts, says ${over.fullName ?? 'Petar'}`, ...over })
  await invitePerson(a.owner, { id: p.id, by: 'link' })
  const userId = await createLogin({ email: p.email!, name: p.fullName, password })
  await a.run((tx) => tx.update(employees).set({ userId }).where(eq(employees.id, p.id)))
  await signIn(p.email!)
  const shift = await a.shift(await a.event({ inHours: -50 }))
  await a.run((tx) => tx.insert(shiftAssignments).values({ companyId: a.companyId, eventId: shift.eventId, shiftId: shift.id, employeeId: p.id, duty: 'Sound' }))
  const leave = () =>
    a.run(async (tx) => {
      await tx.update(employees).set({ deactivatedAt: new Date() }).where(eq(employees.id, p.id))
      await tx.insert(pushSubscriptions).values({ companyId: a.companyId, employeeId: p.id, endpoint: `https://push.example/${p.id}`, p256dh: 'x', auth: 'x' })
      await tx.execute(sql`insert into auth.verifications (id, identifier, value, expires_at) values (${p.id}, 'reset-password:x', ${userId}, now() + interval '1 hour')`)
      await tx.execute(sql`insert into auth.login_attempts (email) values (${p.email!})`)
    })
  return { a, p, userId, email: p.email!, shift, leave }
}
/** Every row of every table that mentions one of these values */
async function mentions(values: string[]) {
  const { rows: tables } = await db.query<{ t: string }>("select format('%I.%I', schemaname, tablename) as t from pg_tables where schemaname in ('public', 'auth')")
  const found: string[] = []
  for (const { t } of tables) if ((await db.query(`select from ${t} x where x::text ilike any($1)`, [values.map((v) => `%${v}%`)])).rowCount) found.push(t)
  return found
}

test('erase: refused while the person is active', async () => {
  const { p } = await formerEmployee()
  await expect(erasePerson(db, p.id)).rejects.toThrow('still active')
  expect((await db.query('select full_name from employees where id = $1', [p.id])).rows).toEqual([{ full_name: 'Petar Person' }])
})

test('erase: shows whom, then removes everything personal and keeps the history', async () => {
  const fullName = 'Zoran Unusualname'
  const { a, p, email, userId, shift, leave } = await formerEmployee({ fullName })
  await leave()
  expect(await mentions([email, fullName])).toEqual(expect.arrayContaining(['auth.users', 'public.employees', 'public.invitations', 'auth.login_attempts']))

  const stopped = command('erase-person', [email, 'no'])
  expect(stopped.text).toMatch(/Zoran Unusualname[\s\S]*Test company[\s\S]*deactivated[\s\S]*Nothing was changed/)
  expect(await mentions([fullName])).not.toEqual([])

  const erased = command('erase-person', ['unusualname', 'ERASE'])
  expect([erased.status, erased.text]).toEqual([0, expect.stringContaining('Erased.')])
  expect(await mentions([email, fullName, `push.example/${p.id}`])).toEqual([])
  // The login's id is no name or address. It stays only in the change log.
  expect(await mentions([userId])).toEqual(['public.audit_log'])
  expect((await db.query('select full_name, email, phone, notes, user_id from employees where id = $1', [p.id])).rows).toEqual([{ full_name: 'Former employee', email: null, phone: null, notes: null, user_id: null }])
  expect(await a.run((tx) => tx.select({ duty: shiftAssignments.duty }).from(shiftAssignments).where(eq(shiftAssignments.shiftId, shift.id)))).toEqual([{ duty: 'Sound' }])
  expect(await a.run((tx) => tx.$count(auditLog, eq(auditLog.subjectId, p.id)))).toBeGreaterThan(0)
})

/** With a team, a Google sign-in and a Google calendar */
async function withGoogle() {
  const former = await formerEmployee({ fullName: 'Gina Google' })
  const { a, p, userId } = former
  const address = `gina-${p.id}@gmail.example`
  await a.team('Sound', [], [p])
  await a.run(async (tx) => {
    await tx.execute(sql`insert into auth.accounts (id, provider_id, account_id, user_id) values (${`g-${p.id}`}, 'google', ${`sub-${p.id}`}, ${userId})`)
    await tx.insert(calendarConnections).values({ companyId: a.companyId, employeeId: p.id, kind: 'personal', googleSub: `sub-${p.id}`, googleEmail: address, refreshToken: 'secret' })
  })
  return { ...former, address }
}

test('erase: teams and the Google sign-in go too; a calendar is first disconnected by the worker', async () => {
  const { a, p, email, address, leave } = await withGoogle()
  await leave() // ends the calendar, and the worker has not come yet
  const early = command('erase-person', [email, 'ERASE'])
  expect([early.status, early.text]).toEqual([1, expect.stringMatching(/Nothing was erased: .*still being disconnected.*worker/)])
  expect(await a.run((tx) => tx.select({ name: employees.fullName }).from(employees).where(eq(employees.id, p.id)))).toEqual([{ name: 'Gina Google' }])

  await a.run((tx) => tx.delete(calendarConnections).where(eq(calendarConnections.employeeId, p.id))) // what the worker does at the end
  const erased = command('erase-person', [email, 'ERASE'])
  expect([erased.status, erased.text]).toEqual([0, expect.stringMatching(/Erased\.\s*$/)])
  expect(await mentions([email, address, `sub-${p.id}`])).toEqual([])
  expect(await a.run((tx) => tx.$count(teamMembers))).toBe(0)
})

test('erase: a calendar that nobody could disconnect for a day does not stay for good', async () => {
  const { a, p, email, address, leave } = await withGoogle()
  await leave()
  await a.run((tx) => tx.execute(sql`update calendar_connections set ended_at = now() - interval '25 hours' where employee_id = ${p.id}`))
  expect(command('erase-person', [email, 'ERASE']).text).toMatch(/Erased\.[\s\S]*could not be disconnected[\s\S]*myaccount\.google\.com/)
  expect(await mentions([address, `sub-${p.id}`])).toEqual([])
})

test('erase: a calendar that is open against all rules is ended, so that the worker starts', async () => {
  const { a, p, leave } = await withGoogle()
  await leave()
  await a.run((tx) => tx.execute(sql`update calendar_connections set ended_at = null where employee_id = ${p.id}`))
  await expect(erasePerson(db, p.id)).rejects.toThrow('still being disconnected')
  const [left] = await a.run((tx) => tx.select().from(calendarConnections).where(eq(calendarConnections.employeeId, p.id)))
  expect(left!.endedAt).not.toBeNull()
})

test('erase: also the login of an invitation that was never completed, but never the login of someone else', async () => {
  const a = await makeCompany()
  const [halfway, sharing] = [await a.person({ deactivatedAt: new Date() }), await a.person({ email: a.email, deactivatedAt: new Date() })]
  await createLogin({ email: halfway.email!, name: 'x', password })
  await erasePerson(db, halfway.id)
  await erasePerson(db, sharing.id)
  expect(await mentions([halfway.email!])).toEqual([])
  expect(await publicQuery((tx) => rows(tx, sql`select id from auth.users where email = ${a.email}`))).toHaveLength(1)
})

test('change-login-email: signs in with the new address and the same password', async () => {
  const { p, email, userId } = await formerEmployee({ fullName: 'Mira Moved' })
  const next = `moved-${p.id}@example.com`
  expect(command('change-login-email', [email, next, 'no']).text).toContain('Nothing was changed.')
  expect(await signIn(email)).toBe(200)
  // A wrong address is refused at once, and asked for again before the YES.
  const taken = await makeCompany()
  const changed = command('change-login-email', [email, 'nonsense', taken.email.toUpperCase(), next.toUpperCase(), 'YES'])
  expect([changed.status, changed.text]).toEqual([0, expect.stringMatching(/Mira Moved[\s\S]*not an email address[\s\S]*already uses[\s\S]*Type YES[\s\S]*Changed\./)])
  expect([await signIn(email), await signIn(next)]).toEqual([401, 200])
  expect((await db.query('select email from employees where id = $1', [p.id])).rows).toEqual([{ email }])

  await expect(changeLoginEmail(db, userId, taken.email.toUpperCase())).rejects.toThrow('already uses')
  await expect(changeLoginEmail(db, userId, 'nonsense')).rejects.toThrow('not an email')
})

test('a migration that fails names itself and the rule, not the row, and changes nothing', async () => {
  mkdirSync(join(dir, 'migrations/meta'), { recursive: true })
  writeFileSync(join(dir, 'migrations/meta/_journal.json'), JSON.stringify({ entries: [{ idx: 0, when: Date.now(), tag: '0009_one_address', breakpoints: true }] }))
  writeFileSync(join(dir, 'migrations/0009_one_address.sql'), `create table app.half_done (address text constraint one_address unique); insert into app.half_done values ('ana@example.com'), ('ana@example.com');`)
  const { status, stdout, stderr } = spawnSync('npx', ['tsx', 'scripts/migrate.ts'], { encoding: 'utf8', env: { ...process.env, MIGRATIONS_FOLDER: join(dir, 'migrations') } })
  expect([status, stdout, stderr]).toEqual([1, '', 'Nothing was changed. Failed in 0009_one_address: db 23505 one_address\n'])
  expect((await db.query("select to_regclass('app.half_done') as t")).rows).toEqual([{ t: null }])
})

test('create-company: a wrong answer is explained and asked again, and the owner can sign in', async () => {
  const taken = await makeCompany()
  const email = `first-${taken.companyId}@example.com`
  const { status, text } = command('create-company', ['x'.repeat(5000), 'First company', 'Macedonia', 'mk', 'Skopje', 'europe/skopje', '02 1', '02 311 1222', 'x'.repeat(121), 'Olga Owner', 'olga', taken.email.toUpperCase(), email])
  expect(text).toMatch(/Use at most 120 characters[\s\S]*not a country code[\s\S]*time zone is not known[\s\S]*not a phone number in MK[\s\S]*Use at most 120 characters[\s\S]*not an email address[\s\S]*already signs in with this[\s\S]*Created/)
  expect(status).toBe(0)
  const { rows } = await db.query('select c.name, p.full_name, c.country, c.time_zone, c.contact_phone, p.role from companies c join employees p on p.company_id = c.id where p.email = $1', [email])
  expect(rows).toEqual([{ name: 'First company', full_name: 'Olga Owner', country: 'MK', time_zone: 'Europe/Skopje', contact_phone: '+38923111222', role: 'owner' }])
  const first = /password (\S+)/.exec(text)![1]!
  expect(await signIn(email, first)).toBe(200)
})
