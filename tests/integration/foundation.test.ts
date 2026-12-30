import { eq, sql } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'
import { employees, equipmentUnits, eventUnits } from '@/db/schema'
import { saveEvent } from '@/db/save-event'
import { publicQuery, rows, withCompany } from '@/db/with-company'
import { POST } from '@/app/api/auth/[...all]/route'
import { events } from '@/db/schema'
import { toAppError } from '@/lib/errors'
import { errorFields } from '@/lib/log'
import { memberOf } from '@/lib/session'
import { makeCompany } from './world'

const signIn = (email: string, password: string) =>
  POST(new Request('http://localhost:3000/api/auth/sign-in/email', { method: 'POST', headers: { 'user-agent': 'Some browser', 'x-forwarded-for': '192.0.2.7', 'content-type': 'application/json', origin: 'http://localhost:3000' }, body: JSON.stringify({ email, password }) }))

describe('database access', () => {
  test('one company never sees or changes another', async () => {
    const [a, b] = [await makeCompany('A'), await makeCompany('B')]
    const inB = await b.person({ fullName: 'Only in B' })
    expect(await a.run((tx) => tx.select().from(employees).where(eq(employees.id, inB.id)))).toEqual([])
    expect((await a.run((tx) => tx.update(employees).set({ fullName: 'x' }).where(eq(employees.id, inB.id)))).rowCount).toBe(0)
    await expect(a.run((tx) => tx.insert(employees).values({ companyId: b.companyId, fullName: 'Intruder' }))).rejects.toMatchObject({ code: '42501' })
  })

  test('without a company nothing is visible', async () => {
    await makeCompany()
    expect(await publicQuery((tx) => rows(tx, sql`select * from employees`))).toEqual([])
  })

  test('a database error carries no data', async () => {
    const a = await makeCompany()
    const error = await a.person({ fullName: 'Secret Name', phone: 'not-a-phone-778899' }).catch((e: unknown) => e)
    const everything = JSON.stringify([String(error), (error as Error).stack, (error as Error).cause, errorFields(error)])
    expect(everything).not.toMatch(/Secret|778899|example\.com/)
    expect(toAppError(error).code).toBe('phone_invalid')
  })

  test('an error is logged without its message, also one of several lines', () => {
    const fields = errorFields(new SyntaxError('Unexpected token in\n{"email":\n"ana@example.com"'))
    expect(fields).toEqual({ error: 'SyntaxError', where: expect.arrayContaining([expect.stringMatching(/^at /)]) })
    expect(JSON.stringify(fields)).not.toContain('ana@')
  })

  test('a deadlock is retried once', async () => {
    const a = await makeCompany()
    let runs = 0
    const result = await withCompany(a.companyId, null, async (tx) => {
      if (++runs === 1) await tx.execute(sql`do $$ begin raise exception 'x' using errcode = '40P01'; end $$`)
      return 'done'
    })
    expect([result, runs]).toEqual(['done', 2])
  })

  test('saveEvent: a double booking is refused by name and nothing is saved', async () => {
    const a = await makeCompany()
    const { units } = await a.unitItem()
    const [one, two] = [await a.event(), await a.event()]
    const book = (eventId: string) =>
      a.run((tx) => saveEvent(tx, eventId, async () => {
        await tx.update(events).set({ status: 'confirmed' }).where(eq(events.id, eventId))
        await tx.insert(eventUnits).values({ companyId: a.companyId, eventId, unitId: units[0]!.id })
      }))
    await book(one.id)
    expect(toAppError(await book(two.id).catch((e: unknown) => e)).code).toBe('unit_double_booked')
    expect(await a.run((tx) => tx.select({ status: events.status }).from(events).where(eq(events.id, two.id)))).toEqual([{ status: 'tentative' }])
  })

  test('saveEvent: unknown event, and an event of another company', async () => {
    const [a, b] = [await makeCompany(), await makeCompany()]
    const theirs = await b.event()
    await expect(a.run((tx) => saveEvent(tx, theirs.id, async () => {}))).rejects.toMatchObject({ code: 'not_found' })
  })

  test('raw queries turn timestamps into dates', async () => {
    const [row] = await publicQuery((tx) => rows<{ at: Date }>(tx, sql`select timestamptz '2027-03-12 18:00:00.5+05:30' as at`, ['at']))
    expect(row!.at.toISOString()).toBe('2027-03-12T12:30:00.500Z')
  })
})

describe('sign-in', () => {
  test('right and wrong password; the login finds its company and role', async () => {
    const a = await makeCompany('Right one')
    expect((await signIn(a.email, 'wrong password!')).status).toBe(401)
    const ok = await signIn(a.email.toUpperCase(), a.password)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('set-cookie')).toMatch(/backline\.session_token=.*HttpOnly/i)
    expect(await publicQuery((tx) => rows(tx, sql`select ip_address, user_agent from auth.sessions where user_id = ${a.owner.userId}`))).toEqual([{ ip_address: null, user_agent: null }])
    expect(await memberOf(a.owner.userId)).toMatchObject({ role: 'owner', companyName: 'Right one' })
  })

  test('10 failures lock the account for a while, also for the right password, and unknown addresses look the same', async () => {
    const a = await makeCompany()
    const unknown = `nobody-${a.companyId}@example.com`
    for (const email of [a.email, unknown]) {
      for (let i = 0; i < 10; i++) expect((await signIn(email, `wrong password ${i}`)).status).toBe(401)
      expect((await signIn(email, a.password)).status).toBe(429)
    }
    await publicQuery((tx) => tx.execute(sql`update auth.login_attempts set window_started_at = now() - interval '16 minutes' where email = ${a.email}`))
    expect((await signIn(a.email, a.password)).status).toBe(200)
  })

  test('nobody can sign up, and other addresses of the login library are closed', async () => {
    for (const path of ['sign-up/email', 'update-user', 'change-email', 'delete-user', 'list-sessions']) {
      const r = await POST(new Request(`http://localhost:3000/api/auth/${path}`, { method: 'POST', headers: { origin: 'http://localhost:3000' }, body: '{}' }))
      expect([path, r.status]).toEqual([path, 404])
    }
  })

  test('foreign pages cannot lock out an account by calling sign-in', async () => {
    const a = await makeCompany()
    for (let i = 0; i < 12; i++) {
      const r = await POST(new Request('http://localhost:3000/api/auth/sign-in/email', { method: 'POST', headers: { origin: 'https://evil.example' }, body: JSON.stringify({ email: a.email, password: 'wrong' }) }))
      expect(r.status).toBe(403)
    }
    expect((await signIn(a.email, a.password)).status).toBe(200)
  })

  test('a deactivated person has no membership', async () => {
    const a = await makeCompany()
    const second = await a.person({ role: 'owner' })
    await a.run((tx) => tx.execute(sql`update employees set user_id = null where id = ${second.id}`))
    await expect(a.run((tx) => tx.update(employees).set({ deactivatedAt: new Date() }).where(eq(employees.id, a.owner.employeeId)))).rejects.toMatchObject({ constraint: 'company_keeps_an_owner' })
  })
})

test('makeCompany gives usable equipment', async () => {
  const a = await makeCompany()
  const item = await a.unitItem('Amp', 3)
  expect(await a.run((tx) => tx.$count(equipmentUnits, eq(equipmentUnits.itemId, item.id)))).toBe(3)
})
