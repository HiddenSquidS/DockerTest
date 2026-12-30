import { and, eq, sql, type SQL } from 'drizzle-orm'
import { beforeAll, describe, expect, test, vi } from 'vitest'
import { crewOverlapConfirmations, equipmentUnits, eventBulkItems, events, eventShifts, eventUnits, notifications, pushSubscriptions, shiftAssignments } from '@/db/schema'
import { saveEvent } from '@/db/save-event'
import { rows, withCompany } from '@/db/with-company'
import { checkDetails } from '@/features/events/form-parts'
import { readPlan } from '@/features/events/plan'
import { eventForm, eventPage, eventsBetween, lastPage, listEvents, newEventDefaults, PAGE_SIZE } from '@/features/events/queries'
import { saveEdit, saveMove, tryEditTimes, tryMove } from '@/features/events/save-times'
import { createEventSchema, type EditEvent, type MoveEvent } from '@/features/events/schemas'
import { getAttention } from '@/features/attention/queries'
import { getCrew } from '@/features/event-crew/queries'
import { addShift } from '@/features/event-crew/service'
import { callOffEvent, cancelEvent, confirmEvent, createEvent, restoreEvent, saveNotes, tryCancel, tryConfirm } from '@/features/events/service'
import { proposeEdit, proposeMove, toInput, type EventPlan } from '@/features/events/times'
import { getNextEvents } from '@/features/home/queries'
import { getItem } from '@/features/inventory/queries'
import { getPerson } from '@/features/people/queries'
import { writeLocalTime, type LocalTime } from '@/lib/local-time'
import { addLocal, localShift, toInstant, toLocal } from '@/lib/time'
import { hoursFromNow, makeCompany } from './world'

type Company = Awaited<ReturnType<typeof makeCompany>>
const zone = 'Europe/Skopje'
const local = (at: Date): LocalTime => writeLocalTime(at, zone)
const minutes = (at: Date, m: number) => new Date(at.getTime() + m * 60_000)

let a: Company
beforeAll(async () => {
  vi.stubEnv('SMS_PROVIDER', 'log')
  a = await makeCompany('Events')
})

const read = async (c: Company, id: string) => (await c.run((tx) => tx.select().from(events).where(eq(events.id, id))))[0]!
const ref = async (c: Company, id: string) => ({ eventId: id, version: (await read(c, id)).version })
const planOf = (c: Company, id: string) => c.run((tx) => readPlan(tx, id))
const book = (c: Company, eventId: string, unitId: string, own?: [Date, Date]) =>
  c.run((tx) => saveEvent(tx, eventId, async () => (await tx.insert(eventUnits).values({ companyId: c.companyId, eventId, unitId, ownGearOutAt: own?.[0], ownGearBackAt: own?.[1] }).returning())[0]!)).then((r) => r.result)
const bookBulk = (c: Company, eventId: string, itemId: string, quantity: number, own?: [Date, Date]) =>
  c.run((tx) => saveEvent(tx, eventId, async () => (await tx.insert(eventBulkItems).values({ companyId: c.companyId, eventId, itemId, quantity, ownGearOutAt: own?.[0], ownGearBackAt: own?.[1] }).returning())[0]!)).then((r) => r.result)
const assign = (c: Company, eventId: string, shiftId: string, employeeId: string) =>
  c.run((tx) => saveEvent(tx, eventId, () => tx.insert(shiftAssignments).values({ companyId: c.companyId, eventId, shiftId, employeeId, assignedBy: c.owner.employeeId })))
const answer = (c: Company, shiftId: string, employeeId: string, response: 'accepted' | 'declined') =>
  c.run((tx) => tx.update(shiftAssignments).set({ response, respondedAt: new Date(), respondedBy: employeeId }).where(and(eq(shiftAssignments.shiftId, shiftId), eq(shiftAssignments.employeeId, employeeId))))
const responses = (c: Company, eventId: string) => c.run((tx) => tx.select().from(shiftAssignments).where(eq(shiftAssignments.eventId, eventId)))
const messagesTo = (c: Company, eventId: string, employeeId: string) =>
  c.run((tx) => tx.select().from(notifications).where(and(eq(notifications.eventId, eventId), eq(notifications.employeeId, employeeId))).orderBy(notifications.createdAt))
const confirm = async (c: Company, eventId: string, allowed: string[] = []) => confirmEvent(c.owner, { ...(await ref(c, eventId)), allowed })
/** As a day passing: puts an event or shift where the app itself refuses to put it. */
const past = (c: Company, eventId: string, over: Partial<typeof events.$inferInsert>) => c.run((tx) => tx.update(events).set(over).where(eq(events.id, eventId)))

const moveInput = (plan: EventPlan, start: LocalTime, o: { timeZone?: string; ticked?: string[]; allowed?: string[]; asOf?: Date } = {}): MoveEvent => ({
  eventId: plan.eventId, version: plan.version, allowed: o.allowed ?? [], asOf: o.asOf ?? new Date(),
  ...toInput(plan, proposeMove(plan, start, o.timeZone ?? plan.timeZone, o.asOf ?? new Date(), new Set(o.ticked)), o.timeZone ?? plan.timeZone, plan.items.map((i) => i.key)),
})
const days = (plan: EventPlan, n: number): LocalTime => ({ local: addLocal(toLocal(new Date(plan.start), plan.timeZone), localShift('2000-01-01T00:00', '2000-01-01T00:00').add({ days: n })) })
const editInput = (plan: EventPlan, typed: Partial<Parameters<typeof proposeEdit>[1]> = {}, over: Partial<EditEvent> = {}, left: string[] = []): EditEvent => {
  const asOf = over.asOf ?? new Date()
  const t = proposeEdit(plan, { start: writeLocalTime(new Date(plan.start), plan.timeZone), end: writeLocalTime(new Date(plan.end), plan.timeZone), ...typed }, asOf, new Set(left))
  return { eventId: plan.eventId, version: plan.version, name: 'Summer Stage', place: 'City Park', address: null, notes: null, allowed: [], asOf, ...toInput(plan, t, plan.timeZone, t.follow), ...over }
}
const newEvent = (over: Partial<Parameters<typeof createEventSchema.parse>[0] & object> = {}) =>
  createEventSchema.parse({ name: ' Jazz night ', place: 'Club', address: '', notes: '', timeZone: zone, start: { local: '2031-06-11T20:00' }, end: { local: '2031-06-11T23:00' }, gearOut: null, gearBack: null, ...over })

describe('who may do what', () => {
  test('an employee is refused everything', async () => {
    const e = await a.event()
    const { member } = await a.person()
    const plan = await planOf(a, e.id)
    const r = { eventId: e.id, version: e.version }
    const calls = [
      () => createEvent(member, newEvent()), () => confirmEvent(member, { ...r, allowed: [] }), () => tryConfirm(member, r), () => cancelEvent(member, { ...r, gearIsHere: false }), () => tryCancel(member, r),
      () => callOffEvent(member, { ...r, gearBack: local(hoursFromNow(1)) }), () => restoreEvent(member, r), () => saveNotes(member, { ...r, notes: 'x' }),
      () => saveEdit(member, editInput(plan)), () => tryEditTimes(member, editInput(plan)), () => saveMove(member, moveInput(plan, days(plan, 1))), () => tryMove(member, moveInput(plan, days(plan, 1))),
      () => listEvents(member, { view: 'upcoming' }), () => lastPage(member, { view: 'upcoming' }), () => eventPage(member, e.id), () => eventForm(member, e.id), () => eventsBetween(member, new Date(), new Date(), {}), () => newEventDefaults(member),
    ]
    for (const call of calls) await expect(call()).rejects.toMatchObject({ code: 'forbidden' })
    expect((await read(a, e.id)).version).toBe(e.version)
  })

  test('a manager may; another company finds nothing', async () => {
    const e = await a.event({ name: 'Mine only' })
    const manager = await a.person({ role: 'manager' })
    expect((await eventPage(manager.member, e.id)).name).toBe('Mine only')
    const other = (await makeCompany('Other')).owner
    const plan = await planOf(a, e.id)
    const r = { eventId: e.id, version: e.version }
    const calls = [
      () => confirmEvent(other, { ...r, allowed: [] }), () => tryConfirm(other, r), () => cancelEvent(other, { ...r, gearIsHere: false }), () => tryCancel(other, r), () => callOffEvent(other, { ...r, gearBack: local(hoursFromNow(1)) }),
      () => restoreEvent(other, r), () => saveNotes(other, { ...r, notes: 'x' }), () => saveEdit(other, editInput(plan)), () => saveMove(other, moveInput(plan, days(plan, 1))), () => eventPage(other, e.id), () => eventForm(other, e.id),
    ]
    for (const call of calls) await expect(call()).rejects.toMatchObject({ code: 'not_found' })
    expect((await listEvents(other, { view: 'upcoming', search: 'Mine' })).events).toEqual([])
    expect(await eventsBetween(other, hoursFromNow(0), hoursFromNow(9000), {})).toEqual([])
  })
})

describe('new event', () => {
  test('is tentative, trimmed, with the usual gear times of the company', async () => {
    const c = await makeCompany()
    await c.run((tx) => tx.execute(sql`update companies set default_prep_minutes = 120, default_return_minutes = 45`))
    expect(await newEventDefaults(c.owner)).toEqual({ timeZone: zone, prepMinutes: 120, returnMinutes: 45 })
    const { id } = await createEvent(c.owner, newEvent())
    const e = await read(c, id)
    expect(e).toMatchObject({ name: 'Jazz night', status: 'tentative', locationAddress: null, notes: null })
    expect([e.gearOutAt, e.startsAt, e.gearBackAt].map((d) => toLocal(d, zone))).toEqual(['2031-06-11T18:00', '2031-06-11T20:00', '2031-06-11T23:45'])
  })
  test('own gear times, another zone, over midnight', async () => {
    const { id } = await createEvent(a.owner, newEvent({ timeZone: 'Europe/London', end: { local: '2031-06-12T02:00' }, gearOut: { local: '2031-06-11T10:00' }, gearBack: { local: '2031-06-12T12:00' } }))
    expect((await read(a, id)).gearOutAt.toISOString()).toBe('2031-06-11T09:00:00.000Z')
  })
  test('refused: wrong order, already over, unknown zone, skipped and repeated times', async () => {
    const refused = (over: Parameters<typeof newEvent>[0]) => createEvent(a.owner, newEvent(over)).then(() => 'saved', (e: { code: string }) => e.code)
    expect(await refused({ end: { local: '2031-06-11T20:00' } })).toBe('event_times_order')
    expect(await refused({ gearOut: { local: '2031-06-11T20:01' } })).toBe('event_times_order')
    expect(await refused({ gearBack: { local: '2031-06-11T22:59' } })).toBe('event_times_order')
    expect(await refused({ start: { local: '2020-06-11T20:00' }, end: { local: '2020-06-11T23:00' } })).toBe('event_over')
    expect(await refused({ timeZone: 'UTC+3' })).toBe('invalid')
    expect(await refused({ start: { local: '2027-03-28T02:30' } })).toBe('local_time_missing')
    expect(await refused({ end: { local: '2031-10-26T02:30' } })).toBe('local_time_twice')
    expect(await refused({ end: { local: '2072-06-11T23:00' } })).toBe('time_far_off')
    expect(await refused({ end: { local: '2033-06-11T23:00' } })).toBe('time_too_long')
  })
})

describe('confirming', () => {
  test('asks everyone on a shift once, says beforehand who and whether by SMS', async () => {
    const e = await a.event({ inHours: 24 })
    const far = await a.shift(e, { startsAt: hoursFromNow(60), endsAt: hoursFromNow(62) })
    const near = await a.shift(e)
    const [p, q] = [await a.person({ fullName: 'Ana Near' }), await a.person({ fullName: 'Bob Far' })]
    await assign(a, e.id, near.id, p.id)
    await assign(a, e.id, far.id, q.id)
    const plan = await tryConfirm(a.owner, await ref(a, e.id))
    expect(plan.told).toMatchObject([{ name: 'Ana Near', reached: true, sms: true }, { name: 'Bob Far', reached: true, sms: false }])
    expect((await read(a, e.id)).status).toBe('tentative') // only looked
    expect(await messagesTo(a, e.id, p.id)).toEqual([])
    expect((await confirm(a, e.id)).told).toBe(2)
    expect((await read(a, e.id)).status).toBe('confirmed')
    expect(await messagesTo(a, e.id, p.id)).toHaveLength(1)
    await expect(confirm(a, e.id)).rejects.toMatchObject({ code: 'status_step' })
  })

  test('names those the app cannot reach, and does not count them as told', async () => {
    const e = await a.event({ inHours: 24 })
    const [near, far] = [await a.shift(e), await a.shift(e, { startsAt: hoursFromNow(60), endsAt: hoursFromNow(62) })]
    const device = await a.person({ fullName: 'Device', email: null, phone: null })
    await a.run((tx) => tx.insert(pushSubscriptions).values({ companyId: a.companyId, employeeId: device.id, endpoint: `https://push.example/${device.id}`, p256dh: 'key', auth: 'auth' }))
    await assign(a, e.id, far.id, device.id)
    await assign(a, e.id, near.id, (await a.person({ fullName: 'Nothing', email: null, phone: null })).id)
    await assign(a, e.id, far.id, (await a.person({ fullName: 'Phone, far', email: null })).id)
    await assign(a, e.id, near.id, (await a.person({ fullName: 'Phone, near', email: null })).id)
    const phone = { number: '+38970555111', text: '+389 70 555 111' }
    const people = (sms: boolean) => [
      { name: 'Device', reached: true, sms: false, phone: null },
      { name: 'Nothing', reached: false, sms: false, phone: null },
      { name: 'Phone, far', reached: false, sms: false, phone },
      { name: 'Phone, near', reached: sms, sms, phone },
    ]
    expect((await tryConfirm(a.owner, await ref(a, e.id))).told).toEqual(people(true))
    vi.stubEnv('SMS_PROVIDER', 'off')
    expect((await tryConfirm(a.owner, await ref(a, e.id))).told).toEqual(people(false))
    vi.stubEnv('SMS_PROVIDER', 'log')
    expect((await confirm(a, e.id)).told).toBe(2)
  })

  test('without gear and crew', async () => {
    const e = await a.event()
    expect((await confirm(a, e.id)).told).toBe(0)
  })

  test('all or nothing: every problem is named, nothing changes', async () => {
    const [mics, cable] = [await a.unitItem('SM58'), await a.bulkItem('XLR', 10)]
    const holder = await a.event({ name: 'Holder' })
    await book(a, holder.id, mics.units[0]!.id)
    await bookBulk(a, holder.id, cable.id, 8)
    await confirm(a, holder.id)
    const e = await a.event({ name: 'Second' })
    for (const u of mics.units) await book(a, e.id, u.id)
    await bookBulk(a, e.id, cable.id, 5)
    await a.run((tx) => tx.execute(sql`update equipment_units set status = 'out_of_service' where id = ${mics.units[1]!.id}`))

    const page = await eventPage(a.owner, e.id)
    // Sorted here: units of one item come by label, and labels are random in tests
    expect(page.clashes.map((c) => [c.itemName, c.problem, c.otherEventName]).sort()).toEqual([['SM58', 'booked', 'Holder'], ['SM58', 'not_in_service', null], ['XLR', 'too_few', 'Holder']])
    const error = await confirm(a, e.id).catch((x: { code: string; details: { clashes: unknown[] } }) => x)
    expect(error).toMatchObject({ code: 'gear_conflicts' })
    expect((error as { details: { clashes: unknown[] } }).details.clashes).toEqual(page.clashes)
    expect((await tryConfirm(a.owner, await ref(a, e.id))).clashes).toHaveLength(3)
    expect((await read(a, e.id)).status).toBe('tentative')
  })

  test('two tentative events that want the same unit see each other; confirmed at the same moment, one gets it', async () => {
    const { units } = await a.unitItem('Drums', 1)
    const made = await Promise.all(Array.from({ length: 6 }, (_, i) => a.event({ name: `Rival ${i}` })))
    for (const e of made) await book(a, e.id, units[0]!.id)
    expect((await eventPage(a.owner, made[0]!.id)).clashes.map((c) => c.problem)).toEqual(Array(5).fill('also_tentative'))
    const results = await Promise.allSettled(made.map((e) => confirm(a, e.id)))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
    for (const r of results) if (r.status === 'rejected') expect(r.reason).toMatchObject({ code: 'gear_conflicts', details: { clashes: [{ itemName: 'Drums' }] } })
  })

  test('a crew overlap must be seen before going ahead, and who agreed is stored', async () => {
    const [e, other] = [await a.event(), await a.event({ name: 'Elsewhere' })]
    const [s, o] = [await a.shift(e), await a.shift(other)]
    const p = await a.person({ fullName: 'Vera Double' })
    await assign(a, e.id, s.id, p.id)
    await assign(a, other.id, o.id, p.id)
    const [overlap] = (await tryConfirm(a.owner, await ref(a, e.id))).overlaps
    expect(overlap).toMatchObject({ employeeName: 'Vera Double', other: { eventName: 'Elsewhere', eventStatus: 'tentative' }, allowed: null })
    await expect(confirm(a, e.id)).rejects.toMatchObject({ code: 'overlap_needs_confirmation', details: { overlaps: [{ key: overlap!.key }] } })
    expect((await read(a, e.id)).status).toBe('tentative')
    await confirm(a, e.id, [overlap!.key])
    expect(await a.run((tx) => tx.select({ by: crewOverlapConfirmations.confirmedBy }).from(crewOverlapConfirmations).where(eq(crewOverlapConfirmations.employeeId, p.id)))).toEqual([{ by: a.owner.employeeId }])
  })

  test('a passed event that nobody confirmed can no longer be', async () => {
    const e = await a.event()
    await past(a, e.id, { gearOutAt: hoursFromNow(-9), startsAt: hoursFromNow(-9), endsAt: hoursFromNow(-5), gearBackAt: hoursFromNow(-5) })
    await expect(confirm(a, e.id)).rejects.toMatchObject({ code: 'event_closed' })
    const listedPast = (await listEvents(a.owner, { view: 'past' })).events.find((x) => x.id === e.id)
    expect(listedPast).toMatchObject({ status: 'tentative', closed: true })
  })
})

describe('cancelling', () => {
  test('frees the gear at once, tells the crew by SMS too, and closes the event for changes', async () => {
    const { units } = await a.unitItem('Mixer', 1)
    const [e, next] = [await a.event(), await a.event()]
    for (const x of [e, next]) await book(a, x.id, units[0]!.id)
    const s = await a.shift(e)
    const [p, no] = [await a.person({ fullName: 'Told' }), await a.person({ fullName: 'Said no' })]
    for (const x of [p, no]) await assign(a, e.id, s.id, x.id)
    await confirm(a, e.id)
    await answer(a, s.id, no.id, 'declined')
    expect(await tryCancel(a.owner, await ref(a, e.id))).toMatchObject({ told: [{ name: 'Told', sms: true }], out: [] })
    expect((await cancelEvent(a.owner, { ...(await ref(a, e.id)), gearIsHere: false })).told).toBe(1)
    expect((await messagesTo(a, e.id, p.id)).map((m) => [m.kind, m.isUrgent])).toEqual([['assigned', false], ['cancelled', true]])
    await confirm(a, next.id)
    const r = await ref(a, e.id)
    const plan = await planOf(a, e.id)
    for (const call of [() => saveNotes(a.owner, { ...r, notes: 'x' }), () => saveEdit(a.owner, editInput(plan)), () => saveMove(a.owner, moveInput(plan, days(plan, 1))), () => cancelEvent(a.owner, { ...r, gearIsHere: false })])
      await expect(call()).rejects.toMatchObject({ code: 'event_cancelled' })
  })

  test('a tentative event: nobody is told', async () => {
    const e = await a.event()
    const s = await a.shift(e)
    await assign(a, e.id, s.id, (await a.person()).id)
    expect((await cancelEvent(a.owner, { ...(await ref(a, e.id)), gearIsHere: false })).told).toBe(0)
  })

  test('a finished event cannot be cancelled', async () => {
    const e = await a.event()
    await confirm(a, e.id)
    await past(a, e.id, { gearOutAt: hoursFromNow(-9), startsAt: hoursFromNow(-9), endsAt: hoursFromNow(-5), gearBackAt: hoursFromNow(-5) })
    await expect(cancelEvent(a.owner, { ...(await ref(a, e.id)), gearIsHere: false })).rejects.toMatchObject({ code: 'event_closed' })
  })

  test('an old page is refused', async () => {
    const e = await a.event()
    await saveNotes(a.owner, { eventId: e.id, version: 1, notes: 'New' })
    await expect(cancelEvent(a.owner, { eventId: e.id, version: 1, gearIsHere: false })).rejects.toMatchObject({ code: 'reload' })
  })
})

describe('call off, gear still out', () => {
  /** A concert in one hour; the PA left two hours ago, the lights leave in half an hour. */
  async function concert(c: Company) {
    const [pa, lights, cable] = [await c.unitItem('PA', 1), await c.unitItem('Lights', 1), await c.bulkItem('XLR', 20)]
    const e = await c.event({ name: 'Concert', inHours: 1, hours: 3, gearOutAt: hoursFromNow(-2), gearBackAt: hoursFromNow(5) })
    await book(c, e.id, pa.units[0]!.id)
    await book(c, e.id, lights.units[0]!.id, [hoursFromNow(0.5), hoursFromNow(6)])
    await bookBulk(c, e.id, cable.id, 5, [hoursFromNow(-1), hoursFromNow(4)])
    const [setUp, show] = [await c.shift(e, { name: 'Set-up', startsAt: hoursFromNow(-3), endsAt: hoursFromNow(-1) }), await c.shift(e, { name: 'Show' })]
    const [early, crew] = [await c.person({ fullName: 'Early' }), await c.person({ fullName: 'Crew' })]
    await assign(c, e.id, setUp.id, early.id)
    await assign(c, e.id, show.id, crew.id)
    await confirm(c, e.id)
    return { e, pa, lights, cable, setUp, show, early, crew }
  }

  test('a plain cancel stops and says that gear has left; only an explicit yes frees it', async () => {
    const { e } = await concert(a)
    const r = await ref(a, e.id)
    await expect(cancelEvent(a.owner, { ...r, gearIsHere: false })).rejects.toMatchObject({ code: 'gear_already_out' })
    const seen = await tryCancel(a.owner, r)
    expect(seen.out.map((o) => [o.name, o.quantity])).toEqual([['PA', 1], ['XLR', 5]])
    expect(seen.gearBack).toEqual(local(hoursFromNow(5)))
    await cancelEvent(a.owner, { ...r, gearIsHere: true })
    expect((await read(a, e.id)).status).toBe('cancelled')
  })

  test('tells the crew, takes off what has not left, holds the rest until it is back, then closes by itself', async () => {
    const { e, pa, lights, cable, setUp, early, crew } = await concert(a)
    const back = hoursFromNow(4.5)
    const started = Date.now()
    await callOffEvent(a.owner, { ...(await ref(a, e.id)), gearBack: local(back) })

    // Shifts not yet over are gone, and their crew hear it by SMS too. Work already done stays, and hears nothing.
    expect((await a.run((tx) => tx.select().from(eventShifts).where(eq(eventShifts.eventId, e.id)))).map((s) => s.id)).toEqual([setUp.id])
    expect((await messagesTo(a, e.id, crew.id)).map((m) => [m.kind, m.isUrgent])).toEqual([['assigned', true], ['cancelled', true]])
    expect(await messagesTo(a, e.id, early.id)).toEqual([])

    // It stays confirmed, under a name that says so, starts now and ends when the gear is back.
    const now = await read(a, e.id)
    expect(now).toMatchObject({ name: 'Concert (called off)', status: 'confirmed', endsAt: back, gearBackAt: back })
    expect(now.startsAt.getTime()).toBeGreaterThanOrEqual(started)
    expect(now.startsAt.getTime()).toBeLessThanOrEqual(Date.now())
    const page = await eventPage(a.owner, e.id)
    expect(page.closes_at).toEqual(back)
    expect(page.pieces).toBe(6)
    expect(page.ownTimes).toMatchObject([{ name: 'XLR', quantity: 5, to: back }])

    // What had not left is free, what is out is not.
    const other = await a.event({ inHours: 2, hours: 2 })
    await book(a, other.id, lights.units[0]!.id)
    await confirm(a, other.id)
    const clash = await a.event({ inHours: 4, hours: 2 })
    await book(a, clash.id, pa.units[0]!.id)
    await expect(confirm(a, clash.id)).rejects.toMatchObject({ code: 'gear_conflicts' })
    void cable

    // It cannot be restored, and its name is not marked twice.
    await expect(restoreEvent(a.owner, await ref(a, e.id))).rejects.toMatchObject({ code: 'status_step' })
    const { calledOffAt } = await read(a, e.id)
    await callOffEvent(a.owner, { ...(await ref(a, e.id)), gearBack: local(hoursFromNow(5)) })
    expect(await read(a, e.id)).toMatchObject({ name: 'Concert (called off)', calledOffAt })
  })

  test('called off is for good: no later start, no new shift, and no restoring once the truck is back and it is cancelled', async () => {
    const { e, pa } = await concert(a)
    await callOffEvent(a.owner, { ...(await ref(a, e.id)), gearBack: local(hoursFromNow(4)) })
    const [start, end] = [hoursFromNow(26), hoursFromNow(29)].map(local) as [LocalTime, LocalTime]
    const [pastStart, pastEnd] = [hoursFromNow(-5), hoursFromNow(-2)].map(local) as [LocalTime, LocalTime]
    await expect(saveMove(a.owner, moveInput(await planOf(a, e.id), start))).rejects.toMatchObject({ constraint: 'events_called_off' })
    await expect(addShift(a.owner, { eventId: e.id, name: 'Load-out', start, end })).rejects.toMatchObject({ code: 'event_called_off' })
    await expect(addShift(a.owner, { eventId: e.id, name: 'Past', start: pastStart, end: pastEnd })).rejects.toMatchObject({ code: 'event_called_off' })

    await cancelEvent(a.owner, { ...(await ref(a, e.id)), gearIsHere: true })
    const next = await a.event({ inHours: 1, hours: 2 })
    await book(a, next.id, pa.units[0]!.id)
    await confirm(a, next.id)
    await expect(restoreEvent(a.owner, await ref(a, e.id))).rejects.toMatchObject({ code: 'event_called_off' })
    await expect(a.run((tx) => tx.update(events).set({ status: 'tentative' }).where(eq(events.id, e.id)))).rejects.toMatchObject({ constraint: 'events_called_off' })
  })

  test('wherever it is listed it only waits for its gear, until that is back', async () => {
    const c = await makeCompany()
    const { e, pa } = await concert(c)
    const seen = async () => {
      const upcoming = (await listEvents(c.owner, { view: 'upcoming' })).events.find((x) => x.id === e.id)
      const [month] = await eventsBetween(c.owner, hoursFromNow(-24), hoursFromNow(24), {})
      const home = (await getNextEvents(c.owner)).find((x) => x.id === e.id)
      const [booking] = (await getItem(c.owner, pa.id))!.bookings
      return [upcoming?.mark, month!.mark, home?.mark, booking?.calledOff]
    }
    expect(await seen()).toEqual([null, null, null, false])
    await callOffEvent(c.owner, { ...(await ref(c, e.id)), gearBack: local(hoursFromNow(4)) })
    expect(await seen()).toEqual(['gearStillOut', 'gearStillOut', 'gearStillOut', true])
    expect((await eventPage(c.owner, e.id)).mark).toBe('gearStillOut')

    // Gear that breaks needs no other unit: it goes nowhere any more.
    await c.run((tx) => tx.update(equipmentUnits).set({ status: 'out_of_service' }).where(eq(equipmentUnits.id, pa.units[0]!.id)))
    expect((await listEvents(c.owner, { view: 'upcoming' })).events[0]).toMatchObject({ id: e.id, gear_problem: false })
    expect((await getAttention(c.owner)).flatMap((x) => x.causes)).toEqual([])

    // All of its gear came back sooner: it stays open until the time that was entered, but nothing is out any more.
    await c.run((tx) => tx.delete(eventBulkItems).where(eq(eventBulkItems.eventId, e.id)))
    await c.run((tx) => tx.update(eventUnits).set({ ownGearOutAt: hoursFromNow(-2), ownGearBackAt: hoursFromNow(-1) }).where(eq(eventUnits.eventId, e.id)))
    expect(await seen()).toEqual(['calledOff', 'calledOff', 'calledOff', undefined])
    expect((await eventPage(c.owner, e.id)).mark).toBe('calledOff')

    await past(c, e.id, { startsAt: hoursFromNow(-1), endsAt: hoursFromNow(-0.5), gearBackAt: hoursFromNow(-0.5) })
    expect(await seen()).toEqual([undefined, 'calledOff', undefined, undefined])
    expect((await listEvents(c.owner, { view: 'past' })).events[0]).toMatchObject({ id: e.id, mark: 'calledOff' })
  })

  test('a long name still fits the edit form, and a wrong year is refused', async () => {
    const { e } = await concert(a)
    await past(a, e.id, { name: 'x'.repeat(195) })
    await expect(callOffEvent(a.owner, { ...(await ref(a, e.id)), gearBack: local(hoursFromNow(24 * 400)) })).rejects.toMatchObject({ code: 'time_too_long' })
    await callOffEvent(a.owner, { ...(await ref(a, e.id)), gearBack: local(hoursFromNow(5)) })
    const { name, place } = await eventForm(a.owner, e.id)
    expect(name).toMatch(/^x+… \(called off\)$/)
    expect(checkDetails({ name, place, address: '', notes: '' })).toEqual({})
  })

  test('its gear can still come back earlier or later', async () => {
    const { e } = await concert(a)
    await callOffEvent(a.owner, { ...(await ref(a, e.id)), gearBack: local(hoursFromNow(4)) })
    for (const back of [hoursFromNow(6), hoursFromNow(2)]) {
      const plan = await planOf(a, e.id)
      await saveEdit(a.owner, editInput(plan, { end: local(back), gearBack: local(back) }))
      expect(await read(a, e.id)).toMatchObject({ endsAt: back, gearBackAt: back })
    }
  })

  test('an event that has started keeps its start', async () => {
    const { units } = await a.unitItem()
    const e = await a.event({ inHours: -2, hours: 6 })
    await book(a, e.id, units[0]!.id)
    await confirm(a, e.id)
    await callOffEvent(a.owner, { ...(await ref(a, e.id)), gearBack: local(hoursFromNow(1)) })
    expect((await read(a, e.id)).startsAt).toEqual(e.startsAt)
  })

  test('gear with the event\'s times that is back already is not booked again; equal lines become one', async () => {
    const [unit, cable] = [await a.unitItem('Amp', 1), await a.bulkItem('Cable', 10)]
    const e = await a.event({ inHours: -6, hours: 5 }) // its own gear times have passed
    await book(a, e.id, unit.units[0]!.id)
    await bookBulk(a, e.id, cable.id, 2, [hoursFromNow(-3), hoursFromNow(2)])
    await bookBulk(a, e.id, cable.id, 3, [hoursFromNow(-3), hoursFromNow(3)])
    await confirm(a, e.id)
    await callOffEvent(a.owner, { ...(await ref(a, e.id)), gearBack: local(hoursFromNow(1)) })
    const page = await eventPage(a.owner, e.id)
    expect(page.ownTimes).toMatchObject([{ name: 'Amp', from: e.gearOutAt, to: e.gearBackAt }, { name: 'Cable', quantity: 5 }])
  })

  test('refused: a time that has passed, a time when the gear is promised elsewhere, and an event with no gear out', async () => {
    const { e, pa } = await concert(a)
    const next = await a.event({ name: 'Next one', inHours: 6, hours: 2 })
    await book(a, next.id, pa.units[0]!.id)
    await confirm(a, next.id)
    const r = await ref(a, e.id)
    await expect(callOffEvent(a.owner, { ...r, gearBack: local(hoursFromNow(-1)) })).rejects.toMatchObject({ code: 'gear_back_in_past' })
    await expect(callOffEvent(a.owner, { ...r, gearBack: local(hoursFromNow(7)) })).rejects.toMatchObject({ code: 'gear_conflicts', details: { clashes: [{ otherEventName: 'Next one' }] } })
    expect((await read(a, e.id)).name).toBe('Concert')
    const later = await a.event()
    await confirm(a, later.id)
    await expect(callOffEvent(a.owner, { ...(await ref(a, later.id)), gearBack: local(hoursFromNow(1)) })).rejects.toMatchObject({ code: 'reload' })
  })
})

describe('open events', () => {
  test('app.open_events() agrees with the closing time of each event, whatever keeps it open', async () => {
    const c = await makeCompany()
    const [unit, cable] = [await c.unitItem('Amp', 1), await c.bulkItem()]
    const past = (name: string) => c.event({ name, inHours: -30 })
    await past('closed')
    await c.event({ name: 'gear out' })
    await c.shift(await past('shift ahead'), { startsAt: hoursFromNow(1), endsAt: hoursFromNow(2) })
    await book(c, (await past('unit out')).id, unit.units[0]!.id, [hoursFromNow(-30), hoursFromNow(1)])
    await bookBulk(c, (await past('cable out')).id, cable.id, 1, [hoursFromNow(-30), hoursFromNow(1)])
    const cancelled = await c.event({ name: 'cancelled' })
    await cancelEvent(c.owner, { ...(await ref(c, cancelled.id)), gearIsHere: false })
    const names = (condition: SQL) => c.run((tx) => rows<{ name: string }>(tx, sql`select name from events where ${condition} order by name`)).then((r) => r.map((e) => e.name))
    const open = await names(sql`id in (select app.open_events())`)
    expect(open).toEqual(['cable out', 'cancelled', 'gear out', 'shift ahead', 'unit out'])
    expect(open).toEqual(await names(sql`app.event_closes_at(id) > now()`))
    expect((await listEvents(c.owner, { view: 'past' })).events.map((e) => e.name)).toEqual(['closed'])
  })
})

describe('restoring', () => {
  test('comes back as tentative; a yes is asked again at the next confirmation, a no stays', async () => {
    const e = await a.event()
    const s = await a.shift(e)
    const [yes, no] = [await a.person(), await a.person()]
    for (const p of [yes, no]) await assign(a, e.id, s.id, p.id)
    await confirm(a, e.id)
    await answer(a, s.id, yes.id, 'accepted')
    await answer(a, s.id, no.id, 'declined')
    await cancelEvent(a.owner, { ...(await ref(a, e.id)), gearIsHere: false })
    expect((await restoreEvent(a.owner, await ref(a, e.id))).told).toBe(0)
    expect((await read(a, e.id)).status).toBe('tentative')
    expect(Object.fromEntries((await responses(a, e.id)).map((r) => [r.employeeId, r.response]))).toEqual({ [yes.id]: 'pending', [no.id]: 'declined' })
    expect((await confirm(a, e.id)).told).toBe(1)
    expect((await messagesTo(a, e.id, yes.id)).map((m) => m.kind)).toEqual(['assigned', 'cancelled', 'asked_again'])
    await expect(restoreEvent(a.owner, await ref(a, e.id))).rejects.toMatchObject({ code: 'status_step' })
  })
  test('not after it would have closed; a shift that is still ahead keeps it open', async () => {
    const e = await a.event()
    const s = await a.shift(e, { startsAt: hoursFromNow(2), endsAt: hoursFromNow(3) })
    await cancelEvent(a.owner, { ...(await ref(a, e.id)), gearIsHere: false })
    await past(a, e.id, { gearOutAt: hoursFromNow(-9), startsAt: hoursFromNow(-9), endsAt: hoursFromNow(-5), gearBackAt: hoursFromNow(-5) })
    await restoreEvent(a.owner, await ref(a, e.id))
    await cancelEvent(a.owner, { ...(await ref(a, e.id)), gearIsHere: false })
    await a.run((tx) => tx.delete(eventShifts).where(eq(eventShifts.id, s.id)))
    await expect(restoreEvent(a.owner, await ref(a, e.id))).rejects.toMatchObject({ code: 'restore_too_late' })
  })
})

describe('a finished event', () => {
  test('only its notes can still be changed', async () => {
    const e = await a.event()
    await confirm(a, e.id)
    await past(a, e.id, { gearOutAt: hoursFromNow(-9), startsAt: hoursFromNow(-9), endsAt: hoursFromNow(-5), gearBackAt: hoursFromNow(-5) })
    const plan = await planOf(a, e.id)
    await expect(saveEdit(a.owner, editInput(plan))).rejects.toMatchObject({ code: 'event_closed' })
    await expect(saveMove(a.owner, moveInput(plan, days(plan, 60)))).rejects.toMatchObject({ code: 'event_closed' })
    await saveNotes(a.owner, { ...(await ref(a, e.id)), notes: 'Went well' })
    expect((await read(a, e.id)).notes).toBe('Went well')
  })
})

describe('editing', () => {
  test('a line of pieces that comes to have the same times as another becomes one with it', async () => {
    const cable = await a.bulkItem('Cable', 5)
    const e = await a.event({ hours: 10 })
    const [out, later] = [minutes(e.startsAt, -60), minutes(e.gearBackAt, 60)]
    await bookBulk(a, e.id, cable.id, 2, [out, e.gearBackAt])
    await bookBulk(a, e.id, cable.id, 3, [out, later])
    await confirm(a, e.id)
    const plan = await planOf(a, e.id)
    await saveEdit(a.owner, editInput(plan, { end: local(later) })) // the first follows the event's gear back
    expect((await eventPage(a.owner, e.id)).ownTimes).toMatchObject([{ name: 'Cable', quantity: 5, from: out, to: later }])
  })
  test('a later end takes gear back and whatever was equal to it along; other shifts and yes answers stay', async () => {
    const { units } = await a.unitItem('Spare', 2)
    const e = await a.event({ hours: 10 })
    const [whole, own] = [await a.shift(e, { name: 'Whole event' }), await a.shift(e, { name: 'Morning', endsAt: minutes(e.startsAt, 60) })]
    await book(a, e.id, units[0]!.id, [minutes(e.startsAt, 30), e.gearBackAt])
    await book(a, e.id, units[1]!.id, [minutes(e.startsAt, 30), minutes(e.startsAt, 90)])
    const [p, q] = [await a.person({ fullName: 'Whole' }), await a.person({ fullName: 'Morning' })]
    await assign(a, e.id, whole.id, p.id)
    await assign(a, e.id, own.id, q.id)
    await confirm(a, e.id)
    await answer(a, whole.id, p.id, 'accepted')
    await answer(a, own.id, q.id, 'accepted')

    const input = editInput(await planOf(a, e.id), { end: local(minutes(e.endsAt, 60)) })
    expect(input.items).toHaveLength(2)
    expect(await tryEditTimes(a.owner, input)).toMatchObject({ askAgain: 1, refused: false, told: [{ name: 'Whole', sms: true }] })
    expect((await saveEdit(a.owner, input)).told).toBe(1)
    const plan = await planOf(a, e.id)
    expect(new Date(plan.gearBack)).toEqual(minutes(e.gearBackAt, 60))
    expect(plan.items.map((i) => [i.name.split(' (')[0], new Date(i.to)])).toEqual(expect.arrayContaining([['Whole event', minutes(e.gearBackAt, 60)], ['Morning', minutes(e.startsAt, 60)], ['Spare', minutes(e.gearBackAt, 60)], ['Spare', minutes(e.startsAt, 90)]]))
    expect(Object.fromEntries((await responses(a, e.id)).map((r) => [r.employeeId, r.response]))).toEqual({ [p.id]: 'pending', [q.id]: 'accepted' })
  })

  test('one that is unticked stays; the event\'s own times alone tell nobody', async () => {
    const e = await a.event()
    const s = await a.shift(e, { name: 'Whole event' })
    const p = await a.person()
    await assign(a, e.id, s.id, p.id)
    await confirm(a, e.id)
    const plan = await planOf(a, e.id)
    const t = proposeEdit(plan, { start: local(e.startsAt), end: local(minutes(e.endsAt, 60)) }, new Date(), new Set([s.id]))
    expect((await saveEdit(a.owner, { ...editInput(plan), ...toInput(plan, t, zone, t.follow) })).told).toBe(0)
    expect(new Date((await planOf(a, e.id)).items[0]!.to)).toEqual(e.endsAt)
  })

  test('a new place is told, new notes are not', async () => {
    const e = await a.event()
    const s = await a.shift(e)
    const p = await a.person()
    await assign(a, e.id, s.id, p.id)
    await confirm(a, e.id)
    await saveEdit(a.owner, editInput(await planOf(a, e.id), {}, { notes: 'Bring tape' }))
    expect(await messagesTo(a, e.id, p.id)).toHaveLength(1)
    await saveEdit(a.owner, editInput(await planOf(a, e.id), {}, { place: 'Hall 2' }))
    expect((await messagesTo(a, e.id, p.id)).at(-1)).toMatchObject({ kind: 'location_changed', isUrgent: false })
  })

  test('two managers at once: the second is refused; crew and gear added meanwhile do not matter', async () => {
    const e = await a.event()
    const form = editInput(await planOf(a, e.id), {}, { name: 'First' })
    const s = await a.shift(e)
    await assign(a, e.id, s.id, (await a.person()).id)
    await book(a, e.id, (await a.unitItem()).units[0]!.id)
    const results = await Promise.allSettled([saveEdit(a.owner, form), saveEdit(a.owner, { ...form, name: 'Second' })])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'reload' } })
  })

  test('a shift that changed since the form was opened is not overwritten', async () => {
    const e = await a.event()
    const s = await a.shift(e)
    const form = editInput(await planOf(a, e.id), { end: local(minutes(e.endsAt, 60)) })
    await a.run((tx) => tx.update(eventShifts).set({ startsAt: minutes(e.startsAt, -30) }).where(eq(eventShifts.id, s.id)))
    await expect(saveEdit(a.owner, form)).rejects.toMatchObject({ code: 'reload' })
  })

  test('gear back can come earlier to free gear, but not before now; the zone only changes by moving', async () => {
    const e = await a.event({ inHours: -3, hours: 1, gearBackAt: hoursFromNow(5) })
    await book(a, e.id, (await a.unitItem()).units[0]!.id)
    await confirm(a, e.id)
    const plan = await planOf(a, e.id)
    await expect(saveEdit(a.owner, editInput(plan, { gearBack: local(hoursFromNow(-1)) }))).rejects.toMatchObject({ code: 'gear_back_in_past' })
    await expect(saveEdit(a.owner, { ...editInput(plan), timeZone: 'Europe/London' })).rejects.toMatchObject({ code: 'invalid' })
    const earlier = hoursFromNow(1)
    await saveEdit(a.owner, editInput(plan, { gearBack: local(earlier) }))
    expect((await read(a, e.id)).gearBackAt).toEqual(earlier)
  })
})

describe('moving', () => {
  test('by a week: event, gear and shifts together, one message each, every yes asked again', async () => {
    const { units } = await a.unitItem()
    const e = await a.event()
    const [one, two] = [await a.shift(e, { startsAt: minutes(e.startsAt, -120), endsAt: e.startsAt }), await a.shift(e, { name: 'Show' })]
    await book(a, e.id, units[0]!.id, [minutes(e.startsAt, -300), minutes(e.startsAt, -60)])
    const p = await a.person()
    for (const s of [one, two]) await assign(a, e.id, s.id, p.id)
    await confirm(a, e.id)
    for (const s of [one, two]) await answer(a, s.id, p.id, 'accepted')
    const plan = await planOf(a, e.id)
    const input = moveInput(plan, days(plan, 7))
    expect(await tryMove(a.owner, input)).toMatchObject({ askAgain: 1, told: [{ sms: true }], clashes: [] })
    expect((await planOf(a, e.id)).start).toBe(plan.start)
    expect((await saveMove(a.owner, input)).told).toBe(1)
    const after = await planOf(a, e.id)
    const week = (s: string) => addLocal(toLocal(new Date(s), zone), localShift('2000-01-01T00:00', '2000-01-08T00:00'))
    for (const k of ['start', 'end', 'gearOut', 'gearBack'] as const) expect(toLocal(new Date(after[k]), zone)).toBe(week(plan[k]))
    expect(after.items.map((i) => toLocal(new Date(i.from), zone))).toEqual(plan.items.map((i) => week(i.from)))
    expect((await responses(a, e.id)).map((r) => r.response)).toEqual(['pending', 'pending'])
    expect((await messagesTo(a, e.id, p.id)).at(-1)!.data.changes).toHaveLength(2)
  })

  test('a conflict on a confirmed event changes nothing and names item, event and window; on a tentative one it is a warning', async () => {
    const { units } = await a.unitItem('Desk', 1)
    const [e, holder] = [await a.event(), await a.event({ name: 'Next week', inHours: 24 * 37 })]
    for (const x of [e, holder]) await book(a, x.id, units[0]!.id)
    const s = await a.shift(e)
    await confirm(a, holder.id)
    const tentative = await planOf(a, e.id)
    expect(await tryMove(a.owner, moveInput(tentative, days(tentative, 7)))).toMatchObject({ refused: false, clashes: [{ problem: 'booked', otherEventName: 'Next week' }] })
    await confirm(a, e.id)
    const plan = await planOf(a, e.id)
    const input = moveInput(plan, days(plan, 7))
    expect(await tryMove(a.owner, input)).toMatchObject({ refused: true, clashes: [{ itemName: 'Desk' }] })
    await expect(saveMove(a.owner, input)).rejects.toMatchObject({ code: 'gear_conflicts', details: { clashes: [{ itemName: 'Desk', otherEventName: 'Next week', otherOutAt: holder.gearOutAt }] } })
    expect(await planOf(a, e.id)).toEqual(plan)
    void s
  })

  test('gear that left while the form was open is not freed unseen: the server goes by its own clock', async () => {
    const { units } = await a.unitItem('Truck', 2)
    const leaves = minutes(hoursFromNow(0), -2)
    const e = await a.event({ inHours: 3, gearOutAt: leaves })
    await book(a, e.id, units[0]!.id)
    await book(a, e.id, units[1]!.id, [leaves, hoursFromNow(5)])
    await confirm(a, e.id)
    const plan = await planOf(a, e.id)
    const opened = minutes(leaves, -1)
    const stale = moveInput(plan, days(plan, 7), { asOf: opened })
    expect(new Date((await tryMove(a.owner, stale)).now).getTime()).toBeGreaterThan(leaves.getTime()) // the form goes on with this
    await expect(saveMove(a.owner, stale)).rejects.toMatchObject({ code: 'gear_just_left', details: { now: expect.any(Date) } })
    const edit = (asOf: Date) => editInput(plan, { start: local(minutes(e.startsAt, 60)), gearOut: local(minutes(e.startsAt, 30)) }, { asOf })
    await expect(saveEdit(a.owner, edit(opened))).rejects.toMatchObject({ code: 'gear_just_left' })
    expect(await planOf(a, e.id)).toEqual(plan)
    await saveEdit(a.owner, edit(new Date())) // seen, and still wanted
    await saveMove(a.owner, { ...moveInput(await planOf(a, e.id), days(plan, 7)) })
  })

  test('onto its own old booking, and lines that pass each other halfway', async () => {
    const { units } = await a.unitItem('PA', 1)
    const e = await a.event({ inHours: 24 * 30, hours: 24 })
    await book(a, e.id, units[0]!.id, [e.startsAt, minutes(e.startsAt, 60)])
    await book(a, e.id, units[0]!.id, [minutes(e.startsAt, 120), minutes(e.startsAt, 180)])
    await confirm(a, e.id)
    const plan = await planOf(a, e.id)
    await saveMove(a.owner, moveInput(plan, local(minutes(e.startsAt, 120))))
    expect((await planOf(a, e.id)).items.map((i) => new Date(i.from))).toEqual([minutes(e.startsAt, 120), minutes(e.startsAt, 240)])
  })

  test('a shift or own gear time added since the form was opened means reload; a line with the event\'s times does not', async () => {
    const { units } = await a.unitItem('Any', 3)
    const e = await a.event()
    const form = async () => { const plan = await planOf(a, e.id); return moveInput(plan, days(plan, 1)) }
    let input = await form()
    await book(a, e.id, units[0]!.id)
    await saveMove(a.owner, input)
    input = await form()
    await a.shift(e)
    await expect(saveMove(a.owner, input)).rejects.toMatchObject({ code: 'reload' })
    input = await form()
    await book(a, e.id, units[1]!.id, [e.startsAt, e.endsAt])
    await expect(saveMove(a.owner, input)).rejects.toMatchObject({ code: 'reload' })
  })

  test('a running event: what happened stays to the microsecond, the crew of a running shift are not disturbed', async () => {
    const { units } = await a.unitItem('Mixer', 3)
    const e = await a.event({ inHours: -5, hours: 10 })
    const [running, ahead] = [await a.shift(e, { startsAt: hoursFromNow(-1), endsAt: hoursFromNow(2) }), await a.shift(e, { startsAt: hoursFromNow(3), endsAt: hoursFromNow(4) })]
    await book(a, e.id, units[0]!.id)
    const line = await book(a, e.id, units[1]!.id, [hoursFromNow(-2), e.gearBackAt])
    await a.run((tx) => tx.execute(sql`update event_units set own_gear_out_at = now() - interval '61 minutes 7.123456 seconds' where id = ${line.id}`)) // "Swap from now"
    const [now, later] = [await a.person(), await a.person()]
    await assign(a, e.id, running.id, now.id)
    await assign(a, e.id, ahead.id, later.id)
    await confirm(a, e.id)
    await answer(a, running.id, now.id, 'accepted')
    const plan = await planOf(a, e.id)
    expect(plan.items.find((i) => i.ids[0] === line.id)!.from).not.toMatch(/000Z$/)
    expect((await saveMove(a.owner, moveInput(plan, days(plan, 1)))).told).toBe(1)
    const after = await planOf(a, e.id)
    expect(after.gearOut).toBe(plan.gearOut)
    const [was, is] = [plan, after].map((p) => p.items.find((i) => i.ids[0] === line.id)!)
    expect(is!.from).toBe(was!.from)
    expect(is!.to).not.toBe(was!.to)
    expect(after.items.find((i) => i.key === running.id)).toEqual(plan.items.find((i) => i.key === running.id))
    expect((await responses(a, e.id)).find((r) => r.shiftId === running.id)!.response).toBe('accepted')
  })

  test('a ticked shift that had started moves, and its crew are asked again', async () => {
    const e = await a.event({ inHours: -1, hours: 4 })
    const s = await a.shift(e)
    const p = await a.person()
    await assign(a, e.id, s.id, p.id)
    await confirm(a, e.id)
    await answer(a, s.id, p.id, 'accepted')
    const plan = await planOf(a, e.id)
    await saveMove(a.owner, moveInput(plan, days(plan, 7), { ticked: [s.id] }))
    expect((await responses(a, e.id))[0]!.response).toBe('pending')
  })

  test('to another time zone: 18:00 stays 18:00 everywhere', async () => {
    const start = toInstant('2031-06-11T18:00', zone)
    const e = await a.event({ startsAt: start, endsAt: minutes(start, 180) })
    await a.shift(e, { startsAt: minutes(start, -60) })
    const plan = await planOf(a, e.id)
    await saveMove(a.owner, moveInput(plan, { local: '2031-06-11T18:00' }, { timeZone: 'Asia/Tokyo' }))
    const after = await planOf(a, e.id)
    expect([after.timeZone, after.start, after.items[0]!.from]).toEqual(['Asia/Tokyo', '2031-06-11T09:00:00.000000Z', '2031-06-11T08:00:00.000000Z'])
    await expect(saveMove(a.owner, { ...moveInput(after, { local: '2031-06-11T18:00' }), timeZone: 'Mars/Base' })).rejects.toMatchObject({ code: 'invalid' })
  })

  test('a unit that is out of service may move along, a retired one may not', async () => {
    const { units } = await a.unitItem('Old amp', 1)
    const e = await a.event({ inHours: -4, hours: 1, gearBackAt: hoursFromNow(-2) })
    await a.shift(e, { startsAt: hoursFromNow(1), endsAt: hoursFromNow(2) }) // keeps the event open
    await book(a, e.id, units[0]!.id)
    await confirm(a, e.id)
    const status = (s: string) => a.run((tx) => tx.execute(sql`update equipment_units set status = ${s} where id = ${units[0]!.id}`))
    await status('retired') // allowed: its booking is over
    const plan = await planOf(a, e.id)
    await expect(saveMove(a.owner, moveInput(plan, days(plan, 7)))).rejects.toMatchObject({ code: 'gear_conflicts', details: { clashes: [{ itemName: 'Old amp', problem: 'not_in_service' }] } })

    const ahead = await a.event()
    await status('in_service')
    await book(a, ahead.id, units[0]!.id)
    await confirm(a, ahead.id)
    await status('out_of_service')
    const p2 = await planOf(a, ahead.id)
    expect((await tryMove(a.owner, moveInput(p2, days(p2, 1)))).refused).toBe(false)
    await saveMove(a.owner, moveInput(p2, days(p2, 1)))
  })

  test('an overlap at the new times is shown first, and must be seen', async () => {
    const [e, other] = [await a.event(), await a.event({ name: 'Next day', inHours: 24 * 31 })]
    const [s, o] = [await a.shift(e), await a.shift(other)]
    const p = await a.person({ fullName: 'Mila Twice' })
    await assign(a, e.id, s.id, p.id)
    await assign(a, other.id, o.id, p.id)
    const plan = await planOf(a, e.id)
    const start = local(other.startsAt)
    const { overlaps } = await tryMove(a.owner, moveInput(plan, start))
    expect(overlaps.map((x) => [x.employeeName, x.other.eventName])).toEqual([['Mila Twice', 'Next day']])
    await expect(saveMove(a.owner, moveInput(plan, start))).rejects.toMatchObject({ code: 'overlap_needs_confirmation' })
    await saveMove(a.owner, moveInput(plan, start, { allowed: overlaps.map((x) => x.key) }))
    expect((await eventPage(a.owner, e.id)).overlaps).toEqual([]) // allowed, so it is no longer listed
  })
})

describe('an event with a wrong year, from before the app refused it', () => {
  test('opens everywhere when its end is in the year 10000 of world time, and can be edited and cancelled', async () => {
    const c = await makeCompany('Far years')
    const [far, late] = [new Date('+010000-01-01T04:00:00Z'), new Date('+010000-01-01T06:00:00Z')]
    const make = async (timeZone: string) => {
      const [mic, person] = [await c.unitItem('Mic', 1), await c.person()]
      const e = await c.event({ timeZone })
      const shift = await c.shift(e)
      await assign(c, e.id, shift.id, person.id)
      await book(c, e.id, mic.units[0]!.id, [e.startsAt, e.endsAt])
      await confirm(c, e.id)
      const until = (at: Date) => at.toISOString().slice(1).replace(/^0/, '') // PostgreSQL knows no sign before a year
      await c.run(async (tx) => {
        await tx.execute(sql`update events set ends_at = ${until(far)}, gear_back_at = ${until(late)} where id = ${e.id}`)
        await tx.execute(sql`update event_shifts set ends_at = ${until(far)} where id = ${shift.id}`)
        await tx.execute(sql`update event_units set own_gear_back_at = ${until(late)} where event_id = ${e.id}`)
      })
      return { e, person, mic }
    }
    for (const timeZone of ['America/New_York', zone]) { // there still 31 December 9999, here New Year
      const { e, person, mic } = await make(timeZone)
      expect((await listEvents(c.owner, { view: 'upcoming' })).events.find((x) => x.id === e.id)).toMatchObject({ ends_at: far })
      expect(await eventPage(c.owner, e.id)).toMatchObject({ ends_at: far, gear_back_at: late })
      expect((await getNextEvents(c.owner)).every((x) => !Number.isNaN(+x.endsAt))).toBe(true)
      expect((await getPerson(c.owner, person.id)).shifts[0]).toMatchObject({ ends_at: far })
      expect((await getItem(c.owner, mic.id))!.bookings[0]).toMatchObject({ gearBackAt: late })
      expect((await getCrew(c.owner, e.id)).shifts[0]).toMatchObject({ endsAt: far })
      const plan = await planOf(c, e.id)
      expect([plan.end, plan.gearBack, plan.items.at(-1)!.to].map((at) => +new Date(at))).toEqual([+far, +late, +late])

      const soon = writeLocalTime(new Date(+e.startsAt + 3_600_000), timeZone)
      await saveEdit(c.owner, editInput(plan, { end: soon, gearBack: soon }))
      expect(await read(c, e.id)).toMatchObject({ endsAt: new Date(+e.startsAt + 3_600_000) })
    }
    const { e } = await make(zone)
    await cancelEvent(c.owner, { ...(await ref(c, e.id)), gearIsHere: false })
    expect((await read(c, e.id)).status).toBe('cancelled')
    expect(await eventPage(c.owner, e.id)).toMatchObject({ status: 'cancelled', ends_at: far })
  })
})

describe('browsing', () => {
  test('open, past, cancelled and search', async () => {
    const c = await makeCompany()
    const make = async (name: string, over: Parameters<Company['event']>[0] = {}) => (await c.event({ name, ...over })).id
    await make('Later', { inHours: 200 })
    await make('Running', { inHours: -2, hours: 4, locationName: 'Дом на култура' })
    await make('Old', { inHours: -48 })
    await make('Older', { inHours: -96 })
    const off = await make('Called away', { inHours: 100 })
    await cancelEvent(c.owner, { ...(await ref(c, off)), gearIsHere: false })
    const names = async (o: Parameters<typeof listEvents>[1]) => (await listEvents(c.owner, o)).events.map((e) => e.name)
    expect(await names({ view: 'upcoming' })).toEqual(['Running', 'Later'])
    expect(await names({ view: 'upcoming', cancelled: true })).toEqual(['Running', 'Called away', 'Later'])
    expect(await names({ view: 'past' })).toEqual(['Old', 'Older'])
    expect(await names({ view: 'past', search: 'OLDER' })).toEqual(['Older'])
    expect(await names({ view: 'upcoming', search: 'дом' })).toEqual(['Running'])
    expect(await names({ view: 'upcoming', search: '100%' })).toEqual([])
    expect((await eventsBetween(c.owner, hoursFromNow(-50), hoursFromNow(0), {})).map((e) => e.name)).toEqual(['Old', 'Running'])
  })

  test('the last page that has events, for a link to one after it', async () => {
    const c = await makeCompany()
    expect(await lastPage(c.owner, { view: 'upcoming' })).toBe(1)
    await c.run((tx) => tx.insert(events).values(Array.from({ length: PAGE_SIZE + 1 }, (_, i) => ({
      companyId: c.companyId, name: `Gig ${i}`, locationName: 'Hall', timeZone: zone, startsAt: hoursFromNow(50), endsAt: hoursFromNow(53), gearOutAt: hoursFromNow(50), gearBackAt: hoursFromNow(53),
    }))))
    expect((await listEvents(c.owner, { view: 'upcoming', page: 9 })).events).toEqual([])
    expect(await lastPage(c.owner, { view: 'upcoming' })).toBe(2)
    expect((await listEvents(c.owner, { view: 'upcoming', page: 2 })).events).toHaveLength(1)
    expect(await lastPage(c.owner, { view: 'upcoming', search: 'Gig 1' })).toBe(1)
    expect(await lastPage(c.owner, { view: 'past' })).toBe(1)
  })

  test('rows say how the crew stands and whether gear is a problem', async () => {
    const c = await makeCompany()
    const { units } = await c.unitItem('Amp', 1)
    const e = await c.event()
    const s = await c.shift(e)
    const people = [await c.person(), await c.person(), await c.person()]
    for (const p of people) await assign(c, e.id, s.id, p.id)
    await book(c, e.id, units[0]!.id)
    await confirm(c, e.id)
    await answer(c, s.id, people[0]!.id, 'accepted')
    await answer(c, s.id, people[1]!.id, 'declined')
    const row = async () => (await listEvents(c.owner, { view: 'upcoming' })).events[0]
    expect(await row()).toMatchObject({ accepted: 1, waiting: 1, declined: 1, gear_problem: false })
    await withCompany(c.companyId, null, (tx) => tx.execute(sql`update equipment_units set status = 'out_of_service'`))
    expect(await row()).toMatchObject({ gear_problem: true })
  })
})
