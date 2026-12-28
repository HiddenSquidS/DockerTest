import { randomUUID } from 'node:crypto'
import { and, eq, sql } from 'drizzle-orm'
import { beforeEach, expect, test, vi } from 'vitest'
import { z } from 'zod'
import { POST } from '@/app/api/actions/[area]/[name]/route'
import { equipmentCategories, eventBulkItems, events, savedRequests } from '@/db/schema'
import { press, withCompany } from '@/db/with-company'
import { addGear, loadStock } from '@/features/event-gear/handlers'
import { createEventAction } from '@/features/events/handlers'
import { createCategory } from '@/features/inventory/handlers'
import { invitePerson } from '@/features/people/handlers'
import { action } from '@/lib/action'
import { AppError, toAppError } from '@/lib/errors'
import { fromJson, toJson } from '@/lib/json'
import type { Member } from '@/lib/permissions'
import { hoursFromNow, makeCompany } from './world'

// The same press of a button can reach the app more than once. It must change things once.
const signedIn = vi.hoisted(() => ({ member: null as Member | null }))
vi.mock('@/lib/session', async (original) => ({
  ...(await original<typeof import('@/lib/session')>()),
  memberAction: async () => {
    if (!signedIn.member) throw new AppError('not_signed_in')
    return signedIn.member
  },
}))

let company: Awaited<ReturnType<typeof makeCompany>>
beforeEach(async () => {
  company = await makeCompany()
  signedIn.member = company.owner
})
const concert = { name: 'Concert', place: 'Hall', address: '', notes: '', timeZone: 'Europe/Skopje', start: { local: '2031-05-01T20:00' }, end: { local: '2031-05-01T23:00' }, gearOut: null, gearBack: null }
const count = (table: typeof events | typeof eventBulkItems | typeof equipmentCategories | typeof savedRequests) => company.run((tx) => tx.$count(table))
/** Runs `fn` in a transaction for this press, like an action after a restart of the app: the answers in memory are gone. */
const afterRestart = <T>(key: string, fn: Parameters<typeof withCompany<T>>[2], userId = company.owner.userId) =>
  press.run({ key, saved: false }, () => withCompany(company.companyId, userId, fn)).catch((e: unknown) => toAppError(e).code)
const addCategory = (name: string) => (tx: Parameters<Parameters<typeof withCompany>[2]>[0]) => tx.insert(equipmentCategories).values({ companyId: company.companyId, name }).then(() => 'done')

test('the same press at the same moment and later makes one event, and every answer leads to it', async () => {
  const key = randomUUID()
  const [first, ...others] = await Promise.all([1, 2, 3].map(() => createEventAction(concert, key)))
  const later = await createEventAction(concert, key)
  expect(first).toMatchObject({ ok: true, data: { id: expect.any(String) } })
  expect(first).not.toHaveProperty('repeated')
  for (const again of [...others, later]) expect(again).toEqual({ ...first, repeated: true })
  expect(await count(events)).toBe(1)

  expect(await createEventAction(concert, randomUUID())).not.toHaveProperty('repeated')
  expect(await count(events)).toBe(2)
})

test('gear is added once per press', async () => {
  const [event, item, key] = [await company.event(), await company.bulkItem('XLR', 60), randomUUID()]
  const input = { eventId: event.id, itemId: item.id, quantity: 5, times: null }
  await Promise.all([addGear(input, key), addGear(input, key)])
  expect(await company.run((tx) => tx.select({ quantity: eventBulkItems.quantity }).from(eventBulkItems))).toEqual([{ quantity: 5 }])
})

test('what is only looked up is looked up again', async () => {
  const [event, key] = [await company.event(), randomUUID()]
  const items = async () => {
    const result = await loadStock({ eventId: event.id, times: null }, key)
    return result.ok && [result.data.items.length, result.repeated]
  }
  expect(await items()).toEqual([0, undefined])
  await company.bulkItem()
  expect(await items()).toEqual([1, undefined])
})

test('an invitation that is asked for twice gives the same working link', async () => {
  const [person, key] = [await company.person(), randomUUID()]
  const first = await invitePerson({ id: person.id, by: 'link' }, key)
  expect(await invitePerson({ id: person.id, by: 'link' }, key)).toEqual({ ...first, repeated: true })
})

test('a refusal does not use up the press', async () => {
  const key = randomUUID()
  await createCategory({ name: 'Cables' }, randomUUID())
  expect(await createCategory({ name: 'Cables' }, key)).toMatchObject({ ok: false, error: 'category_taken' })
  await company.run((tx) => tx.delete(equipmentCategories))
  expect(await createCategory({ name: 'Cables' }, key)).toMatchObject({ ok: true })
  expect(await count(equipmentCategories)).toBe(1)
})

test('a refusal with a time in it reaches every one of the same press, and the next one saves', async () => {
  const [event, item, key] = [await company.event({ inHours: -1, gearOutAt: hoursFromNow(-2) }), await company.bulkItem(), randomUUID()]
  await addGear({ eventId: event.id, itemId: item.id, quantity: 5, times: null }, randomUUID())
  await company.run((tx) => tx.update(events).set({ status: 'confirmed' }))
  const [line] = await company.run((tx) => tx.select({ id: eventBulkItems.id }).from(eventBulkItems))
  const remove = async (asOf: Date) => {
    const request = new Request('http://localhost/api/actions/event-gear/removeGear', { method: 'POST', headers: { origin: process.env.APP_URL!, 'idempotency-key': key }, body: toJson({ eventId: event.id, lineIds: [line!.id], asOf }) })
    return fromJson(await (await POST(request, { params: Promise.resolve({ area: 'event-gear', name: 'removeGear' }) })).text())
  }
  const refused = await Promise.all([1, 2].map(() => remove(hoursFromNow(-3))))
  for (const answer of refused) expect(answer).toMatchObject({ ok: false, error: 'gear_just_left', details: { now: expect.any(Date), lineId: line!.id } })
  const { now } = (refused[0] as { details: { now: Date } }).details
  expect(await remove(now)).toEqual({ ok: true })
  expect(await count(eventBulkItems)).toBe(0)
})

test('another person with the same key is another press', async () => {
  const key = randomUUID()
  await createEventAction(concert, key)
  const manager = await company.run((tx) => tx.execute(sql`insert into auth.users (id, name, email, email_verified) values (${randomUUID()}, 'M', ${`${randomUUID()}@example.com`}, true) returning id`))
  signedIn.member = { ...company.owner, userId: String(manager.rows[0]!.id) }
  expect(await createEventAction(concert, key)).not.toHaveProperty('repeated')
  expect(await count(events)).toBe(2)
})

test('after a restart of the app, the database refuses the same press and says why, whatever else would stop it', async () => {
  const key = randomUUID()
  await createCategory({ name: 'Cables' }, key)
  expect(await afterRestart(key, addCategory('Cables'))).toBe('already_saved')
  expect(await afterRestart(key, addCategory('Stands'))).toBe('already_saved')
  expect(await count(equipmentCategories)).toBe(1)
})

test('two of the same press in two processes: the second waits, then is undone as a whole', async () => {
  const key = randomUUID()
  let release = () => {}
  const held = new Promise<void>((resolve) => { release = resolve })
  const slow = (name: string) => afterRestart(key, async (tx) => {
    await addCategory(name)(tx)
    await held
    return 'done'
  })
  const both = Promise.all([slow('One'), slow('Two')])
  setTimeout(release, 100)
  expect((await both).sort()).toEqual(['already_saved', 'done'])
  expect(await count(equipmentCategories)).toBe(1)
})

test('reading and trying out leave no key; a deadlock and a second transaction of the same press do no harm', async () => {
  const key = randomUUID()
  let runs = 0
  await press.run({ key, saved: false }, async () => {
    await withCompany(company.companyId, company.owner.userId, (tx) => tx.select().from(events))
    expect(await count(savedRequests)).toBe(0)
    await withCompany(company.companyId, company.owner.userId, async (tx) => {
      await addCategory('Cables')(tx)
      if (++runs === 1) await tx.execute(sql`do $$ begin raise exception 'x' using errcode = '40P01'; end $$`)
    })
    await withCompany(company.companyId, company.owner.userId, addCategory('Stands'))
  })
  expect([runs, await count(equipmentCategories)]).toEqual([2, 2])
  expect(await company.run((tx) => tx.$count(savedRequests, and(eq(savedRequests.key, key), eq(savedRequests.userId, company.owner.userId))))).toBe(1)
})

test('something that goes wrong after saving is not saved again', async () => {
  const breaks = action(z.object({}), async (member) => {
    await withCompany(member.companyId, member.userId, addCategory('Cables'))
    throw new Error('mail server')
  })
  const key = randomUUID()
  expect(await breaks({}, key)).toMatchObject({ ok: false, error: 'unexpected' })
  expect(await breaks({}, key)).toMatchObject({ ok: false, error: 'already_saved' })
  expect(await count(equipmentCategories)).toBe(1)
})

test('signed out: nothing is done, and the press works after signing in', async () => {
  const key = randomUUID()
  signedIn.member = null
  expect(await createEventAction(concert, key)).toMatchObject({ ok: false, error: 'not_signed_in' })
  signedIn.member = company.owner
  expect(await createEventAction(concert, key)).toEqual({ ok: true, data: { id: expect.any(String) } })
})

test('the address of the actions: unknown ones, other sites, and pages of an older version', async () => {
  const ask = (path: string, headers: Record<string, string>, body = '{}') => {
    const [area, name] = path.split('/') as [string, string]
    return POST(new Request(`http://localhost/api/actions/${path}`, { method: 'POST', headers: { origin: process.env.APP_URL!, ...headers }, body }), { params: Promise.resolve({ area, name }) })
  }
  const key = { 'idempotency-key': randomUUID() }
  expect((await ask('events/createEventAction', {})).status).toBe(400)
  expect((await ask('events/createEventAction', { ...key, origin: 'https://www.firm.example' })).status).toBe(403)
  for (const path of ['events/gone', 'gone/gone', 'constructor/assign', 'events/toString'])
    expect(await (await ask(path, key)).json()).toEqual({ ok: false, error: 'app_updated' })
  vi.stubEnv('BUILD', 'this')
  for (const body of ['{}', 'not json']) {
    expect(await (await ask('events/createEventAction', { ...key, 'x-build': 'this' }, body)).json()).toMatchObject({ error: 'invalid' })
    expect(await (await ask('events/createEventAction', { ...key, 'x-build': 'older' }, body)).json()).toMatchObject({ error: 'app_updated' })
  }
})
