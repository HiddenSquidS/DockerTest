import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, test } from 'vitest'
import { employees, eventTeams, teamMembers, teams } from '@/db/schema'
import { listEvents } from '@/features/events/queries'
import { getPerson, listPeople } from '@/features/people/queries'
import { createPerson } from '@/features/people/service'
import { getTeam, listTeams, offeredTeams } from '@/features/teams/load'
import { teamChoices } from '@/features/teams/queries'
import { newTeamSchema } from '@/features/teams/schemas'
import { addMembers, createTeam, deleteTeam, removeMember, renameTeam, setLeader } from '@/features/teams/service'
import { toAppError } from '@/lib/errors'
import type { Member } from '@/lib/permissions'
import { editNow, makeCompany } from './world'

type Company = Awaited<ReturnType<typeof makeCompany>>
const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => toAppError(e).code)
const membersOf = async (a: Company, teamId: string) =>
  (await a.run((tx) => tx.select().from(teamMembers).where(eq(teamMembers.teamId, teamId)))).map((m) => m.employeeId).sort()

/** One of each kind: an unlimited manager, one limited to Drivers, someone who leads Drivers, and an employee. */
async function cast() {
  const a = await makeCompany()
  const [manager, limited, leader, driver, outsider] = [
    await a.person({ fullName: 'Mara Manager', role: 'manager' }), await a.person({ fullName: 'Igor Limited', role: 'manager', seesOnlyTeams: true }),
    await a.person({ fullName: 'Lena Leader' }), await a.person({ fullName: 'Dino Driver' }), await a.person({ fullName: 'Oto Outsider' }),
  ]
  const drivers = await a.team('Drivers', [limited, driver], [leader])
  const who = { owner: a.owner, manager: manager.member, limited: await a.memberNow(limited), leader: await a.memberNow(leader), employee: driver.member }
  return { a, drivers, who, manager, limited, leader, driver, outsider }
}
const everyone = ['owner', 'manager', 'limited', 'leader', 'employee'] as const

describe('who may do what with teams', () => {
  let c: Awaited<ReturnType<typeof cast>>
  beforeAll(async () => { c = await cast() })

  const calls: Record<string, (m: Member) => Promise<unknown>> = {
    create: (m) => createTeam(m, { name: `Team ${Math.random()}` }),
    rename: (m) => renameTeam(m, { id: c.drivers.id, name: 'Drivers' }),
    delete: async (m) => deleteTeam(m, { id: (await c.a.team(`Spare ${Math.random()}`)).id }),
    add: (m) => addMembers(m, { id: c.drivers.id, employeeIds: [c.outsider.id] }),
    remove: (m) => removeMember(m, { id: c.drivers.id, employeeId: c.outsider.id }),
    leader: (m) => setLeader(m, { id: c.drivers.id, employeeId: c.leader.id, leader: true }),
    list: (m) => listTeams(m),
    page: (m) => getTeam(m, c.drivers.id),
  }
  test.each(Object.keys(calls))('%s: owners, and managers who see everything', async (name) => {
    const results: string[] = []
    for (const role of everyone) results.push(await codeOf(calls[name]!(c.who[role])))
    expect(results).toEqual(['ok', 'ok', 'forbidden', 'forbidden', 'forbidden'])
  })

  test('the teams to choose from: all, the own ones of a limited manager, the ones someone leads', async () => {
    const { a, who, limited } = await cast()
    await a.team('zebra')
    await a.team('Audio')
    const names = (m: Member) => a.run(async (tx) => (await teamChoices(tx, m)).map((team) => team.name))
    expect(await Promise.all(everyone.map((role) => names(who[role])))).toEqual([['Audio', 'Drivers', 'zebra'], ['Audio', 'Drivers', 'zebra'], ['Drivers'], ['Drivers'], []])
    expect((await offeredTeams(who.limited)).map((team) => team.name)).toEqual(['Drivers'])
    expect([await codeOf(offeredTeams(who.leader)), await codeOf(offeredTeams(who.employee))]).toEqual(['forbidden', 'forbidden'])
    await removeMember(a.owner, { id: (await offeredTeams(who.limited))[0]!.id, employeeId: limited.id })
    expect(await names(await a.memberNow(limited))).toEqual([])
  })

  test('the teams of a limited manager: only an owner changes them, also among others', async () => {
    const { a, who, drivers, limited, outsider } = await cast()
    const sound = await a.team('Sound')
    expect(await codeOf(addMembers(who.manager, { id: sound.id, employeeIds: [outsider.id, limited.id] }))).toBe('forbidden')
    expect(await membersOf(a, sound.id)).toEqual([])
    expect(await codeOf(removeMember(who.manager, { id: drivers.id, employeeId: limited.id }))).toBe('forbidden')
    expect(await codeOf(setLeader(who.manager, { id: drivers.id, employeeId: limited.id, leader: true }))).toBe('forbidden')
    // Other managers and owners are like everyone else.
    expect(await codeOf(addMembers(who.manager, { id: sound.id, employeeIds: [a.owner.employeeId, who.manager.employeeId] }))).toBe('ok')
    expect(await codeOf(setLeader(who.manager, { id: sound.id, employeeId: a.owner.employeeId, leader: true }))).toBe('ok')

    expect((await getTeam(who.manager, sound.id)).members.map((p) => [p.leader, p.login]).sort()).toEqual([[false, false], [true, true]]) // the leader can sign in
    expect((await getTeam(who.manager, drivers.id)).members.find((p) => p.leader)).toMatchObject({ login: false })
    const seen = await getTeam(who.manager, drivers.id)
    expect(seen.members.find((p) => p.id === limited.id)).toMatchObject({ changeable: false, last_view: true })
    expect((await getTeam(who.manager, sound.id)).others.map((p) => p.id)).not.toContain(limited.id)
    expect((await getTeam(a.owner, sound.id)).others.map((p) => p.id)).toContain(limited.id)
    const [first] = [await a.person({ fullName: 'Ivan Isti', phone: '+38970111111' }), await a.person({ fullName: 'Ivan Isti', phone: '+38970222222' })]
    expect((await getTeam(a.owner, sound.id)).others.find((p) => p.id === first!.id)?.name).toBe('Ivan Isti (+389 70 111 111)')

    await addMembers(a.owner, { id: sound.id, employeeIds: [limited.id] })
    expect((await getTeam(a.owner, drivers.id)).members.find((p) => p.id === limited.id)).toMatchObject({ changeable: true, last_view: false })
    await removeMember(a.owner, { id: sound.id, employeeId: limited.id })
    await removeMember(a.owner, { id: drivers.id, employeeId: limited.id }) // the last one: they see nothing, not everything
    const now = await a.memberNow(limited)
    expect([now.onlyTeams, await listPeople(now), (await listEvents(now, { view: 'upcoming' })).events]).toEqual([[], [], []])
  })
})

describe('teams', () => {
  test('make, rename, and names that are taken in any spelling', async () => {
    const a = await makeCompany()
    const { id } = await createTeam(a.owner, { name: 'Sound crew' })
    const other = await createTeam(a.owner, { name: 'Lighting' })
    expect(await codeOf(createTeam(a.owner, { name: 'SOUND crew' }))).toBe('team_taken')
    expect(await codeOf(renameTeam(a.owner, { id: other.id, name: 'sound CREW' }))).toBe('team_taken')
    expect(await codeOf(renameTeam(a.owner, { id, name: 'Sound Crew' }))).toBe('ok') // its own name, written differently
    expect((await listTeams(a.owner)).map((team) => team.name)).toEqual(['Lighting', 'Sound Crew'])
    expect(await codeOf(createTeam((await makeCompany()).owner, { name: 'Sound crew' }))).toBe('ok') // another company
    expect(newTeamSchema.parse({ name: '  Drivers ' })).toEqual({ name: 'Drivers' })
    expect([newTeamSchema.safeParse({ name: '  ' }).success, newTeamSchema.safeParse({ name: 'x'.repeat(81) }).success]).toEqual([false, false])
  })

  test('the list counts people and names leaders; inactive people stay, marked, and are not offered or added', async () => {
    const a = await makeCompany()
    const [ana, boris, gone, idle] = [await a.person({ fullName: 'Ana' }), await a.person({ fullName: 'boris' }), await a.person({ fullName: 'Gone', deactivatedAt: new Date() }), await a.person({ fullName: 'Idle', deactivatedAt: new Date() })]
    const team = await a.team('Sound', [ana], [boris, gone])
    await a.team('Empty')
    expect(await listTeams(a.owner)).toEqual([
      { id: expect.any(String), name: 'Empty', people: 0, inactive: 0, leaders: [] },
      { id: team.id, name: 'Sound', people: 2, inactive: 1, leaders: ['boris'] },
    ])
    const page = await getTeam(a.owner, team.id)
    expect(page.members.map((p) => [p.name, p.inactive, p.leader])).toEqual([['Ana', false, false], ['boris', false, true], ['Gone', true, true]])
    expect(page.others.map((p) => p.name)).toEqual(['Olga Owner'])
    expect(await codeOf(addMembers(a.owner, { id: team.id, employeeIds: [idle.id] }))).toBe('employee_inactive')
    expect(await codeOf(setLeader(a.owner, { id: team.id, employeeId: gone.id, leader: false }))).toBe('ok')
    expect(await codeOf(setLeader(a.owner, { id: team.id, employeeId: gone.id, leader: true }))).toBe('employee_inactive')
  })

  test('adding someone again keeps them a leader, removing someone who has gone is fine', async () => {
    const { a, drivers, leader, driver, outsider } = await cast()
    await addMembers(a.owner, { id: drivers.id, employeeIds: [leader.id, outsider.id] })
    expect((await a.memberNow(leader)).leads).toEqual([drivers.id])
    await setLeader(a.owner, { id: drivers.id, employeeId: driver.id, leader: true })
    expect((await a.memberNow(driver)).leads).toEqual([drivers.id])
    await removeMember(a.owner, { id: drivers.id, employeeId: driver.id })
    expect(await codeOf(removeMember(a.owner, { id: drivers.id, employeeId: driver.id }))).toBe('ok')
    expect((await a.memberNow(driver)).leads).toEqual([])
    expect(await codeOf(setLeader(a.owner, { id: drivers.id, employeeId: driver.id, leader: true }))).toBe('not_found')
  })

  test('deleting keeps people and events; who saw them by this team only, sees less', async () => {
    const { a, drivers, limited, leader, driver, who } = await cast()
    const [mine, over] = [await a.event({ name: 'Tour' }), await a.event({ name: 'Last year', inHours: -5000 })]
    await a.eventTeam(mine, drivers)
    await a.eventTeam(over, drivers)
    expect((await getTeam(a.owner, drivers.id)).open_events).toBe(1)
    expect((await listEvents(who.limited, { view: 'upcoming' })).events.map((e) => e.name)).toEqual(['Tour'])
    await deleteTeam(who.manager, { id: drivers.id })
    expect(await codeOf(deleteTeam(a.owner, { id: drivers.id }))).toBe('not_found')
    expect(await codeOf(getTeam(a.owner, drivers.id))).toBe('not_found')
    expect([await a.run((tx) => tx.$count(teamMembers)), await a.run((tx) => tx.$count(eventTeams))]).toEqual([0, 0])
    expect((await listEvents(a.owner, { view: 'upcoming' })).events.map((e) => e.name)).toEqual(['Tour'])
    expect((await listPeople(a.owner)).map((p) => p.id)).toEqual(expect.arrayContaining([limited.id, leader.id, driver.id]))
    const now = await a.memberNow(limited)
    expect([now.onlyTeams, (await listEvents(now, { view: 'upcoming' })).events, (await a.memberNow(leader)).leads]).toEqual([[], [], []])
  })

  test("another company's teams and people do not exist", async () => {
    const [a, b] = [await cast(), await cast()]
    const [mine, theirs] = [a.drivers.id, b.drivers.id]
    const all = [
      renameTeam(a.a.owner, { id: theirs, name: 'Mine now' }), deleteTeam(a.a.owner, { id: theirs }), getTeam(a.a.owner, theirs), getTeam(a.a.owner, 'not-an-id'),
      addMembers(a.a.owner, { id: theirs, employeeIds: [a.driver.id] }), addMembers(a.a.owner, { id: mine, employeeIds: [b.driver.id] }), addMembers(a.a.owner, { id: mine, employeeIds: [a.outsider.id, b.driver.id] }),
      removeMember(a.a.owner, { id: theirs, employeeId: b.driver.id }), setLeader(a.a.owner, { id: theirs, employeeId: b.driver.id, leader: true }),
      createPerson(a.a.owner, { fullName: 'Nina', role: 'employee', email: '', phone: '', notes: '', teams: { shown: [theirs], chosen: [theirs] } }),
    ]
    expect(await Promise.all(all.map(codeOf))).toEqual(Array(all.length).fill('not_found'))
    expect((await listTeams(a.a.owner)).map((team) => team.id)).toEqual([mine])
    expect(await membersOf(b.a, theirs)).toEqual([b.limited.id, b.leader.id, b.driver.id].sort())
    expect(await membersOf(a.a, mine)).not.toContain(a.outsider.id)
    expect((await b.a.run((tx) => tx.select().from(teams))).map((team) => team.name)).toEqual(['Drivers'])
    // Taking the teams of a person who is not theirs away does nothing either.
    await editNow(a.a.owner, { id: a.driver.id, fullName: 'Dino', role: 'employee', email: '', phone: '', notes: '', teams: { shown: [theirs], chosen: [] } })
    expect(await membersOf(b.a, theirs)).toContain(b.driver.id)
  })

  test('deleted while a person is saved with it: all or nothing', async () => {
    const a = await makeCompany()
    for (let i = 0; i < 6; i++) {
      const [p, team] = [await a.person({ fullName: 'Before' }), await a.team(`Short ${i}`)]
      const edit = editNow(a.owner, { id: p.id, fullName: 'After', role: 'employee', email: '', phone: '', notes: '', teams: { shown: [team.id], chosen: [team.id] } })
      const [saved] = await Promise.all([codeOf(edit), deleteTeam(a.owner, { id: team.id })])
      expect(await getPerson(a.owner, p.id)).toMatchObject(saved === 'ok' ? { name: 'After', teams: [] } : { name: 'Before' })
      expect(['ok', 'not_found']).toContain(saved)
    }
  })

  test('limited at the same moment as another manager takes them out: never changed by the wrong person', async () => {
    const a = await makeCompany()
    const manager = (await a.person({ role: 'manager' })).member
    for (let i = 0; i < 6; i++) {
      const target = await a.person({ role: 'manager', email: null })
      const team = await a.team(`Race ${i}`, [target])
      const [limit, removed] = await Promise.all([
        codeOf(editNow(a.owner, { id: target.id, fullName: 'Target', role: 'manager', email: '', phone: '', notes: '', seesOnlyTeams: true })),
        codeOf(removeMember(manager, { id: team.id, employeeId: target.id })),
      ])
      expect([['ok', 'forbidden'], ['team_needed', 'ok']]).toContainEqual([limit, removed])
      const [now] = await a.run((tx) => tx.select().from(employees).where(eq(employees.id, target.id)))
      expect(now!.seesOnlyTeams).toBe(limit === 'ok')
    }
  })
})
