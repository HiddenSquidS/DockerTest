import { eq, sql } from 'drizzle-orm'
import { describe, expect, test, vi } from 'vitest'
import { POST } from '@/app/api/auth/[...all]/route'
import { saveEvent } from '@/db/save-event'
import { employees, events, notifications, pushSubscriptions, shiftAssignments, teamMembers } from '@/db/schema'
import { publicQuery, rows } from '@/db/with-company'
import { editEvent } from '@/features/events/edit-event'
import { acceptInvitation, findInvitation, invitePerson, revokeInvitation } from '@/features/people/invitations'
import { getPerson, listPeople } from '@/features/people/queries'
import { newPersonSchema, personFormSchema } from '@/features/people/schemas'
import { createPerson, deactivatePerson, editPerson, reactivatePerson } from '@/features/people/service'
import { updateProfile } from '@/features/me/service'
import { deleteTeam, setLeader } from '@/features/teams/service'
import { resetLinkWorks } from '@/lib/auth'
import { createLogin } from '@/lib/create-login'
import { toAppError } from '@/lib/errors'
import { log } from '@/lib/log'
import { sendMail } from '@/lib/mail'
import type { Role } from '@/lib/permissions'
import { memberOf } from '@/lib/session'
import { editNow, makeCompany } from './world'

vi.mock('@/lib/mail', async (original) => ({ ...(await original<typeof import('@/lib/mail')>()), sendMail: vi.fn(async () => ({})) }))
const mail = vi.mocked(sendMail)

type Company = Awaited<ReturnType<typeof makeCompany>>
const password = 'a long enough password'
const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => toAppError(e).code)
const input = (over: Partial<Parameters<typeof createPerson>[1]> = {}) => ({ fullName: 'Nina New', role: 'employee' as Role, email: '', phone: '', notes: '', ...over })
const editInput = (p: { id: string; fullName: string; role: Role; email: string | null; phone: string | null }, over = {}) => ({ id: p.id, ...input({ fullName: p.fullName, role: p.role, email: p.email ?? '', phone: p.phone ?? '' }), ...over })
const post = (path: string, body: object, cookie = '') =>
  POST(new Request(`http://localhost:3000/api/auth/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'http://localhost:3000', cookie }, body: JSON.stringify(body) }))
const signIn = (email: string, pw = password) => post('sign-in/email', { email, password: pw })
const sessionsOf = async (userId: string) => (await publicQuery((tx) => rows(tx, sql`select id from auth.sessions where user_id = ${userId}`))).length
const loginsOf = (email: string) => publicQuery((tx) => rows<{ id: string }>(tx, sql`select id from auth.users where lower(email) = lower(${email})`))
const tokenIn = (link: string) => link.split('/invite/')[1]!

/** A person of this company who signs in with `password` */
async function signedUp(a: Company, over: Parameters<Company['person']>[0] = {}) {
  const person = await a.person(over)
  const userId = await createLogin({ email: person.email!, name: person.fullName, password })
  await a.run((tx) => tx.update(employees).set({ userId }).where(eq(employees.id, person.id)))
  return { ...person, email: person.email!, userId, member: (await memberOf(userId))! }
}
const assign = (a: Company, shift: { id: string; eventId: string }, employeeId: string) =>
  a.run((tx) => saveEvent(tx, shift.eventId, () => tx.insert(shiftAssignments).values({ companyId: a.companyId, eventId: shift.eventId, shiftId: shift.id, employeeId, assignedBy: a.owner.employeeId })))
const setStatus = (a: Company, eventId: string, status: 'tentative' | 'confirmed' | 'cancelled') =>
  a.run((tx) => saveEvent(tx, eventId, () => tx.update(events).set({ status }).where(eq(events.id, eventId))))
const answers = async (a: Company, employeeId: string) =>
  Object.fromEntries((await a.run((tx) => tx.select().from(shiftAssignments).where(eq(shiftAssignments.employeeId, employeeId)))).map((r) => [r.shiftId, r]))

describe('who may change whom', () => {
  test('managers handle employees, owners everyone, employees nobody', async () => {
    const a = await makeCompany()
    const manager = (await a.person({ role: 'manager' })).member
    const employee = (await a.person()).member
    const make = (who: typeof manager, role: Role) => codeOf(createPerson(who, input({ role })))
    expect([await make(a.owner, 'owner'), await make(a.owner, 'manager'), await make(a.owner, 'employee')]).toEqual(['ok', 'ok', 'ok'])
    expect([await make(manager, 'owner'), await make(manager, 'manager'), await make(manager, 'employee')]).toEqual(['forbidden', 'forbidden', 'ok'])
    expect(await make(employee, 'employee')).toBe('forbidden')

    const actions = (who: typeof manager, p: Awaited<ReturnType<Company['person']>>) =>
      Promise.all([
        codeOf(editNow(who, editInput(p))), codeOf(invitePerson(who, { id: p.id, by: 'link' })), codeOf(revokeInvitation(who, { id: p.id })),
        codeOf(deactivatePerson(who, { id: p.id, shiftIds: [] })), codeOf(reactivatePerson(who, { id: p.id })),
      ])
    const [colleague, worker] = [await a.person({ role: 'manager' }), await a.person()]
    expect(await actions(manager, colleague)).toEqual(Array(5).fill('forbidden'))
    expect(await actions(employee, worker)).toEqual(Array(5).fill('forbidden'))
    expect(await codeOf(editNow(manager, editInput(worker, { fullName: 'Renamed' })))).toBe('ok')
    expect(await codeOf(editNow(manager, editInput(worker, { role: 'manager' })))).toBe('forbidden')
    expect(await codeOf(editNow(a.owner, editInput(worker, { role: 'manager' })))).toBe('ok')
    expect([await codeOf(listPeople(employee)), await codeOf(getPerson(employee, employee.employeeId))]).toEqual(['forbidden', 'forbidden'])
  })

  test("another company's people do not exist", async () => {
    const [a, b] = [await makeCompany('A'), await makeCompany('B')]
    const theirs = await b.person({ fullName: 'Only in B' })
    const all = [
      editNow(a.owner, editInput(theirs)), invitePerson(a.owner, { id: theirs.id, by: 'link' }), revokeInvitation(a.owner, { id: theirs.id }),
      deactivatePerson(a.owner, { id: theirs.id, shiftIds: [] }), reactivatePerson(a.owner, { id: theirs.id }), getPerson(a.owner, theirs.id), getPerson(a.owner, 'not-an-id'),
    ]
    expect(await Promise.all(all.map(codeOf))).toEqual(Array(all.length).fill('not_found'))
    expect((await listPeople(a.owner)).map((p) => p.name)).not.toContain('Only in B')
  })
})

describe('details', () => {
  test('phone numbers become international with the country of the company; nonsense is refused', async () => {
    const a = await makeCompany()
    const { id } = await createPerson(a.owner, input({ phone: '070 123 456', email: 'Nina@Example.com ' .trim(), notes: 'Drives the van' }))
    expect(await getPerson(a.owner, id)).toMatchObject({ phone: '+38970123456', email: 'nina@example.com', notes: 'Drives the van', login: 'none', inactive: false })
    expect(await codeOf(createPerson(a.owner, input({ phone: '12' })))).toBe('phone_invalid')
    await editNow(a.owner, { id, ...input() })
    expect(await getPerson(a.owner, id)).toMatchObject({ phone: null, email: null, notes: null })
  })

  test('the list knows how far everyone is with signing in', async () => {
    const a = await makeCompany()
    const [invited, expired] = [await a.person({ fullName: 'Invited' }), await a.person({ fullName: 'Expired' })]
    await a.person({ fullName: 'Nobody', email: null })
    await invitePerson(a.owner, { id: invited.id, by: 'link' })
    await invitePerson(a.owner, { id: expired.id, by: 'link' })
    await a.run((tx) => tx.execute(sql`update invitations set expires_at = now() - interval '1 minute' where employee_id = ${expired.id}`))
    expect(Object.fromEntries((await listPeople(a.owner)).map((p) => [p.name, p.login]))).toEqual({ Invited: 'invited', Expired: 'expired', Nobody: 'none', 'Olga Owner': 'active' })
  })

  test('the person page lists shifts that have not ended, with their answers', async () => {
    const a = await makeCompany()
    const p = await a.person()
    const [past, soon] = [await a.event({ inHours: -30, hours: 4 }), await a.event({ inHours: 30 })]
    const [over, ahead] = [await a.shift(past), await a.shift(soon, { name: 'Show' })]
    await assign(a, over, p.id)
    await assign(a, ahead, p.id)
    expect((await getPerson(a.owner, p.id)).shifts).toMatchObject([{ name: 'Show', event_id: soon.id, event_status: 'tentative', answer: 'notAsked' }])
    await setStatus(a, soon.id, 'confirmed')
    expect((await getPerson(a.owner, p.id)).shifts).toMatchObject([{ event_status: 'confirmed', answer: 'pending' }])
  })
})

describe('a form that was open while something else happened', () => {
  /** What a form holds that is opened now, and then is saved with only the note changed */
  async function open(a: Company, person: { id: string }, teams: { id: string }[] = []) {
    const p = await getPerson(a.owner, person.id)
    const was = { fullName: p.name, role: p.role, email: p.email, phone: p.phone, notes: p.notes, seesOnlyTeams: p.sees_only_teams, teams: p.teams.map((t) => t.id) }
    const save = (over = {}, from = was) => editPerson(a.owner, {
      id: p.id, was: from, ...from, email: from.email ?? '', phone: from.phone ?? '', notes: 'Has a van', teams: { shown: teams.map((t) => t.id), chosen: from.teams }, ...over,
    })
    return { save, code: () => codeOf(save()) }
  }

  test('nothing that someone else saved meanwhile is put back: rights, contact details, teams', async () => {
    const a = await makeCompany()
    const team = await a.team('Sound')
    const changes: ((p: Awaited<ReturnType<Company['person']>>) => Promise<unknown>)[] = [
      (p) => editNow(a.owner, editInput(p, { role: 'employee' })),
      (p) => editNow(a.owner, editInput(p, { email: `new-${p.id}@example.com` })),
      (p) => editNow(a.owner, editInput(p, { fullName: 'Married Name' })),
      (p) => editNow(a.owner, editInput(p, { notes: 'Allergic to nuts' })),
      (p) => editNow(a.owner, editInput(p, { seesOnlyTeams: true, teams: { shown: [team.id], chosen: [team.id] } })),
      (p) => editNow(a.owner, editInput(p, { teams: { shown: [team.id], chosen: [team.id] } })),
      (p) => updateProfile(p.member, { was: { fullName: p.fullName, phone: p.phone }, fullName: p.fullName, phone: '070 400 400' }), // the person in their own profile
    ]
    for (const change of changes) {
      const p = await a.person({ role: 'manager' })
      const form = await open(a, p, [team])
      await change(p)
      const now = await getPerson(a.owner, p.id)
      expect(await form.code()).toBe('reload')
      expect(await getPerson(a.owner, p.id)).toEqual(now)
    }
  })

  test('nobody is refused without need: saving twice, an invitation accepted, teams the form does not change', async () => {
    const a = await makeCompany()
    const [p, sound, gone] = [await a.person({ phone: '+38970300300' }), await a.team('Sound'), await a.team('Gone')]
    await a.run((tx) => tx.insert(teamMembers).values([sound, gone].map((t) => ({ companyId: a.companyId, teamId: t.id, employeeId: p.id }))))
    const token = tokenIn((await invitePerson(a.owner, { id: p.id, by: 'link' })).link)
    const form = await open(a, p, [sound, gone])
    await acceptInvitation({ token, password })
    await setLeader(a.owner, { id: sound.id, employeeId: p.id, leader: true })
    await a.team('Made meanwhile', [p])
    await deleteTeam(a.owner, { id: gone.id })
    expect(await codeOf(form.save())).toBe('not_found') // ticked, so it says that the team has gone, and offers those there are
    const left = { shown: [sound.id], chosen: [sound.id] }
    const saved = await form.save({ phone: '070 400 400', email: p.email!.toUpperCase(), teams: left })
    expect(await codeOf(form.save({ phone: '070 500 500', teams: left }, saved))).toBe('ok')
    expect(await getPerson(a.owner, p.id)).toMatchObject({ phone: '+38970500500', email: p.email, notes: 'Has a van', teams: [{ name: 'Made meanwhile' }, { name: 'Sound', leader: true }] })
  })
})

/** Teams and people for BR-18. Igor sees only Drivers; Dino is in Drivers and leads Sound; Sara is in Sound only. */
async function withTeams() {
  const a = await makeCompany()
  const [igor, dino, sara, mara] = [
    await a.person({ fullName: 'Igor Limited', role: 'manager', seesOnlyTeams: true }), await a.person({ fullName: 'Dino Driver' }),
    await a.person({ fullName: 'Sara Sound', notes: 'Private' }), await a.person({ fullName: 'Mara Manager', role: 'manager' }),
  ]
  const [drivers, sound] = [await a.team('Drivers', [igor, dino]), await a.team('Sound', [sara], [dino])]
  return { a, igor, dino, sara, manager: mara.member, drivers, sound, limited: await a.memberNow(igor), leader: await a.memberNow(dino) }
}
const teamsOf = async (a: Company, employeeId: string) =>
  Object.fromEntries((await a.run((tx) => tx.select().from(teamMembers).where(eq(teamMembers.employeeId, employeeId)))).map((m) => [m.teamId, m.isLeader]))
const pick = (shown: { id: string }[], chosen: { id: string }[]) => ({ shown: shown.map((t) => t.id), chosen: chosen.map((t) => t.id) })

describe('a manager limited to teams (BR-18)', () => {
  test('sees only the people of their teams, and of their teams only their own', async () => {
    const { a, limited, dino, sara, drivers, sound } = await withTeams()
    expect((await listPeople(limited)).map((p) => [p.name, p.teams])).toEqual([
      ['Dino Driver', [{ id: drivers.id, name: 'Drivers', leader: false }]], ['Igor Limited', [{ id: drivers.id, name: 'Drivers', leader: false }]],
    ])
    expect((await getPerson(limited, dino.id)).teams.map((t) => t.name)).toEqual(['Drivers'])
    expect(await codeOf(getPerson(limited, sara.id))).toBe('not_found')
    expect((await listPeople(a.owner)).find((p) => p.id === dino.id)!.teams).toEqual([{ id: drivers.id, name: 'Drivers', leader: false }, { id: sound.id, name: 'Sound', leader: true }])
  })

  test('edits and invites employees of their teams; everyone else does not exist, and nobody is deactivated', async () => {
    const { a, limited, dino, sara, igor, drivers } = await withTeams()
    const [colleague, vera] = [await a.person({ role: 'manager' }), await a.person()]
    await a.run((tx) => tx.insert(teamMembers).values([colleague, vera].map((p) => ({ companyId: a.companyId, teamId: drivers.id, employeeId: p.id }))))
    const actions = (p: Awaited<ReturnType<Company['person']>>) =>
      Promise.all([
        codeOf(editNow(limited, editInput(p))), codeOf(invitePerson(limited, { id: p.id, by: 'link' })), codeOf(revokeInvitation(limited, { id: p.id })),
        codeOf(deactivatePerson(limited, { id: p.id, shiftIds: [] })), codeOf(reactivatePerson(limited, { id: p.id })),
      ])
    expect(await actions(vera)).toEqual(['ok', 'ok', 'ok', 'forbidden', 'forbidden'])
    expect(await actions(sara)).toEqual(['not_found', 'not_found', 'not_found', 'forbidden', 'forbidden'])
    expect(await actions(colleague)).toEqual(Array(5).fill('forbidden'))
    expect(await actions(igor)).toEqual(Array(5).fill('forbidden')) // their own limit least of all
    expect(await codeOf(editNow(limited, editInput(dino, { role: 'manager' })))).toBe('forbidden')
    expect((await getPerson(a.owner, dino.id)).inactive).toBe(false)
  })

  test('someone who only leads a team manages no people', async () => {
    const { leader, sara } = await withTeams()
    const codes = [
      listPeople(leader), getPerson(leader, sara.id), createPerson(leader, input()), editNow(leader, editInput(sara)), invitePerson(leader, { id: sara.id, by: 'link' }),
      revokeInvitation(leader, { id: sara.id }), deactivatePerson(leader, { id: sara.id, shiftIds: [] }), reactivatePerson(leader, { id: sara.id }),
    ]
    expect(await Promise.all(codes.map(codeOf))).toEqual(Array(codes.length).fill('forbidden'))
  })

  test('a shift on an event of others shows only when the person is busy', async () => {
    const { a, limited, dino, drivers, sound } = await withTeams()
    const [ours, theirs, noTeam, cancelled, saidNo] = [await a.event({ name: 'Ours' }), await a.event({ name: 'Secret gala', inHours: 40 }), await a.event({ name: 'Secret plan', inHours: 90 }), await a.event({ name: 'Secret end', inHours: 60 }), await a.event({ name: 'Secret no', inHours: 70 })]
    await a.eventTeam(ours, drivers)
    await a.eventTeam(theirs, sound)
    const shifts = await Promise.all([a.shift(ours, { name: 'Drive' }), ...[theirs, noTeam, cancelled, saidNo].map((e) => a.shift(e, { name: 'Secret shift' }))])
    for (const s of shifts) await assign(a, s, dino.id)
    await setStatus(a, cancelled.id, 'cancelled')
    await a.run((tx) => tx.update(shiftAssignments).set({ response: 'declined', respondedAt: new Date() }).where(eq(shiftAssignments.shiftId, shifts[4]!.id)))

    const seen = await getPerson(limited, dino.id)
    expect(seen.shifts.map((s) => s.event_name)).toEqual(['Ours'])
    expect(seen.elsewhere).toEqual([theirs, noTeam].map((e) => ({ starts_at: e.startsAt, ends_at: e.endsAt, time_zone: 'Europe/Skopje' })))
    expect(JSON.stringify(seen)).not.toMatch(new RegExp(['Secret', 'Sound', sound.id, theirs.id, noTeam.id, shifts[1]!.id].join('|')))
    const all = await getPerson(a.owner, dino.id)
    expect([all.shifts.length, all.elsewhere]).toEqual([5, []])
  })

  test('a new person gets one of their teams', async () => {
    const { a, limited, igor, drivers, sound } = await withTeams()
    const make = (who: typeof limited, teams?: ReturnType<typeof pick>) => createPerson(who, input({ teams }))
    const before = (await listPeople(a.owner)).length
    expect([await codeOf(make(limited)), await codeOf(make(limited, pick([drivers], [])))]).toEqual(['team_needed', 'team_needed'])
    expect([await codeOf(make(limited, pick([sound], [sound]))), await codeOf(make(limited, pick([drivers], [drivers, sound])))]).toEqual(['not_found', 'not_found'])
    expect((await listPeople(a.owner)).length).toBe(before)
    const { id } = await make(limited, pick([drivers], [drivers]))
    expect((await getPerson(limited, id)).teams.map((t) => t.name)).toEqual(['Drivers'])

    await a.run((tx) => tx.delete(teamMembers).where(eq(teamMembers.employeeId, igor.id)))
    const inNone = await a.memberNow(igor)
    expect([await codeOf(make(inNone)), await codeOf(make(inNone, pick([drivers], [drivers]))), await listPeople(inNone)]).toEqual(['team_needed', 'not_found', []])
  })

  test('moves people only between their own teams, and nobody out of all of them', async () => {
    const { a, igor, dino, drivers, sound } = await withTeams()
    const vans = await a.team('Vans', [igor])
    const limited = await a.memberNow(igor)
    const move = (teams: ReturnType<typeof pick>, over = {}) => codeOf(editNow(limited, editInput(dino, { teams, ...over })))
    expect(await move(pick([drivers, vans], []), { fullName: 'Gone' })).toBe('team_needed')
    expect(await move(pick([drivers, vans, sound], [vans]))).toBe('not_found')
    expect((await getPerson(a.owner, dino.id)).name).toBe('Dino Driver') // refused as a whole
    expect(await teamsOf(a, dino.id)).toEqual({ [drivers.id]: false, [sound.id]: true })
    expect(await move(pick([drivers, vans], [vans]))).toBe('ok')
    expect(await teamsOf(a, dino.id)).toEqual({ [vans.id]: false, [sound.id]: true })
  })
})

describe('the sign-in of someone who leads a team outside those of a limited manager (FR-ACC-3)', () => {
  test('whoever becomes a leader needs a new invitation: the link a manager made before is dead', async () => {
    const { a, limited, dino, sara, manager, drivers, sound } = await withTeams()
    await a.run((tx) => tx.update(teamMembers).set({ isLeader: false }).where(eq(teamMembers.employeeId, dino.id)))
    const [made, other] = [await invitePerson(limited, { id: dino.id, by: 'link' }), await invitePerson(manager, { id: sara.id, by: 'link' })]
    await setLeader(a.owner, { id: drivers.id, employeeId: dino.id, leader: false }) // changes nothing
    expect(await findInvitation(tokenIn(made.link))).toBeDefined()
    await setLeader(a.owner, { id: sound.id, employeeId: dino.id, leader: true })
    expect(await codeOf(acceptInvitation({ token: tokenIn(made.link), password }))).toBe('invitation_invalid')
    expect(await loginsOf(dino.email!)).toEqual([])
    expect(await getPerson(a.owner, dino.id)).toMatchObject({ login: 'none' })
    expect(await findInvitation(tokenIn(other.link))).toBeDefined() // only theirs
    await acceptInvitation({ token: tokenIn((await invitePerson(a.owner, { id: dino.id, by: 'link' })).link), password })
  })

  test('the limited manager can neither invite them nor change their email, and learns no name of a team', async () => {
    const { a, limited, dino, sound } = await withTeams()
    const byOwner = await invitePerson(a.owner, { id: dino.id, by: 'link' })
    mail.mockClear()
    const tries = [
      invitePerson(limited, { id: dino.id, by: 'link' }), invitePerson(limited, { id: dino.id, by: 'email' }),
      editNow(limited, editInput(dino, { email: `mine-${dino.id}@example.com` })), editNow(limited, editInput(dino, { email: '' })),
    ]
    const refusals = await Promise.all(tries.map((t) => t.then(() => 'ok', (e: unknown) => toAppError(e))))
    expect(refusals).toEqual(Array(4).fill(expect.objectContaining({ code: 'sign_in_by_others', details: undefined })))
    expect(mail).not.toHaveBeenCalled()
    expect(await findInvitation(tokenIn(byOwner.link))).toMatchObject({ email: dino.email }) // nor have they ended the owner's

    const seen = await getPerson(limited, dino.id)
    expect(seen).toMatchObject({ sign_in_by_others: true, email: dino.email })
    expect(JSON.stringify(seen)).not.toMatch(new RegExp(`Sound|${sound.id}`))
    expect(await codeOf(editNow(limited, editInput(dino, { phone: '070 999 111', email: dino.email!.toUpperCase() })))).toBe('ok') // the rest is theirs
  })

  test('it is theirs again without the hidden team, and always for a leader of their own team, or an unlimited manager', async () => {
    const { a, limited, manager, dino, drivers, sound } = await withTeams()
    const both = async (who: typeof limited) => [await codeOf(invitePerson(who, { id: dino.id, by: 'link' })), await codeOf(editNow(who, editInput(dino, { email: `${crypto.randomUUID()}@example.com` }))), (await getPerson(who, dino.id)).sign_in_by_others]
    expect([await both(manager), await both(a.owner)]).toEqual([['ok', 'ok', false], ['ok', 'ok', false]])
    await setLeader(a.owner, { id: drivers.id, employeeId: dino.id, leader: true })
    expect(await both(limited)).toEqual(['sign_in_by_others', 'sign_in_by_others', true])
    await setLeader(a.owner, { id: sound.id, employeeId: dino.id, leader: false })
    expect(await both(limited)).toEqual(['ok', 'ok', false])
  })
})

describe('teams in the form of a person', () => {
  test('ticked ones are added and unticked ones taken away; one the form did not know stays, and so does leading', async () => {
    const { a, manager, dino, sara, drivers, sound } = await withTeams()
    const meanwhile = await a.team('Meanwhile', [dino])
    await editNow(manager, editInput(dino, { teams: pick([drivers, sound], [sound]) }))
    expect(await teamsOf(a, dino.id)).toEqual({ [sound.id]: true, [meanwhile.id]: false })
    await editNow(manager, editInput(dino)) // a form without teams
    expect(await teamsOf(a, dino.id)).toEqual({ [sound.id]: true, [meanwhile.id]: false })
    await editNow(manager, editInput(sara, { teams: pick([drivers, sound], [drivers, drivers]) }))
    expect(await teamsOf(a, sara.id)).toEqual({ [drivers.id]: false })
    const { id } = await createPerson(manager, input({ teams: pick([drivers, sound], [drivers, sound]) }))
    expect((await getPerson(manager, id)).teams.map((t) => t.name)).toEqual(['Drivers', 'Sound'])
  })

  test('a team that was deleted meanwhile: refused as a whole if ticked, no matter if not', async () => {
    const { a, dino, drivers } = await withTeams()
    const gone = { id: crypto.randomUUID() }
    expect(await codeOf(editNow(a.owner, editInput(dino, { fullName: 'New name', teams: pick([drivers, gone], [drivers, gone]) })))).toBe('not_found')
    expect((await getPerson(a.owner, dino.id)).name).toBe('Dino Driver')
    expect(await codeOf(editNow(a.owner, editInput(dino, { fullName: 'New name', teams: pick([drivers, gone], [drivers]) })))).toBe('ok')
  })

  test('only an owner limits a manager, and the limit needs a team', async () => {
    const { a, manager, dino, drivers } = await withTeams()
    const other = await a.person({ role: 'manager' })
    const set = (who: typeof manager, over: object) => codeOf(editNow(who, editInput(other, over)))
    expect(await set(manager, { seesOnlyTeams: true, teams: pick([drivers], [drivers]) })).toBe('forbidden')
    expect(await set(a.owner, { seesOnlyTeams: true })).toBe('team_needed')
    expect(await set(a.owner, { seesOnlyTeams: true, teams: pick([drivers], []) })).toBe('team_needed')
    expect((await a.memberNow(other)).onlyTeams).toBeNull()
    expect(await set(a.owner, { seesOnlyTeams: true, teams: pick([drivers], [drivers]) })).toBe('ok')
    expect((await a.memberNow(other)).onlyTeams).toEqual([drivers.id])
    expect(await set(a.owner, { teams: pick([drivers], []) })).toBe('team_needed')
    expect(await set(a.owner, { fullName: 'Renamed' })).toBe('ok') // says nothing about the limit: it stays
    expect((await a.memberNow(other)).onlyTeams).toEqual([drivers.id])
    expect(await set(a.owner, { seesOnlyTeams: false, teams: pick([drivers], []) })).toBe('ok')
    expect((await a.memberNow(other)).onlyTeams).toBeNull()

    expect(await codeOf(createPerson(a.owner, input({ role: 'manager', seesOnlyTeams: true })))).toBe('team_needed')
    const { id } = await createPerson(a.owner, input({ role: 'manager', seesOnlyTeams: true, teams: pick([drivers], [drivers]) }))
    expect(await getPerson(a.owner, id)).toMatchObject({ role: 'manager', sees_only_teams: true })
    expect(await codeOf(editNow(manager, editInput(dino, { seesOnlyTeams: true })))).toBe('ok') // means nothing for an employee
    expect((await getPerson(a.owner, dino.id)).sees_only_teams).toBe(false)
  })

  test('the limit ends with the role and does not come back with it', async () => {
    const { a, igor, drivers } = await withTeams()
    for (const role of ['employee', 'owner'] as const) {
      await editNow(a.owner, editInput(igor, { role, seesOnlyTeams: true }))
      expect(await getPerson(a.owner, igor.id)).toMatchObject({ role, sees_only_teams: false })
      await editNow(a.owner, editInput(igor, { role: 'manager' }))
      expect((await a.memberNow(igor)).onlyTeams).toBeNull()
      await editNow(a.owner, editInput(igor, { role: 'manager', seesOnlyTeams: true }))
      expect((await a.memberNow(igor)).onlyTeams).toEqual([drivers.id])
    }
  })

  test('someone whose last team has gone can still get a new phone number', async () => {
    const { a, igor, drivers } = await withTeams()
    await a.run((tx) => tx.delete(teamMembers).where(eq(teamMembers.employeeId, igor.id)))
    expect(await codeOf(editNow(a.owner, editInput(igor, { phone: '070 999 111', teams: pick([drivers], []) })))).toBe('ok')
    expect(await getPerson(a.owner, igor.id)).toMatchObject({ phone: '+38970999111', sees_only_teams: true })
  })

  test('an invitation for a limited manager: by an owner, and they sign in with the limit', async () => {
    const { a, igor, manager, drivers } = await withTeams()
    expect(await codeOf(invitePerson(manager, { id: igor.id, by: 'link' }))).toBe('forbidden')
    await acceptInvitation({ token: tokenIn((await invitePerson(a.owner, { id: igor.id, by: 'link' })).link), password })
    const [login] = await loginsOf(igor.email!)
    expect(await memberOf(login!.id)).toMatchObject({ role: 'manager', onlyTeams: [drivers.id], leads: [] })
  })

  test('the form marks a missing team together with the other mistakes', () => {
    const values = { ...input({ fullName: '', phone: '12' }), seesOnlyTeams: false, teams: { shown: [], chosen: [] } }
    const problems = (needed: boolean) => personFormSchema('MK', () => needed).safeParse(values).error!.issues.map((i) => i.path.join('.')).sort()
    expect([problems(true), problems(false)]).toEqual([['fullName', 'phone', 'teams'], ['fullName', 'phone']])
    expect(newPersonSchema.safeParse(input()).success).toBe(true)
  })
})

describe('invitations', () => {
  test('email: says who invites and how to stop SMS, and carries the link', async () => {
    const a = await makeCompany('Vardar & Sons')
    const p = await a.person()
    mail.mockClear()
    vi.stubEnv('SMS_PROVIDER', 'live')
    const { link, sent } = await invitePerson(a.owner, { id: p.id, by: 'email' })
    vi.unstubAllEnvs()
    expect([sent, link]).toEqual([true, expect.stringMatching(/^http:\/\/localhost:3000\/invite\/[\w-]{43}$/)])
    expect(mail).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ to: p.email, subject: 'Vardar & Sons invites you to Backline' }))
    expect(mail.mock.calls[0]![0].text).toContain(link)
    expect(mail.mock.calls[0]![0].text).toMatch(/SMS to the phone number.*remove the number in Profile[^]*\n\nQuestions\? Call Vardar & Sons: \+389 70 \d{3} \d{3}$/)
    const stored = await a.run((tx) => rows<{ row: string }>(tx, sql`select i::text as row from invitations i where employee_id = ${p.id}`))
    expect(stored).toHaveLength(1)
    expect(stored[0]!.row).not.toContain(tokenIn(link))
  })

  test('email while SMS is off: no word about SMS', async () => {
    const a = await makeCompany()
    vi.stubEnv('SMS_PROVIDER', 'off')
    for (const phone of ['+38970555111', null]) {
      mail.mockClear()
      await invitePerson(a.owner, { id: (await a.person({ phone })).id, by: 'email' })
      expect(mail.mock.calls[0]![0].text).not.toMatch(/SMS|Profile/)
    }
    vi.unstubAllEnvs()
  })

  test('a failed email still gives a link that works', async () => {
    const a = await makeCompany()
    const p = await a.person()
    mail.mockRejectedValueOnce(Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }))
    const { link, sent } = await invitePerson(a.owner, { id: p.id, by: 'email' })
    expect(sent).toBe(false)
    expect(await findInvitation(tokenIn(link))).toMatchObject({ full_name: 'Petar Person' })
  })

  test('needs an email address, an active person, and nobody signed up yet', async () => {
    const a = await makeCompany()
    const [noEmail, inactive] = [await a.person({ email: null }), await a.person({ deactivatedAt: new Date() })]
    const codes = [noEmail.id, inactive.id, a.owner.employeeId].map((id) => codeOf(invitePerson(a.owner, { id, by: 'link' })))
    expect(await Promise.all(codes)).toEqual(['email_needed', 'employee_inactive', 'reload'])
  })

  test('an address that signs in someone else of the company cannot be invited; of another company nothing is said', async () => {
    const [a, b] = [await makeCompany(), await makeCompany()]
    const [colleague, theirs] = [await signedUp(a), await signedUp(b)]
    mail.mockClear()
    const [twice, elsewhere] = [await a.person({ email: colleague.email.toUpperCase() }), await a.person({ email: theirs.email })]
    expect(await codeOf(invitePerson(a.owner, { id: twice.id, by: 'email' }))).toBe('email_of_colleague')
    expect([mail.mock.calls.length, (await getPerson(a.owner, twice.id)).login]).toEqual([0, 'none'])
    expect(await codeOf(invitePerson(a.owner, { id: elsewhere.id, by: 'link' }))).toBe('ok')
  })

  test('accepting links the login to the person, once, and it can sign in', async () => {
    const a = await makeCompany()
    const p = await a.person()
    const token = tokenIn((await invitePerson(a.owner, { id: p.id, by: 'link' })).link)
    expect(await codeOf(acceptInvitation({ token, password: 'too short' }))).toBe('password_short')
    await acceptInvitation({ token, password })
    expect((await signIn(p.email!)).status).toBe(200)
    expect(await getPerson(a.owner, p.id)).toMatchObject({ login: 'active', login_email: p.email })
    expect(await codeOf(acceptInvitation({ token, password }))).toBe('invitation_invalid')
  })

  test('an old, cancelled, expired or unknown link does not work, nor one of a changed address or role or a deactivated person', async () => {
    const a = await makeCompany()
    const link = async (then: (p: Awaited<ReturnType<Company['person']>>) => Promise<unknown>) => {
      const p = await a.person()
      const token = tokenIn((await invitePerson(a.owner, { id: p.id, by: 'link' })).link)
      await then(p)
      return codeOf(acceptInvitation({ token, password }))
    }
    const results = [
      await link((p) => invitePerson(a.owner, { id: p.id, by: 'link' })),
      await link((p) => revokeInvitation(a.owner, { id: p.id })),
      await link((p) => a.run((tx) => tx.execute(sql`update invitations set expires_at = now() where employee_id = ${p.id}`))),
      await link((p) => editNow(a.owner, editInput(p, { email: `new-${p.id}@example.com` }))),
      await link((p) => editNow(a.owner, editInput(p, { role: 'owner' }))),
      await link((p) => deactivatePerson(a.owner, { id: p.id, shiftIds: [] })),
      await codeOf(acceptInvitation({ token: 'made-up', password })),
    ]
    expect(results).toEqual(Array(7).fill('invitation_invalid'))
    expect(await link((p) => editNow(a.owner, editInput(p, { fullName: 'Same address' })))).toBe('ok')
  })

  test('links last 7 days', async () => {
    const a = await makeCompany()
    const p = await a.person()
    await invitePerson(a.owner, { id: p.id, by: 'link' })
    const { invited_at, invitation_expires_at } = await getPerson(a.owner, p.id)
    expect(invitation_expires_at!.getTime() - invited_at!.getTime()).toBe(7 * 24 * 3_600_000)
  })

  test('two managers invite at the same moment: one open link is left', async () => {
    const a = await makeCompany()
    const p = await a.person()
    const made = await Promise.all(Array.from({ length: 5 }, () => invitePerson(a.owner, { id: p.id, by: 'link' })))
    const working = (await Promise.all(made.map((m) => findInvitation(tokenIn(m.link))))).filter(Boolean)
    expect(working).toHaveLength(1)
  })

  test('an address that already has a login is refused, and that login keeps working', async () => {
    const [a, b] = [await makeCompany(), await makeCompany()]
    const p = await b.person({ email: a.email })
    const token = tokenIn((await invitePerson(b.owner, { id: p.id, by: 'link' })).link)
    expect(await codeOf(acceptInvitation({ token, password }))).toBe('email_in_use')
    expect((await signIn(a.email, a.password)).status).toBe(200)
  })

  test('a login left over from a failed attempt is replaced', async () => {
    const a = await makeCompany()
    const p = await a.person()
    const token = tokenIn((await invitePerson(a.owner, { id: p.id, by: 'link' })).link)
    const leftOver = await createLogin({ email: p.email!, name: 'x', password: 'forgotten password' })
    expect((await signIn(p.email!, 'forgotten password')).status).toBe(403) // no person, no access
    await acceptInvitation({ token, password })
    expect((await loginsOf(p.email!)).map((l) => l.id)).not.toContain(leftOver)
    expect((await signIn(p.email!)).status).toBe(200)
  })

  test.each([['nothing yet', false], ['a login left over', true]])('clicks at the same moment end with one working login (%s)', async (_, leftOver) => {
    const a = await makeCompany()
    for (let round = 0; round < 4; round++) {
      const p = await a.person()
      const token = tokenIn((await invitePerson(a.owner, { id: p.id, by: 'link' })).link)
      if (leftOver) await createLogin({ email: p.email!, name: 'x', password })
      const clicks = [0, 0, 40, 90].map(async (delay) => {
        await new Promise((r) => setTimeout(r, delay))
        return codeOf(acceptInvitation({ token, password }))
      })
      expect((await Promise.all(clicks)).sort()).toEqual(['invitation_invalid', 'invitation_invalid', 'invitation_invalid', 'ok'])
      expect(await loginsOf(p.email!)).toHaveLength(1)
      expect((await signIn(p.email!)).status).toBe(200)
      expect(await getPerson(a.owner, p.id)).toMatchObject({ login: 'active' })
    }
  })
})

describe('deactivating (BR-12)', () => {
  test('declines shifts that have not ended as this manager, on every kind of event, and leaves worked ones', async () => {
    const a = await makeCompany()
    const p = await a.person()
    const manager = (await a.person({ role: 'manager' })).member
    const shifts = {
      past: await a.shift(await a.event({ inHours: -50 })),
      running: await a.shift(await a.event({ inHours: -2, hours: 6 })),
      confirmed: await a.shift(await a.event({ inHours: 50 })),
      tentative: await a.shift(await a.event({ inHours: 80 })),
      cancelled: await a.shift(await a.event({ inHours: 90 })),
    }
    for (const s of Object.values(shifts)) await assign(a, s, p.id)
    for (const s of [shifts.past, shifts.running, shifts.confirmed, shifts.cancelled]) await setStatus(a, s.eventId, 'confirmed')
    await a.run((tx) => tx.update(shiftAssignments).set({ response: 'accepted', respondedAt: new Date(), respondedBy: p.id }).where(eq(shiftAssignments.shiftId, shifts.confirmed.id)))
    await setStatus(a, shifts.cancelled.eventId, 'cancelled')
    const messages = () => a.run((tx) => tx.$count(notifications))
    const before = await messages()

    // Only what the manager has seen may be declined.
    const shown = (await getPerson(a.owner, p.id)).shifts.map((s) => s.id)
    expect(new Set(shown)).toEqual(new Set([shifts.running.id, shifts.confirmed.id, shifts.tentative.id, shifts.cancelled.id]))
    expect(await codeOf(deactivatePerson(manager, { id: p.id, shiftIds: shown.slice(1) }))).toBe('reload')
    expect((await answers(a, p.id))[shifts.confirmed.id]).toMatchObject({ response: 'accepted' })

    await deactivatePerson(manager, { id: p.id, shiftIds: shown })
    const now = await answers(a, p.id)
    for (const id of shown) expect(now[id]).toMatchObject({ response: 'declined', respondedBy: manager.employeeId })
    expect(now[shifts.past.id]).toMatchObject({ response: 'pending', respondedBy: null })
    expect(await messages()).toBe(before)

    await reactivatePerson(manager, { id: p.id })
    expect((await answers(a, p.id))[shifts.confirmed.id]).toMatchObject({ response: 'declined' })
    expect((await getPerson(a.owner, p.id)).inactive).toBe(false)
  })

  test('sessions and devices end at once, and signing in is refused until reactivated', async () => {
    const a = await makeCompany()
    const p = await signedUp(a)
    await signIn(p.email)
    await a.run((tx) => tx.insert(pushSubscriptions).values({ companyId: a.companyId, employeeId: p.id, endpoint: `https://push.example/${p.id}`, p256dh: 'x', auth: 'x' }))
    expect(await sessionsOf(p.userId)).toBe(1)
    await deactivatePerson(a.owner, { id: p.id, shiftIds: [] })
    expect([await sessionsOf(p.userId), await memberOf(p.userId), await a.run((tx) => tx.$count(pushSubscriptions))]).toEqual([0, null, 0])
    const refused = await signIn(p.email)
    expect([refused.status, await refused.json(), refused.headers.get('set-cookie'), await sessionsOf(p.userId)]).toEqual([403, { code: 'NO_ACCESS' }, null, 0])
    await reactivatePerson(a.owner, { id: p.id })
    expect((await signIn(p.email)).status).toBe(200)
  })

  test('the last active owner who can sign in stays', async () => {
    const a = await makeCompany()
    await a.person({ role: 'owner' }) // has no login, so does not count
    const me = { id: a.owner.employeeId, fullName: 'Olga Owner', role: 'owner' as Role, email: a.email, phone: null }
    expect(await getPerson(a.owner, me.id)).toMatchObject({ only_owner: true })
    expect(await codeOf(deactivatePerson(a.owner, { id: me.id, shiftIds: [] }))).toBe('last_owner')
    expect(await codeOf(editNow(a.owner, editInput(me, { role: 'manager' })))).toBe('last_owner')
    await signedUp(a, { role: 'owner' })
    expect(await codeOf(editNow(a.owner, editInput(me, { role: 'manager' })))).toBe('ok')
  })

  test('two owners remove each other at the same moment: one stays', async () => {
    const a = await makeCompany()
    const b = await signedUp(a, { role: 'owner' })
    const results = await Promise.all([
      codeOf(deactivatePerson(a.owner, { id: b.id, shiftIds: [] })),
      codeOf(editNow(b.member, { id: a.owner.employeeId, ...input({ fullName: 'Olga Owner', role: 'manager', email: a.email }) })),
    ])
    expect(results.sort()).toEqual(['ok', 'reload']) // whoever comes second is no owner any more
  })

  test('assigned to a shift at the same moment: never active on a shift nobody saw', async () => {
    const a = await makeCompany()
    for (let i = 0; i < 6; i++) {
      const p = await a.person()
      const event = await a.event({ inHours: 40 + i })
      const shift = await a.shift(event)
      await setStatus(a, event.id, 'confirmed')
      const assigning = editEvent(a.owner, event.id, async (tx) => {
        const [now] = await tx.select().from(employees).where(eq(employees.id, p.id))
        if (!now!.deactivatedAt) await tx.insert(shiftAssignments).values({ companyId: a.companyId, eventId: event.id, shiftId: shift.id, employeeId: p.id })
      })
      const [result] = await Promise.all([codeOf(deactivatePerson(a.owner, { id: p.id, shiftIds: [] })), assigning])
      const assigned = Boolean((await answers(a, p.id))[shift.id])
      expect([result, assigned]).toEqual(result === 'ok' ? ['ok', false] : ['reload', true])
    }
  })
})

describe('forgotten password (FR-ACC-4)', () => {
  async function resetToken(email: string) {
    mail.mockClear()
    expect((await post('request-password-reset', { email })).status).toBe(200)
    await vi.waitFor(() => expect(mail).toHaveBeenCalled())
    expect(mail.mock.calls[0]![0].to).toBe(email)
    return /reset-password\?token=(\S+)/.exec(mail.mock.calls[0]![0].text)![1]!
  }
  const reset = (token: string, newPassword: string) => post('reset-password', { token, newPassword })

  test('the answer is the same whether or not there is a login, and does not wait for the email', async () => {
    const a = await makeCompany()
    mail.mockImplementationOnce(() => new Promise(() => {})) // a mail server that never answers
    const [known, unknown] = [await post('request-password-reset', { email: a.email }), await post('request-password-reset', { email: `no-${a.email}` })]
    expect([known.status, await known.text()]).toEqual([unknown.status, await unknown.text()])
  })

  test('ends all sessions, removes devices and unlocks the account; the link works once', async () => {
    const a = await makeCompany()
    const p = await signedUp(a)
    await signIn(p.email)
    await signIn(p.email)
    await a.run((tx) => tx.insert(pushSubscriptions).values({ companyId: a.companyId, employeeId: p.id, endpoint: `https://push.example/${p.id}`, p256dh: 'x', auth: 'x' }))
    for (let i = 0; i < 11; i++) await signIn(p.email, 'wrong password!')
    expect((await signIn(p.email)).status).toBe(429)

    const token = await resetToken(p.email)
    expect((await reset(token, 'short')).status).toBe(400)
    expect(await resetLinkWorks(token)).toBe(true)
    const both = await Promise.all([reset(token, 'my new password 1'), reset(token, 'my new password 1')])
    expect(both.map((r) => r.status).sort()).toEqual([200, 400])
    expect(await sessionsOf(p.userId)).toBe(0)
    expect(await a.run((tx) => tx.$count(pushSubscriptions))).toBe(0)
    expect((await signIn(p.email, 'my new password 1')).status).toBe(200)
    expect((await signIn(p.email)).status).toBe(401)
    expect((await reset(token, 'another password 2')).status).toBe(400)
    expect([await resetLinkWorks(token), await resetLinkWorks('made-up')]).toEqual([false, false]) // the page says so at once
  })

  test('a new password ends the other open links of this person, and nobody else\'s', async () => {
    const [a, b] = [await makeCompany(), await makeCompany()]
    const [first, second, theirs] = [await resetToken(a.email), await resetToken(a.email), await resetToken(b.email)]
    expect((await reset(first, 'my new password 1')).status).toBe(200)
    expect((await reset(second, 'another password 2')).status).toBe(400)
    expect((await reset(theirs, 'their new password')).status).toBe(200)
  })

  test('an email that cannot be sent leaves its code in the log, not the address', async () => {
    const a = await makeCompany()
    const logged = vi.spyOn(log, 'error')
    mail.mockRejectedValueOnce(Object.assign(new Error(`535 no login for ${a.email}`), { code: 'EAUTH', responseCode: 535 }))
    expect((await post('request-password-reset', { email: a.email })).status).toBe(200)
    await vi.waitFor(() => expect(logged).toHaveBeenCalled())
    expect(logged.mock.calls).toEqual([[{ code: 'email_535' }, 'password reset email not sent']])
    logged.mockRestore()
  })

  test('the link ends after 1 hour', async () => {
    const a = await makeCompany()
    const token = await resetToken(a.email)
    const id = sql`identifier = ${`reset-password:${token}`}`
    const [row] = await publicQuery((tx) => rows<{ minutes: number }>(tx, sql`select round(extract(epoch from expires_at - now()) / 60)::int as minutes from auth.verifications where ${id}`))
    expect(row!.minutes).toBe(60)
    await publicQuery((tx) => tx.execute(sql`update auth.verifications set expires_at = now() - interval '1 second' where ${id}`))
    expect(await resetLinkWorks(token)).toBe(false)
    expect((await reset(token, 'my new password 1')).status).toBe(400)
    expect((await signIn(a.email, a.password)).status).toBe(200)
  })
})

