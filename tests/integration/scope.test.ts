import { and, eq, sql } from 'drizzle-orm'
import { beforeAll, describe, expect, test, vi } from 'vitest'
import { saveEvent } from '@/db/save-event'
import { equipmentUnits, eventBulkItems, events, eventTeams, eventUnits, notifications, shiftAssignments } from '@/db/schema'
import * as attentionActions from '@/features/attention/handlers'
import { getAttention } from '@/features/attention/queries'
import { markTold } from '@/features/attention/service'
import * as crew from '@/features/event-crew/service'
import * as gearActions from '@/features/event-gear/handlers'
import * as gear from '@/features/event-gear/service'
import * as eventActions from '@/features/events/handlers'
import { readPlan } from '@/features/events/plan'
import { eventForm, eventPage, eventsBetween, eventTeamChoices, listEvents, newEventDefaults } from '@/features/events/queries'
import { saveEdit, saveMove, tryEditTimes, tryMove } from '@/features/events/save-times'
import { createEventSchema, type EditEvent, type MoveEvent } from '@/features/events/schemas'
import { callOffEvent, cancelEvent, confirmEvent, createEvent, restoreEvent, saveNotes, tryCancel, tryConfirm } from '@/features/events/service'
import { proposeEdit, proposeMove, toInput, type EventPlan } from '@/features/events/times'
import { getNextEvents, getSetup } from '@/features/home/queries'
import { getItem, listCategories, listItems } from '@/features/inventory/queries'
import { itemFilterSchema } from '@/features/inventory/schemas'
import * as inventory from '@/features/inventory/service'
import { toAppError } from '@/lib/errors'
import { writeLocalTime } from '@/lib/local-time'
import type { Member } from '@/lib/permissions'
import { hoursFromNow, makeCompany } from './world'

// Who sees and changes which events (BR-18). "band" is the team of the limited manager and of the leader; events of
// "light" are hidden from both.

const zone = 'Europe/Skopje'
const codeOf = (run: Promise<unknown>) => run.then(() => 'ok', (error: unknown) => toAppError(error).code)
const detailsOf = (run: Promise<unknown>) => run.then(() => { throw new Error('was not refused') }, (error: unknown) => toAppError(error))

async function world() {
  const c = await makeCompany('Scope')
  const limitedPerson = await c.person({ role: 'manager', seesOnlyTeams: true, fullName: 'Lena Limited' })
  const nonePerson = await c.person({ role: 'manager', seesOnlyTeams: true, fullName: 'Nora Nowhere' })
  const leaderPerson = await c.person({ role: 'employee', fullName: 'Luka Leader' })
  const employeePerson = await c.person({ role: 'employee', fullName: 'Emil Employee' })
  const ana = await c.person({ fullName: 'Ana Band', phone: '+38970111111' })
  const zoe = await c.person({ fullName: 'Zoe Light', phone: '+38970222222' })
  const band = await c.team('Band', [limitedPerson, ana, leaderPerson], [leaderPerson])
  const light = await c.team('Light', [zoe])
  const { limited, none, leader, employee } = { limited: await c.memberNow(limitedPerson), none: await c.memberNow(nonePerson), leader: await c.memberNow(leaderPerson), employee: await c.memberNow(employeePerson) }

  const read = async (id: string) => (await c.run((tx) => tx.select().from(events).where(eq(events.id, id))))[0]!
  const teamsOn = async (id: string) => (await c.run((tx) => tx.select().from(eventTeams).where(eq(eventTeams.eventId, id)))).map((t) => t.teamId).sort()
  const book = (eventId: string, unitId: string) => c.run((tx) => saveEvent(tx, eventId, async () => (await tx.insert(eventUnits).values({ companyId: c.companyId, eventId, unitId }).returning())[0]!)).then((r) => r.result)
  const bookBulk = (eventId: string, itemId: string, quantity: number) => c.run((tx) => saveEvent(tx, eventId, async () => (await tx.insert(eventBulkItems).values({ companyId: c.companyId, eventId, itemId, quantity }).returning())[0]!)).then((r) => r.result)
  const assign = (shift: { id: string; eventId: string }, person: { id: string }) =>
    c.run((tx) => saveEvent(tx, shift.eventId, () => tx.insert(shiftAssignments).values({ companyId: c.companyId, eventId: shift.eventId, shiftId: shift.id, employeeId: person.id, assignedBy: c.owner.employeeId })))
  const setStatus = (eventId: string, status: 'tentative' | 'confirmed' | 'cancelled') => c.run((tx) => saveEvent(tx, eventId, () => tx.update(events).set({ status }).where(eq(events.id, eventId))))
  const planOf = (id: string) => c.run((tx) => readPlan(tx, id))
  return { c, limited, none, leader, employee, ana, zoe, band, light, read, teamsOn, book, bookBulk, assign, setStatus, planOf }
}
type World = Awaited<ReturnType<typeof world>>

const editInput = (plan: EventPlan, over: Partial<EditEvent> = {}): EditEvent => {
  const asOf = new Date()
  const t = proposeEdit(plan, { start: writeLocalTime(new Date(plan.start), plan.timeZone), end: writeLocalTime(new Date(plan.end), plan.timeZone) }, asOf, new Set())
  return { eventId: plan.eventId, version: plan.version, name: 'Edited', place: 'City Park', address: null, notes: null, allowed: [], asOf, ...toInput(plan, t, plan.timeZone, t.follow), ...over }
}
const moveInput = (plan: EventPlan): MoveEvent => {
  const asOf = new Date()
  const start = writeLocalTime(new Date(+new Date(plan.start) + 86_400_000), plan.timeZone)
  return { eventId: plan.eventId, version: plan.version, allowed: [], asOf, ...toInput(plan, proposeMove(plan, start, plan.timeZone, asOf, new Set()), plan.timeZone, plan.items.map((i) => i.key)) }
}
const newEvent = (over: object = {}) =>
  createEventSchema.parse({ name: 'Jazz night', place: 'Club', address: '', notes: '', timeZone: zone, start: { local: '2031-06-11T20:00' }, end: { local: '2031-06-11T23:00' }, gearOut: null, gearBack: null, ...over })

beforeAll(() => { vi.stubEnv('SMS_PROVIDER', 'log') })

describe('every action and page of one event', () => {
  let day = 10
  /** An event with a unit, pieces and a shift of Ana, on which any of the calls below can succeed. Each is days from the others, or she would be on two at once. */
  async function scene(w: World, team: { id: string }, prepare: 'plan' | 'running' | 'cancelled' | 'untold') {
    const { c } = w
    const event = await c.event({ name: 'The event', ...(prepare === 'running' ? { inHours: -1, hours: 10 } : { inHours: 24 * (day += 3) }) })
    await c.eventTeam(event, team)
    const [item, cable] = [await c.unitItem('Mic', 3), await c.bulkItem('Cable', 10)]
    const [unit, pieces] = [await w.book(event.id, item.units[0]!.id), await w.bookBulk(event.id, cable.id, 2)]
    const shift = await c.shift(event)
    await w.assign(shift, w.ana)
    if (prepare === 'running' || prepare === 'untold') await w.setStatus(event.id, 'confirmed')
    if (prepare === 'cancelled') await w.setStatus(event.id, 'cancelled')
    const plan = await w.planOf(event.id)
    const messages = await c.run((tx) => tx.select({ id: notifications.id }).from(notifications).where(eq(notifications.eventId, event.id)))
    return { eventId: event.id, ref: { eventId: event.id, version: plan.version }, plan, item, unit, pieces, messages: messages.map((m) => m.id), asOf: new Date() }
  }
  type Scene = Awaited<ReturnType<typeof scene>>
  type Call = [run: (by: Member, s: Scene) => Promise<unknown>, prepare?: Parameters<typeof scene>[2]]

  const ofEvents: Record<Exclude<keyof typeof eventActions, 'createEventAction'>, Call> = {
    editEventAction: [(by, s) => saveEdit(by, editInput(s.plan))],
    tryEditAction: [(by, s) => tryEditTimes(by, editInput(s.plan))],
    moveEventAction: [(by, s) => saveMove(by, moveInput(s.plan))],
    tryMoveAction: [(by, s) => tryMove(by, moveInput(s.plan))],
    confirmEventAction: [(by, s) => confirmEvent(by, { ...s.ref, allowed: [] })],
    tryConfirmAction: [(by, s) => tryConfirm(by, s.ref)],
    cancelEventAction: [(by, s) => cancelEvent(by, { ...s.ref, gearIsHere: false })],
    tryCancelAction: [(by, s) => tryCancel(by, s.ref)],
    callOffAction: [(by, s) => callOffEvent(by, { ...s.ref, gearBack: writeLocalTime(hoursFromNow(3), zone) }), 'running'],
    restoreEventAction: [(by, s) => restoreEvent(by, s.ref), 'cancelled'],
    saveNotesAction: [(by, s) => saveNotes(by, { ...s.ref, notes: 'x' })],
  }
  const ofGear: Record<keyof typeof gearActions, Call> = {
    loadStock: [(by, s) => gear.stock(by, { eventId: s.eventId, times: null })],
    loadUnits: [(by, s) => gear.units(by, { eventId: s.eventId, itemId: s.item.id, times: null })],
    loadReplacements: [(by, s) => gear.replacements(by, { eventId: s.eventId, lineId: s.unit.id })],
    addGear: [(by, s) => gear.addGear(by, { eventId: s.eventId, itemId: s.item.id, quantity: 1, times: null })],
    addUnits: [(by, s) => gear.addUnits(by, { eventId: s.eventId, unitIds: [s.item.units[1]!.id], times: null })],
    replaceUnit: [(by, s) => gear.replaceUnit(by, { eventId: s.eventId, lineId: s.unit.id, unitId: s.item.units[1]!.id, asOf: s.asOf })],
    setQuantity: [(by, s) => gear.setQuantity(by, { eventId: s.eventId, lineId: s.pieces.id, quantity: 3, oldQuantity: 2 })],
    setTimes: [(by, s) => gear.setTimes(by, { eventId: s.eventId, lines: [{ id: s.unit.id, old: null }], times: { out: writeLocalTime(new Date(s.plan.start), zone), back: writeLocalTime(new Date(s.plan.end), zone) }, asOf: s.asOf })],
    removeGear: [(by, s) => gear.removeGear(by, { eventId: s.eventId, lineIds: [s.unit.id], asOf: s.asOf })],
  }
  const ofAttention: Record<keyof typeof attentionActions, Call> = { markTold: [(by, s) => markTold(by, { notificationIds: s.messages }), 'untold'] }
  const pages: Record<string, Call> = { eventPage: [(by, s) => eventPage(by, s.eventId)], eventForm: [(by, s) => eventForm(by, s.eventId)] }

  let w: World
  beforeAll(async () => { w = await world() })

  test.each(Object.entries({ ...ofEvents, ...ofGear, ...ofAttention, ...pages }))('%s', async (_, [run, prepare = 'plan']) => {
    const [inside, outside] = [await scene(w, w.band, prepare), await scene(w, w.light, prepare)]
    const answers = async (s: Scene) => ({ none: await codeOf(run(w.none, s)), leader: await codeOf(run(w.leader, s)), employee: await codeOf(run(w.employee, s)) })
    const refused = { none: 'not_found', leader: 'forbidden', employee: 'forbidden' }

    expect(await answers(outside)).toEqual(refused)
    expect(await codeOf(run(w.limited, outside))).toBe('not_found')
    expect(await codeOf(run(w.c.owner, outside))).toBe('ok') // so it was only the scope that refused it
    expect(await answers(inside)).toEqual(refused)
    expect(await codeOf(run(w.limited, inside))).toBe('ok')
  })
})

describe('lists', () => {
  let w: World
  let inside: { id: string }, called: { id: string }
  let secrets: string[]
  beforeAll(async () => {
    w = await world()
    const make = async (name: string, place: string, team: { id: string }, over: Parameters<World['c']['event']>[0] = {}) => {
      const event = await w.c.event({ name, locationName: place, ...over })
      await w.c.eventTeam(event, team)
      return event
    }
    inside = await make('Open stage', 'Park', w.band)
    called = await make('Open cancelled', 'Park', w.band)
    await make('Open past', 'Park', w.band, { inHours: -100 })
    const hidden = await make('Secret gala', 'Hidden hall', w.light)
    const hiddenCancelled = await make('Secret cancelled', 'Hidden hall', w.light)
    const hiddenPast = await make('Secret past', 'Hidden hall', w.light, { inHours: -100 })
    const noTeam = await w.c.event({ name: 'Secret without a team', locationName: 'Hidden hall' })
    await w.setStatus(called.id, 'cancelled')
    await w.setStatus(hiddenCancelled.id, 'cancelled')
    secrets = ['Secret', 'Hidden hall', hidden.id, hiddenCancelled.id, hiddenPast.id, noTeam.id]
  })
  const lists: Record<string, (by: Member) => Promise<unknown>> = {
    upcoming: (by) => listEvents(by, { view: 'upcoming', cancelled: true }),
    past: (by) => listEvents(by, { view: 'past', cancelled: true }),
    search: (by) => listEvents(by, { view: 'upcoming', search: 'secret', cancelled: true }),
    month: (by) => eventsBetween(by, hoursFromNow(-9000), hoursFromNow(9000), { cancelled: true }),
    home: (by) => getNextEvents(by),
    attention: (by) => getAttention(by),
  }

  test.each(Object.entries(lists))('%s: only events of the own teams, and nothing for others', async (name, run) => {
    const found = JSON.stringify(await run(w.limited))
    for (const secret of secrets) expect(found).not.toContain(secret)
    if (name !== 'attention') expect(JSON.stringify(await run(w.c.owner))).toContain('Secret')
    if (name !== 'attention' && name !== 'search') expect(found).toContain('Open')
    expect(JSON.stringify(await run(w.none))).not.toMatch(/Open|Secret/)
    for (const by of [w.leader, w.employee]) expect(await codeOf(run(by))).toBe('forbidden')
  })

  test('a search that finds only cancelled events does not say so of hidden ones', async () => {
    const matches = async (by: Member, search: string) => (await listEvents(by, { view: 'upcoming', search, cancelled: true })).events.length
    expect([await matches(w.limited, 'Secret cancelled'), await matches(w.limited, 'Open cancelled')]).toEqual([0, 1])
  })

  test('first steps count what the member sees; the form for a new event says nothing of others', async () => {
    expect(await getSetup(w.limited)).toMatchObject({ anyEvent: true, people: 2 }) // Ana and the leader
    expect(await getSetup(w.none)).toMatchObject({ anyEvent: false, people: 0 })
    expect(await getSetup(w.c.owner)).toMatchObject({ anyEvent: true, people: 6 })
    expect(await newEventDefaults(w.none)).toMatchObject({ timeZone: zone })
    for (const by of [w.leader, w.employee]) for (const run of [getSetup(by), newEventDefaults(by), eventTeamChoices(by)]) expect(await codeOf(run)).toBe('forbidden')
  })

  test('by team', async () => {
    const both = await w.c.event({ name: 'Open for both' })
    await w.c.eventTeam(both, w.band, w.light)
    const names = async (by: Member, team: string) => (await listEvents(by, { view: 'upcoming', team })).events.map((e) => `${e.name}: ${e.teams.map((t) => t.name).join(', ')}`).sort()
    expect(await names(w.c.owner, w.light.id)).toEqual(['Open for both: Band, Light', 'Secret gala: Light'])
    expect(await names(w.c.owner, w.band.id)).toEqual(['Open for both: Band, Light', 'Open stage: Band'])
    // To a limited manager other teams of an event are not shown, and looking for one says nothing about it.
    expect(await names(w.limited, w.band.id)).toEqual(['Open for both: Band', 'Open stage: Band'])
    expect(await names(w.limited, w.light.id)).toEqual([])
    expect((await eventsBetween(w.c.owner, hoursFromNow(0), hoursFromNow(9000), { team: w.light.id })).map((e) => e.name).sort()).toEqual(['Open for both', 'Secret gala'])
    expect((await eventPage(w.limited, both.id)).teams.map((t) => t.name)).toEqual(['Band'])
    expect(await eventTeamChoices(w.limited)).toEqual([{ id: w.band.id, name: 'Band' }])
    expect(inside.id).not.toBe(both.id)
  })
})

describe('another event stands in the way', () => {
  /**
   * The gala (confirmed) and the plan (tentative) are hidden and at the time of the open event. The gala has unit 0 and
   * 8 of 10 cables, the plan wants unit 1 and 5 cables. Ana works on the gala too, Zoe on the open event.
   */
  async function clash({ galaInHours = 24 * 30 } = {}) {
    const w = await world()
    const { c } = w
    const open = await c.event({ name: 'Open stage' })
    const gala = await c.event({ name: 'Secret gala', locationName: 'Hidden hall', inHours: galaInHours, hours: 6 })
    const plan = await c.event({ name: 'Secret plan', locationName: 'Hidden hall', hours: 5 })
    await c.eventTeam(open, w.band)
    await c.eventTeam(gala, w.light)
    await c.eventTeam(plan, w.light)
    const [mic, cable] = [await c.unitItem('Mic', 3), await c.bulkItem('Cable', 10)]
    await w.book(gala.id, mic.units[0]!.id)
    await w.bookBulk(gala.id, cable.id, 8)
    await w.setStatus(gala.id, 'confirmed')
    await w.book(plan.id, mic.units[1]!.id)
    await w.bookBulk(plan.id, cable.id, 5)
    const secrets = ['Secret', 'Hidden hall', gala.id, plan.id]
    const hides = (value: unknown) => { for (const secret of secrets) expect(JSON.stringify(value)).not.toContain(secret) }
    /** The limited manager gets the same facts as the owner, without what tells which event it is. */
    const masked = async <T>(run: (by: Member) => Promise<T>) => {
      expect(JSON.stringify(await run(c.owner))).toContain('Secret')
      const seen = await run(w.limited)
      hides(seen)
      return seen
    }
    return { ...w, open, gala, plan, mic, cable, hides, masked }
  }
  const galaTimes = (e: { gearOutAt: Date; gearBackAt: Date }) => ({ outAt: e.gearOutAt, backAt: e.gearBackAt })

  test('free gear and choices of units', async () => {
    const w = await clash()
    const line = await w.book(w.open.id, w.mic.units[2]!.id)
    const at = { eventId: w.open.id, times: null }
    const stock = await w.masked((by) => gear.stock(by, at))
    const planTimes = { out: w.plan.gearOutAt, back: w.plan.gearBackAt }
    expect(stock.items.map((i) => ({ name: i.name, wantedBy: i.wantedBy, hiddenPlans: i.hiddenPlans }))).toEqual([
      { name: 'Cable', wantedBy: [], hiddenPlans: [planTimes] }, { name: 'Mic', wantedBy: [], hiddenPlans: [planTimes] },
    ])
    expect((await gear.stock(w.c.owner, at)).items.map((i) => [i.wantedBy, i.hiddenPlans])).toEqual([[['Secret plan'], []], [['Secret plan'], []]])

    const units = await w.masked((by) => gear.units(by, { ...at, itemId: w.mic.id }))
    const of = (n: number) => units.find((u) => u.id === w.mic.units[n]!.id)!
    expect(of(0).heldBy).toEqual({ eventId: null, eventName: null, ...galaTimes(w.gala) })
    expect(of(1)).toMatchObject({ heldBy: null, wantedBy: [], hiddenPlans: [planTimes] })
    expect(of(2)).toMatchObject({ heldBy: { eventId: w.open.id, eventName: 'Open stage' }, wantedBy: [], hiddenPlans: [] })
    const others = await w.masked((by) => gear.replacements(by, { eventId: w.open.id, lineId: line.id }))
    expect(others.map((u) => u.heldBy)).toEqual(expect.arrayContaining([{ eventId: null, eventName: null, ...galaTimes(w.gala) }, null]))
  })

  test('warnings when adding gear, on the page, and when confirming', async () => {
    const w = await clash()
    const { limited, open } = w
    const added = await gear.addUnits(limited, { eventId: open.id, unitIds: [w.mic.units[0]!.id, w.mic.units[1]!.id], times: null })
    w.hides(added)
    expect(added.clashes.map((c) => c.problem).sort()).toEqual(['also_tentative', 'booked'])
    w.hides(await gear.addGear(limited, { eventId: open.id, itemId: w.cable.id, quantity: 6, times: null }))

    const page = await w.masked((by) => eventPage(by, open.id))
    expect(page.clashes.find((c) => c.problem === 'booked')).toMatchObject({ otherEventId: null, otherEventName: null, otherHidden: expect.any(Number), otherOutAt: w.gala.gearOutAt, otherBackAt: w.gala.gearBackAt })
    // Two hidden events stay apart.
    expect(new Set(page.clashes.flatMap((c) => c.otherHidden ?? [])).size).toBe(2)

    const ref = { eventId: open.id, version: (await w.read(open.id)).version }
    expect((await w.masked((by) => tryConfirm(by, ref))).clashes.length).toBeGreaterThan(0)
    const refusal = await w.masked((by) => detailsOf(confirmEvent(by, { ...ref, allowed: [] })).then((e) => ({ code: e.code, details: e.details })))
    expect(refusal.code).toBe('gear_conflicts')
    const input = editInput(await w.planOf(open.id))
    await w.masked((by) => tryEditTimes(by, input))
    const attention = await w.masked((by) => getAttention(by))
    expect(attention.find((e) => e.id === open.id)!.causes.map((c) => c.kind)).toContain('clash')
  })

  test('moving a confirmed event into a hidden one is refused without its name', async () => {
    const w = await clash()
    const later = await w.c.event({ name: 'Open later', inHours: 24 * 31 })
    await w.c.eventTeam(later, w.band)
    await w.book(later.id, w.mic.units[0]!.id)
    await w.setStatus(later.id, 'confirmed')
    const plan = await w.planOf(later.id)
    const start = writeLocalTime(w.gala.startsAt, zone)
    const asOf = new Date()
    const input: MoveEvent = { eventId: later.id, version: plan.version, allowed: [], asOf, ...toInput(plan, proposeMove(plan, start, zone, asOf, new Set()), zone, plan.items.map((i) => i.key)) }
    expect((await w.masked((by) => tryMove(by, input))).refused).toBe(true)
    expect((await w.masked((by) => detailsOf(saveMove(by, input)).then((e) => ({ code: e.code, details: e.details })))).code).toBe('gear_conflicts')
  })

  test('the inventory is for every manager; the bookings of hidden events have only their times', async () => {
    const w = await clash()
    for (const id of [w.mic.id, w.cable.id]) {
      const item = await w.masked((by) => getItem(by, id))
      expect(item!.bookings.map((b) => [b.eventId, b.eventName, b.locationName])).toEqual([[null, null, null], [null, null, null]])
      expect(new Set(item!.bookings.map((b) => b.hidden)).size).toBe(2)
    }
    const unitId = w.mic.units[0]!.id
    const refusal = (run: (by: Member) => Promise<unknown>) => w.masked((by) => detailsOf(run(by)).then((e) => ({ code: e.code, details: e.details })))
    expect((await refusal((by) => inventory.retireUnit(by, { id: unitId }))).code).toBe('equipment_still_booked')
    expect((await refusal((by) => inventory.archiveItem(by, { id: w.mic.id }))).code).toBe('equipment_still_booked')
    const few = await refusal((by) => inventory.setCount(by, { id: w.cable.id, quantity: 3, oldQuantity: w.cable.bulkQuantity! }))
    expect(few).toMatchObject({ code: 'bulk_not_enough', details: { minimum: 8, bookings: [{ eventId: null, hidden: expect.any(Number), gearOutAt: w.gala.gearOutAt }] } })

    for (const by of [w.limited, w.none]) {
      expect((await listItems(by, itemFilterSchema.parse({}))).items.map((i) => i.name)).toEqual(['Cable', 'Mic'])
      expect(await listCategories(by)).toEqual([])
      w.hides(await getItem(by, w.mic.id))
    }
    for (const by of [w.leader, w.employee])
      for (const run of [listItems(by, itemFilterSchema.parse({})), listCategories(by), getItem(by, w.mic.id), inventory.retireUnit(by, { id: unitId }), inventory.archiveItem(by, { id: w.mic.id }), inventory.setCount(by, { id: w.cable.id, quantity: 3, oldQuantity: w.cable.bulkQuantity! })]) expect(await codeOf(run)).toBe('forbidden')
    const [unit] = await w.c.run((tx) => tx.select().from(equipmentUnits).where(eq(equipmentUnits.id, unitId)))
    expect(unit!.status).toBe('in_service')
  })

  // The overlap stands under the earlier shift, so both orders are tried.
  test.each([['the hidden shift is later', 24 * 30 + 1], ['the hidden shift is earlier', 24 * 30 - 1]])('overlapping shifts: %s', async (_, galaInHours) => {
    const w = await clash({ galaInHours })
    const [mine, theirs] = [await w.c.shift(w.open), await w.c.shift(w.gala, { name: 'Secret shift' })]
    await w.assign(mine, w.ana)
    await w.assign(theirs, w.ana)
    await w.assign(mine, w.zoe)
    await w.assign(theirs, w.zoe)
    const ref = { eventId: w.open.id, version: (await w.read(w.open.id)).version }
    const preview = await w.masked((by) => tryConfirm(by, ref))
    expect(preview.overlaps).toMatchObject([{ employeeName: 'Ana Band', shift: { eventId: w.open.id }, other: { eventId: null, name: null, startsAt: theirs.startsAt, endsAt: theirs.endsAt } }])
    // Zoe is of another team: that she will be told is known, her number is not.
    expect(preview.told).toMatchObject([{ name: 'Ana Band' }, { name: 'Zoe Light', phone: null, notMine: true }])
    expect(JSON.stringify(preview)).not.toContain('70222222')

    const refusal = await w.masked((by) => detailsOf(confirmEvent(by, { ...ref, allowed: [] })).then((e) => ({ code: e.code, details: e.details })))
    expect(refusal.code).toBe('overlap_needs_confirmation')
    await w.setStatus(w.open.id, 'confirmed')
    const [found, ...rest] = await w.masked((by) => getAttention(by))
    expect(rest).toEqual([])
    expect(found!.id).toBe(w.open.id)
    expect(found!.causes.filter((c) => c.kind === 'overlap')).toMatchObject([{ overlap: { employeeName: 'Ana Band', other: { eventId: null } } }])
    w.hides(await getAttention(w.limited, w.open.id))
    expect(await getAttention(w.limited, w.gala.id)).toEqual([])
    expect(await getAttention(w.none)).toEqual([])
  })

  test('messages that reached nobody: only about people the manager plans, and only they can be marked as told', async () => {
    const w = await clash()
    const [mine, theirs] = [await w.c.shift(w.open), await w.c.shift(w.gala, { startsAt: new Date(+w.gala.endsAt - 3_600_000), endsAt: w.gala.endsAt })]
    await w.setStatus(w.open.id, 'confirmed')
    await w.assign(mine, w.ana)
    await w.assign(mine, w.zoe)
    await w.assign(theirs, w.ana)
    await w.c.run((tx) => tx.execute(sql`update notification_deliveries set status = 'failed', last_error = 'no_address'`))
    const told = (list: Awaited<ReturnType<typeof getAttention>>) => list.flatMap((e) => e.causes.flatMap((c) => (c.kind === 'message' ? [`${e.name}: ${c.name}`] : []))).sort()
    expect(told(await getAttention(w.c.owner))).toEqual(['Open stage: Ana Band', 'Open stage: Zoe Light', 'Secret gala: Ana Band'])
    const seen = await getAttention(w.limited)
    w.hides(seen)
    expect(told(seen)).toEqual(['Open stage: Ana Band'])
    // Zoe is on the crew they see. That she does not know is all: no number, no shift, nothing to mark.
    const zoe = seen.flatMap((e) => e.causes).filter((c) => c.kind === 'unreached')
    expect(zoe).toEqual([{ kind: 'unreached', employeeId: w.zoe.id, name: 'Zoe Light', shiftIds: [mine.id] }])
    expect(seen.flatMap((e) => e.causes).filter((c) => c.kind === 'waiting')).toEqual([])
    expect(JSON.stringify(seen)).not.toContain('70222222')

    const messages = (eventId: string, employeeId: string) => w.c.run((tx) => tx.select().from(notifications).where(and(eq(notifications.eventId, eventId), eq(notifications.employeeId, employeeId))))
    const idsOf = async (eventId: string, employeeId: string) => (await messages(eventId, employeeId)).map((m) => m.id)
    const [anaOpen, zoeOpen, anaGala] = [await idsOf(w.open.id, w.ana.id), await idsOf(w.open.id, w.zoe.id), await idsOf(w.gala.id, w.ana.id)]
    expect(await codeOf(markTold(w.limited, { notificationIds: zoeOpen }))).toBe('not_found')
    expect(await codeOf(markTold(w.limited, { notificationIds: anaGala }))).toBe('not_found')
    await markTold(w.limited, { notificationIds: [...anaOpen, ...zoeOpen, ...anaGala] })
    const handled = async (eventId: string, employeeId: string) => (await messages(eventId, employeeId)).every((m) => m.handledAt !== null)
    expect([await handled(w.open.id, w.ana.id), await handled(w.open.id, w.zoe.id), await handled(w.gala.id, w.ana.id)]).toEqual([true, false, false])
  })
})

describe('teams of an event', () => {
  let w: World
  beforeAll(async () => { w = await world() })
  const eventIn = async (...teams: { id: string }[]) => {
    const event = await w.c.event()
    if (teams.length) await w.c.eventTeam(event, ...teams)
    return event
  }
  const save = async (by: Member, eventId: string, add: { id: string }[], remove: { id: string }[], over: Partial<EditEvent> = {}) =>
    saveEdit(by, editInput(await w.planOf(eventId), { teams: { add: add.map((t) => t.id), remove: remove.map((t) => t.id) }, ...over }))
  const ids = (...teams: { id: string }[]) => teams.map((t) => t.id).sort()

  test('a new event: a limited manager gives it one of their own, others may leave it without', async () => {
    const count = () => w.c.run((tx) => tx.$count(events))
    const before = await count()
    expect(await codeOf(createEvent(w.limited, newEvent()))).toBe('team_needed')
    expect(await codeOf(createEvent(w.limited, newEvent({ teams: [] })))).toBe('team_needed')
    expect(await codeOf(createEvent(w.limited, newEvent({ teams: [w.band.id, w.light.id] })))).toBe('not_found')
    expect(await codeOf(createEvent(w.none, newEvent()))).toBe('team_needed')
    expect(await codeOf(createEvent(w.none, newEvent({ teams: [w.band.id] })))).toBe('not_found')
    for (const by of [w.leader, w.employee]) expect(await codeOf(createEvent(by, newEvent({ teams: [w.band.id] })))).toBe('forbidden')
    expect(await count()).toBe(before)

    const { id } = await createEvent(w.limited, newEvent({ teams: [w.band.id] }))
    expect((await eventPage(w.limited, id)).teams).toEqual([{ id: w.band.id, name: 'Band' }])
    const free = await createEvent(w.c.owner, newEvent())
    expect(await w.teamsOn(free.id)).toEqual([])
    expect(await w.teamsOn((await createEvent(w.c.owner, newEvent({ teams: ids(w.band, w.light) }))).id)).toEqual(ids(w.band, w.light))
  })

  test('another company’s team is "not found"', async () => {
    const theirs = await (await makeCompany('Other')).team('Theirs')
    const event = await eventIn()
    expect(await codeOf(createEvent(w.c.owner, newEvent({ teams: [theirs.id] })))).toBe('not_found')
    expect(await codeOf(save(w.c.owner, event.id, [theirs], []))).toBe('not_found')
  })

  test('a limited manager changes only their own teams, and one of them stays', async () => {
    const event = await eventIn(w.band, w.light)
    expect(await codeOf(save(w.limited, event.id, [], [w.light]))).toBe('not_found')
    expect(await codeOf(save(w.limited, event.id, [], [w.band]))).toBe('team_needed')
    expect(await w.teamsOn(event.id)).toEqual(ids(w.band, w.light))
    expect((await w.read(event.id)).name).toBe('Summer Stage') // nothing else of the form was saved either
    expect(await codeOf(tryEditTimes(w.limited, editInput(await w.planOf(event.id), { teams: { add: [], remove: [w.band.id] } })))).toBe('team_needed')
    const form = await eventForm(w.limited, event.id)
    expect({ teams: form.teams, choices: form.choices }).toEqual({ teams: [{ id: w.band.id, name: 'Band' }], choices: [{ id: w.band.id, name: 'Band' }] })
    expect((await eventForm(w.c.owner, event.id)).choices.map((t) => t.name)).toEqual(['Band', 'Light'])

    await save(w.c.owner, event.id, [], [w.band, w.light])
    expect(await w.teamsOn(event.id)).toEqual([])
    expect(await codeOf(eventPage(w.limited, event.id))).toBe('not_found')
  })

  test('two forms at once: the second is asked to reload; a team that came with a shift stays', async () => {
    const event = await eventIn(w.band)
    const [first, second] = [await w.planOf(event.id), await w.planOf(event.id)]
    await saveEdit(w.c.owner, editInput(first, { teams: { add: [w.light.id], remove: [] } }))
    expect(await codeOf(saveEdit(w.c.owner, editInput(second, { teams: { add: [], remove: [w.band.id] } })))).toBe('reload')
    expect(await w.teamsOn(event.id)).toEqual(ids(w.band, w.light))

    const other = await eventIn(w.band)
    const shift = await w.c.shift(other)
    const open = await w.planOf(other.id)
    await crew.assign(w.c.owner, { eventId: other.id, places: [{ shiftId: shift.id, employeeId: w.zoe.id, duty: null }], teams: [w.light.id], allowed: [] })
    await saveEdit(w.c.owner, editInput(open, { teams: { add: [], remove: [w.band.id] } }))
    expect(await w.teamsOn(other.id)).toEqual(ids(w.light))
  })

  test('changing only teams tells nobody', async () => {
    const event = await eventIn(w.band)
    await w.assign(await w.c.shift(event), w.ana)
    await w.setStatus(event.id, 'confirmed')
    const count = () => w.c.run((tx) => tx.$count(notifications, eq(notifications.eventId, event.id)))
    const before = await count()
    const { told } = await save(w.c.owner, event.id, [w.light], [], { name: event.name, place: event.locationName })
    expect([told, await count()]).toEqual([0, before])
    expect(await w.teamsOn(event.id)).toEqual(ids(w.band, w.light))
  })
})
