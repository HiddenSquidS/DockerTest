import { and, eq, sql } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { employees, events, eventShifts, invitations, shiftAssignments, teamMembers, teams } from '@/db/schema'
import type { Tx } from '@/db/with-company'
import { addShift, assign } from '@/features/event-crew/service'
import { editEvent, tryEdit } from '@/features/events/edit-event'
import { cancelEvent, createEvent, saveNotes, tryCancel } from '@/features/events/service'
import { invitePerson, revokeInvitation } from '@/features/people/invitations'
import { createItem, setCount } from '@/features/inventory/service'
import { createPerson, deactivatePerson, reactivatePerson } from '@/features/people/service'
import { addMembers, createTeam, deleteTeam, removeMember, renameTeam, setLeader } from '@/features/teams/service'
import { toAppError } from '@/lib/errors'
import type { Member } from '@/lib/permissions'
import { editNow, makeCompany, saveSettingsNow } from './world'

// Rights are read when a request comes in. These requests then wait for the company's turn, while an owner who has it
// changes the rights of whoever sent them.

const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => toAppError(e).code)
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

async function world() {
  const a = await makeCompany('Rights')
  const [manager, limited, leader, dino, sara] = [
    await a.person({ fullName: 'Mara Manager', role: 'manager' }), await a.person({ fullName: 'Igor Limited', role: 'manager', seesOnlyTeams: true }),
    await a.person({ fullName: 'Lena Leader' }), await a.person({ fullName: 'Dino Driver' }), await a.person({ fullName: 'Sara Sound' }),
  ]
  const [drivers, sound] = [await a.team('Drivers', [manager, limited, dino], [leader]), await a.team('Sound', [limited, sara])]
  const event = await a.event()
  await a.eventTeam(event, drivers)
  const shift = await a.shift(event)
  return { a, manager, limited, leader, dino, sara, drivers, sound, event, shift, ref: { eventId: event.id, version: event.version } }
}
type World = Awaited<ReturnType<typeof world>>

let w: World
beforeEach(async () => { w = await world() })

/** `change` is committed 0.3 s after it was made, and `action` starts in between, with the rights from before. */
async function during(change: (tx: Tx) => Promise<unknown>, action: () => Promise<unknown>) {
  let waited = false
  let result!: Promise<string>
  await w.a.run(async (tx) => {
    await tx.execute(sql`select app.lock_gear()`)
    await change(tx)
    result = codeOf(action())
    waited = await Promise.race([result.then(() => false), pause(300).then(() => true)])
  })
  return { waited, code: await result }
}

const set = (person: { id: string }, values: Partial<typeof employees.$inferInsert>) => (tx: Tx) => tx.update(employees).set(values).where(eq(employees.id, person.id))
const leave = (person: { id: string }, team: { id: string }) => (tx: Tx) => tx.delete(teamMembers).where(and(eq(teamMembers.employeeId, person.id), eq(teamMembers.teamId, team.id)))
const person = { fullName: 'Nina New', role: 'employee' as const, email: '', phone: '', notes: '' }

const settings = { name: 'x', timeZone: 'Europe/Skopje', prepMinutes: 0, returnMinutes: 0, urgentHours: 48, country: 'MK', contactPhone: '070 123 456', contactEmail: '' }
const ownerBecomesManager = async (tx: Tx) => {
  const [other] = await tx.select().from(employees).where(eq(employees.id, w.a.owner.employeeId))
  const [login] = (await tx.execute<{ id: string }>(sql`insert into auth.users (id, name, email) values (${crypto.randomUUID()}, 'x', ${`${crypto.randomUUID()}@example.com`}) returning id`)).rows
  await tx.insert(employees).values({ companyId: other!.companyId, fullName: 'Second owner', role: 'owner', userId: login!.id })
  await set({ id: other!.id }, { role: 'manager' })(tx)
}

/** Everything in the company that these actions could have changed */
const stateOf = ({ a }: World) => a.run(async (tx) => JSON.stringify([
  await tx.select().from(employees).orderBy(employees.id), await tx.select().from(teams).orderBy(teams.id), await tx.select().from(teamMembers).orderBy(teamMembers.teamId, teamMembers.employeeId),
  await tx.select().from(events), await tx.select().from(shiftAssignments), await tx.select().from(invitations), await tx.select().from(eventShifts),
]))

type Action = (by: Member) => Promise<unknown>
/** By an unlimited manager. Each would be saved if they still had their rights. */
const actions: Record<string, Action> = {
  createEvent: (by) => createEvent(by, { name: 'New show', place: 'Hall', address: null, notes: null, timeZone: 'Europe/Skopje', start: { local: '2031-06-11T20:00' }, end: { local: '2031-06-11T23:00' }, gearOut: null, gearBack: null }),
  saveNotes: (by) => saveNotes(by, { ...w.ref, notes: 'x' }),
  cancelEvent: (by) => cancelEvent(by, { ...w.ref, gearIsHere: false }),
  tryCancel: (by) => tryCancel(by, w.ref),
  addShift: (by) => addShift(by, { eventId: w.event.id, name: 'Night', start: { local: '2031-06-11T20:00' }, end: { local: '2031-06-11T23:00' } }),
  assign: (by) => assign(by, { eventId: w.event.id, places: [{ shiftId: w.shift.id, employeeId: w.sara.id, duty: null }], allowed: [] }),
  createPerson: (by) => createPerson(by, person),
  editPerson: (by) => editNow(by, { id: w.dino.id, ...person }),
  invitePerson: (by) => invitePerson(by, { id: w.dino.id, by: 'link' }),
  revokeInvitation: (by) => revokeInvitation(by, { id: w.dino.id }),
  deactivatePerson: (by) => deactivatePerson(by, { id: w.dino.id, shiftIds: [] }),
  reactivatePerson: (by) => reactivatePerson(by, { id: w.dino.id }),
  createTeam: (by) => createTeam(by, { name: 'New' }),
  renameTeam: (by) => renameTeam(by, { id: w.sound.id, name: 'New' }),
  deleteTeam: (by) => deleteTeam(by, { id: w.sound.id }),
  addMembers: (by) => addMembers(by, { id: w.sound.id, employeeIds: [w.dino.id] }),
  removeMember: (by) => removeMember(by, { id: w.drivers.id, employeeId: w.dino.id }),
  setLeader: (by) => setLeader(by, { id: w.drivers.id, employeeId: w.dino.id, leader: true }),
}

describe('an owner takes rights away while an action waits', () => {
  // limited to teams, among them that of the event and of the people: only the comparison can refuse it
  test.each(Object.keys(actions))('a manager gets limited to teams: %s', async (name) => {
    const result = await during(set(w.manager, { seesOnlyTeams: true }), () => actions[name]!(w.manager.member))
    expect(result).toEqual({ waited: true, code: 'reload' })
    const refused = await stateOf(w)
    expect(await codeOf(actions[name]!(w.a.owner))).toBe('ok') // so it was only the rights
    if (!['tryCancel', 'revokeInvitation', 'reactivatePerson'].includes(name)) expect(await stateOf(w)).not.toBe(refused)
  })

  test.each<[string, (w: World) => [person: { id: string }, change: (tx: Tx) => Promise<unknown>, action: Action]]>([
    ['a manager becomes an employee', () => [w.manager, set(w.manager, { role: 'employee' }), actions.saveNotes!]],
    ['an owner becomes a manager', () => [{ id: w.a.owner.employeeId }, ownerBecomesManager, actions.editPerson!]],
    ['an owner becomes a manager: settings', () => [{ id: w.a.owner.employeeId }, ownerBecomesManager, (by) => saveSettingsNow(by, settings)]],
    ['a manager is deactivated', () => [w.manager, set(w.manager, { deactivatedAt: new Date() }), actions.createPerson!]],
    ['a limited manager loses the team of the event', () => [w.limited, leave(w.limited, w.drivers), actions.saveNotes!]],
    ['a limited manager loses the team of a person', () => [w.limited, leave(w.limited, w.drivers), actions.editPerson!]],
    ['a limited manager loses another team', () => [w.limited, leave(w.limited, w.sound), (by) => createPerson(by, { ...person, teams: { shown: [w.drivers.id], chosen: [w.drivers.id] } })]],
    ['the team of a limited manager is deleted', () => [w.limited, (tx) => tx.delete(teams).where(eq(teams.id, w.sound.id)), actions.saveNotes!]],
    ['a leader leads no more', () => [w.leader, (tx) => tx.update(teamMembers).set({ isLeader: false }).where(eq(teamMembers.employeeId, w.leader.id)), (by) => assign(by, { eventId: w.event.id, places: [{ shiftId: w.shift.id, employeeId: w.dino.id, duty: null }], allowed: [] })]],
    ['a leader is taken out of the team', () => [w.leader, leave(w.leader, w.drivers), (by) => assign(by, { eventId: w.event.id, places: [{ shiftId: w.shift.id, employeeId: w.dino.id, duty: null }], allowed: [] })]],
  ])('%s', async (_, make) => {
    const [who, change, action] = make(w)
    const before = await w.a.memberNow(who)
    expect(await during(change, () => action(before))).toEqual({ waited: true, code: 'reload' })
    expect(await w.a.run((tx) => tx.$count(shiftAssignments))).toBe(0)
  })

  test('stock', async () => {
    const item = await w.a.bulkItem()
    const count = () => setCount(w.manager.member, { id: item.id, quantity: 3, oldQuantity: 10 })
    const make = () => createItem(w.manager.member, { name: 'Stand', itemGroup: 'miscellaneous', categoryId: null, newCategory: null, brand: null, model: null, notes: null, tracking: 'individual' })
    expect(await during(set(w.manager, { role: 'employee' }), count)).toEqual({ waited: true, code: 'reload' })
    await w.a.run(set(w.manager, { role: 'manager' }))
    expect(await during(set(w.manager, { role: 'employee' }), make)).toEqual({ waited: true, code: 'reload' })
    await w.a.run(set(w.manager, { role: 'manager' }))
    expect(await codeOf(count())).toBe('ok')
  })

  test('a preview and a save on an event run nothing with rights that have gone', async () => {
    for (const edit of [editEvent, tryEdit]) {
      let ran = false
      const { code } = await during(set(w.manager, { fullName: 'x', role: 'employee' }), () => edit(w.manager.member, w.event.id, async () => { ran = true }))
      expect([code, ran]).toEqual(['reload', false])
      await w.a.run(set(w.manager, { role: 'manager' }))
    }
  })

  test('what does not touch the rights stops nobody', async () => {
    const [limited, manager] = [await w.a.memberNow(w.limited), w.manager.member]
    expect(await during(set(w.limited, { fullName: 'Igor Renamed', phone: null }), () => actions.saveNotes!(limited))).toEqual({ waited: true, code: 'ok' })
    // An unlimited manager sees everything, whatever teams they are in or lead.
    expect(await during((tx) => tx.update(teamMembers).set({ isLeader: true }).where(eq(teamMembers.employeeId, w.manager.id)), () => actions.editPerson!(manager))).toEqual({ waited: true, code: 'ok' })
    // The same people, joined and left by others
    expect(await during(leave(w.dino, w.drivers), () => actions.createTeam!(manager))).toEqual({ waited: true, code: 'ok' })
  })
})

describe('every change of rights waits for the same turn, or the check above would come too early', () => {
  let c: World
  beforeAll(async () => { c = await world() })
  test.each<[string, () => Promise<unknown>]>([
    ['role', () => editNow(c.a.owner, { id: c.manager.id, ...person, role: 'employee' })],
    ['limit', () => editNow(c.a.owner, { id: c.manager.id, ...person, role: 'manager', seesOnlyTeams: true })],
    ['teams in the form', () => editNow(c.a.owner, { id: c.dino.id, ...person, teams: { shown: [c.drivers.id], chosen: [] } })],
    ['deactivated', () => deactivatePerson(c.a.owner, { id: c.sara.id, shiftIds: [] })],
    ['added', () => addMembers(c.a.owner, { id: c.sound.id, employeeIds: [c.leader.id] })],
    ['taken out', () => removeMember(c.a.owner, { id: c.sound.id, employeeId: c.limited.id })],
    ['leader', () => setLeader(c.a.owner, { id: c.drivers.id, employeeId: c.leader.id, leader: false })],
    ['team deleted', () => deleteTeam(c.a.owner, { id: c.drivers.id })],
  ])('%s', async (_, change) => {
    let result!: Promise<string>
    const waited = await c.a.run(async (tx) => {
      await tx.execute(sql`select app.lock_gear()`)
      result = codeOf(change())
      return Promise.race([result.then(() => false), pause(150).then(() => true)])
    })
    expect([waited, await result]).toEqual([true, 'ok'])
  })
})
