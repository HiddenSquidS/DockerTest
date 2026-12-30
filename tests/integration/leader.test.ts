import { eq } from 'drizzle-orm'
import { describe, expect, test } from 'vitest'
import { employees, eventShifts, eventTeams, notifications, shiftAssignments, teamMembers } from '@/db/schema'
import { confirmedOverlaps, openOverlaps, type Overlap } from '@/features/event-crew/overlaps'
import { getCrew } from '@/features/event-crew/queries'
import { assignSchema } from '@/features/event-crew/schemas'
import * as crew from '@/features/event-crew/service'
import { getTeamEvent, getTeamEvents } from '@/features/event-crew/team-queries'
import { answerShift } from '@/features/me/service'
import type { AppError } from '@/lib/errors'
import type { Member } from '@/lib/permissions'
import { messageLink } from '@/messages/links'
import { readMessage } from '@/worker/read-message'
import { crewSteps, deleteShiftNow, plus, typed } from './crew-steps'
import { hoursFromNow, makeCompany } from './world'

const refused = (run: Promise<unknown>) => run.then(() => expect.fail('should have been refused'), (e: unknown) => e as AppError)
const was = (s: { name: string; startsAt: Date; endsAt: Date }) => ({ name: s.name, startsAt: s.startsAt, endsAt: s.endsAt })

/**
 * Sound: Ana, Filip, led by Lea. Stage: Sara, Filip, led by Kim. Mia is a manager limited to Sound. The event is one of
 * Sound, and Ana, Filip and Sara are on its shift. The gala is one of Stage, at the same time, and nothing of it may be seen by Lea and Mia.
 */
async function world() {
  const a = await makeCompany()
  const [ana, filip, sara, lea, kim, ivan] = [
    await a.person({ fullName: 'Ana', phone: '+38970000001', email: 'ana@private.example' }), await a.person({ fullName: 'Filip', phone: '+38970000002' }), await a.person({ fullName: 'Sara', phone: '+38970000003', email: 'sara@private.example' }),
    await a.person({ fullName: 'Lea Leader' }), await a.person({ fullName: 'Kim Leader' }), await a.person({ fullName: 'Ivan', phone: '+38970000006' }),
  ]
  const mia = await a.person({ fullName: 'Mia Manager', role: 'manager', seesOnlyTeams: true })
  const sound = await a.team('Sound', [ana, filip, mia], [lea])
  const stage = await a.team('Stage', [sara, filip], [kim])
  const event = await a.event({ name: 'Summer Stage' })
  const shift = await a.shift(event)
  await a.eventTeam(event, sound)
  const gala = await a.event({ name: 'Secret Gala', locationName: 'Hidden Hall', timeZone: 'Europe/London', startsAt: plus(event.startsAt, 1), endsAt: plus(event.endsAt, 1) })
  const galaShift = await a.shift(gala, { name: 'Secret set-up' })
  await a.eventTeam(gala, stage)
  const steps = crewSteps(a)
  await steps.assign(shift, [ana, filip, sara])
  return { a, ana, filip, sara, lea, kim, ivan, mia, sound, stage, event, shift, gala, galaShift, ...steps, leader: await a.memberNow(lea), other: await a.memberNow(kim), limited: await a.memberNow(mia) }
}
type World = Awaited<ReturnType<typeof world>>
type Shift = World['shift']

/** What a leader may do with one person, on whom it works: they are on the shift and have declined it */
const actionsOn = (m: Member, shift: Shift, person: { id: string }, spare: { id: string }): Record<string, () => Promise<unknown>> => {
  const place = { eventId: shift.eventId, shiftId: shift.id, employeeId: person.id }
  return {
    changeDuty: () => crew.changeDuty(m, { ...place, duty: 'Desk' }),
    askAgain: () => crew.askAgain(m, { ...place, allowed: [] }),
    recordAnswer: () => crew.recordAnswer(m, { ...place, response: 'accepted', was: was(shift), allowed: [] }),
    takeOff: () => crew.takeOff(m, place),
    assign: () => crew.assign(m, { eventId: shift.eventId, places: [{ shiftId: shift.id, employeeId: spare.id, duty: null }], allowed: [] }),
  }
}
const shiftActions = (m: Member, shift: Shift): Record<string, () => Promise<unknown>> => {
  const times = { start: typed(shift.startsAt), end: typed(shift.endsAt) }
  return {
    addShift: () => crew.addShift(m, { eventId: shift.eventId, name: 'X', ...times }),
    changeShift: () => crew.changeShift(m, { eventId: shift.eventId, shiftId: shift.id, name: 'X', ...times, was: was(shift), allowed: [] }),
    deleteShift: () => deleteShiftNow(m, { eventId: shift.eventId, shiftId: shift.id }),
  }
}
const allCodes = async (calls: Record<string, () => Promise<unknown>>) => Object.fromEntries(await Promise.all(Object.entries(calls).map(async ([name, call]) => [name, (await refused(call())).code] as const)))
const all = (calls: Record<string, unknown>, code: string) => Object.fromEntries(Object.keys(calls).map((name) => [name, code]))

/** Nothing of the event they may not see, anywhere in what the browser gets */
function noGala(w: World, ...data: unknown[]) {
  const text = JSON.stringify(data)
  for (const hidden of ['Secret', 'Hidden', 'London', w.gala.id]) expect(text).not.toContain(hidden)
}

describe.each(['leader', 'limited'] as const)('%s', (who) => {
  test('plans the people of their teams, on a plan and on a confirmed event', async () => {
    const w = await world()
    const m = w[who]
    await w.a.run((tx) => tx.insert(teamMembers).values({ companyId: w.a.companyId, teamId: w.sound.id, employeeId: w.ivan.id }))
    const place = (p: { id: string }) => ({ eventId: w.event.id, shiftId: w.shift.id, employeeId: p.id })
    await crew.assign(m, { eventId: w.event.id, places: [{ ...place(w.ivan), duty: 'Desk' }], allowed: [] })
    await crew.changeDuty(m, { ...place(w.ivan), duty: 'Monitors' })
    expect((await w.crewOf(w.shift.id)).find((p) => p.employeeId === w.ivan.id)).toMatchObject({ duty: 'Monitors', assignedBy: m.employeeId })
    expect(await crew.takeOff(m, place(w.ivan))).toEqual({ told: 0 })
    await expect(crew.recordAnswer(m, { ...place(w.ana), response: 'declined', was: was(w.shift), allowed: [] })).rejects.toMatchObject({ code: 'event_not_confirmed' })

    await w.confirm(w.event.id)
    expect(await crew.assign(m, { eventId: w.event.id, places: [{ ...place(w.ivan), duty: null }], allowed: [] })).toEqual({ told: 1 })
    // Filip is in a team of someone else as well
    for (const person of [w.ana, w.filip]) {
      await crew.recordAnswer(m, { ...place(person), response: 'declined', was: was(w.shift), allowed: [] })
      expect(await crew.askAgain(m, { ...place(person), allowed: [] })).toEqual({ told: 1 })
      expect(await crew.takeOff(m, place(person))).toEqual({ told: 1 })
    }
    expect((await w.crewOf(w.shift.id)).map((p) => p.employeeId).sort()).toEqual([w.sara.id, w.ivan.id].sort())
  })

  test('finds nobody of another team, and nothing of an event without one of their teams', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.answer(w.shift.id, w.sara.id, 'declined')
    const onSara = actionsOn(w[who], w.shift, w.sara, w.ivan)
    expect(await allCodes(onSara)).toEqual(all(onSara, 'not_found'))
    await expect(crew.allowOverlap(w[who], { eventId: w.event.id, shiftId: w.shift.id, employeeId: w.sara.id, key: 'x' })).rejects.toMatchObject({ code: 'not_found' })
    // one stranger among several people: nobody is added
    await expect(crew.assign(w[who], { eventId: w.event.id, places: [w.lea, w.ivan].map((p) => ({ shiftId: w.shift.id, employeeId: p.id, duty: null })), allowed: [] })).rejects.toMatchObject({ code: 'not_found' })
    expect(await w.crewOf(w.shift.id)).toHaveLength(3)

    await w.assign(w.galaShift, [w.lea])
    await w.confirm(w.gala.id)
    const onGala = { ...actionsOn(w[who], w.galaShift, w.lea, w.ana), getCrew: () => getCrew(w[who], w.gala.id) }
    expect(await allCodes(onGala)).toEqual(all(onGala, 'not_found'))
  })

  test('cancelled and closed events cannot be changed', async () => {
    const w = await world()
    await w.setStatus(w.event.id, 'cancelled')
    const cancelled = actionsOn(w[who], w.shift, w.ana, w.lea)
    expect(await allCodes(cancelled)).toEqual(all(cancelled, 'event_cancelled'))
    expect(await getCrew(w[who], w.event.id)).toMatchObject({ readOnly: 'cancelled', candidates: [], teams: [] })

    const past = await w.a.event({ inHours: -10, hours: 4 })
    const pastShift = await w.a.shift(past)
    await w.a.eventTeam(past, w.sound)
    await w.a.run((tx) => tx.insert(shiftAssignments).values({ companyId: w.a.companyId, eventId: past.id, shiftId: pastShift.id, employeeId: w.ana.id }))
    const closed = actionsOn(w[who], pastShift, w.ana, w.lea)
    expect(await allCodes(closed)).toEqual(all(closed, 'event_closed'))
    if (who === 'limited') expect(await getCrew(w[who], past.id)).toMatchObject({ readOnly: 'closed' })
    else await expect(getCrew(w[who], past.id)).rejects.toMatchObject({ code: 'not_found' })
  })

  test('sees others by name only, and offers their own people', async () => {
    const w = await world()
    await w.assign(w.galaShift, [w.sara], await keysOf(w, w.galaShift, w.sara))
    const seen = await getCrew(w[who], w.event.id)
    const of = (name: string) => seen.shifts[0]!.crew.find((p) => p.name === name)
    expect(of('Ana')).toMatchObject({ mine: true, phone: { number: '+38970000001' }, email: who === 'leader' ? null : 'ana@private.example' })
    expect(of('Sara')).toMatchObject({ mine: false, phone: null, email: null, overlaps: [], undelivered: [], response: 'pending' })
    expect(JSON.stringify(seen)).not.toMatch(/70 ?000 ?003|sara@private|Ivan|Kim/)
    expect(seen.candidates.map((p) => p.name)).toEqual(['Ana', 'Filip', 'Lea Leader', 'Mia Manager'])
    expect(seen.candidates.map((p) => p.teams)).toEqual(Array(4).fill([w.sound.id])) // not that Filip is in Stage too
    expect(seen.teams).toEqual([{ id: w.sound.id, name: 'Sound', onEvent: true }])
    noGala(w, seen)
  })

  test('a clash with an event they may not see: "another event" and the times, which they can accept', async () => {
    const w = await world()
    await w.assign(w.galaShift, [w.filip, w.lea], await keysOf(w, w.galaShift, w.filip))
    const place = { shiftId: w.shift.id, employeeId: w.lea.id, duty: null }
    const seen = await getCrew(w[who], w.event.id)
    const masked = { name: null, eventId: null, eventName: null, startsAt: w.galaShift.startsAt, endsAt: w.galaShift.endsAt, timeZone: 'Europe/Skopje' }
    expect(seen.candidates.find((c) => c.name === 'Lea Leader')!.busy).toEqual([{ shiftId: w.shift.id, other: { ...masked, tentative: true } }])
    const [mark] = seen.shifts[0]!.crew.find((p) => p.name === 'Filip')!.overlaps
    expect(mark).toMatchObject({ shift: { name: 'Set-up', eventName: 'Summer Stage' }, other: { ...masked, href: null, eventStatus: 'tentative' }, allowed: { by: 'Olga Owner' } })

    const error = await refused(crew.assign(w[who], { eventId: w.event.id, places: [place], allowed: [] }))
    expect(error).toMatchObject({ code: 'overlap_needs_confirmation', details: { overlaps: [{ employeeName: 'Lea Leader', other: masked }] } })
    noGala(w, seen, error.details)
    await crew.assign(w[who], { eventId: w.event.id, places: [place], allowed: (error.details!.overlaps as Overlap[]).map((o) => o.key) })
    expect(await w.allowedPairs(w.lea.id)).toEqual([{ confirmed_by: w[who].employeeId }])

    // the other shift moves, so the permission is gone and has to be given again
    await w.a.run((tx) => tx.update(eventShifts).set({ endsAt: plus(w.galaShift.endsAt, 1) }).where(eq(eventShifts.id, w.galaShift.id)))
    const [again] = (await getCrew(w[who], w.event.id)).shifts[0]!.crew.find((p) => p.name === 'Filip')!.overlaps
    expect(again!.allowed).toBeNull()
    await crew.allowOverlap(w[who], { ...place, eventId: w.event.id, employeeId: w.filip.id, key: again!.key })
    expect(await w.allowedPairs(w.filip.id)).toEqual([{ confirmed_by: w[who].employeeId }])
  })

  test('a clash with an event they see too names it, with its page', async () => {
    const w = await world()
    const second = await w.a.event({ name: 'Second job' })
    await w.a.eventTeam(second, w.sound)
    const secondShift = await w.a.shift(second)
    const error = await refused(crew.assign(w[who], { eventId: second.id, places: [{ shiftId: secondShift.id, employeeId: w.ana.id, duty: null }], allowed: [] }))
    expect(error.details!.overlaps).toMatchObject([{ other: { eventName: 'Summer Stage', href: `${who === 'leader' ? '/team' : ''}/events/${w.event.id}` } }])
  })
})

/** An owner allows what is in the way. */
async function keysOf(w: World, shift: Shift, ...people: { id: string }[]) {
  const error = await refused(w.assign(shift, people))
  return (error.details!.overlaps as Overlap[]).map((o) => o.key)
}

describe('shifts themselves', () => {
  test('are for managers: a leader is refused, a manager limited to the team is not', async () => {
    const w = await world()
    const calls = shiftActions(w.leader, w.shift)
    expect(await allCodes(calls)).toEqual(all(calls, 'forbidden'))
    const elsewhere = shiftActions(w.limited, w.galaShift)
    expect(await allCodes(elsewhere)).toEqual(all(elsewhere, 'not_found'))
    const own = shiftActions(w.limited, w.shift)
    for (const name of ['addShift', 'changeShift', 'deleteShift']) await own[name]!()
  })

  test('new times that put someone of another team on two shifts at once: saved, and left open for those who see them', async () => {
    const w = await world()
    const later = await w.a.event({ name: 'Secret Gala', startsAt: plus(w.shift.endsAt, 1), endsAt: plus(w.shift.endsAt, 4) })
    const laterShift = await w.a.shift(later, { name: 'Secret set-up' })
    await w.assign(laterShift, [w.sara])
    const longer = (allowed: string[]) => crew.changeShift(w.limited, { eventId: w.event.id, shiftId: w.shift.id, name: w.shift.name, start: typed(w.shift.startsAt), end: typed(plus(w.shift.endsAt, 2)), was: was(w.shift), allowed })
    await longer([])
    const open = await w.a.run((tx) => openOverlaps(tx, w.a.owner, w.event.id))
    expect(open).toMatchObject([{ employeeName: 'Sara', allowed: null }])
    expect(await w.a.run((tx) => openOverlaps(tx, w.limited, w.event.id))).toEqual([])
  })
})

describe('an employee who leads nothing', () => {
  test('is refused everywhere; so is a leader who no longer is one', async () => {
    const w = await world()
    await w.confirm(w.event.id)
    await w.a.run((tx) => tx.update(teamMembers).set({ isLeader: false }).where(eq(teamMembers.employeeId, w.lea.id)))
    for (const m of [w.ana.member, await w.a.memberNow(w.lea)]) {
      const calls = {
        ...actionsOn(m, w.shift, w.ana, w.ivan), ...shiftActions(m, w.shift),
        allowOverlap: () => crew.allowOverlap(m, { eventId: w.event.id, shiftId: w.shift.id, employeeId: w.ana.id, key: 'x' }),
        getCrew: () => getCrew(m, w.event.id), getTeamEvents: () => getTeamEvents(m), getTeamEvent: () => getTeamEvent(m, w.event.id),
      }
      expect(await allCodes(calls)).toEqual(all(calls, 'forbidden'))
    }
  })
})

describe('"My team"', () => {
  test('the open events of the team, plans too, soonest first, and how its people stand', async () => {
    const w = await world()
    const soon = await w.a.event({ name: 'Soon', inHours: 5 })
    const past = await w.a.event({ name: 'Past', inHours: -10 })
    const cancelled = await w.a.event({ name: 'Off' })
    await w.a.event({ name: 'Nobody’s' })
    for (const e of [soon, past, cancelled]) await w.a.eventTeam(e, w.sound, w.stage)
    await w.setStatus(cancelled.id, 'cancelled')
    await w.confirm(w.event.id)
    await w.answer(w.shift.id, w.ana.id, 'accepted')
    await w.answer(w.shift.id, w.sara.id, 'declined') // of another team, so not counted

    const { teams, events } = await getTeamEvents(w.leader)
    expect(teams).toEqual([{ id: w.sound.id, name: 'Sound' }])
    expect(events).toMatchObject([
      { name: 'Soon', status: 'tentative', shifts: 0, teams: [{ name: 'Sound' }] },
      { name: 'Summer Stage', status: 'confirmed', shifts: 1, crew: { accepted: 1, waiting: 1, declined: 0, notAsked: 0 } },
    ])
    noGala(w, events)
    expect((await getTeamEvents(w.other)).events.map((e) => e.name)).toEqual(['Soon', 'Secret Gala'])
  })

  test('one event: the page of a cancelled one stays until it would have closed, others are not there', async () => {
    const w = await world()
    expect(await getTeamEvent(w.leader, w.event.id)).toMatchObject({ name: 'Summer Stage', place: 'City Park', status: 'tentative' })
    await w.setStatus(w.event.id, 'cancelled')
    expect(await getTeamEvent(w.leader, w.event.id)).toMatchObject({ status: 'cancelled' })
    const past = await w.a.event({ inHours: -10 })
    await w.a.eventTeam(past, w.sound)
    for (const id of [w.gala.id, past.id]) await expect(getTeamEvent(w.leader, id)).rejects.toMatchObject({ code: 'not_found' })
    await expect(getTeamEvent({ ...w.leader, companyId: (await makeCompany()).companyId }, w.event.id)).rejects.toMatchObject({ code: 'not_found' })
  })

  test('managers have their own screens', async () => {
    const w = await world()
    for (const m of [w.a.owner, w.limited]) {
      await expect(getTeamEvents(m)).rejects.toMatchObject({ code: 'forbidden' })
      await expect(getTeamEvent(m, w.event.id)).rejects.toMatchObject({ code: 'forbidden' })
    }
  })
})

describe('adding a whole team to a shift', () => {
  const teamsOf = (w: World, eventId: string) => w.a.run(async (tx) => (await tx.select().from(eventTeams).where(eq(eventTeams.eventId, eventId))).map((t) => t.teamId).sort())

  test('offers the active people of each team who are not on the shift, and adds the team to the event', async () => {
    const w = await world()
    const gone = await w.a.person({ fullName: 'Gone', deactivatedAt: new Date() })
    const all = await w.a.team('Everyone', [w.ana, w.ivan, w.kim, gone])
    const { candidates, teams, shifts } = await getCrew(w.a.owner, w.event.id)
    expect(teams.map((t) => [t.name, t.onEvent])).toEqual([['Everyone', false], ['Sound', true], ['Stage', false]])
    const people = candidates.filter((c) => c.teams.includes(all.id))
    expect(people.map((c) => c.name)).toEqual(['Ana', 'Ivan', 'Kim Leader'])
    const free = people.filter((c) => !shifts[0]!.crew.some((p) => p.employeeId === c.id)) // as the form does
    const input = { eventId: w.event.id, teams: [all.id, w.sound.id], places: free.map((c) => ({ shiftId: w.shift.id, employeeId: c.id, duty: '' })) }
    await crew.assign(w.a.owner, assignSchema.parse(input))
    expect((await w.crewOf(w.shift.id))).toHaveLength(5)
    expect(await teamsOf(w, w.event.id)).toEqual([all.id, w.sound.id].sort()) // Sound was there already

    // sent for someone inactive or already on the shift: nothing is saved, the team neither
    const more = await w.a.team('More', [gone])
    await expect(crew.assign(w.a.owner, assignSchema.parse({ ...input, teams: [more.id], places: [{ shiftId: w.shift.id, employeeId: gone.id, duty: '' }] }))).rejects.toMatchObject({ code: 'employee_inactive' })
    await expect(crew.assign(w.a.owner, assignSchema.parse({ ...input, teams: [more.id] }))).rejects.toMatchObject({ code: 'already_on_shift' })
    expect(await teamsOf(w, w.event.id)).toHaveLength(2)
  })

  test('a clash is asked about first; nothing is saved until it is allowed', async () => {
    const w = await world()
    const input = { eventId: w.gala.id, teams: [w.sound.id], places: [w.filip, w.lea].map((p) => ({ shiftId: w.galaShift.id, employeeId: p.id, duty: null })) }
    const error = await refused(crew.assign(w.a.owner, { ...input, allowed: [] }))
    expect(error.code).toBe('overlap_needs_confirmation')
    expect(await teamsOf(w, w.gala.id)).toEqual([w.stage.id])
    await crew.assign(w.a.owner, { ...input, allowed: (error.details!.overlaps as Overlap[]).map((o) => o.key) })
    expect(await teamsOf(w, w.gala.id)).toEqual([w.sound.id, w.stage.id].sort())
  })

  test('only teams from their own list; a leader adds none to an event', async () => {
    const w = await world()
    const places = [{ shiftId: w.shift.id, employeeId: w.lea.id, duty: null }]
    const stranger = await (await makeCompany()).team('Theirs')
    for (const [m, team] of [[w.limited, w.stage], [w.leader, w.stage], [w.a.owner, stranger]] as const)
      await expect(crew.assign(m, { eventId: w.event.id, places, teams: [team.id], allowed: [] })).rejects.toMatchObject({ code: 'not_found' })
    // Lea leads a second team, which is not on this event
    const second = await w.a.team('Second', [w.ivan], [w.lea])
    const lea = await w.a.memberNow(w.lea)
    expect((await getCrew(lea, w.event.id)).teams.map((t) => t.name)).toEqual(['Sound'])
    await expect(crew.assign(lea, { eventId: w.event.id, places, teams: [second.id], allowed: [] })).rejects.toMatchObject({ code: 'forbidden' })
    expect(await w.crewOf(w.shift.id)).toHaveLength(3)
    await crew.assign(lea, { eventId: w.event.id, places, teams: [w.sound.id], allowed: [] })
    expect(await teamsOf(w, w.event.id)).toEqual([w.sound.id])
  })
})

describe('overlaps of the whole company ("Needs attention")', () => {
  test('each member gets those of their people under an event they see; the other is masked', async () => {
    const w = await world() // Summer Stage starts an hour before the gala
    await w.assign(w.galaShift, [w.filip, w.sara], await keysOf(w, w.galaShift, w.filip, w.sara))
    await w.confirm(w.event.id)
    await w.confirm(w.gala.id)
    await w.a.run((tx) => tx.update(eventShifts).set({ endsAt: plus(w.galaShift.endsAt, 1) }).where(eq(eventShifts.id, w.galaShift.id))) // nobody has allowed them now
    const seen = async (m: Member) => (await w.a.run((tx) => confirmedOverlaps(tx, m))).map((o) => [o.employeeName, o.shift.eventName, o.other.eventName])
    expect(await seen(w.a.owner)).toEqual([['Filip', 'Summer Stage', 'Secret Gala'], ['Sara', 'Summer Stage', 'Secret Gala']])
    expect(await seen(w.limited)).toEqual([['Filip', 'Summer Stage', null]])
    // of a pair whose later event alone is theirs, that one is theirs to look at
    const tom = await w.a.person({ fullName: 'Tom Manager', role: 'manager', seesOnlyTeams: true })
    await w.a.run((tx) => tx.insert(teamMembers).values({ companyId: w.a.companyId, teamId: w.stage.id, employeeId: tom.id }))
    const forTom = await w.a.memberNow(tom)
    const found = await w.a.run((tx) => confirmedOverlaps(tx, forTom))
    expect(found).toMatchObject([
      { employeeName: 'Filip', shift: { eventId: w.gala.id, eventName: 'Secret Gala' }, other: { name: null, eventId: null, startsAt: w.shift.startsAt, timeZone: 'Europe/London' } },
      { employeeName: 'Sara', shift: { eventId: w.gala.id } },
    ])
    expect(JSON.stringify(found)).not.toMatch(new RegExp(`Summer Stage|Skopje|${w.event.id}`))
    // the button under it works from there
    await crew.allowOverlap(forTom, { eventId: w.gala.id, shiftId: found[0]!.shift.id, employeeId: w.filip.id, key: found[0]!.key })
    expect(await seen(w.limited)).toEqual([])
    // asked for an event that is not theirs, there is nothing
    expect(await w.a.run((tx) => openOverlaps(tx, forTom, w.event.id))).toEqual([])
    expect(await w.a.run((tx) => confirmedOverlaps(tx, forTom, w.event.id))).toEqual([])
  })
})

describe('who hears of a "no"', () => {
  /** `by` puts Ana on a shift of a confirmed event of Sound; `then` something changes, and she declines. */
  async function saysNo(by: 'lea' | 'mia', then: (w: World, shift: Shift) => Promise<unknown> = async () => {}) {
    const w = await world()
    const event = await w.a.event({ inHours: 200 })
    await w.a.eventTeam(event, w.sound)
    const shift = await w.a.shift(event)
    await w.confirm(event.id)
    await crew.assign(await w.a.memberNow(w[by]), { eventId: event.id, places: [{ shiftId: shift.id, employeeId: w.ana.id, duty: null }], allowed: [] })
    await then(w, shift)
    await answerShift(w.ana.member, { shiftId: shift.id, answer: 'declined', startsAt: shift.startsAt.toISOString(), endsAt: shift.endsAt.toISOString(), place: 'City Park', address: null })
    const told = await w.a.run((tx) => tx.select().from(notifications).where(eq(notifications.kind, 'declined')))
    const names = new Map([[w.lea.id, 'lea'], [w.mia.id, 'mia'], [w.a.owner.employeeId, 'owner']])
    const links = await Promise.all(told.map(async (n) => messageLink(await w.a.run((tx) => readMessage(tx, n.id, 'email')))))
    return { told: told.map((n) => names.get(n.employeeId)), links: links.map((l) => new URL(l).pathname.replace(event.id, 'ID')) }
  }
  const leave = (who: 'lea' | 'mia' | 'ana') => (w: World) => w.a.run((tx) => tx.delete(teamMembers).where(eq(teamMembers.employeeId, w[who].id)))
  const teamOffEvent = (w: World, shift: Shift) => w.a.run((tx) => tx.delete(eventTeams).where(eq(eventTeams.eventId, shift.eventId)))
  const person = (who: 'lea' | 'mia', set: Partial<typeof employees.$inferInsert>) => (w: World) => w.a.run((tx) => tx.update(employees).set(set).where(eq(employees.id, w[who].id)))

  test('the leader or limited manager who assigned them, with a link to their own page of the event', async () => {
    expect(await saysNo('lea')).toEqual({ told: ['lea'], links: ['/team/events/ID'] })
    expect(await saysNo('mia')).toEqual({ told: ['mia'], links: ['/events/ID'] })
  })

  test('all owners, if that person can no longer plan them there', async () => {
    const owners = { told: ['owner'], links: ['/events/ID'] }
    expect(await saysNo('lea', leave('lea'))).toEqual(owners)
    expect(await saysNo('lea', leave('ana'))).toEqual(owners)
    expect(await saysNo('lea', teamOffEvent)).toEqual(owners)
    expect(await saysNo('lea', (w) => w.a.run((tx) => tx.update(teamMembers).set({ isLeader: false }).where(eq(teamMembers.employeeId, w.lea.id))))).toEqual(owners)
    expect(await saysNo('lea', person('lea', { deactivatedAt: new Date() }))).toEqual(owners)
    expect(await saysNo('mia', leave('mia'))).toEqual(owners)
    expect(await saysNo('mia', leave('ana'))).toEqual(owners)
    expect(await saysNo('mia', teamOffEvent)).toEqual(owners)
    expect(await saysNo('mia', person('mia', { deactivatedAt: new Date() }))).toEqual(owners)
  })

  test('a manager without a limit needs no team', async () => {
    expect(await saysNo('mia', async (w, shift) => { await person('mia', { seesOnlyTeams: false })(w); await teamOffEvent(w, shift) })).toEqual({ told: ['mia'], links: ['/events/ID'] })
  })
})

test('a leader of a running event: shifts that are over stay as they are', async () => {
  const w = await world()
  const running = await w.a.event({ inHours: -5, hours: 10 })
  await w.a.eventTeam(running, w.sound)
  const early = await w.a.shift(running, { name: 'Early', endsAt: hoursFromNow(-1) })
  await expect(crew.assign(w.leader, { eventId: running.id, places: [{ shiftId: early.id, employeeId: w.ana.id, duty: null }], allowed: [] })).rejects.toMatchObject({ code: 'shift_over' })
  expect((await getTeamEvents(w.leader)).events.map((e) => e.name)).toContain('Summer Stage')
})
