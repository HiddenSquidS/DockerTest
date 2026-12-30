import { and, eq, sql } from 'drizzle-orm'
import { beforeAll, describe, expect, test } from 'vitest'
import { POST as authRoute } from '@/app/api/auth/[...all]/route'
import { saveEvent } from '@/db/save-event'
import { employees, equipmentUnits, eventBulkItems, events, eventShifts, eventUnits, notifications, pushSubscriptions, shiftAssignments } from '@/db/schema'
import { publicQuery, rows } from '@/db/with-company'
import { answerSchema, passwordSchema, profileSchema, pushSchema } from '@/features/me/schemas'
import { myEvent, myEvents, myProfile } from '@/features/me/queries'
import { answerShift, changePassword, removePush, savePush, updateProfile } from '@/features/me/service'
import { deactivatePerson } from '@/features/people/service'
import { createLogin } from '@/lib/create-login'
import { toAppError } from '@/lib/errors'
import type { Member } from '@/lib/permissions'
import { memberOf } from '@/lib/session'
import { makeCompany } from './world'

type Company = Awaited<ReturnType<typeof makeCompany>>
type Person = Awaited<ReturnType<Company['person']>>
type Shift = typeof eventShifts.$inferSelect

const HOUR = 3_600_000
const later = (at: Date, hours: number) => new Date(at.getTime() + hours * HOUR)
const setStatus = (c: Company, eventId: string, status: 'tentative' | 'confirmed' | 'cancelled') =>
  c.run((tx) => saveEvent(tx, eventId, () => tx.update(events).set({ status }).where(eq(events.id, eventId))))
const moveShift = (c: Company, shift: Shift, hours: number) =>
  c.run((tx) => saveEvent(tx, shift.eventId, () => tx.update(eventShifts).set({ startsAt: later(shift.startsAt, hours), endsAt: later(shift.endsAt, hours) }).where(eq(eventShifts.id, shift.id))))
const assign = (c: Company, shift: Shift, people: { id: string }[], assignedBy = c.owner.employeeId) =>
  c.run((tx) => saveEvent(tx, shift.eventId, () => tx.insert(shiftAssignments).values(people.map((p) => ({ companyId: c.companyId, eventId: shift.eventId, shiftId: shift.id, employeeId: p.id, assignedBy })))))

/** An event with one shift and this crew */
async function planned(c: Company, crew: { id: string }[], status: 'tentative' | 'confirmed' | 'cancelled' = 'confirmed', over: Parameters<Company['event']>[0] = {}) {
  const event = await c.event(over)
  const shift = await c.shift(event)
  await assign(c, shift, crew)
  if (status !== 'tentative') await setStatus(c, event.id, 'confirmed')
  if (status === 'cancelled') await setStatus(c, event.id, 'cancelled')
  return { event, shift }
}
const say = (member: Member, shift: Shift, answer: 'accepted' | 'declined') =>
  answerShift(member, { shiftId: shift.id, answer, startsAt: shift.startsAt.toISOString(), endsAt: shift.endsAt.toISOString(), place: 'City Park', address: null })
const answerOf = async (c: Company, shift: Shift, person: { id: string }) =>
  (await c.run((tx) => tx.select().from(shiftAssignments).where(and(eq(shiftAssignments.shiftId, shift.id), eq(shiftAssignments.employeeId, person.id)))))[0]!
const told = (c: Company, eventId: string, kind = 'declined') =>
  c.run(async (tx) => (await tx.select().from(notifications).where(eq(notifications.eventId, eventId))).filter((n) => n.kind === kind).map((n) => n.employeeId).sort())
const seen = async (member: Member) => (await myEvents(member)).events.map((e) => e.id)

let c: Company
let ana: Person
let ben: Person
beforeAll(async () => {
  c = await makeCompany('Crew company')
  ana = await c.person({ fullName: 'Ana Crew', phone: '+38970111222', email: 'ana-secret@example.com', notes: 'Paid late, manager note' })
  ben = await c.person({ fullName: 'Ben Crew' })
})

describe('what a crew member sees', () => {
  test('confirmed events they are on; tentative ones and those of others behave like not found', async () => {
    const mine = await planned(c, [ana, ben])
    const plan = await planned(c, [ana], 'tentative')
    const others = await planned(c, [ben])
    const list = await seen(ana.member)
    expect(list).toContain(mine.event.id)
    expect(list).not.toContain(plan.event.id)
    expect(list).not.toContain(others.event.id)
    expect((await myEvent(ana.member, mine.event.id)).event.name).toBe('Summer Stage')
    for (const id of [plan.event.id, others.event.id, '00000000-0000-4000-8000-000000000000', 'no-id'])
      expect(toAppError(await myEvent(ana.member, id).catch((e: unknown) => e)).code).toBe('not_found')
  })

  test('the same rules hold for a manager who works a shift', async () => {
    const boss = await c.person({ role: 'manager', fullName: 'Boss' })
    const plan = await planned(c, [boss], 'tentative')
    const others = await planned(c, [ben])
    const mine = await planned(c, [boss])
    expect(await seen(boss.member)).toEqual([mine.event.id])
    for (const id of [plan.event.id, others.event.id]) await expect(myEvent(boss.member, id)).rejects.toMatchObject({ code: 'not_found' })
  })

  test('nothing of another company, also by its id', async () => {
    const other = await makeCompany('Other company')
    const theirs = await planned(other, [await other.person()])
    await expect(myEvent(ana.member, theirs.event.id)).rejects.toMatchObject({ code: 'not_found' })
    await expect(say(ana.member, theirs.shift, 'accepted')).rejects.toMatchObject({ code: 'not_found' })
  })

  test('cancelled: visible if they had been asked, until it would have closed', async () => {
    const asked = await planned(c, [ana], 'cancelled')
    const never = await planned(c, [ana], 'tentative')
    await setStatus(c, never.event.id, 'cancelled')
    const past = await planned(c, [ana], 'cancelled')
    await c.run((tx) => tx.execute(sql`update events set gear_out_at = now() - interval '9 hours', starts_at = now() - interval '8 hours', ends_at = now() - interval '7 hours', gear_back_at = now() - interval '6 hours' where id = ${past.event.id}`))
    await c.run((tx) => tx.execute(sql`update event_shifts set starts_at = now() - interval '9 hours', ends_at = now() - interval '6 hours' where id = ${past.shift.id}`))

    const events = (await myEvents(ana.member)).events
    expect(events.find((e) => e.id === asked.event.id)).toMatchObject({ cancelled: true, shifts: [{ mine: { answer: 'pending' } }] })
    expect(events.map((e) => e.id)).not.toContain(never.event.id)
    expect(events.map((e) => e.id)).not.toContain(past.event.id)
    for (const id of [never.event.id, past.event.id]) await expect(myEvent(ana.member, id)).rejects.toMatchObject({ code: 'not_found' })
  })

  test('restored: gone again until it is confirmed', async () => {
    const { event, shift } = await planned(c, [ana], 'cancelled')
    await setStatus(c, event.id, 'tentative')
    expect(await seen(ana.member)).not.toContain(event.id)
    await expect(say(ana.member, shift, 'accepted')).rejects.toMatchObject({ code: 'not_found' })
    await setStatus(c, event.id, 'confirmed')
    expect((await myEvent(ana.member, event.id)).event.shifts[0]!.mine).toMatchObject({ answer: 'pending', again: 'asked_again' })
  })

  test('cancelled, restored and cancelled again: still there for those who had been asked, not for those added in between', async () => {
    const { event, shift } = await planned(c, [ana], 'cancelled')
    await setStatus(c, event.id, 'tentative')
    await assign(c, shift, [ben])
    await setStatus(c, event.id, 'cancelled')
    expect((await myEvents(ana.member)).events.find((e) => e.id === event.id)).toMatchObject({ cancelled: true, shifts: [{ mine: { answer: 'pending' } }] })
    expect(await seen(ben.member)).not.toContain(event.id)
  })

  test('a past event is not in the list, but opens', async () => {
    const past = await planned(c, [ana], 'confirmed', { inHours: -10, hours: 4 })
    expect(await seen(ana.member)).not.toContain(past.event.id)
    expect((await myEvent(ana.member, past.event.id)).event.id).toBe(past.event.id)
  })

  test('crew names without contact details; people who declined are left out; gear with labels and own times', async () => {
    const { event, shift } = await planned(c, [ana, ben])
    const item = await c.unitItem('Vox AC30', 3)
    const cables = await c.bulkItem('Cable drum', 20)
    const own = { ownGearOutAt: later(event.startsAt, -5), ownGearBackAt: later(event.startsAt, -1) }
    await c.run((tx) => saveEvent(tx, event.id, async () => {
      await tx.insert(eventUnits).values(item.units.map((u, i) => ({ companyId: c.companyId, eventId: event.id, unitId: u.id, ...(i === 2 ? own : {}) })))
      await tx.insert(eventBulkItems).values({ companyId: c.companyId, eventId: event.id, itemId: cables.id, quantity: 7 })
    }))
    const before = (await myEvent(ana.member, event.id)).event
    expect(before.shifts[0]!.crew).toEqual([{ name: 'Ana Crew', duty: null, me: true }, { name: 'Ben Crew', duty: null, me: false }])
    expect(before.gear.map((g) => [g.item, g.quantity, g.labels.length, g.ownTimes])).toEqual([['Cable drum', 7, 0, false], ['Vox AC30', 1, 1, true], ['Vox AC30', 2, 2, false]])
    expect(before.gear[1]).toMatchObject({ gearOutAt: own.ownGearOutAt.toISOString() })
    await c.run((tx) => tx.delete(eventUnits).where(eq(eventUnits.eventId, event.id)))
    const lamps = await c.unitItem('Lamp', 12)
    await c.run(async (tx) => {
      for (const [i, u] of lamps.units.entries()) await tx.update(equipmentUnits).set({ assetLabel: `L-${i + 1}` }).where(eq(equipmentUnits.id, u.id))
      await tx.insert(eventUnits).values(lamps.units.map((u) => ({ companyId: c.companyId, eventId: event.id, unitId: u.id })))
    })
    expect((await myEvent(ana.member, event.id)).event.gear[1]!.labels).toEqual(Array.from({ length: 12 }, (_, i) => `L-${i + 1}`)) // L-2 before L-10

    await say(ben.member, shift, 'declined')
    expect((await myEvent(ana.member, event.id)).event.shifts[0]!.crew.map((p) => p.name)).toEqual(['Ana Crew'])
    expect((await myEvent(ben.member, event.id)).event.shifts[0]!.mine!.answer).toBe('declined') // stays visible to them

    // The only phone number in the copy is the company's own.
    const copy = JSON.stringify(await myEvents(ben.member))
    expect(copy).not.toMatch(/@example\.com|70111222|70555111|manager note/)
  })
})

describe('answering a shift', () => {
  test('accept, change to declined: saved with who and when', async () => {
    const { shift } = await planned(c, [ana])
    await say(ana.member, shift, 'accepted')
    expect(await answerOf(c, shift, ana)).toMatchObject({ response: 'accepted', respondedBy: ana.id, respondedAt: expect.any(Date) })
    await say(ana.member, shift, 'declined')
    expect((await answerOf(c, shift, ana)).response).toBe('declined')
  })

  test('only their own shift', async () => {
    const { shift } = await planned(c, [ben])
    await expect(say(ana.member, shift, 'accepted')).rejects.toMatchObject({ code: 'not_found' })
    await expect(say(c.owner, shift, 'accepted')).rejects.toMatchObject({ code: 'not_found' })
    expect((await answerOf(c, shift, ben)).response).toBe('pending')
  })

  test('refused: tentative, cancelled, over, and times other than those the page showed', async () => {
    const plan = await planned(c, [ana], 'tentative')
    await expect(say(ana.member, plan.shift, 'declined')).rejects.toMatchObject({ code: 'not_found' })
    const off = await planned(c, [ana], 'cancelled')
    await expect(say(ana.member, off.shift, 'accepted')).rejects.toMatchObject({ code: 'event_cancelled' })
    const over = await planned(c, [ana], 'confirmed', { inHours: -10, hours: 4 })
    await expect(say(ana.member, over.shift, 'accepted')).rejects.toMatchObject({ code: 'shift_over' })

    const { event, shift } = await planned(c, [ana])
    await say(ana.member, shift, 'accepted')
    await moveShift(c, shift, 2)
    await expect(say(ana.member, shift, 'accepted')).rejects.toMatchObject({ code: 'shift_changed' })
    const now = (await myEvent(ana.member, event.id)).event.shifts[0]!
    expect(now).toMatchObject({ startsAt: later(shift.startsAt, 2).toISOString(), mine: { answer: 'pending', again: 'times_changed', oldStartsAt: shift.startsAt.toISOString(), oldEndsAt: shift.endsAt.toISOString() } })
    await answerShift(ana.member, answerSchema.parse({ shiftId: shift.id, answer: 'accepted', startsAt: now.startsAt, endsAt: now.endsAt, place: 'City Park', address: null }))
    expect((await myEvent(ana.member, event.id)).event.shifts[0]!.mine).toMatchObject({ answer: 'accepted', again: null, oldStartsAt: null })
  })

  test('refused: another place than the page showed, because an answer means that they know it', async () => {
    const { event, shift } = await planned(c, [ana])
    const change = (set: { locationName?: string; locationAddress?: string }) => c.run((tx) => saveEvent(tx, event.id, () => tx.update(events).set(set).where(eq(events.id, event.id))))
    await change({ locationName: 'Fort' })
    await expect(say(ana.member, shift, 'accepted')).rejects.toMatchObject({ code: 'place_changed' })
    await change({ locationName: 'City Park', locationAddress: 'Gate 3' })
    await expect(say(ana.member, shift, 'accepted')).rejects.toMatchObject({ code: 'place_changed' })
    const { place, address } = (await myEvent(ana.member, event.id)).event
    await answerShift(ana.member, answerSchema.parse({ shiftId: shift.id, answer: 'accepted', startsAt: shift.startsAt.toISOString(), endsAt: shift.endsAt.toISOString(), place, address }))
    expect((await answerOf(c, shift, ana)).response).toBe('accepted')
  })

  test('after a move to another time zone, the old times come with their old clock', async () => {
    const { event, shift } = await planned(c, [ana])
    const mine = async () => (await myEvent(ana.member, event.id)).event.shifts[0]!.mine
    await moveShift(c, shift, 2)
    expect(await mine()).toMatchObject({ oldStartsAt: shift.startsAt.toISOString(), oldTimeZone: null })
    await c.run((tx) => saveEvent(tx, event.id, async () => {
      await tx.update(events).set({ timeZone: 'Europe/London' }).where(eq(events.id, event.id))
      await tx.update(eventShifts).set({ startsAt: later(shift.startsAt, 3), endsAt: later(shift.endsAt, 3) }).where(eq(eventShifts.id, shift.id))
    }))
    expect(await mine()).toMatchObject({ oldStartsAt: later(shift.startsAt, 2).toISOString(), oldTimeZone: 'Europe/Skopje' })
  })

  test('an answer and a time change at the same moment: a yes never counts for the new times', async () => {
    for (let i = 0; i < 12; i++) {
      const { shift } = await planned(c, [ana])
      const [answer] = await Promise.allSettled([say(ana.member, shift, 'accepted'), moveShift(c, shift, 1)])
      if (answer.status === 'rejected') expect(answer.reason).toMatchObject({ code: 'shift_changed' })
      expect(await answerOf(c, shift, ana)).toMatchObject({ response: 'pending', askedBecause: 'times_changed' })
    }
  })

  test('an answer and a cancellation at the same moment: both end well', async () => {
    for (let i = 0; i < 8; i++) {
      const { event, shift } = await planned(c, [ana])
      const [answer, cancel] = await Promise.allSettled([say(ana.member, shift, 'declined'), setStatus(c, event.id, 'cancelled')])
      expect(cancel.status).toBe('fulfilled')
      if (answer.status === 'rejected') expect(answer.reason).toMatchObject({ code: 'event_cancelled' })
      expect(await told(c, event.id)).toHaveLength(answer.status === 'fulfilled' ? 1 : 0)
    }
  })

  test('a yes that overlaps another shift is saved', async () => {
    const a = await planned(c, [ana])
    const b = await planned(c, [ana])
    await say(ana.member, a.shift, 'accepted')
    await say(ana.member, b.shift, 'accepted')
    expect((await answerOf(c, b.shift, ana)).response).toBe('accepted')
  })

  test('a no tells the manager who assigned them once, also when sent twice at once; a yes tells nobody', async () => {
    const boss = await c.person({ role: 'manager' })
    const event = await c.event()
    const shift = await c.shift(event)
    await setStatus(c, event.id, 'confirmed')
    await assign(c, shift, [ana], boss.id)
    await say(ana.member, shift, 'accepted')
    expect(await told(c, event.id)).toEqual([])
    await Promise.all([1, 2, 3, 4].map(() => say(ana.member, shift, 'declined')))
    expect(await told(c, event.id)).toEqual([boss.id])
  })

  test('a no to a shift someone gave themselves goes to the other owners', async () => {
    const boss = await c.person({ role: 'manager' })
    const [event, own] = [await c.event(), await c.event()]
    const [shift, ownersShift] = [await c.shift(event), await c.shift(own)]
    for (const [e, s, id] of [[event, shift, boss.id], [own, ownersShift, c.owner.employeeId]] as const) {
      await setStatus(c, e.id, 'confirmed')
      await assign(c, s, [{ id }], id)
    }
    await say(boss.member, shift, 'declined')
    expect(await told(c, event.id)).toEqual([c.owner.employeeId])
    await say(c.owner, ownersShift, 'declined')
    expect(await told(c, own.id)).toEqual([]) // nobody else to tell
  })

  test('a no goes to all active owners if whoever assigned them is no longer an active manager', async () => {
    const boss = await c.person({ role: 'manager' })
    const second = await c.person({ role: 'owner' })
    const event = await c.event()
    const shift = await c.shift(event)
    await setStatus(c, event.id, 'confirmed')
    await assign(c, shift, [ana], boss.id)
    await c.run((tx) => tx.update(employees).set({ role: 'employee' }).where(eq(employees.id, boss.id)))
    await say(ana.member, shift, 'declined')
    expect(await told(c, event.id)).toEqual([c.owner.employeeId, second.id].sort())
  })
})

describe('someone who was deactivated while their request was on its way', () => {
  const person = () => c.person({ fullName: 'Gone Soon' })
  const deactivate = (id: string, shift: Shift) => deactivatePerson(c.owner, { id, shiftIds: [shift.id] })

  test('cannot answer or register a device any more', async () => {
    const gone = await person()
    const { shift } = await planned(c, [gone])
    await deactivate(gone.id, shift)
    await expect(say(gone.member, shift, 'accepted')).rejects.toMatchObject({ code: 'not_signed_in' })
    await expect(savePush(gone.member, device('https://fcm.googleapis.com/fcm/send/gone'))).rejects.toMatchObject({ code: 'not_signed_in' })
    expect((await answerOf(c, shift, gone)).response).toBe('declined')
    expect(await devices(gone.id)).toEqual([])
  })

  test('at the same moment: never ends as accepted', async () => {
    for (let i = 0; i < 12; i++) {
      const gone = await person()
      const { shift } = await planned(c, [gone])
      const [, deactivated] = await Promise.allSettled([say(gone.member, shift, 'accepted'), deactivate(gone.id, shift)])
      expect(deactivated.status).toBe('fulfilled')
      expect((await answerOf(c, shift, gone)).response).toBe('declined')
    }
  })
})

describe('own profile', () => {
  test('a name that a manager could not save either is refused', () => {
    const problems = (fullName: string, phone = '') => profileSchema.safeParse({ was: { fullName: 'Dana', phone: null }, fullName, phone }).error?.issues.map((i) => [i.path[0], i.message])
    expect(problems('x'.repeat(121), '0'.repeat(41))).toEqual([['fullName', 'tooLong:120'], ['phone', 'tooLong:40']])
    expect(problems('   ')).toEqual([['fullName', 'name']]) // the field that the form marks
    expect(problems('x'.repeat(120))).toBeUndefined()
  })

  test('name and phone in local form; nobody else changes; an impossible number is refused', async () => {
    const dana = await c.person({ fullName: 'Dana' })
    const was = { fullName: 'Dana', phone: dana.phone }
    const saved = await updateProfile(dana.member, { was, fullName: 'Dana New', phone: '070 987 654' })
    const [row] = await c.run((tx) => tx.select().from(employees).where(eq(employees.id, dana.id)))
    expect(row).toMatchObject({ fullName: 'Dana New', phone: '+38970987654', role: 'employee' })
    // Open on two devices: the older one does not bring the old number back.
    await expect(updateProfile(dana.member, { was, fullName: 'Dana D.', phone: dana.phone! })).rejects.toMatchObject({ code: 'reload' })
    await expect(updateProfile(dana.member, { was: saved, fullName: 'Dana New', phone: '12' })).rejects.toMatchObject({ code: 'phone_invalid' })
    await updateProfile(dana.member, { was: saved, fullName: 'Dana New', phone: ' ' })
    expect((await c.run((tx) => tx.select().from(employees).where(eq(employees.id, dana.id))))[0]!.phone).toBeNull()
    expect((await c.run((tx) => tx.select().from(employees).where(eq(employees.id, ben.id))))[0]!.fullName).toBe('Ben Crew')
  })

  test('a new password is never shortened: too long is refused, and so are spaces only', () => {
    const fits = (next: string) => passwordSchema.safeParse({ current: 'x', next }).success
    expect([fits('x'.repeat(128)), fits('x'.repeat(200)), fits(' '.repeat(12))]).toEqual([true, false, false])
  })

  test('password: the old one is needed, other sessions and push on all devices end, this one stays', async () => {
    const email = `pw-${c.companyId}@example.com`
    const userId = await createLogin({ email, name: 'x', password: 'first password 1' })
    const person = await c.person({ email, userId })
    const member = (await memberOf(userId))!
    expect((await myProfile(member)).signInEmail).toBe(email)
    const signIn = async (password: string) => {
      const r = await authRoute(new Request('http://localhost:3000/api/auth/sign-in/email', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' }, body: JSON.stringify({ email, password }) }))
      return { status: r.status, headers: new Headers({ cookie: r.headers.get('set-cookie')?.split(';')[0] ?? '' }) }
    }
    const [here] = [await signIn('first password 1'), await signIn('first password 1')]
    const sessions = () => publicQuery((tx) => rows(tx, sql`select 1 from auth.sessions where user_id = ${userId}`))
    await savePush(member, device('https://fcm.googleapis.com/fcm/send/pw'))
    await publicQuery((tx) => tx.execute(sql`insert into auth.verifications (id, identifier, value, expires_at) values (${userId}, 'reset-password:open', ${userId}, now() + interval '1 hour')`))
    expect(await sessions()).toHaveLength(2)

    await expect(changePassword(member, { current: 'not this one 1', next: 'second password 2' }, here!.headers)).rejects.toMatchObject({ code: 'wrong_password' })
    await expect(changePassword(member, { current: 'x'.repeat(129), next: 'second password 2' }, here!.headers)).rejects.toMatchObject({ code: 'wrong_password' }) // longer than any can be
    await expect(changePassword(member, { current: 'first password 1', next: 'too short' }, here!.headers)).rejects.toMatchObject({ code: 'password_short' })
    expect(await sessions()).toHaveLength(2)

    await changePassword(member, { current: 'first password 1', next: 'second password 2' }, here!.headers)
    expect(await sessions()).toHaveLength(1)
    expect(await devices(person.id)).toEqual([])
    expect(await publicQuery((tx) => rows(tx, sql`select 1 from auth.verifications where value = ${userId}`))).toEqual([]) // no open reset link
    await changePassword(member, { current: 'second password 2', next: 'third password 3' }, here!.headers) // still signed in here
    expect((await signIn('first password 1')).status).toBe(401)
    expect((await signIn('third password 3')).status).toBe(200)

    for (let i = 0; i < 10; i++) await expect(changePassword(member, { current: `guess number ${i}`, next: 'fourth password 4' }, here!.headers)).rejects.toMatchObject({ code: 'wrong_password' })
    await expect(changePassword(member, { current: 'third password 3', next: 'fourth password 4' }, here!.headers)).rejects.toMatchObject({ code: 'too_many_attempts' })
  })
})

const device = (endpoint: string, auth = 'secret') => ({ endpoint, keys: { p256dh: 'key', auth } })
const devices = (employeeId: string) => c.run((tx) => tx.select({ endpoint: pushSubscriptions.endpoint, auth: pushSubscriptions.auth }).from(pushSubscriptions).where(eq(pushSubscriptions.employeeId, employeeId)))

describe('push on a device', () => {
  test('sending it again updates it; the next person on the device takes it over; only the owner removes it', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/shared-phone'
    await savePush(ana.member, device(endpoint))
    await savePush(ana.member, device(endpoint, 'renewed'))
    expect(await devices(ana.id)).toEqual([{ endpoint, auth: 'renewed' }])
    await savePush(ben.member, device(endpoint))
    expect([await devices(ana.id), (await devices(ben.id)).length]).toEqual([[], 1])
    await removePush(ana.member, endpoint)
    expect(await devices(ben.id)).toHaveLength(1)
    await removePush(ben.member, endpoint)
    expect(await devices(ben.id)).toEqual([])
  })

  test('only addresses of the real push services are accepted', () => {
    expect(pushSchema.safeParse(device('https://db:5432/')).success).toBe(false)
    expect(pushSchema.safeParse(device('https://web.push.apple.com/Q')).success).toBe(true)
  })
})
