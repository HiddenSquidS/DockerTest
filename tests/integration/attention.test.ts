import { eq, sql } from 'drizzle-orm'
import { Client } from 'pg'
import { describe, expect, test } from 'vitest'
import { employees, equipmentItems, equipmentUnits, eventBulkItems, events, eventShifts, eventUnits, shiftAssignments } from '@/db/schema'
import { saveEvent } from '@/db/save-event'
import { getAttention, type Cause } from '@/features/attention/queries'
import { markTold } from '@/features/attention/service'
import { getCrew } from '@/features/event-crew/queries'
import * as crew from '@/features/event-crew/service'
import { listEvents } from '@/features/events/queries'
import { getNextEvents, getSetup } from '@/features/home/queries'
import { crewSteps, deleteShiftNow, plus, typed } from './crew-steps'
import { hoursFromNow, makeCompany } from './world'

async function world() {
  const a = await makeCompany()
  const steps = crewSteps(a)
  const event = await a.event()
  const shift = await a.shift(event)
  const ana = await a.person({ fullName: 'Ana' })
  /** The causes of one event as the home page finds them. Its own page has the same, but for gear that a panel there lists. */
  const causes = async (eventId = event.id) => {
    const alone = (await getAttention(a.owner, eventId)).flatMap((e) => e.causes)
    const home = (await getAttention(a.owner)).find((e) => e.id === eventId)?.causes ?? []
    expect(alone).toEqual(home.filter((c) => c.kind !== 'clash'))
    return home
  }
  const kinds = async (eventId?: string) => (await causes(eventId)).map((c) => c.kind)
  /** The last message to Ana reached her: nothing about messages is left in the list */
  const reached = () => steps.delivered(ana.id, 'sent')
  const place = { eventId: event.id, shiftId: shift.id, employeeId: ana.id }
  return { a, event, shift, ana, causes, kinds, reached, place, ...steps }
}
const was = (s: { name: string; startsAt: Date; endsAt: Date }) => ({ name: s.name, startsAt: s.startsAt, endsAt: s.endsAt })

/** The app may not change when a message was written; tests of waiting times do it as the superuser. */
async function writtenMinutesAgo(notificationId: string, minutes: number) {
  const admin = new Client({ connectionString: process.env.TEST_ADMIN_URL })
  await admin.connect()
  await admin.query(`with n as (update notifications set created_at = now() - make_interval(mins => $2) where id = $1 returning id, created_at)
    update notification_deliveries d set told_until = n.created_at from n where d.notification_id = n.id and d.status = 'sent'`, [notificationId, minutes])
  await admin.end()
}

describe('answers', () => {
  test('unanswered: only once the event is confirmed, until accepted', async () => {
    const w = await world()
    await w.assign(w.shift, [w.ana])
    expect(await w.kinds()).toEqual([])
    await w.confirm(w.event.id)
    await w.reached()
    expect(await w.causes()).toMatchObject([{ kind: 'waiting', names: ['Ana'], shift: { name: 'Set-up' } }])
    await w.answer(w.shift.id, w.ana.id, 'accepted')
    expect(await w.kinds()).toEqual([])
  })

  test('unanswered: until the person is removed, or the shift is over', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana])
    await w.reached()
    expect(await w.kinds()).toEqual(['waiting'])
    await crew.takeOff(w.a.owner, w.place)
    await w.reached()
    expect(await w.kinds()).toEqual([])

    const running = await w.a.event({ inHours: -3, hours: 20 })
    const early = await w.a.shift(running, { endsAt: hoursFromNow(1) })
    await w.confirm(running.id)
    await w.assign(early, [w.ana])
    await w.reached()
    expect(await w.kinds(running.id)).toEqual(['waiting'])
    await w.a.run((tx) => tx.update(eventShifts).set({ endsAt: hoursFromNow(-1) }).where(eq(eventShifts.id, early.id)))
    expect(await w.kinds(running.id)).toEqual([])
  })

  test('declined: until accepted or removed; a replacement alone is not enough', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana])
    await w.reached()
    await w.answer(w.shift.id, w.ana.id, 'declined')
    expect(await w.causes()).toMatchObject([{ kind: 'declined', name: 'Ana' }])
    const filip = await w.a.person({ fullName: 'Filip' })
    await w.assign(w.shift, [filip])
    await w.delivered(filip.id, 'sent')
    await w.answer(w.shift.id, filip.id, 'accepted')
    expect(await w.kinds()).toEqual(['declined'])
    await crew.recordAnswer(w.a.owner, { ...w.place, response: 'accepted', was: was(w.shift), allowed: [] })
    expect(await w.kinds()).toEqual([])
    await w.answer(w.shift.id, w.ana.id, 'declined')
    await crew.takeOff(w.a.owner, w.place)
    expect(await w.kinds()).toEqual([])
  })

  test('declined counts on a tentative event too, but not on a cancelled one', async () => {
    const w = await world()
    await w.assign(w.shift, [w.ana])
    await w.answer(w.shift.id, w.ana.id, 'declined') // as when someone is deactivated during planning
    expect(await w.kinds()).toEqual(['declined'])
    await w.setStatus(w.event.id, 'cancelled')
    expect(await w.kinds()).toEqual([])
  })
})

describe('overlaps', () => {
  test('only between confirmed events; until allowed, and again when a time changes', async () => {
    const w = await world()
    const other = await w.a.event({ name: 'Other job' })
    const otherShift = await w.a.shift(other, { name: 'Load-out', startsAt: plus(w.shift.startsAt, 1) })
    // put straight into the table, as when an overlap appears without a manager
    await w.a.run((tx) => tx.execute(sql`insert into shift_assignments (company_id, event_id, shift_id, employee_id) select company_id, event_id, id, ${w.ana.id} from event_shifts where id in (${w.shift.id}, ${otherShift.id})`))
    const only = async (id?: string) => (await w.causes(id)).filter((c) => c.kind === 'overlap')
    await w.confirm(w.event.id)
    await w.reached()
    expect(await only()).toEqual([])
    await w.confirm(other.id)
    await w.reached()
    const [found] = await only()
    expect(found).toMatchObject({ overlap: { employeeName: 'Ana', shift: { name: 'Set-up' }, other: { name: 'Load-out', eventName: 'Other job' } } })
    // on the home page once, under the event of the earlier shift; on both event pages
    expect((await getAttention(w.a.owner)).flatMap((e) => e.causes.map((c) => [e.id, c.kind])).filter(([, kind]) => kind === 'overlap')).toEqual([[w.event.id, 'overlap']])
    expect((await getAttention(w.a.owner, other.id))[0]!.causes.filter((c) => c.kind === 'overlap')).toMatchObject([{ overlap: { shift: { name: 'Load-out' }, other: { name: 'Set-up' } } }])

    const key = (found as Extract<Cause, { kind: 'overlap' }>).overlap.key
    await crew.allowOverlap(w.a.owner, { ...w.place, key })
    expect(await only()).toEqual([])
    await w.a.run((tx) => tx.update(eventShifts).set({ endsAt: plus(otherShift.endsAt, 1) }).where(eq(eventShifts.id, otherShift.id)))
    expect(await only()).toHaveLength(1)
    await w.answer(otherShift.id, w.ana.id, 'declined')
    expect(await only()).toEqual([])
  })
})

describe('equipment', () => {
  test('confirmed event: a unit out of service, until it is back in service or removed', async () => {
    const w = await world()
    const { units } = await w.a.unitItem('Mixer', 2)
    await w.a.run((tx) => tx.insert(eventUnits).values(units.map((u) => ({ companyId: w.a.companyId, eventId: w.event.id, unitId: u.id }))))
    await w.confirm(w.event.id)
    const set = (id: string, status: 'in_service' | 'out_of_service') => w.a.run((tx) => tx.update(equipmentUnits).set({ status }).where(eq(equipmentUnits.id, id)))
    await set(units[0]!.id, 'out_of_service')
    await set(units[1]!.id, 'out_of_service')
    expect(await w.causes()).toMatchObject([{ kind: 'replace', item: 'Mixer', labels: units.map((u) => u.assetLabel).sort() }])
    await set(units[0]!.id, 'in_service')
    expect(await w.causes()).toMatchObject([{ labels: [units[1]!.assetLabel] }])
    await w.a.run((tx) => tx.delete(eventUnits).where(eq(eventUnits.unitId, units[1]!.id)))
    expect(await w.causes()).toEqual([])
  })

  test('tentative event: gear that is booked, too few or out of service; never what another plan wants', async () => {
    const w = await world()
    const mixer = await w.a.unitItem('Mixer', 1)
    const amp = await w.a.unitItem('Amp', 1)
    const cable = await w.a.bulkItem('Cable', 10)
    const rival = await w.a.event({ name: 'Rival' })
    const put = (eventId: string, quantity: number) =>
      w.a.run(async (tx) => {
        await tx.insert(eventUnits).values({ companyId: w.a.companyId, eventId, unitId: mixer.units[0]!.id })
        await tx.insert(eventBulkItems).values({ companyId: w.a.companyId, eventId, itemId: cable.id, quantity })
      })
    await put(w.event.id, 6)
    await put(rival.id, 7)
    await w.a.run((tx) => tx.insert(eventUnits).values({ companyId: w.a.companyId, eventId: w.event.id, unitId: amp.units[0]!.id }))
    expect(await w.causes()).toEqual([]) // both are plans: a warning on the event page, nothing to solve
    await w.confirm(rival.id)
    await w.a.run((tx) => tx.update(equipmentUnits).set({ status: 'out_of_service' }).where(eq(equipmentUnits.id, amp.units[0]!.id)))
    expect(await w.causes()).toMatchObject([
      { kind: 'clash', clash: { problem: 'not_in_service', itemName: 'Amp' } },
      { kind: 'clash', clash: { problem: 'too_few', itemName: 'Cable', left: 3, stock: 10, planned: 6, others: [{ name: 'Rival', quantity: 7 }] } },
      { kind: 'clash', clash: { problem: 'booked', itemName: 'Mixer', others: [{ name: 'Rival' }] } },
    ])
    await w.a.run((tx) => tx.update(equipmentItems).set({ bulkQuantity: 13 }).where(eq(equipmentItems.id, cable.id)))
    await w.setStatus(rival.id, 'cancelled')
    await w.a.run((tx) => tx.delete(eventUnits).where(eq(eventUnits.unitId, amp.units[0]!.id)))
    expect(await w.causes()).toEqual([])
  })
})

describe('messages that reached nobody', () => {
  const messages = async (w: Awaited<ReturnType<typeof world>>, eventId?: string) => (await w.causes(eventId)).filter((c) => c.kind === 'message')

  test('not urgent: once every channel has given up; one channel is enough to leave', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana])
    await w.delivered(w.ana.id, 'skipped', 'push')
    expect(await messages(w)).toEqual([])
    const undelivered = async () => (await getCrew(w.a.owner, w.event.id)).shifts[0]!.crew[0]!.undelivered
    expect(await undelivered()).toMatchObject([{ channel: 'push' }]) // the email has not been tried yet
    await w.a.run((tx) => tx.execute(sql`update notification_deliveries set attempts = 1, last_error = 'email_535' where channel = 'email'`))
    expect(await undelivered()).toMatchObject([{ channel: 'email', state: 'retrying' }, { channel: 'push' }])
    await w.delivered(w.ana.id, 'failed', 'email')
    expect(await messages(w)).toMatchObject([{ name: 'Ana', retrying: false, phone: { text: '+389 70 555 111' }, changes: [{ change: 'assigned', shift: { name: 'Set-up' } }] }])
    expect(await undelivered()).toEqual([
      { channel: 'email', state: 'failed', noAddress: false }, { channel: 'push', state: 'impossible', noAddress: true },
    ])
    await w.a.run((tx) => tx.execute(sql`update notification_deliveries set status = 'pending' where channel = 'email'`))
    await w.delivered(w.ana.id, 'sent', 'email')
    expect(await messages(w)).toEqual([])
    expect(await undelivered()).toMatchObject([{ channel: 'push' }]) // still beside the person
  })

  test('urgent: after 10 minutes, while the app keeps trying', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana])
    await w.reached()
    await crew.changeShift(w.a.owner, { eventId: w.event.id, shiftId: w.shift.id, name: 'Set-up', start: typed(plus(w.shift.startsAt, 1)), end: typed(w.shift.endsAt), was: was(w.shift), allowed: [] })
    const [asked, moved] = await w.messagesTo(w.ana.id)
    const message = moved!
    await writtenMinutesAgo(asked!.id, 20)
    await writtenMinutesAgo(message.id, 9)
    expect(await messages(w)).toEqual([])
    await writtenMinutesAgo(message.id, 11)
    expect(await messages(w)).toMatchObject([{ retrying: true, changes: [{ change: 'times_changed', old: { startsAt: w.shift.startsAt, timeZone: null } }] }])
    // any answer means someone has spoken with her, or she has seen it
    await crew.recordAnswer(w.a.owner, { ...w.place, response: 'accepted', was: { startsAt: plus(w.shift.startsAt, 1), endsAt: w.shift.endsAt }, allowed: [] })
    expect(await w.causes()).toEqual([])
  })

  test('after a move to another time zone, the old times come with their old clock', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana])
    await w.reached()
    await w.a.run((tx) => saveEvent(tx, w.event.id, async () => {
      await tx.update(events).set({ timeZone: 'Europe/London' }).where(eq(events.id, w.event.id))
      await tx.update(eventShifts).set({ startsAt: plus(w.shift.startsAt, 1), endsAt: plus(w.shift.endsAt, 1) }).where(eq(eventShifts.id, w.shift.id))
    }))
    await w.delivered(w.ana.id, 'failed')
    expect(await messages(w)).toMatchObject([{ changes: [{ old: { startsAt: w.shift.startsAt, timeZone: 'Europe/Skopje' } }] }])
  })

  test('an answer given before the message does not hide it', async () => {
    const w = await world()
    const running = await w.a.event({ inHours: -3, hours: 20 })
    const now = await w.a.shift(running, { endsAt: hoursFromNow(1) })
    await w.confirm(running.id)
    await w.assign(now, [w.ana])
    await w.reached()
    await w.answer(now.id, w.ana.id, 'accepted')
    await crew.changeShift(w.a.owner, { eventId: running.id, shiftId: now.id, name: now.name, start: typed(now.startsAt), end: typed(hoursFromNow(2)), was: was(now), allowed: [] })
    await w.delivered(w.ana.id, 'failed')
    expect(await messages(w, running.id)).toMatchObject([{ changes: [{ change: 'times_changed' }] }]) // the yes was kept, the new end is unknown to her
  })

  test('cancelled event: until "I told them"', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana])
    await w.reached()
    await w.setStatus(w.event.id, 'cancelled')
    await w.delivered(w.ana.id, 'failed')
    const [cause] = await messages(w)
    expect(cause).toMatchObject({ changes: [{ change: 'cancelled', shift: { name: 'Set-up' } }] })
    await markTold(w.a.owner, { notificationIds: (cause as Extract<Cause, { kind: 'message' }>).notificationIds })
    expect(await w.causes()).toEqual([])
  })

  test('deleted shift: its old name and times are shown, until the shift would be over', async () => {
    const w = await world()
    const running = await w.a.event({ inHours: -3, hours: 20 })
    const now = await w.a.shift(running, { name: 'Night', endsAt: hoursFromNow(1) })
    await w.confirm(running.id)
    await w.assign(now, [w.ana])
    await w.reached()
    await deleteShiftNow(w.a.owner, { eventId: running.id, shiftId: now.id })
    await w.delivered(w.ana.id, 'failed')
    expect(await messages(w, running.id)).toMatchObject([{ changes: [{ change: 'cancelled', shift: { name: 'Night', startsAt: now.startsAt, endsAt: now.endsAt } }] }])
    const admin = new Client({ connectionString: process.env.TEST_ADMIN_URL })
    await admin.connect()
    await admin.query(`update notifications set data = jsonb_set(data, '{changes,0,old_ends_at}', to_jsonb(now() - interval '1 minute')) where employee_id = $1 and kind = 'cancelled'`, [w.ana.id])
    await admin.end()
    expect(await messages(w, running.id)).toEqual([])
  })

  const move = (w: Awaited<ReturnType<typeof world>>, from: { startsAt: Date; endsAt: Date }, hours: number) => {
    const to = { startsAt: plus(from.startsAt, hours), endsAt: plus(from.endsAt, hours) }
    return crew.changeShift(w.a.owner, { eventId: w.event.id, shiftId: w.shift.id, name: 'Set-up', start: typed(to.startsAt), end: typed(to.endsAt), was: was({ ...w.shift, ...from }), allowed: [] }).then(() => to)
  }

  test('gone once a newer message about the same shift got through', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana])
    await w.delivered(w.ana.id, 'skipped')
    expect(await messages(w)).toHaveLength(1)
    await move(w, w.shift, 1)
    await w.delivered(w.ana.id, 'sent', 'sms')
    expect(await w.kinds()).toEqual(['waiting'])
  })

  test('one entry per person: a request nobody heard of has the new times, and stands instead of "No answer"', async () => {
    const w = await world()
    const show = await w.a.shift(w.event, { name: 'Show', startsAt: plus(w.shift.startsAt, 5), endsAt: plus(w.shift.startsAt, 8) })
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana, await w.a.person({ fullName: 'Filip' })])
    await w.assign(show, [w.ana])
    await w.delivered(w.ana.id, 'skipped')
    const later = await move(w, w.shift, 1)
    await w.delivered(w.ana.id, 'failed')
    const found = await w.causes()
    expect(found).toMatchObject([
      { kind: 'message', name: 'Ana', changes: [{ change: 'assigned', shift: { name: 'Set-up', startsAt: later.startsAt }, old: null }, { change: 'assigned', shift: { name: 'Show' } }] },
      { kind: 'waiting', names: ['Filip'], shift: { name: 'Set-up' } },
    ])
    await markTold(w.a.owner, { notificationIds: (found[0] as Extract<Cause, { kind: 'message' }>).notificationIds })
    expect(await w.causes()).toMatchObject([{ kind: 'waiting', names: ['Ana', 'Filip'] }, { kind: 'waiting', names: ['Ana'] }])
  })

  const failed = (w: Awaited<ReturnType<typeof world>>) => w.delivered(w.ana.id, 'failed')
  const moveEventTo = (w: Awaited<ReturnType<typeof world>>, place: string) => w.a.run((tx) => saveEvent(tx, w.event.id, () => tx.update(events).set({ locationName: place }).where(eq(events.id, w.event.id))))

  test('cancelled, restored and cancelled again: nothing to tell someone who never heard of the shift', async () => {
    const w = await world()
    await w.assign(w.shift, [w.ana])
    for (const status of ['confirmed', 'cancelled', 'tentative', 'confirmed'] as const) await w.setStatus(w.event.id, status)
    await failed(w)
    expect(await messages(w)).toMatchObject([{ changes: [{ change: 'asked_again' }] }])
    await w.setStatus(w.event.id, 'cancelled')
    await failed(w)
    expect(await w.causes()).toEqual([])
  })

  test('waits while a newer message about the same shift is being sent', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana])
    await w.reached()
    const once = await move(w, w.shift, 1)
    await failed(w)
    expect(await messages(w)).toHaveLength(1)
    await move(w, once, 1)
    expect(await messages(w)).toEqual([])
    await writtenMinutesAgo((await w.messagesTo(w.ana.id)).at(-1)!.id, 11)
    expect(await messages(w)).toHaveLength(1)
  })

  test('moved and moved back, both missed: only the answer is asked for again, and only from someone who had said yes', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana])
    await w.reached()
    const thereAndBack = async () => {
      await move(w, await move(w, w.shift, 1), -1)
      await failed(w)
    }
    await thereAndBack()
    expect(await w.kinds()).toEqual(['waiting'])
    await w.answer(w.shift.id, w.ana.id, 'accepted')
    await thereAndBack()
    expect(await w.causes()).toMatchObject([{ kind: 'message', changes: [{ change: 'asked_again', shift: { startsAt: w.shift.startsAt } }] }])
  })

  test('moved into the past, then deleted, both missed: they still expect the old times, so they are listed', async () => {
    const w = await world()
    const running = await w.a.event({ inHours: -30, hours: 90 })
    const shift = await w.a.shift(running, { startsAt: hoursFromNow(5), endsAt: hoursFromNow(9) })
    await w.confirm(running.id)
    await w.assign(shift, [w.ana])
    await w.reached()
    await crew.changeShift(w.a.owner, { eventId: running.id, shiftId: shift.id, name: shift.name, start: typed(hoursFromNow(-9)), end: typed(hoursFromNow(-5)), was: was(shift), allowed: [] })
    await failed(w)
    await deleteShiftNow(w.a.owner, { eventId: running.id, shiftId: shift.id })
    await failed(w)
    expect((await w.messagesTo(w.ana.id)).map((m) => m.kind)).toEqual(['assigned', 'times_changed', 'cancelled'])
    expect(await messages(w, running.id)).toMatchObject([{ changes: [{ change: 'cancelled', shift: { startsAt: shift.startsAt, endsAt: shift.endsAt } }] }])
  })

  test('a new place while the event was a plan, or after a no, is told with the next question', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana])
    await w.reached()
    await w.answer(w.shift.id, w.ana.id, 'declined')
    await moveEventTo(w, 'New hall')
    await crew.askAgain(w.a.owner, { ...w.place, allowed: [] })
    await failed(w)
    expect(await messages(w)).toMatchObject([{ changes: [{ change: 'asked_again' }], oldPlace: 'City Park' }])
    await moveEventTo(w, 'City Park')
    await failed(w)
    expect(await messages(w)).toMatchObject([{ changes: [{ change: 'asked_again' }], oldPlace: null }]) // the place they know, after all
  })

  test('two missed moves name the times the person knows, in the time zone they were told in', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana])
    await w.reached()
    const once = await move(w, w.shift, 1)
    await w.delivered(w.ana.id, 'failed')
    const twice = await move(w, once, 1)
    await w.delivered(w.ana.id, 'failed')
    await w.a.run((tx) => saveEvent(tx, w.event.id, () => tx.update(events).set({ locationName: 'New hall' }).where(eq(events.id, w.event.id))))
    await w.delivered(w.ana.id, 'failed')
    expect(await messages(w)).toMatchObject([{ changes: [
      { change: 'times_changed', shift: { startsAt: twice.startsAt }, old: { startsAt: w.shift.startsAt, timeZone: null } },
    ], oldPlace: 'City Park' }])
    await markTold(w.a.owner, { notificationIds: (await messages(w)).flatMap((c) => c.notificationIds) })
    await w.a.run((tx) => saveEvent(tx, w.event.id, async () => {
      await tx.update(events).set({ timeZone: 'Europe/London' }).where(eq(events.id, w.event.id))
      await tx.update(eventShifts).set({ startsAt: plus(twice.startsAt, 1), endsAt: plus(twice.endsAt, 1) }).where(eq(eventShifts.id, w.shift.id))
    }))
    await w.delivered(w.ana.id, 'failed')
    expect(await messages(w)).toMatchObject([{ changes: [{ change: 'times_changed', old: { startsAt: twice.startsAt, timeZone: 'Europe/Skopje' } }] }])
  })

  test('taken off a shift: only whoever knew of it has to hear', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    const off = async (before: () => Promise<unknown>) => {
      await w.assign(w.shift, [w.ana])
      await w.delivered(w.ana.id, 'failed')
      await before()
      await crew.takeOff(w.a.owner, w.place)
      await w.delivered(w.ana.id, 'failed')
      return (await messages(w)).flatMap((c) => c.changes.map((x) => x.change))
    }
    expect(await off(async () => {})).toEqual([])
    // she said yes on the phone, though no message ever arrived
    expect(await off(() => crew.recordAnswer(w.a.owner, { ...w.place, response: 'accepted', was: was(w.shift), allowed: [] }))).toEqual(['removed'])
  })

  test('no longer true, or no longer active: gone', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.assign(w.shift, [w.ana])
    await w.delivered(w.ana.id, 'failed')
    expect(await messages(w)).toHaveLength(1)
    await w.answer(w.shift.id, w.ana.id, 'accepted')
    expect(await messages(w)).toEqual([])
    await w.a.run((tx) => saveEvent(tx, w.event.id, () => tx.update(events).set({ locationName: 'New hall' }).where(eq(events.id, w.event.id))))
    await w.delivered(w.ana.id, 'failed')
    expect(await messages(w)).toMatchObject([{ changes: [], oldPlace: 'City Park' }])
    await w.a.run((tx) => tx.update(employees).set({ deactivatedAt: new Date() }).where(eq(employees.id, w.ana.id)))
    expect(await messages(w)).toEqual([])
  })
})

describe('home page', () => {
  test('events come soonest first, with their crew; cancelled and closed ones are left out', async () => {
    const w = await world()
    await w.assign(w.shift, [w.ana])
    await w.a.event({ name: 'Past', inHours: -30 })
    const running = await w.a.event({ name: 'Running', inHours: -30, hours: 40 })
    const lateShift = await w.a.event({ name: 'Only its last shift is left', inHours: -30 })
    await w.a.shift(lateShift, { startsAt: hoursFromNow(-1), endsAt: hoursFromNow(3) })
    const cancelled = await w.a.event({ name: 'Cancelled' })
    await w.setStatus(cancelled.id, 'cancelled')
    const next = await getNextEvents(w.a.owner)
    expect(next.map((e) => e.name).sort()).toEqual(['Only its last shift is left', 'Running', 'Summer Stage'])
    expect(next.at(-1)).toMatchObject({ id: w.event.id, shifts: 1, crew: { notAsked: 1, waiting: 0, accepted: 0, declined: 0 } })
    expect(await getSetup(w.a.owner)).toMatchObject({ anyEvent: true, people: 1, items: 0 })

    await w.answer(w.shift.id, w.ana.id, 'declined')
    await w.confirm(running.id)
    const now = await w.a.shift(running, { endsAt: hoursFromNow(5) })
    await w.assign(now, [w.ana])
    expect((await getAttention(w.a.owner)).map((e) => e.name)).toEqual(['Running', 'Summer Stage'])
  })

  test('only shifts that are not over count for the crew, as in the event list', async () => {
    const w = await world()
    const running = await w.a.event({ name: 'Running', inHours: -10, hours: 40 })
    const [over, now] = [await w.a.shift(running, { startsAt: hoursFromNow(-9), endsAt: hoursFromNow(-1) }), await w.a.shift(running, { endsAt: hoursFromNow(5) })]
    await w.confirm(running.id)
    await w.a.run((tx) => tx.insert(shiftAssignments).values([over, now].map((s) => ({ companyId: w.a.companyId, eventId: running.id, shiftId: s.id, employeeId: w.ana.id }))))
    await w.answer(now.id, w.ana.id, 'accepted')
    expect((await getNextEvents(w.a.owner))[0]).toMatchObject({ name: 'Running', shifts: 2, crew: { accepted: 1, waiting: 0, notAsked: 0, declined: 0 } })
    expect((await listEvents(w.a.owner, { view: 'upcoming' })).events[0]).toMatchObject({ name: 'Running', accepted: 1, waiting: 0 })
  })

  test('a new company has nothing yet', async () => {
    const a = await makeCompany()
    expect(await getSetup(a.owner)).toEqual({ anyEvent: false, items: 0, people: 0, timeZone: 'Europe/Skopje' })
    expect(await getNextEvents(a.owner)).toEqual([])
    expect(await getAttention(a.owner)).toEqual([])
  })
})
