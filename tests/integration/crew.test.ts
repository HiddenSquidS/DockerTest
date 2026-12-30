import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { describe, expect, test, vi } from 'vitest'
import { employees, events, eventShifts, shiftAssignments } from '@/db/schema'
import { getAttention } from '@/features/attention/queries'
import { markTold } from '@/features/attention/service'
import type { Overlap } from '@/features/event-crew/overlaps'
import { getCrew } from '@/features/event-crew/queries'
import * as crew from '@/features/event-crew/service'
import { afterTimeChange, crewNow } from '@/features/event-crew/time-change'
import { tryConfirm } from '@/features/events/service'
import { getNextEvents, getSetup } from '@/features/home/queries'
import { AppError } from '@/lib/errors'
import type { Member } from '@/lib/permissions'
import { crewSteps, deleteShiftNow, plus, typed } from './crew-steps'
import { hoursFromNow, makeCompany } from './world'

const overlapsIn = (error: unknown) => {
  expect(error).toMatchObject({ code: 'overlap_needs_confirmation' })
  return (error as AppError).details!.overlaps as Overlap[]
}
const refused = (run: Promise<unknown>) => run.then(() => expect.fail('should have been refused'), (e: unknown) => e)
const was = (s: { name: string; startsAt: Date; endsAt: Date }) => ({ name: s.name, startsAt: s.startsAt, endsAt: s.endsAt })

async function world() {
  const a = await makeCompany()
  const event = await a.event()
  const shift = await a.shift(event)
  const [ana, filip, sara] = [await a.person({ fullName: 'Ana' }), await a.person({ fullName: 'Filip' }), await a.person({ fullName: 'Sara' })]
  return { a, event, shift, ana, filip, sara, ...crewSteps(a) }
}

/** Every service and query of this area, with ids that would work for a manager of the same company */
async function everything(w: Awaited<ReturnType<typeof world>>) {
  const { event, shift, ana, filip } = w
  await w.confirm(event.id)
  await w.assign(shift, [ana])
  const [message] = await w.messagesTo(ana.id)
  const place = { eventId: event.id, shiftId: shift.id, employeeId: ana.id }
  const times = { start: typed(shift.startsAt), end: typed(shift.endsAt) }
  return (m: Member): Record<string, () => Promise<unknown>> => ({
    addShift: () => crew.addShift(m, { eventId: event.id, name: 'X', ...times }),
    changeShift: () => crew.changeShift(m, { eventId: event.id, shiftId: shift.id, name: 'X', ...times, was: was(shift), allowed: [] }),
    deleteShift: () => deleteShiftNow(m, { eventId: event.id, shiftId: shift.id }),
    assign: () => crew.assign(m, { eventId: event.id, places: [{ shiftId: shift.id, employeeId: filip.id, duty: null }], allowed: [] }),
    takeOff: () => crew.takeOff(m, place),
    changeDuty: () => crew.changeDuty(m, { ...place, duty: 'X' }),
    askAgain: () => crew.askAgain(m, { ...place, allowed: [] }),
    recordAnswer: () => crew.recordAnswer(m, { ...place, response: 'declined', was: was(shift), allowed: [] }),
    allowOverlap: () => crew.allowOverlap(m, { ...place, key: 'x' }),
    markTold: () => markTold(m, { notificationIds: [message!.id] }),
    getCrew: () => getCrew(m, event.id),
  })
}

describe('who may do it', () => {
  test('an employee is refused everywhere, a manager of another company finds nothing', async () => {
    const w = await world()
    const calls = await everything(w)
    const other = await makeCompany('Other')
    for (const [name, call] of Object.entries(calls(w.ana.member))) expect([name, await refused(call())]).toMatchObject([name, { code: 'forbidden' }])
    for (const [name, call] of Object.entries(calls(other.owner))) expect([name, await refused(call())]).toMatchObject([name, { code: 'not_found' }])
    await expect(getAttention(w.ana.member)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(getNextEvents(w.ana.member)).rejects.toMatchObject({ code: 'forbidden' })
    await expect(getSetup(w.ana.member)).rejects.toMatchObject({ code: 'forbidden' })
    expect(await getAttention(other.owner, w.event.id)).toEqual([])
    expect(await getNextEvents(other.owner)).toEqual([])
    expect(await w.crewOf(w.shift.id)).toMatchObject([{ employeeId: w.ana.id, response: 'pending', duty: null }])
  })

  test('a manager who is not the owner can plan the crew', async () => {
    const w = await world()
    const { member } = await w.a.person({ role: 'manager' })
    await crew.assign(member, { eventId: w.event.id, places: [{ shiftId: w.shift.id, employeeId: w.ana.id, duty: 'Sound' }], allowed: [] })
    expect(await w.crewOf(w.shift.id)).toMatchObject([{ duty: 'Sound', assignedBy: member.employeeId }])
  })

  test('people of another company, and shifts of another event, are not found', async () => {
    const w = await world()
    const stranger = await (await makeCompany()).person()
    await expect(w.assign(w.shift, [w.ana, stranger])).rejects.toMatchObject({ code: 'not_found' })
    const elsewhere = await w.a.event()
    await expect(w.assign({ ...w.shift, eventId: elsewhere.id }, [w.ana])).rejects.toMatchObject({ code: 'not_found' })
    await expect(deleteShiftNow(w.a.owner, { eventId: elsewhere.id, shiftId: w.shift.id })).rejects.toMatchObject({ code: 'not_found' })
    expect(await w.crewOf(w.shift.id)).toEqual([])
  })

  test('cancelled and closed events are read-only', async () => {
    const w = await world()
    await w.assign(w.shift, [w.ana])
    await w.setStatus(w.event.id, 'cancelled')
    const past = await w.a.event({ inHours: -10, hours: 4 })
    const pastShift = await w.a.shift(past)
    for (const [shift, code] of [[w.shift, 'event_cancelled'], [pastShift, 'event_closed']] as const) {
      const place = { eventId: shift.eventId, shiftId: shift.id, employeeId: w.ana.id }
      const start = typed(shift.startsAt)
      const end = typed(shift.endsAt)
      for (const call of [
        () => crew.addShift(w.a.owner, { eventId: shift.eventId, name: 'X', start, end }),
        () => crew.changeShift(w.a.owner, { eventId: shift.eventId, shiftId: shift.id, name: 'X', start, end, was: was(shift), allowed: [] }),
        () => deleteShiftNow(w.a.owner, place),
        () => w.assign(shift, [w.filip]),
        () => crew.takeOff(w.a.owner, place),
        () => crew.changeDuty(w.a.owner, { ...place, duty: 'X' }),
        () => crew.recordAnswer(w.a.owner, { ...place, response: 'accepted', was: was(shift), allowed: [] }),
      ])
        await expect(call()).rejects.toMatchObject({ code })
    }
    expect(await getCrew(w.a.owner, w.event.id)).toMatchObject({ readOnly: 'cancelled', candidates: [], shifts: [{ crew: [{ name: 'Ana' }] }] })
    expect((await getCrew(w.a.owner, past.id)).readOnly).toBe('closed')
  })
})

describe('shifts', () => {
  test('are saved on the clock of the event, and may lie outside its gear times', async () => {
    const { a, event } = await world()
    const { shiftId } = await crew.addShift(a.owner, { eventId: event.id, name: 'Load', start: { local: '2027-07-01T08:00' }, end: { local: '2027-07-01T12:00' } })
    const [saved] = await a.run((tx) => tx.select().from(eventShifts).where(eq(eventShifts.id, shiftId)))
    expect(saved).toMatchObject({ startsAt: new Date('2027-07-01T06:00Z'), endsAt: new Date('2027-07-01T10:00Z') })
    await expect(crew.addShift(a.owner, { eventId: event.id, name: 'X', start: { local: '2027-07-01T08:00' }, end: { local: '2027-07-01T08:00' } })).rejects.toMatchObject({ code: 'shift_times_order' })
    await expect(crew.addShift(a.owner, { eventId: event.id, name: 'X', start: { local: '2027-03-28T02:30' }, end: { local: '2027-03-28T08:00' } })).rejects.toMatchObject({ code: 'local_time_missing' })
  })

  test('two managers change the same shift: the second is told to reload', async () => {
    const { a, event, shift } = await world()
    const save = (name: string, start: Date, seen = was(shift)) =>
      crew.changeShift(a.owner, { eventId: event.id, shiftId: shift.id, name, start: typed(start), end: typed(shift.endsAt), was: seen, allowed: [] })
    const results = await Promise.allSettled([save('One', plus(shift.startsAt, 1)), save('Two', plus(shift.startsAt, 2))])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { code: 'reload' } })
    await deleteShiftNow(a.owner, { eventId: event.id, shiftId: shift.id })
    await expect(save('Three', shift.startsAt)).rejects.toMatchObject({ code: 'not_found' })
  })

  test('a new name alone asks nobody and keeps the exact times', async () => {
    const w = await world()
    const exact = { startsAt: new Date(w.shift.startsAt.getTime() + 12_345), endsAt: w.shift.endsAt }
    const shift = await w.a.shift(w.event, exact)
    await w.assign(shift, [w.ana])
    await w.confirm(w.event.id)
    await w.answer(shift.id, w.ana.id, 'accepted')
    const { told } = await crew.changeShift(w.a.owner, { eventId: w.event.id, shiftId: shift.id, name: 'New name', start: typed(shift.startsAt), end: typed(shift.endsAt), was: was(shift), allowed: [] })
    expect(told).toBe(0)
    expect((await getCrew(w.a.owner, w.event.id)).shifts.find((s) => s.id === shift.id)).toMatchObject({ name: 'New name', ...exact, crew: [{ response: 'accepted' }] })
  })

  // The form shows who will be asked before saving; the database decides when saving. They must agree (BR-13).
  test.each([
    ['ahead, moved', true, [24, 28], [48, 52]],
    ['ahead, longer', true, [24, 28], [24, 30]],
    ['running, ends later', true, [-2, 2], [-2, 4]],
    ['running, postponed', true, [-2, 2], [24, 28]],
    ['over, corrected', true, [-5, -3], [-5, -2]],
    ['over, turns out longer', true, [-5, -3], [-5, 2]],
    ['over, moved ahead', true, [-5, -3], [24, 28]],
    ['tentative', false, [24, 28], [48, 52]],
  ] as const)('the preview of new times is what happens: %s', async (_name, confirmed, old, next) => {
    const w = await world()
    const at = ([from, to]: readonly [number, number]) => ({ startsAt: hoursFromNow(from), endsAt: hoursFromNow(to) })
    const event = await w.a.event({ inHours: -8, hours: 100 })
    const shift = await w.a.shift(event, at(old))
    if (confirmed) await w.confirm(event.id)
    // straight into the table: some of these shifts are over
    await w.a.run((tx) => tx.insert(shiftAssignments).values([w.ana, w.filip, w.sara].map((p) => ({ companyId: w.a.companyId, eventId: event.id, shiftId: shift.id, employeeId: p.id }))))
    if (confirmed) await w.answer(shift.id, w.ana.id, 'accepted')
    await w.answer(shift.id, w.sara.id, 'declined')
    const names = Object.fromEntries([w.ana, w.filip, w.sara].map((p) => [p.id, p.fullName]))
    const before = await w.crewOf(shift.id)
    const count = async () => Object.fromEntries(await Promise.all(before.map(async (p) => [p.employeeId, (await w.messagesTo(p.employeeId)).length] as const)))
    const already = await count()

    const times = at(next)
    const expected = afterTimeChange(before, confirmed, shift, times)
    await crew.changeShift(w.a.owner, { eventId: event.id, shiftId: shift.id, name: shift.name, start: typed(times.startsAt), end: typed(times.endsAt), was: was(shift), allowed: [] })

    const after = await w.crewOf(shift.id)
    const lost = before.filter((p) => p.response === 'accepted' && after.find((x) => x.employeeId === p.employeeId)!.response === 'pending')
    const now = await count()
    const heard = before.filter((p) => now[p.employeeId]! > already[p.employeeId]!)
    expect(expected.askedAgain.map((p) => names[p.employeeId])).toEqual(lost.map((p) => names[p.employeeId]))
    expect([...expected.askedAgain, ...expected.told].map((p) => names[p.employeeId]).sort()).toEqual(heard.map((p) => names[p.employeeId]).sort())
    expect(after.find((p) => p.employeeId === w.sara.id)!.response).toBe('declined')
  })

  test('over when the event was confirmed, then longer: its people are asked after all, and the form says so', async () => {
    const w = await world()
    const running = await w.a.event({ inHours: -8, hours: 100 })
    const shift = await w.a.shift(running, { startsAt: hoursFromNow(-5), endsAt: hoursFromNow(-3) })
    await w.a.run((tx) => tx.insert(shiftAssignments).values({ companyId: w.a.companyId, eventId: running.id, shiftId: shift.id, employeeId: w.ana.id }))
    await w.confirm(running.id)
    expect(await w.crewOf(shift.id)).toMatchObject([{ askedAt: null }])
    const longer = { startsAt: shift.startsAt, endsAt: hoursFromNow(3) }
    expect(afterTimeChange(await w.crewOf(shift.id), true, shift, longer).told).toHaveLength(1)
    const { told } = await crew.changeShift(w.a.owner, { eventId: running.id, shiftId: shift.id, name: shift.name, start: typed(longer.startsAt), end: typed(longer.endsAt), was: was(shift), allowed: [] })
    expect(told).toBe(1)
    expect((await w.messagesTo(w.ana.id)).map((m) => m.kind)).toEqual(['assigned'])
  })

  test('deleting one tells those who were asked and had not declined', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana, w.filip, w.sara])
    await w.answer(w.shift.id, w.sara.id, 'declined')
    expect(await deleteShiftNow(w.a.owner, { eventId: w.event.id, shiftId: w.shift.id })).toEqual({ told: 2 })
    expect((await w.messagesTo(w.ana.id)).map((m) => m.kind)).toEqual(['assigned', 'cancelled'])
    expect((await getCrew(w.a.owner, w.event.id)).shifts).toEqual([])
  })

  test('deleting from a dialog that someone overtook is refused, because it named others', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    const empty = { eventId: w.event.id, shiftId: w.shift.id, was: { ...was(w.shift), crew: [] } }
    await w.assign(w.shift, [w.ana])
    await expect(crew.deleteShift(w.a.owner, empty)).rejects.toMatchObject({ code: 'reload' })
    await expect(crew.deleteShift(w.a.owner, { ...empty, was: { ...empty.was, name: 'Before', crew: crewNow(await w.crewOf(w.shift.id)) } })).rejects.toMatchObject({ code: 'reload' })
    const asked = { ...empty, was: { ...empty.was, crew: crewNow(await w.crewOf(w.shift.id)) } }
    await w.answer(w.shift.id, w.ana.id, 'declined') // now nobody is told
    await expect(crew.deleteShift(w.a.owner, asked)).rejects.toMatchObject({ code: 'reload' })
    expect(await w.crewOf(w.shift.id)).toHaveLength(1)
    const { shifts } = await getCrew(w.a.owner, w.event.id) // what the page shows is what is compared
    expect(await crew.deleteShift(w.a.owner, { ...empty, was: { ...was(shifts[0]!), crew: crewNow(shifts[0]!.crew) } })).toEqual({ told: 0 })
  })

  test('an old shift in the year 0026 can be corrected and deleted', async () => {
    const { a, event } = await world()
    const old = { startsAt: new Date('0026-06-01T18:00:00Z'), endsAt: new Date('0026-06-01T23:00:00Z') }
    for (const name of ['Correct me', 'Delete me']) await a.shift(event, { name, ...old })
    const shown = async (name: string) => (await getCrew(a.owner, event.id)).shifts.find((s) => s.name === name)!
    const [wrong, gone] = [await shown('Correct me'), await shown('Delete me')]
    expect(wrong).toMatchObject(old)
    await crew.changeShift(a.owner, { eventId: event.id, shiftId: wrong.id, name: 'Right', start: typed(event.startsAt), end: typed(event.endsAt), was: was(wrong), allowed: [] })
    expect(await shown('Right')).toMatchObject({ startsAt: event.startsAt })
    await crew.deleteShift(a.owner, { eventId: event.id, shiftId: gone.id, was: { ...was(gone), crew: [] } })
    expect(await shown('Delete me')).toBeUndefined()
  })

  test('a wrong year is refused, but a long shift that is already there can get another name', async () => {
    const { a, event } = await world()
    const year = new Date().getFullYear() + 1
    const add = (start: string, end: string) => crew.addShift(a.owner, { eventId: event.id, name: 'X', start: { local: start }, end: { local: end } })
    await expect(add(`${year + 20}-07-01T08:00`, `${year + 20}-07-01T12:00`)).rejects.toMatchObject({ code: 'time_far_off' })
    await expect(add(`${year}-07-01T08:00`, `${year + 2}-07-01T12:00`)).rejects.toMatchObject({ code: 'time_too_long' })
    const long = await a.shift(event, { endsAt: plus(event.startsAt, 24 * 500) })
    const change = (name: string, end: Date) => crew.changeShift(a.owner, { eventId: event.id, shiftId: long.id, name, start: typed(long.startsAt), end: typed(end), was: was(long), allowed: [] })
    await expect(change('X', plus(long.endsAt, 1))).rejects.toMatchObject({ code: 'time_too_long' })
    await expect(change('Store', long.endsAt)).resolves.toEqual({ told: 0 })
  })
})

describe('assigning', () => {
  test('several people at once; nobody is asked before the event is confirmed', async () => {
    const w = await world()
    expect(await w.assign(w.shift, [w.ana, w.filip])).toEqual({ told: 0 })
    expect(await w.crewOf(w.shift.id)).toMatchObject([{ response: 'pending', askedAt: null }, { response: 'pending', askedAt: null }])
    await w.confirm(w.event.id)
    expect(await w.assign(w.shift, [w.sara])).toEqual({ told: 1 })
    expect((await w.crewOf(w.shift.id)).every((p) => p.askedAt)).toBe(true)
  })

  test('one person on several shifts gets one message', async () => {
    const w = await world()
    const later = await w.a.shift(w.event, { name: 'Show', startsAt: w.shift.endsAt, endsAt: plus(w.shift.endsAt, 3) })
    await w.confirm(w.event.id)
    const places = [{ shiftId: w.shift.id, duty: 'Stage' }, { shiftId: later.id, duty: 'Sound' }].map((p) => ({ ...p, employeeId: w.ana.id }))
    expect(await crew.assign(w.a.owner, { eventId: w.event.id, places, allowed: [] })).toEqual({ told: 1 }) // back-to-back is no overlap
    expect(await w.crewOf(later.id)).toMatchObject([{ duty: 'Sound' }])
  })

  test('refused as a whole: already on it, no longer active, shift over', async () => {
    const w = await world()
    await w.assign(w.shift, [w.ana])
    expect(await refused(w.assign(w.shift, [w.ana, w.filip]))).toMatchObject({ code: 'already_on_shift', details: { people: ['Ana'] } })
    await w.a.run((tx) => tx.update(employees).set({ deactivatedAt: new Date() }).where(eq(employees.id, w.sara.id)))
    expect(await refused(w.assign(w.shift, [w.sara, w.filip]))).toMatchObject({ code: 'employee_inactive', details: { people: ['Sara'] } })
    const running = await w.a.event({ inHours: -5, hours: 10 })
    const over = await w.a.shift(running, { name: 'Early', endsAt: hoursFromNow(-1) })
    expect(await refused(w.assign(over, [w.filip]))).toMatchObject({ code: 'shift_over', details: { shift: 'Early' } })
    expect(await w.crewOf(w.shift.id)).toHaveLength(1)
    const { candidates } = await getCrew(w.a.owner, w.event.id)
    expect(candidates.map((c) => c.name)).toEqual(['Ana', 'Filip', 'Olga Owner'])
  })

  test('the form knows whom the app cannot reach', async () => {
    const w = await world()
    await w.a.person({ fullName: 'Phone only', email: null })
    await w.a.person({ fullName: 'Nothing', email: null, phone: null })
    const reach = async () => Object.fromEntries((await getCrew(w.a.owner, w.event.id)).candidates.map((c) => [c.name, c.reach]))
    vi.stubEnv('SMS_PROVIDER', 'live')
    expect(await reach()).toMatchObject({ Ana: 'normal', 'Phone only': 'sms_only', Nothing: 'none' })
    vi.stubEnv('SMS_PROVIDER', 'off')
    expect(await reach()).toMatchObject({ Ana: 'normal', 'Phone only': 'none', Nothing: 'none' })
    vi.unstubAllEnvs()
  })

  test('two people with one name are told apart: by team, else by phone, and only among those the member sees', async () => {
    const w = await world()
    // Written so that they stand in this order whatever language the database sorts in
    const [one, two] = [await w.a.person({ fullName: 'Ivan  Isti', phone: '+38970111111' }), await w.a.person({ fullName: 'ivan isti', phone: '+38970222222' })]
    const names = async (member = w.a.owner) => (await getCrew(member, w.event.id)).candidates.map((c) => c.name.toLowerCase()).filter((name) => name.startsWith('ivan'))
    expect(await names()).toEqual(['ivan  isti (+389 70 111 111)', 'ivan isti (+389 70 222 222)'])
    const boss = await w.a.person({ fullName: 'Lea' })
    const [sound, light] = [await w.a.team('Sound', [one, boss], [boss]), await w.a.team('Light', [two])]
    await w.a.eventTeam(w.event, sound, light)
    expect(await names()).toEqual(['ivan  isti (sound)', 'ivan isti (light)'])
    expect(await names(await w.a.memberNow(boss))).toEqual(['ivan  isti'])
    await w.assign(w.shift, [one, two])
    expect((await getCrew(w.a.owner, w.event.id)).shifts[0]!.crew.map((c) => c.name)).toEqual(['Ivan  Isti (Sound)', 'ivan isti (Light)'])
    expect((await getCrew(await w.a.memberNow(boss), w.event.id)).shifts[0]!.crew.map((c) => [c.name, c.mine])).toEqual([['Ivan  Isti', true], ['ivan isti', false]])
    expect((await tryConfirm(w.a.owner, { eventId: w.event.id, version: (await w.a.run((tx) => tx.select().from(events).where(eq(events.id, w.event.id))))[0]!.version })).told.map((p) => p.name)).toEqual(['Ivan  Isti (Sound)', 'ivan isti (Light)'])
    expect(await refused(w.assign(w.shift, [one]))).toMatchObject({ details: { people: ['Ivan  Isti (Sound)'] } })
    await w.confirm(w.event.id)
    expect((await getAttention(w.a.owner, w.event.id))[0]!.causes).toMatchObject([{ kind: 'waiting', names: ['Ivan  Isti (Sound)', 'ivan isti (Light)'] }])
  })
})

describe('answers', () => {
  test('are recorded for someone else only once the event is confirmed, and for the times they were asked about', async () => {
    const w = await world()
    await w.assign(w.shift, [w.ana])
    const input = { eventId: w.event.id, shiftId: w.shift.id, employeeId: w.ana.id, response: 'accepted' as const, was: was(w.shift), allowed: [] }
    await expect(crew.recordAnswer(w.a.owner, input)).rejects.toMatchObject({ code: 'event_not_confirmed' })
    await w.confirm(w.event.id)
    await crew.recordAnswer(w.a.owner, input)
    expect((await getCrew(w.a.owner, w.event.id)).shifts[0]!.crew[0]).toMatchObject({ response: 'accepted', recordedBy: 'Olga Owner' })
    await crew.changeShift(w.a.owner, { eventId: w.event.id, shiftId: w.shift.id, name: w.shift.name, start: typed(plus(w.shift.startsAt, 1)), end: typed(w.shift.endsAt), was: was(w.shift), allowed: [] })
    await expect(crew.recordAnswer(w.a.owner, input)).rejects.toMatchObject({ code: 'shift_changed' })
    expect((await getCrew(w.a.owner, w.event.id)).shifts[0]!.crew[0]).toMatchObject({ response: 'pending', askedBecause: 'times_changed' })
  })

  test('ask again: only someone who declined, only until the shift ends, never someone inactive', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana, w.filip])
    const again = (p: { id: string }, shift = w.shift) => crew.askAgain(w.a.owner, { eventId: shift.eventId, shiftId: shift.id, employeeId: p.id, allowed: [] })
    await expect(again(w.ana)).rejects.toMatchObject({ code: 'reload' })
    await w.answer(w.shift.id, w.ana.id, 'declined')
    expect(await again(w.ana)).toEqual({ told: 1 })
    expect((await w.crewOf(w.shift.id)).find((p) => p.employeeId === w.ana.id)).toMatchObject({ response: 'pending', askedBecause: 'asked_again', respondedAt: null, respondedBy: null })
    await expect(again(w.sara)).rejects.toMatchObject({ code: 'not_found' })

    await w.answer(w.shift.id, w.filip.id, 'declined')
    await w.a.run((tx) => tx.update(employees).set({ deactivatedAt: new Date() }).where(eq(employees.id, w.filip.id)))
    await expect(again(w.filip)).rejects.toMatchObject({ code: 'employee_inactive' })

    const running = await w.a.event({ inHours: -5, hours: 10 })
    const early = await w.a.shift(running, { endsAt: hoursFromNow(1) })
    await w.confirm(running.id)
    await w.assign(early, [w.sara])
    await w.answer(early.id, w.sara.id, 'declined')
    await w.a.run((tx) => tx.update(eventShifts).set({ endsAt: hoursFromNow(-1) }).where(eq(eventShifts.id, early.id)))
    await expect(again(w.sara, early)).rejects.toMatchObject({ code: 'shift_over' })
    await crew.takeOff(w.a.owner, { eventId: running.id, shiftId: early.id, employeeId: w.sara.id }) // allowed until the event closes
  })

  test('taking off tells the person, unless they had declined; the job can change without a message', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana, w.filip])
    await w.answer(w.shift.id, w.filip.id, 'declined')
    const place = (p: { id: string }) => ({ eventId: w.event.id, shiftId: w.shift.id, employeeId: p.id })
    await crew.changeDuty(w.a.owner, { ...place(w.ana), duty: 'Lights' })
    expect((await w.crewOf(w.shift.id)).find((p) => p.employeeId === w.ana.id)).toMatchObject({ duty: 'Lights' })
    expect(await crew.takeOff(w.a.owner, place(w.ana))).toEqual({ told: 1 })
    expect(await crew.takeOff(w.a.owner, place(w.filip))).toEqual({ told: 0 })
    await expect(crew.takeOff(w.a.owner, place(w.ana))).rejects.toMatchObject({ code: 'not_found' })
    expect((await w.messagesTo(w.ana.id)).map((m) => m.kind)).toEqual(['assigned', 'removed'])
  })
})

describe('two shifts at the same time (BR-11)', () => {
  /** Ana is on a shift of another event that overlaps with the shift by an hour. */
  async function clash() {
    const w = await world()
    const other = await w.a.event({ name: 'Other job', startsAt: plus(w.shift.endsAt, -1), endsAt: plus(w.shift.endsAt, 3) })
    const otherShift = await w.a.shift(other, { name: 'Load-out' })
    await w.assign(otherShift, [w.ana])
    return { ...w, other, otherShift }
  }

  test('is refused with the other shift, its event and times, and saved once allowed', async () => {
    const w = await clash()
    expect((await getCrew(w.a.owner, w.event.id)).candidates.find((c) => c.name === 'Ana')!.busy).toMatchObject([{ shiftId: w.shift.id, other: { name: 'Load-out', eventName: 'Other job', tentative: true } }])
    const found = overlapsIn(await refused(w.assign(w.shift, [w.ana, w.filip])))
    expect(found).toMatchObject([{ employeeName: 'Ana', shift: { name: 'Set-up' }, other: { name: 'Load-out', eventName: 'Other job', eventStatus: 'tentative', startsAt: w.otherShift.startsAt, endsAt: w.otherShift.endsAt } }])
    expect(await w.crewOf(w.shift.id)).toEqual([]) // nobody was added, Filip neither
    await w.assign(w.shift, [w.ana, w.filip], [found[0]!.key])
    expect(await w.allowedPairs(w.ana.id)).toEqual([{ confirmed_by: w.a.owner.employeeId }])
    // stays marked on both shifts, with who allowed it
    for (const id of [w.event.id, w.other.id])
      expect((await getCrew(w.a.owner, id)).shifts[0]!.crew[0]!.overlaps).toMatchObject([{ allowed: { by: 'Olga Owner' } }])
  })

  test('permission for what the manager saw does not cover a clash that changed meanwhile', async () => {
    const w = await clash()
    const [seen] = overlapsIn(await refused(w.assign(w.shift, [w.ana])))
    await crew.changeShift(w.a.owner, { eventId: w.other.id, shiftId: w.otherShift.id, name: 'Load-out', start: typed(plus(w.otherShift.startsAt, -2)), end: typed(w.otherShift.endsAt), was: was(w.otherShift), allowed: [] })
    const [now] = overlapsIn(await refused(w.assign(w.shift, [w.ana], [seen!.key])))
    expect(now!.key).not.toBe(seen!.key)
    await w.assign(w.shift, [w.ana], [now!.key])
  })

  test('a permission lapses when either shift changes its times, and can be given again', async () => {
    const w = await clash()
    const [found] = overlapsIn(await refused(w.assign(w.shift, [w.ana])))
    await w.assign(w.shift, [w.ana], [found!.key])
    const place = { eventId: w.event.id, shiftId: w.shift.id, employeeId: w.ana.id }
    let seen = w.otherShift
    const move = (end: Date, allowed: string[] = []) =>
      crew.changeShift(w.a.owner, { eventId: w.other.id, shiftId: w.otherShift.id, name: 'Load-out', start: typed(seen.startsAt), end: typed(end), was: was(seen), allowed })
    const next = overlapsIn(await refused(move(plus(seen.endsAt, 1))))
    expect(next).toMatchObject([{ shift: { name: 'Load-out' }, other: { name: 'Set-up' } }])
    await move(plus(seen.endsAt, 1), next.map((o) => o.key))
    seen = { ...seen, endsAt: plus(seen.endsAt, 1) }
    expect((await getCrew(w.a.owner, w.event.id)).shifts[0]!.crew[0]!.overlaps[0]!.allowed).toBeTruthy()

    // Moved without the crew form (moving the whole event, for example): marked as not allowed, and allowed from the list
    await w.a.run((tx) => tx.update(eventShifts).set({ endsAt: plus(seen.endsAt, 1) }).where(eq(eventShifts.id, w.otherShift.id)))
    const [mark] = (await getCrew(w.a.owner, w.event.id)).shifts[0]!.crew[0]!.overlaps
    expect(mark!.allowed).toBeNull()
    await expect(crew.allowOverlap(w.a.owner, { ...place, key: found!.key })).rejects.toMatchObject({ code: 'reload' })
    await crew.allowOverlap(w.a.owner, { ...place, key: mark!.key })
    expect((await getCrew(w.a.owner, w.other.id)).shifts[0]!.crew[0]!.overlaps[0]!.allowed).toMatchObject({ by: 'Olga Owner' })
  })

  test('counts within one step and one event, also when three shifts meet', async () => {
    const w = await world()
    const second = await w.a.shift(w.event, { name: 'Second' })
    const third = await w.a.shift(w.event, { name: 'Third' })
    const places = [w.shift, second, third].map((s) => ({ shiftId: s.id, employeeId: w.ana.id, duty: null }))
    const found = overlapsIn(await refused(crew.assign(w.a.owner, { eventId: w.event.id, places, allowed: [] })))
    expect(found).toHaveLength(3)
    await crew.assign(w.a.owner, { eventId: w.event.id, places, allowed: found.map((o) => o.key) })
    expect(await w.allowedPairs(w.ana.id)).toHaveLength(3)
  })

  test('declined shifts and cancelled events do not count; asking again or recording a yes does', async () => {
    const w = await clash()
    await w.confirm(w.other.id)
    await w.answer(w.otherShift.id, w.ana.id, 'declined')
    await w.assign(w.shift, [w.ana])
    const place = { eventId: w.other.id, shiftId: w.otherShift.id, employeeId: w.ana.id }
    overlapsIn(await refused(crew.askAgain(w.a.owner, { ...place, allowed: [] })))
    const yes = { ...place, response: 'accepted' as const, was: was(w.otherShift) }
    const [found] = overlapsIn(await refused(crew.recordAnswer(w.a.owner, { ...yes, allowed: [] })))
    expect((await w.crewOf(w.otherShift.id))[0]!.response).toBe('declined')
    await crew.recordAnswer(w.a.owner, { ...yes, allowed: [found!.key] })
    await w.setStatus(w.other.id, 'cancelled')
    expect((await getCrew(w.a.owner, w.event.id)).shifts[0]!.crew[0]!.overlaps).toEqual([])
  })
})

describe('at the same moment', () => {
  test('assigning while the event is confirmed: the person is asked exactly once', async () => {
    const w = await world()
    for (let i = 0; i < 6; i++) {
      const event = await w.a.event({ inHours: 1000 + i * 24 })
      const shift = await w.a.shift(event)
      const person = await w.a.person({ fullName: `Person ${randomUUID()}` })
      await Promise.all([w.confirm(event.id), w.assign(shift, [person])])
      expect((await w.crewOf(shift.id))[0]!.askedAt).toBeTruthy()
      expect((await w.messagesTo(person.id)).map((m) => m.kind)).toEqual(['assigned'])
    }
  })

  test('assigning while the shift moves: the person hears of the new times, whoever comes first', async () => {
    const w = await world()
    for (let i = 0; i < 6; i++) {
      const event = await w.a.event({ inHours: 1000 + i * 24 })
      const shift = await w.a.shift(event)
      await w.confirm(event.id)
      const person = await w.a.person()
      const move = () => crew.changeShift(w.a.owner, { eventId: event.id, shiftId: shift.id, name: shift.name, start: typed(plus(shift.startsAt, 1)), end: typed(plus(shift.endsAt, 1)), was: was(shift), allowed: [] })
      await Promise.all(i % 2 ? [move(), w.assign(shift, [person])] : [w.assign(shift, [person]), move()])
      const kinds = (await w.messagesTo(person.id)).map((m) => m.kind).sort() // the time stored is when each save began, not its turn
      expect([['assigned'], ['assigned', 'times_changed']]).toContainEqual(kinds) // asked with the new times, or asked and then told
      expect(await w.crewOf(shift.id)).toMatchObject([{ response: 'pending', askedBecause: kinds.length === 1 ? 'assigned' : 'times_changed' }])
    }
  })

  test('two managers add the same person: one succeeds', async () => {
    const w = await world()
    const results = await Promise.allSettled([w.assign(w.shift, [w.ana]), w.assign(w.shift, [w.ana])])
    expect(results.filter((r) => r.status === 'rejected')).toMatchObject([{ reason: { code: 'already_on_shift' } }])
  })

  test('two overlapping shifts given to one person at once: the second save asks', async () => {
    const w = await world()
    const other = await w.a.event()
    const otherShift = await w.a.shift(other)
    const results = await Promise.allSettled([w.assign(w.shift, [w.ana]), w.assign(otherShift, [w.ana])])
    expect(results.filter((r) => r.status === 'rejected')).toMatchObject([{ reason: { code: 'overlap_needs_confirmation' } }])
  })
})
