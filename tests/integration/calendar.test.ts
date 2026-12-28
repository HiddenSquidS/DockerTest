import { randomUUID } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { db } from '@/db/client'
import { saveEvent } from '@/db/save-event'
import { calendarConnections, calendarEntries, employees, events, eventShifts, shiftAssignments } from '@/db/schema'
import { rows } from '@/db/with-company'
import { calendarState } from '@/features/calendar/queries'
import { busyTimes } from '@/features/calendar/busy'
import { connectCalendar, disconnectCalendar, stopSharingBusy, type CalendarGrant } from '@/features/calendar/service'
import * as crew from '@/features/event-crew/service'
import { getCrew } from '@/features/event-crew/queries'
import { cancelEvent, restoreEvent } from '@/features/events/service'
import { deactivatePerson } from '@/features/people/service'
import { BUSY_SCOPE, CALENDAR_SCOPE } from '@/google/client'
import { toAppError } from '@/lib/errors'
import { log } from '@/lib/log'
import type { Member } from '@/lib/permissions'
import { open } from '@/lib/secret-box'
import { saveSettings } from '@/features/settings/service'
import { runCalendars, visitCalendars } from '@/worker/calendars'
import { installFakeGoogle, refusal, type FakePerson } from '../fake-google'
import { crewSteps, plus } from './crew-steps'
import { hoursFromNow, makeCompany } from './world'

vi.mock('@/lib/mail', async (original) => ({ ...(await original<typeof import('@/lib/mail')>()), sendMail: vi.fn(async () => ({})) })) // connecting sends one: see google.test.ts

const google = installFakeGoogle()
afterAll(google.restore)
beforeEach(() => {
  vi.stubEnv('GOOGLE_CLIENT_ID', 'fake-client.apps.googleusercontent.com')
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'fake-client-secret')
  google.requests.length = 0
})
const undo: (() => void)[] = []
afterEach(() => {
  while (undo.length) undo.pop()!()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

const API = 'https://www.googleapis.com/calendar/v3/'
const TOKEN = 'https://oauth2.googleapis.com/token'
/** Until the end of the test, or until the answer is called */
const instead = (address: string, handler: Parameters<typeof google.handle>[1]) => {
  const back = google.handle(address, handler)
  undo.push(back)
  return back
}

type Company = Awaited<ReturnType<typeof makeCompany>>
const never = new AbortController().signal
/** One round of the worker, only over the companies of this test: other files use the same database. */
const round = (...list: Company[]) => visitCalendars(never, async () => list.map((a) => a.companyId))
const account = (name = 'cal'): FakePerson => ({ sub: randomUUID(), email: `${name}-${randomUUID()}@gmail.com` })

const permit = (who: FakePerson, purpose: CalendarGrant['for'], scopes = purpose === 'busy' ? [CALENDAR_SCOPE, BUSY_SCOPE] : [CALENDAR_SCOPE]): CalendarGrant =>
  ({ for: purpose, sub: who.sub, email: who.email, scopes, refreshToken: google.permit(who, scopes) })
async function connect(member: Member, who = account(), purpose: CalendarGrant['for'] = 'calendar') {
  const grant = permit(who, purpose)
  await connectCalendar(member, grant)
  return { ...who, refreshToken: grant.refreshToken }
}

const connectionsOf = (a: Company) => a.run((tx) => tx.select().from(calendarConnections).orderBy(calendarConnections.createdAt))
const entriesOf = (a: Company) => a.run((tx) => tx.select().from(calendarEntries))
/** What someone sees who opens this Google account: titles, in the order of time */
const seen = (sub: string) => google.calendarsOf(sub).flatMap((c) => [...c.entries.values()]).filter((e) => e.status !== 'cancelled').sort((x, y) => x.start.dateTime.localeCompare(y.start.dateTime)).map((e) => e.summary)
const asked = (method: string) => google.requests.filter((r) => r.startsWith(`${method} `)).length
/** The time for the next try has come. */
const wait = (a: Company) => a.run((tx) => tx.execute(sql`update calendar_connections set next_attempt_at = now()`))
const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => toAppError(e).code)

/** A confirmed event tomorrow with one shift and one person on it, who has connected their calendar */
async function world(name = 'Company') {
  const a = await makeCompany(name)
  const p = await a.person({ fullName: 'Petra Personal' })
  const event = await a.event({ name: 'Harbour Night', locationName: 'Old Harbour', locationAddress: 'Quay 1, Ohrid', inHours: 24 })
  const shift = await a.shift(event, { name: 'Set-up' })
  const steps = crewSteps(a)
  await steps.assign(shift, [p])
  await steps.confirm(event.id)
  const change = (values: Partial<typeof events.$inferInsert>) => a.run((tx) => saveEvent(tx, event.id, () => tx.update(events).set(values).where(eq(events.id, event.id))))
  const version = async () => ({ eventId: event.id, version: (await a.run((tx) => tx.select().from(events).where(eq(events.id, event.id))))[0]!.version })
  return { a, p, event, shift, steps, change, version }
}

describe('own shifts', () => {
  test('the first time: a calendar of its own, and the shift as FR-CAL-1 says', async () => {
    const { a, p, event, shift, steps } = await world('Sound & Light')
    await crew.changeDuty(a.owner, { eventId: event.id, shiftId: shift.id, employeeId: p.id, duty: 'Mics <b>& stands' })
    const g = await connect(p.member)
    expect(await calendarState(p.member, 'personal')).toMatchObject({ email: g.email, sentAt: null, trouble: null, sharesBusy: false })
    expect(await round(a)).toBe(true)

    const [calendar, second] = google.calendarsOf(g.sub)
    expect(second).toBeUndefined()
    expect(calendar).toMatchObject({ summary: 'Shifts, Sound & Light', timeZone: 'Europe/Skopje' })
    const link = `http://localhost:3000/me/events/${event.id}`
    expect([...calendar!.entries.values()]).toEqual([{
      id: shift.id.replaceAll('-', ''), summary: 'Not answered yet. Shift: Harbour Night, Set-up', location: 'Old Harbour, Quay 1, Ohrid',
      description: `Your job: Mics &lt;b>& stands\nPlease answer in the app.\nOpen in Backline: ${link}`,
      start: { dateTime: event.startsAt.toISOString(), timeZone: 'Europe/Skopje' }, end: { dateTime: event.endsAt.toISOString(), timeZone: 'Europe/Skopje' },
      status: 'tentative', transparency: 'transparent',
    }])
    const [c] = await connectionsOf(a)
    expect(c).toMatchObject({ calendarId: calendar!.id, attempts: 0, lastError: null, syncedAt: expect.any(Date) })
    expect(c!.refreshToken).not.toContain(g.refreshToken)
    expect(open('calendar-permission', c!.refreshToken)).toBe(g.refreshToken)

    google.requests.length = 0
    expect(await round(a)).toBe(false) // in place: Google is left alone
    expect(google.requests).toEqual([])

    await steps.answer(shift.id, p.id, 'accepted')
    await round(a)
    expect([...calendar!.entries.values()]).toMatchObject([{ summary: 'Shift: Harbour Night, Set-up', status: 'confirmed', transparency: 'opaque', description: `Your job: Mics &lt;b>& stands\nOpen in Backline: ${link}` }])
    expect([asked('PUT'), asked('POST')]).toEqual([1, 1]) // one entry, and one key
  })

  test('someone without shifts gets their calendar too', async () => {
    const a = await makeCompany()
    const g = await connect((await a.person()).member)
    await round(a)
    expect(google.calendarsOf(g.sub)).toHaveLength(1)
    expect(await round(a)).toBe(false)
  })

  test('follows every change: time, name, place, duty, a second shift, taken off', async () => {
    const { a, p, event, shift, change } = await world()
    const g = await connect(p.member)
    await round(a)
    const entry = () => google.calendarsOf(g.sub)[0]!.entries.get(shift.id.replaceAll('-', ''))!
    const startsAt = plus(shift.startsAt, 2)
    await a.run((tx) => saveEvent(tx, event.id, () => tx.update(eventShifts).set({ startsAt, name: 'Load-in' }).where(eq(eventShifts.id, shift.id))))
    await round(a)
    expect(entry()).toMatchObject({ summary: 'Not answered yet. Shift: Harbour Night, Load-in', start: { dateTime: startsAt.toISOString() } })
    await change({ name: 'Harbour Day', locationName: 'New Harbour', locationAddress: null })
    await round(a)
    expect(entry()).toMatchObject({ summary: 'Not answered yet. Shift: Harbour Day, Load-in', location: 'New Harbour' })
    await crew.changeDuty(a.owner, { eventId: event.id, shiftId: shift.id, employeeId: p.id, duty: 'Driver' })
    const late = await a.shift(event, { name: 'Load-out', startsAt: plus(event.endsAt, 1), endsAt: plus(event.endsAt, 3) })
    await crewSteps(a).assign(late, [p])
    await round(a)
    expect(entry().description).toContain('Your job: Driver')
    expect(seen(g.sub)).toEqual(['Not answered yet. Shift: Harbour Day, Load-in', 'Not answered yet. Shift: Harbour Day, Load-out'])
    await crew.takeOff(a.owner, { eventId: event.id, shiftId: shift.id, employeeId: p.id })
    await round(a)
    expect(seen(g.sub)).toEqual(['Not answered yet. Shift: Harbour Day, Load-out'])
  })

  test('declined, asked again, tentative, cancelled and restored: gone, and back as the same entry', async () => {
    const { a, p, event, shift, steps, version } = await world()
    const g = await connect(p.member)
    const now = async () => (await round(a), seen(g.sub))
    const there = ['Not answered yet. Shift: Harbour Night, Set-up']
    expect(await now()).toEqual(there)
    await steps.answer(shift.id, p.id, 'declined')
    expect(await now()).toEqual([])
    await crew.askAgain(a.owner, { eventId: event.id, shiftId: shift.id, employeeId: p.id, allowed: [] })
    expect(await now()).toEqual(there) // Google still knows it as deleted: 409, then changed
    await cancelEvent(a.owner, { ...(await version()), gearIsHere: false })
    expect(await now()).toEqual([])
    await restoreEvent(a.owner, await version())
    expect(await now()).toEqual([]) // tentative: in no calendar
    await steps.confirm(event.id)
    expect(await now()).toEqual(there)
    expect(google.calendarsOf(g.sub)[0]!.entries.size).toBe(1)
  })

  test('what is over stays as it is, whatever happens later', async () => {
    const { a, p, event, shift } = await world()
    const g = await connect(p.member)
    await round(a)
    await a.run((tx) => tx.execute(sql`update calendar_entries set ends_at = now() - interval '1 hour'`))
    await a.run((tx) => saveEvent(tx, event.id, async () => {
      await tx.execute(sql`set constraints all deferred`)
      await tx.update(events).set({ startsAt: hoursFromNow(-9), endsAt: hoursFromNow(-5), gearOutAt: hoursFromNow(-9), gearBackAt: hoursFromNow(-5), name: 'Other name' }).where(eq(events.id, event.id))
      await tx.update(eventShifts).set({ startsAt: hoursFromNow(-9), endsAt: hoursFromNow(-5) }).where(eq(eventShifts.id, shift.id))
    }))
    expect(await round(a)).toBe(false)
    expect(seen(g.sub)).toEqual(['Not answered yet. Shift: Harbour Night, Set-up'])
    await disconnectCalendar(p.member, { kind: 'personal' })
    await round(a)
    expect(seen(g.sub)).toHaveLength(1)
  })

  test('the person deletes an entry, or the whole calendar: the next change brings back what is ahead', async () => {
    const { a, p, shift, change } = await world()
    const g = await connect(p.member)
    await round(a)
    const [first] = google.calendarsOf(g.sub)
    const id = shift.id.replaceAll('-', '')
    first!.entries.get(id)!.status = 'cancelled'
    await change({ name: 'Second name' })
    await round(a)
    first!.entries.delete(id) // Google has forgotten it for good
    await change({ name: 'Third name' })
    await round(a)
    expect(seen(g.sub)).toEqual(['Not answered yet. Shift: Third name, Set-up'])

    google.deleteCalendar(first!.id)
    await change({ name: 'Fourth name' })
    await round(a)
    expect(google.calendarsOf(g.sub)).toHaveLength(1)
    expect(google.calendarsOf(g.sub)[0]!.id).not.toBe(first!.id)
    expect(seen(g.sub)).toEqual(['Not answered yet. Shift: Fourth name, Set-up'])
    expect((await connectionsOf(a))[0]).toMatchObject({ calendarId: google.calendarsOf(g.sub)[0]!.id, attempts: 0 })
  })

  test('a deleted calendar and only something to take out: nothing to do', async () => {
    const { a, p, steps, shift } = await world()
    const g = await connect(p.member)
    await round(a)
    google.deleteCalendar(google.calendarsOf(g.sub)[0]!.id)
    await steps.answer(shift.id, p.id, 'declined')
    await round(a)
    expect([await entriesOf(a), await round(a), google.calendarsOf(g.sub)]).toEqual([[], false, []])
  })
})

describe('Google does it, and the app does not hear of it', () => {
  /** Google carries out the next request for an entry. Then its answer is lost, or the database fails at that moment. */
  const loseNext = (how: 'answer' | 'database') => {
    const back = instead(API, async (request) => {
      const answer = await google.calendarApi(request)
      if (!request.url.includes('/events')) return answer
      back()
      if (how === 'answer') throw new TypeError('fetch failed')
      vi.spyOn(db, 'transaction').mockRejectedValueOnce(Object.assign(new Error('gone'), { code: 'ECONNRESET' }))
      return answer
    })
  }
  const next = async (a: Company) => (await wait(a), await round(a))

  test.each(['answer', 'database'] as const)('a new entry, and then the person is taken off or disconnects (%s lost)', async (how) => {
    for (const disconnects of [false, true]) {
      const { a, p, event, shift } = await world()
      const g = await connect(p.member)
      loseNext(how)
      await round(a)
      expect([seen(g.sub).length, (await connectionsOf(a))[0]!.attempts]).toEqual([1, 1])
      if (disconnects) await disconnectCalendar(p.member, { kind: 'personal' })
      else await crew.takeOff(a.owner, { eventId: event.id, shiftId: shift.id, employeeId: p.id })
      await next(a)
      expect([seen(g.sub), await entriesOf(a), google.isRevoked(g.refreshToken)]).toEqual([[], [], disconnects])
    }
  })

  test('an entry taken out, and then wanted again just as it was', async () => {
    const { a, p, event, shift, steps } = await world()
    const g = await connect(p.member)
    await round(a)
    await steps.answer(shift.id, p.id, 'declined')
    loseNext('answer')
    await round(a)
    expect(seen(g.sub)).toEqual([])
    await crew.askAgain(a.owner, { eventId: event.id, shiftId: shift.id, employeeId: p.id, allowed: [] })
    await next(a)
    expect(seen(g.sub)).toEqual(['Not answered yet. Shift: Harbour Night, Set-up'])
  })

  test('a shift that is moved, and then moved back', async () => {
    const { a, p, event, shift } = await world()
    const g = await connect(p.member)
    await round(a)
    const move = (startsAt: Date) => a.run((tx) => saveEvent(tx, event.id, () => tx.update(eventShifts).set({ startsAt }).where(eq(eventShifts.id, shift.id))))
    const startsAt = () => google.calendarsOf(g.sub)[0]!.entries.get(shift.id.replaceAll('-', ''))!.start.dateTime
    await move(plus(shift.startsAt, 2))
    loseNext('answer')
    await round(a)
    expect(startsAt()).toBe(plus(shift.startsAt, 2).toISOString())
    await move(shift.startsAt)
    await next(a)
    expect(startsAt()).toBe(shift.startsAt.toISOString())
    expect(await round(a)).toBe(false)
  })

  test('an entry that was over and is moved ahead, and then the person is taken off', async () => {
    const { a, p, event, shift } = await world()
    const g = await connect(p.member)
    await round(a)
    await a.run((tx) => tx.execute(sql`update calendar_entries set ends_at = now() - interval '1 hour', content_hash = 'as it was then'`))
    loseNext('answer')
    await round(a)
    await crew.takeOff(a.owner, { eventId: event.id, shiftId: shift.id, employeeId: p.id })
    await next(a)
    expect(seen(g.sub)).toEqual([])
  })
})

describe('the company calendar', () => {
  test('all confirmed events without the crew, for an owner only; called off and cancelled ones go', async () => {
    const { a, event, change, steps } = await world('Backbeat')
    const manager = await a.person({ role: 'manager' })
    expect(await codeOf(connect(manager.member, account(), 'company'))).toBe('forbidden')
    expect(await codeOf(connect({ ...manager.member, role: 'owner' }, account(), 'company'))).toBe('forbidden') // demoted meanwhile
    const plan = await a.event({ name: 'Only a plan', inHours: 48 })
    const g = await connect(a.owner, account(), 'company')
    await round(a)
    const [calendar] = google.calendarsOf(g.sub)
    expect(calendar!.summary).toBe('Events, Backbeat')
    expect([...calendar!.entries.values()]).toEqual([{
      id: event.id.replaceAll('-', ''), summary: 'Harbour Night', location: 'Old Harbour, Quay 1, Ohrid', description: `Open in Backline: http://localhost:3000/events/${event.id}`,
      start: { dateTime: event.startsAt.toISOString(), timeZone: 'Europe/Skopje' }, end: { dateTime: event.endsAt.toISOString(), timeZone: 'Europe/Skopje' }, status: 'confirmed', transparency: 'opaque',
    }])
    await steps.confirm(plan.id)
    await round(a)
    expect(seen(g.sub)).toEqual(['Harbour Night', 'Only a plan'])
    await change({ calledOffAt: new Date() })
    await round(a)
    expect(seen(g.sub)).toEqual(['Only a plan'])
    await steps.setStatus(plan.id, 'cancelled')
    await round(a)
    expect(seen(g.sub)).toEqual([])
    for (const call of [() => calendarState(manager.member, 'company'), () => disconnectCalendar(manager.member, { kind: 'company' })]) expect(await codeOf((async () => call())())).toBe('forbidden')
  })

  test('the company gets another name and time zone: so do both kinds of calendar, also if an answer is lost', async () => {
    const { a, p } = await world('Old name')
    const [own, shared] = [await connect(p.member), await connect(a.owner, account(), 'company')]
    await round(a)
    const names = () => [own, shared].flatMap((g) => google.calendarsOf(g.sub).map((c) => [c.summary, c.timeZone, c.entries.size]))
    const save = (name: string, timeZone: string) => saveSettings(a.owner, { name, timeZone, prepMinutes: 0, returnMinutes: 0, urgentHours: 48, country: 'MK', contactPhone: '070 123 456', contactEmail: '' })
    expect(await round(a)).toBe(false)
    await save('New name', 'Europe/Berlin')
    expect(await round(a)).toBe(true)
    expect(names()).toEqual([['Shifts, New name', 'Europe/Berlin', 1], ['Events, New name', 'Europe/Berlin', 1]])
    expect([asked('PATCH'), await round(a)]).toEqual([2, false])

    const back = instead(API, async (request) => {
      await google.calendarApi(request)
      throw new TypeError('fetch failed')
    })
    await save('Third name', 'Europe/Berlin')
    await round(a)
    back()
    expect(names().map(([name]) => name)).toEqual(['Shifts, Third name', 'Events, Third name'])
    await save('New name', 'Europe/Berlin') // what the database still knew
    await wait(a)
    await round(a)
    expect(names().map(([name]) => name)).toEqual(['Shifts, New name', 'Events, New name'])
  })

  test('a name that Google does not take holds up no entry; a deleted calendar is made again', async () => {
    const { a, p, change } = await world()
    const g = await connect(p.member)
    await round(a)
    await a.run((tx) => tx.execute(sql`update companies set name = 'Other'`))
    await change({ name: 'Changed' })
    const back = instead(API, (request) => (request.method === 'PATCH' ? refusal(400, 'invalid') : google.calendarApi(request)))
    await round(a)
    back()
    expect(seen(g.sub)).toEqual(['Not answered yet. Shift: Changed, Set-up'])
    expect(await connectionsOf(a)).toMatchObject([{ attempts: 1, lastError: 'google_invalid' }])
    google.deleteCalendar(google.calendarsOf(g.sub)[0]!.id)
    await wait(a)
    await round(a)
    expect(google.calendarsOf(g.sub).map((c) => [c.summary, c.entries.size])).toEqual([['Shifts, Other', 1]])
  })

  test('ends when its owner is one no more; another owner can go on, also in the same account', async () => {
    const { a } = await world()
    const second = await a.person({ role: 'owner' })
    const g = await connect(second.member, account(), 'company')
    await round(a)
    await a.run((tx) => tx.update(employees).set({ role: 'manager' }).where(eq(employees.id, second.id)))
    expect(await calendarState(a.owner, 'company')).toBeNull()
    await connect(a.owner, g, 'company')
    await round(a)
    expect(google.calendarsOf(g.sub)).toHaveLength(1)
    expect(await connectionsOf(a)).toMatchObject([{ employeeId: a.owner.employeeId, endedAt: null }])

    await a.run((tx) => tx.update(employees).set({ role: 'owner' }).where(eq(employees.id, second.id)))
    await disconnectCalendar(second.member, { kind: 'company' }) // any owner
    await round(a)
    expect([seen(g.sub), await connectionsOf(a)]).toEqual([[], []])
  })
})

describe('connecting', () => {
  test('again in the same account: the same calendar goes on, with the new permission', async () => {
    const { a, p } = await world()
    const g = await connect(p.member)
    await round(a)
    await a.run((tx) => tx.update(calendarConnections).set({ refusedAt: new Date(), attempts: 4, lastError: 'google_invalid_grant' }))
    const again = await connect(p.member, g)
    const [c, more] = await connectionsOf(a)
    expect(more).toBeUndefined()
    expect(c).toMatchObject({ refusedAt: null, attempts: 0, lastError: null, calendarId: google.calendarsOf(g.sub)[0]!.id })
    expect(open('calendar-permission', c!.refreshToken)).toBe(again.refreshToken)
    await round(a)
    expect([google.calendarsOf(g.sub).length, seen(g.sub).length]).toEqual([1, 1])
  })

  test('with another account: the calendar moves there', async () => {
    const { a, p } = await world()
    const old = await connect(p.member, account(), 'busy')
    await round(a)
    const g = await connect(p.member)
    expect((await connectionsOf(a)).map((c) => [c.googleSub, c.endedAt !== null, c.sharesBusy])).toEqual([[old.sub, true, false], [g.sub, false, false]])
    await round(a)
    expect([seen(old.sub).length, seen(g.sub).length, (await connectionsOf(a)).length]).toEqual([0, 1, 1])
    expect([google.isRevoked(old.refreshToken), google.isRevoked(g.refreshToken)]).toEqual([true, false])
  })

  test('disconnected and connected again before the worker came: nothing is lost, no second calendar', async () => {
    const { a, p } = await world()
    const g = await connect(p.member)
    await round(a)
    await disconnectCalendar(p.member, { kind: 'personal' })
    const again = await connect(p.member, g)
    await round(a)
    expect([google.calendarsOf(g.sub).length, seen(g.sub).length, google.isRevoked(again.refreshToken)]).toEqual([1, 1, false])
  })

  test('at the same moment in several windows, with one account or two: one calendar is left', async () => {
    const { a, p } = await world()
    const [one, two] = [account(), account()]
    await Promise.all([connect(p.member, one), connect(p.member, two), connect(p.member, one), connect(p.member, two)])
    expect((await connectionsOf(a)).filter((c) => !c.endedAt)).toHaveLength(1)
    await round(a)
    await round(a)
    expect([seen(one.sub).length + seen(two.sub).length, (await connectionsOf(a)).length]).toEqual([1, 1])

    const second = await a.person({ role: 'owner' })
    await Promise.all([connect(a.owner, account(), 'company'), connect(second.member, account(), 'company')])
    expect((await connectionsOf(a)).filter((c) => c.kind === 'company' && !c.endedAt)).toHaveLength(1)
  })

  test('again after Google has refused the app this one calendar: another one is made, once', async () => {
    const { a, p, change } = await world()
    const g = await connect(p.member)
    await round(a)
    const [lost] = google.calendarsOf(g.sub)
    instead(API, (request) => (request.url.includes(encodeURIComponent(lost!.id)) ? refusal(403, 'forbidden') : google.calendarApi(request)))
    await change({ name: 'Changed' })
    await round(a)
    expect(await connectionsOf(a)).toMatchObject([{ refusedAt: expect.any(Date), lastError: 'google_forbidden' }])
    for (let i = 0; i < 2; i++) {
      await connect(p.member, g)
      await round(a)
      const [, another, more] = google.calendarsOf(g.sub)
      expect([[...another!.entries.values()].map((e) => e.summary), more]).toEqual([['Not answered yet. Shift: Changed, Set-up'], undefined])
      expect(await connectionsOf(a)).toMatchObject([{ calendarId: another!.id, refusedAt: null, lastError: null }])
    }
  })

  test('someone deactivated while at Google connects nothing', async () => {
    const { a, p } = await world()
    await a.run((tx) => tx.update(employees).set({ deactivatedAt: new Date() }).where(eq(employees.id, p.id)))
    expect(await codeOf(connect(p.member))).toBe('not_signed_in')
    expect(await connectionsOf(a)).toEqual([])
  })

  test('busy times: turned on, kept when connecting again with both permissions, turned off alone', async () => {
    const { a, p } = await world()
    const g = await connect(p.member, account(), 'busy')
    const shares = async () => (await calendarState(p.member, 'personal'))!.sharesBusy
    expect(await shares()).toBe(true)
    await connectCalendar(p.member, permit(g, 'calendar', [CALENDAR_SCOPE, BUSY_SCOPE]))
    expect(await shares()).toBe(true)
    await stopSharingBusy(p.member)
    expect([await shares(), (await connectionsOf(a))[0]!.endedAt]).toEqual([false, null])
    await connect(p.member, g, 'busy')
    await connect(p.member, g) // the new permission is not good for it
    expect(await shares()).toBe(false)
  })

  test('everyone only their own, two companies apart', async () => {
    const [x, y] = [await world('X'), await world('Y')]
    const g = account() // someone who works for both
    await connect(x.p.member, g)
    await connect(y.p.member, g)
    const third = await x.a.person()
    await disconnectCalendar(third.member, { kind: 'personal' })
    await stopSharingBusy(third.member)
    expect(await calendarState(third.member, 'personal')).toBeNull()
    await round(x.a, y.a)
    expect(google.calendarsOf(g.sub).map((c) => [c.summary, c.entries.size]).sort()).toEqual([['Shifts, X', 1], ['Shifts, Y', 1]])

    await disconnectCalendar(x.p.member, { kind: 'personal' })
    await round(x.a, y.a)
    const [left] = await connectionsOf(y.a)
    expect([await connectionsOf(x.a), google.isRevoked(open('calendar-permission', left!.refreshToken)!)]).toEqual([[], false]) // Y still needs it
    await y.change({ name: 'Goes on' })
    await round(x.a, y.a)
    expect(seen(g.sub)).toEqual(['Not answered yet. Shift: Goes on, Set-up'])
  })
})

describe('disconnecting', () => {
  test('takes out what is ahead, gives the permission back, forgets the account', async () => {
    const { a, p } = await world()
    const g = await connect(p.member)
    await round(a)
    await disconnectCalendar(p.member, { kind: 'personal' })
    expect(await calendarState(p.member, 'personal')).toBeNull()
    await round(a)
    expect([seen(g.sub), google.isRevoked(g.refreshToken), await connectionsOf(a), await entriesOf(a)]).toEqual([[], true, [], []])
    expect(await round(a)).toBe(false)
  })

  test('deactivating someone does the same', async () => {
    const { a, p, shift } = await world()
    const g = await connect(p.member, account(), 'busy')
    await round(a)
    await deactivatePerson(a.owner, { id: p.id, shiftIds: [shift.id] })
    await round(a)
    expect([seen(g.sub), google.isRevoked(g.refreshToken), await connectionsOf(a)]).toEqual([[], true, []])
  })

  test('one account for the own and the company calendar: the last one gives the permission back, also if both end at once', async () => {
    for (const atOnce of [false, true]) {
      const { a, event } = await world()
      const shift = await a.shift(event, { name: 'Show' })
      await crewSteps(a).assign(shift, [{ id: a.owner.employeeId }])
      const g = await connect(a.owner)
      const company = await connect(a.owner, g, 'company')
      await round(a)
      expect(google.calendarsOf(g.sub).map((c) => c.entries.size)).toEqual([1, 1])
      await disconnectCalendar(a.owner, { kind: 'personal' })
      if (!atOnce) {
        await round(a)
        expect([seen(g.sub), google.isRevoked(company.refreshToken)]).toEqual([['Harbour Night'], false])
      }
      await disconnectCalendar(a.owner, { kind: 'company' })
      await round(a)
      await round(a)
      expect([seen(g.sub), google.isRevoked(company.refreshToken), await connectionsOf(a)]).toEqual([[], true, []])
    }
  })

  test('connected again in the same account while the worker takes leave: the new permission is not given back', async () => {
    const a = await makeCompany()
    const p = await a.person() // without shifts, so that nothing is written on the way
    const g = await connect(p.member)
    await round(a)
    await disconnectCalendar(p.member, { kind: 'personal' })
    let again = g
    const back = google.handle(TOKEN, async () => {
      back()
      again = await connect(p.member, g)
      return Response.json({ access_token: 'access.nobody', expires_in: 3599 })
    })
    await round(a)
    expect([again.refreshToken === g.refreshToken, google.isRevoked(again.refreshToken)]).toEqual([false, false])
    await round(a)
    expect(await calendarState(p.member, 'personal')).toMatchObject({ trouble: null, sentAt: expect.any(String) })
  })

  test('the permission is gone already, or cannot be read: the row goes', async () => {
    for (const unreadable of [false, true]) {
      const { a, p } = await world()
      const g = await connect(p.member)
      await round(a)
      if (unreadable) await a.run((tx) => tx.update(calendarConnections).set({ refreshToken: 'v1.nonsense' }))
      else google.withdraw(g.refreshToken)
      await disconnectCalendar(p.member, { kind: 'personal' })
      await round(a)
      expect(await connectionsOf(a)).toEqual([])
    }
  })

  test('Google out of order: tried again, and given up after a day', async () => {
    const { a, p } = await world()
    await connect(p.member)
    await round(a)
    await disconnectCalendar(p.member, { kind: 'personal' })
    instead(API, () => refusal(503, 'backendError'))
    await round(a)
    expect(await connectionsOf(a)).toMatchObject([{ attempts: 1, lastError: 'google_backendError', refusedAt: null }])
    await a.run((tx) => tx.execute(sql`update calendar_connections set ended_at = now() - interval '25 hours', next_attempt_at = now()`))
    await round(a)
    expect(await connectionsOf(a)).toEqual([])
  })

  test('Google switched off here: only what ended more than a day ago is forgotten', async () => {
    const { a, p } = await world()
    await connect(p.member)
    vi.stubEnv('GOOGLE_CLIENT_ID', '')
    vi.stubEnv('GOOGLE_CLIENT_SECRET', '')
    google.requests.length = 0
    expect(await round(a)).toBe(false)
    expect((await calendarState(p.member, 'personal'))!.trouble).toBe('off')
    await disconnectCalendar(p.member, { kind: 'personal' })
    await round(a)
    expect(await connectionsOf(a)).toHaveLength(1)
    await a.run((tx) => tx.execute(sql`update calendar_connections set ended_at = now() - interval '25 hours'`))
    await round(a)
    expect([await connectionsOf(a), google.requests]).toEqual([[], []])
  })
})

describe('when something goes wrong', () => {
  test('taken back at Google, or without the box ticked: the app stops asking and says so, until it is given again', async () => {
    const { a, p, change } = await world()
    const g = await connect(p.member)
    await round(a)
    google.withdraw(g.refreshToken)
    await change({ name: 'Changed' })
    await round(a)
    expect(await connectionsOf(a)).toMatchObject([{ refusedAt: expect.any(Date), lastError: 'google_invalid_grant', attempts: 0 }])
    expect((await calendarState(p.member, 'personal'))!.trouble).toBe('refused')
    google.requests.length = 0
    expect([await round(a), google.requests]).toEqual([false, []])
    await connect(p.member, g)
    await round(a)
    expect(seen(g.sub)).toEqual(['Not answered yet. Shift: Changed, Set-up'])

    const b = await world()
    await connectCalendar(b.p.member, permit(account(), 'calendar', ['openid']))
    await round(b.a)
    expect(await connectionsOf(b.a)).toMatchObject([{ refusedAt: expect.any(Date), lastError: 'google_insufficientPermissions' }])
    const c = await world()
    await connect(c.p.member)
    await c.a.run((tx) => tx.update(calendarConnections).set({ refreshToken: 'v1.made with another secret' }))
    await round(c.a)
    expect((await calendarState(c.p.member, 'personal'))!.trouble).toBe('refused')
  })

  test('busy or broken: waits longer each time, then makes up for it; our own mistake does not ask the person', async () => {
    const { a, p } = await world()
    const g = await connect(p.member)
    const minutes = async () => (await a.run((tx) => rows<{ m: number }>(tx, sql`select round(extract(epoch from next_attempt_at - now()) / 60)::int as m from calendar_connections`)))[0]!.m
    const answers = [
      () => refusal(403, 'rateLimitExceeded'), () => refusal(429, 'rateLimitExceeded'), () => new Response('<h1>Sorry</h1>', { status: 502 }),
      () => { throw new TypeError('fetch failed') }, () => refusal(403, 'accessNotConfigured'), () => refusal(500, 'backendError'),
    ]
    const found: unknown[] = []
    for (const answer of answers) {
      const back = instead(API, answer)
      await round(a)
      back()
      const [c] = await connectionsOf(a)
      found.push([c!.lastError, await minutes(), c!.attempts])
      expect([c!.refusedAt, await round(a)]).toEqual([null, false]) // not before its time
      await wait(a)
    }
    expect(found).toEqual([['google_rateLimitExceeded', 1, 1], ['google_rateLimitExceeded', 2, 2], ['google_http_502', 5, 3], ['google_no_answer', 15, 4], ['google_accessNotConfigured', 30, 5], ['google_backendError', 60, 6]])
    expect((await calendarState(p.member, 'personal'))!.trouble).toBe('trying')

    const back = instead(TOKEN, () => Response.json({ error: 'invalid_client' }, { status: 401 }))
    await round(a)
    back()
    expect(await connectionsOf(a)).toMatchObject([{ lastError: 'google_invalid_client', refusedAt: null }])
    await wait(a)
    await round(a)
    expect(seen(g.sub)).toHaveLength(1)
    expect(await connectionsOf(a)).toMatchObject([{ attempts: 0, lastError: null }])
  })

  test('taken back at Google while nothing changes: found out within a day', async () => {
    const { a, p } = await world()
    const g = await connect(p.member)
    await round(a)
    const daysAgo = (days: number) => a.run((tx) => tx.execute(sql`update calendar_connections set synced_at = now() - make_interval(days => ${days})`))
    await daysAgo(2)
    google.requests.length = 0
    expect([await round(a), google.requests, await round(a)]).toEqual([true, [`POST ${TOKEN}`], false]) // one question a day
    google.withdraw(g.refreshToken)
    expect(await round(a)).toBe(false)
    await daysAgo(2)
    await round(a)
    expect((await calendarState(p.member, 'personal'))!.trouble).toBe('refused')
  })

  test('an entry that Google does not take holds up no other', async () => {
    const { a, p, event } = await world()
    const show = await a.shift(event, { name: 'Bad one', startsAt: plus(event.startsAt, -6), endsAt: plus(event.startsAt, -5) })
    await crewSteps(a).assign(show, [p])
    const g = await connect(p.member)
    instead(API, async (request) => ((await request.clone().text()).includes('Bad one') ? refusal(400, 'invalid') : google.calendarApi(request)))
    await round(a)
    expect(seen(g.sub)).toEqual(['Not answered yet. Shift: Harbour Night, Set-up'])
    expect(await connectionsOf(a)).toMatchObject([{ attempts: 1, lastError: 'google_invalid', refusedAt: null }])
  })

  test.each([[409, 'duplicate'], [410, 'deleted'], [412, 'conditionNotMet'], [403, 'forbiddenForNonOrganizer'], [500, 'backendError']])('also if it answers %i for that one entry', async (status, reason) => {
    const { a, p, event } = await world()
    await crewSteps(a).assign(await a.shift(event, { name: 'Bad one', startsAt: plus(event.startsAt, -6), endsAt: plus(event.startsAt, -5) }), [p])
    const g = await connect(p.member)
    instead(API, async (request) => ((await request.clone().text()).includes('Bad one') ? refusal(status, reason) : google.calendarApi(request)))
    await round(a)
    expect(seen(g.sub)).toEqual(['Not answered yet. Shift: Harbour Night, Set-up'])
    expect(await connectionsOf(a)).toMatchObject([{ attempts: 1, lastError: `google_${reason}`, refusedAt: null }])
  })

  /** `count` early shifts called "Bad", and the one of world() after them */
  async function many(count: number) {
    const w = await world()
    for (let i = 0; i < count; i++) await crewSteps(w.a).assign(await w.a.shift(w.event, { name: `Bad ${i}`, startsAt: plus(w.event.startsAt, i - 20), endsAt: plus(w.event.startsAt, i - 19) }), [w.p])
    return { ...w, g: await connect(w.p.member) }
  }

  test('Google out of order is not asked about every entry; the next time others come first', async () => {
    const { a, g } = await many(5)
    let isOut = true
    instead(API, async (request) => (request.url.endsWith('/events') && isOut ? refusal(503, 'backendError') : google.calendarApi(request)))
    await round(a)
    expect(google.requests.filter((r) => r.endsWith('/events'))).toHaveLength(3)
    isOut = false
    const order: string[] = []
    instead(API, async (request) => {
      if (request.url.endsWith('/events')) order.push(((await request.clone().json()) as { summary: string }).summary.split(', ')[1]!)
      return google.calendarApi(request)
    })
    await wait(a)
    await round(a)
    expect(order.slice(0, 3)).toEqual(['Bad 3', 'Bad 4', 'Set-up'])
    expect([seen(g.sub).length, (await connectionsOf(a))[0]!.attempts]).toEqual([6, 0])
  })

  test('more bad entries than fit into a round: a pause, a line in the log, and the good ones get their turn', async () => {
    const { a, g } = await many(8)
    const logged = vi.spyOn(log, 'error').mockImplementation(() => {})
    const now = Date.now
    let later = 0
    vi.spyOn(Date, 'now').mockImplementation(() => now() + later)
    instead(API, async (request) => {
      later += 3_000 // each question takes that long
      return (await request.clone().text()).includes('Bad') ? refusal(400, 'invalid') : google.calendarApi(request)
    })
    await round(a)
    expect(seen(g.sub)).toEqual([])
    expect(await connectionsOf(a)).toMatchObject([{ attempts: 1, lastError: 'google_invalid', refusedAt: null }])
    expect(logged).toHaveBeenCalledTimes(1)
    expect(await round(a)).toBe(false)
    await wait(a)
    await round(a)
    expect(seen(g.sub)).toEqual(['Not answered yet. Shift: Harbour Night, Set-up'])
  })

  test('the worker dies between Google and the database: no entry stands there twice', async () => {
    const { a, p } = await world()
    const g = await connect(p.member)
    await round(a)
    await a.run((tx) => tx.delete(calendarEntries)) // Google has it, and we do not know
    await round(a)
    expect([seen(g.sub).length, google.calendarsOf(g.sub)[0]!.entries.size, (await entriesOf(a)).length]).toEqual([1, 1, 1])
    // It died while it had the calendar: due again when its time is over.
    await a.run((tx) => tx.execute(sql`update calendar_connections set next_attempt_at = now() + interval '2 minutes', synced_at = null`))
    expect(await round(a)).toBe(false)
    await wait(a)
    expect(await round(a)).toBe(true)
  })

  test('the database fails when the new calendar is stored: the next round uses the same one', async () => {
    const { a, p } = await world()
    const g = await connect(p.member)
    const back = instead(API, async (request) => {
      vi.spyOn(db, 'transaction').mockRejectedValueOnce(Object.assign(new Error('gone'), { code: 'ECONNRESET' }))
      back()
      return google.calendarApi(request)
    })
    await round(a)
    expect(await connectionsOf(a)).toMatchObject([{ calendarId: null, lastError: 'google_internal' }])
    await wait(a)
    await round(a)
    expect([google.calendarsOf(g.sub).length, seen(g.sub).length]).toEqual([1, 1])
  })

  test('two workers at once: one calendar, each entry once', async () => {
    const { a, p, event } = await world()
    for (let i = 0; i < 6; i++) await crewSteps(a).assign(await a.shift(event, { name: `Part ${i}`, startsAt: plus(event.endsAt, i), endsAt: plus(event.endsAt, i + 1) }), [p])
    const g = await connect(p.member)
    await Promise.all([round(a), round(a), round(a)])
    expect([google.calendarsOf(g.sub).length, seen(g.sub).length]).toEqual([1, 7])
    expect(google.requests.filter((r) => /POST .*events$/.test(r))).toHaveLength(7)
  })

  test('disconnected in the middle of a round: it stops, and the next one cleans up', async () => {
    const { a, p, event } = await world()
    for (let i = 0; i < 4; i++) await crewSteps(a).assign(await a.shift(event, { name: `Part ${i}`, startsAt: plus(event.endsAt, i), endsAt: plus(event.endsAt, i + 1) }), [p])
    const g = await connect(p.member)
    let sent = 0
    instead(API, async (request) => {
      if (request.url.endsWith('/events') && ++sent === 2) await disconnectCalendar(p.member, { kind: 'personal' })
      return google.calendarApi(request)
    })
    await round(a)
    expect(sent).toBe(2)
    await round(a)
    expect([seen(g.sub), await connectionsOf(a)]).toEqual([[], []])
  })

  test('a slow calendar does not hold up the others, and a stop waits only for the step under way', async () => {
    const slow = await world('Slow')
    const g = await connect(slow.p.member)
    const fast = await world('Fast')
    const h = await connect(fast.p.member)
    let release = () => {}
    const hangs = new Promise<void>((done) => (release = done))
    instead(API, async (request) => {
      if (google.whoAsks(request)?.sub === g.sub) await hangs
      return google.calendarApi(request)
    })
    const stop = new AbortController()
    const worker = runCalendars(stop.signal, { pauseMs: 20, companies: async () => [slow.a.companyId, fast.a.companyId] })
    await vi.waitFor(() => expect(seen(h.sub)).toHaveLength(1))
    stop.abort()
    release()
    await worker
    expect(google.calendarsOf(g.sub)).toHaveLength(1) // it was being made: that is finished and stored
    expect((await connectionsOf(slow.a))[0]!.calendarId).toBe(google.calendarsOf(g.sub)[0]!.id)
    await round(slow.a)
    expect(seen(g.sub)).toHaveLength(1)
  })

  test('nothing personal in the log', async () => {
    const lines: unknown[] = []
    for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(log, level).mockImplementation((...args: unknown[]) => void lines.push(args))
    const { a, p } = await world()
    const g = await connect(p.member)
    const back = instead(API, () => { throw new TypeError(`no way to ${g.email}`) })
    await round(a)
    back()
    google.withdraw(g.refreshToken)
    await wait(a)
    await round(a)
    expect(lines).toHaveLength(2)
    expect(JSON.stringify(lines)).not.toMatch(new RegExp(`${g.sub}|@|refresh|access\\.|Harbour|Petra`))
  })

  test('200 calendars in place cost one quick question', async () => {
    const { a, event } = await world()
    await a.run(async (tx) => {
      await tx.execute(sql`with p as (insert into employees (company_id, full_name) select ${a.companyId}, 'Crew ' || i from generate_series(1, 200) i returning id)
        insert into calendar_connections (company_id, employee_id, kind, google_sub, google_email, refresh_token, calendar_id, calendar_label, synced_at)
        select ${a.companyId}, p.id, 'personal', p.id, 'x', 'x', 'x', m.name || ', ' || m.time_zone, now() from p, companies m`)
      for (let i = 0; i < 40; i++) {
        const [e] = await tx.insert(events).values({ companyId: a.companyId, name: `E${i}`, locationName: 'x', timeZone: 'Europe/Skopje', startsAt: plus(event.startsAt, i * 24), endsAt: plus(event.endsAt, i * 24), gearOutAt: plus(event.startsAt, i * 24), gearBackAt: plus(event.endsAt, i * 24) }).returning()
        const [s] = await tx.insert(eventShifts).values({ companyId: a.companyId, eventId: e!.id, name: 'S', startsAt: e!.startsAt, endsAt: e!.endsAt }).returning()
        const crewIds = await rows<{ id: string }>(tx, sql`select id from employees where full_name like 'Crew %' order by md5(id::text || ${i}::text) limit 50`)
        await tx.insert(shiftAssignments).values(crewIds.map((c) => ({ companyId: a.companyId, eventId: e!.id, shiftId: s!.id, employeeId: c.id })))
        await saveEvent(tx, e!.id, () => tx.update(events).set({ status: 'confirmed' }).where(eq(events.id, e!.id)))
      }
      await tx.execute(sql`insert into calendar_entries (company_id, connection_id, subject_id, content_hash, ends_at) select c.company_id, c.id, x.subject_id, x.content_hash, x.ends_at from calendar_connections c cross join lateral app.calendar_changes(c.id) x`)
    })
    expect(await entriesOf(a)).toHaveLength(2000)
    google.requests.length = 0
    const start = performance.now()
    for (let i = 0; i < 5; i++) expect(await round(a)).toBe(false)
    const each = (performance.now() - start) / 5
    console.log(`200 calendars with 2000 entries: ${each.toFixed(0)} ms a round`)
    expect(each).toBeLessThan(1500)
    expect(google.requests).toEqual([])
  })
})

describe('busy elsewhere', () => {
  /** An event in 30 hours from 0 to 4, with a shift from 0 to 2 and one from 2 to 4 */
  async function planning() {
    const a = await makeCompany()
    const event = await a.event({ inHours: 30 })
    const [early, late] = [await a.shift(event, { name: 'Early', endsAt: plus(event.startsAt, 2) }), await a.shift(event, { name: 'Late', startsAt: plus(event.startsAt, 2) })]
    const at = (from: number, to: number) => ({ start: plus(event.startsAt, from).toISOString(), end: plus(event.startsAt, to).toISOString() })
    const sharer = async (busy: ReturnType<typeof at>[], over: Parameters<Company['person']>[0] = {}) => {
      const p = await a.person(over)
      const g = await connect(p.member, account(), 'busy')
      google.setBusy(g.sub, busy)
      return { ...p, g }
    }
    const ask = (member = a.owner, shifts = [early, late]) => busyTimes(member, { eventId: event.id, shiftIds: shifts.map((s) => s.id) })
    return { a, event, early, late, at, sharer, ask }
  }

  test('times and nothing else, per shift they overlap', async () => {
    const { a, event, early, late, at, sharer, ask } = await planning()
    const p = await sharer([at(1, 3), at(-5, -1)])
    const free = await sharer([at(4, 6)])
    const quiet = await a.person()
    google.setBusy((await connect(quiet.member)).sub, [at(0, 4)]) // connected, but does not share
    const time = { startsAt: plus(event.startsAt, 1), endsAt: plus(event.startsAt, 3) }
    expect(await ask()).toEqual({ busy: [{ employeeId: p.id, shiftId: early.id, ...time }, { employeeId: p.id, shiftId: late.id, ...time }], unchecked: [] })
    expect((await getCrew(a.owner, event.id)).candidates.filter((c) => c.sharesBusy).map((c) => c.id).sort()).toEqual([p.id, free.id].sort())
    google.requests.length = 0
    await ask()
    expect(google.requests).toEqual([]) // kept for a moment
    await stopSharingBusy(p.member)
    expect((await ask()).busy).toEqual([]) // but not beyond a no
    expect(await a.run((tx) => rows<{ n: number }>(tx, sql`select count(*)::int as n from calendar_entries`))).toEqual([{ n: 0 }])
  })

  test('only of people the member may plan, on events they may see', async () => {
    const { a, event, at, sharer, ask } = await planning()
    const [mine, others] = [await sharer([at(0, 1)]), await sharer([at(0, 1)])]
    const [leader, limited, nobody] = [await a.person(), await a.person({ role: 'manager', seesOnlyTeams: true }), await a.person()]
    const sound = await a.team('Sound', [mine, limited], [leader])
    await a.team('Stage', [others], [nobody])
    expect(await codeOf(ask(await a.memberNow(leader)))).toBe('not_found') // the event has not their team yet
    await a.eventTeam(event, sound)
    for (const person of [leader, limited]) expect((await ask(await a.memberNow(person))).busy.map((b) => b.employeeId)).toEqual([mine.id])
    expect((await ask()).busy.map((b) => b.employeeId).sort()).toEqual([mine.id, others.id].sort())
    expect(await codeOf(ask(await a.memberNow(nobody)))).toBe('not_found')
    expect(await codeOf(ask(mine.member))).toBe('forbidden')
    const b = await makeCompany()
    expect(await codeOf(ask(b.owner))).toBe('not_found')

    const past = await a.event({ name: 'Other', inHours: 50 })
    const shift = await a.shift(past)
    expect(await busyTimes(a.owner, { eventId: event.id, shiftIds: [shift.id] })).toEqual({ busy: [], unchecked: [] }) // a shift of another event
    await a.run((tx) => tx.update(employees).set({ deactivatedAt: new Date() }).where(eq(employees.id, others.id)))
    expect((await ask()).busy.map((x) => x.employeeId)).toEqual([mine.id])
  })

  test('Google hangs: the form gets its answer within a few seconds, and knows whose calendar is missing', async () => {
    const { at, sharer, ask } = await planning()
    const [p, slow] = [await sharer([at(0, 1)]), await sharer([at(0, 1)])]
    let release = () => {}
    const hangs = new Promise<void>((done) => (release = done))
    instead(API, async (request) => {
      if (google.whoAsks(request)?.sub === slow.g.sub) await hangs
      return google.calendarApi(request)
    })
    const start = Date.now()
    const answer = await ask()
    expect(Date.now() - start).toBeLessThan(5_000)
    expect([answer.busy.map((b) => b.employeeId), answer.unchecked]).toEqual([[p.id], [slow.id]])
    release()
  })

  test('refused: shown as not checked, and the person is told; broken: asked again next time', async () => {
    const { a, event, at, sharer, ask } = await planning()
    const p = await sharer([at(0, 1)])
    const back = instead(API, () => refusal(503, 'backendError'))
    expect(await ask()).toEqual({ busy: [], unchecked: [p.id] })
    back()
    expect((await ask()).busy).toHaveLength(1)
    google.withdraw(p.g.refreshToken)
    const other = await a.shift(event, { name: 'Third', startsAt: plus(event.startsAt, 0.5) })
    const again = () => busyTimes(a.owner, { eventId: other.eventId, shiftIds: [other.id] })
    expect(await again()).toEqual({ busy: [], unchecked: [p.id] }) // the key from before is tried, then a new one
    expect((await calendarState(p.member, 'personal'))!.trouble).toBe('refused')
    google.requests.length = 0
    expect([await again(), google.requests]).toEqual([{ busy: [], unchecked: [p.id] }, []])
  })

  test('without Google on this server nobody is asked', async () => {
    const { a, event, at, sharer, ask } = await planning()
    await sharer([at(0, 1)])
    vi.stubEnv('GOOGLE_CLIENT_ID', '')
    vi.stubEnv('GOOGLE_CLIENT_SECRET', '')
    expect(await ask()).toEqual({ busy: [], unchecked: [] })
    expect((await getCrew(a.owner, event.id)).candidates.some((c) => c.sharesBusy)).toBe(false)
  })
})
