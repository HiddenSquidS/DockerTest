import { and, eq, inArray, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { employees, eventShifts, eventTeams, shiftAssignments } from '@/db/schema'
import { requirePerson, seesPerson } from '@/db/scope'
import { rows, type Tx } from '@/db/with-company'
import { editEvent } from '@/features/events/edit-event'
import { planningNames } from '@/features/people/namesakes'
import { teamChoices } from '@/features/teams/queries'
import { AppError } from '@/lib/errors'
import { isManager, type Member } from '@/lib/permissions'
import { requireUnchanged } from '@/lib/unchanged'
import { allowPair, settleOverlaps } from './overlaps'
import type * as schemas from './schemas'
import { readShiftTimes } from './shift-times'
import { crewNow } from './time-change'

type Input<K extends keyof typeof schemas> = z.output<(typeof schemas)[K]>
type Place = { eventId: string; shiftId: string; employeeId: string }

export async function addShift(member: Member, input: Input<'addShiftSchema'>) {
  const { result, told } = await editEvent(member, input.eventId, async (tx, event) => {
    if (event.called_off_at) throw new AppError('event_called_off')
    const times = requireTimes(input, event.time_zone)
    const [shift] = await tx.insert(eventShifts).values({ companyId: member.companyId, eventId: event.id, name: input.name, ...times }).returning({ id: eventShifts.id })
    return shift!.id
  })
  return { shiftId: result, told }
}

export async function changeShift(member: Member, input: Input<'changeShiftSchema'>) {
  const { told } = await editEvent(member, input.eventId, async (tx, event) => {
    const shift = await findShift(tx, input)
    requireUnchanged(input.was, { name: shift.name, startsAt: shift.startsAt, endsAt: shift.endsAt })
    const times = requireTimes(input, event.time_zone, shift)
    await tx.update(eventShifts).set({ name: input.name, ...times }).where(eq(eventShifts.id, shift.id))
    if (sameTimes(shift, times)) return
    const crew = await tx.select({ shiftId: shiftAssignments.shiftId, employeeId: shiftAssignments.employeeId }).from(shiftAssignments).where(eq(shiftAssignments.shiftId, shift.id))
    await settleOverlaps(tx, member, crew, input.allowed)
  })
  return { told }
}

/** Refused if the shift or its crew is no longer as shown: somebody else would hear of it than the dialog said. */
export async function deleteShift(member: Member, input: Input<'deleteShiftSchema'>) {
  const { told } = await editEvent(member, input.eventId, async (tx) => {
    const shift = await findShift(tx, input)
    const crew = await tx.select().from(shiftAssignments).where(eq(shiftAssignments.shiftId, shift.id))
    requireUnchanged(input.was, { name: shift.name, startsAt: shift.startsAt, endsAt: shift.endsAt, crew: crewNow(crew) })
    await tx.delete(eventShifts).where(eq(eventShifts.id, shift.id))
  })
  return { told }
}

// From here on, team leaders too (BR-19). Every action checks that the member sees the person, and so may plan them.

/** Several people on one shift, or one person on several. All or nothing. */
export async function assign(member: Member, input: Input<'assignSchema'>) {
  const { told } = await editEvent(member, input.eventId, async (tx) => {
    for (const shiftId of new Set(input.places.map((p) => p.shiftId))) requireNotOver(await findShift(tx, { eventId: input.eventId, shiftId }))
    await requireActive(tx, member, input.places.map((p) => p.employeeId))
    if (input.teams?.length) await addTeams(tx, member, input.eventId, input.teams)

    const already = await tx
      .select({ shiftId: shiftAssignments.shiftId, employeeId: shiftAssignments.employeeId, name: employees.fullName })
      .from(shiftAssignments)
      .innerJoin(employees, eq(employees.id, shiftAssignments.employeeId))
      .where(eq(shiftAssignments.eventId, input.eventId))
    const twice = already.filter((a) => input.places.some((p) => p.shiftId === a.shiftId && p.employeeId === a.employeeId))
    if (twice.length) {
      const nameOf = await planningNames(tx, member)
      throw new AppError('already_on_shift', { people: twice.map((a) => nameOf(a.employeeId, a.name)) })
    }

    await tx.insert(shiftAssignments).values(input.places.map((p) => ({ ...p, companyId: member.companyId, eventId: input.eventId, assignedBy: member.employeeId })))
    await settleOverlaps(tx, member, input.places, input.allowed)
  }, { leaders: true })
  return { told }
}

export async function takeOff(member: Member, input: Input<'placeSchema'>) {
  const { told } = await editEvent(member, input.eventId, async (tx) => {
    await requirePerson(tx, member, input.employeeId)
    const { rowCount } = await tx.delete(shiftAssignments).where(at(input))
    if (!rowCount) throw new AppError('not_found')
  }, { leaders: true })
  return { told }
}

export async function changeDuty(member: Member, input: Input<'dutySchema'>) {
  await editEvent(member, input.eventId, async (tx) => {
    await requirePerson(tx, member, input.employeeId)
    const { rowCount } = await tx.update(shiftAssignments).set({ duty: input.duty }).where(at(input))
    if (!rowCount) throw new AppError('not_found')
  }, { leaders: true })
}

/** Back from "no" to waiting for an answer (FR-CREW-7) */
export async function askAgain(member: Member, input: Input<'askAgainSchema'>) {
  const { told } = await editEvent(member, input.eventId, async (tx) => {
    requireNotOver(await findShift(tx, input))
    await requireActive(tx, member, [input.employeeId])
    const { response } = await findAssignment(tx, input)
    if (response !== 'declined') throw new AppError('reload')
    await tx.update(shiftAssignments).set({ response: 'pending', respondedAt: null, respondedBy: null }).where(at(input))
    await settleOverlaps(tx, member, [input], input.allowed)
  }, { leaders: true })
  return { told }
}

/** For people without a login, or who answered by phone (FR-CREW-5) */
export async function recordAnswer(member: Member, input: Input<'answerSchema'>) {
  await editEvent(member, input.eventId, async (tx, event) => {
    await requirePerson(tx, member, input.employeeId)
    if (event.status !== 'confirmed') throw new AppError('event_not_confirmed')
    const shift = await findShift(tx, input)
    requireNotOver(shift)
    if (!sameTimes(shift, input.was)) throw new AppError('shift_changed')
    await requireActive(tx, member, [input.employeeId])
    await findAssignment(tx, input)
    await tx.update(shiftAssignments).set({ response: input.response, respondedAt: new Date(), respondedBy: member.employeeId }).where(at(input))
    await settleOverlaps(tx, member, [input], input.allowed)
  }, { leaders: true })
}

/** The manager accepts an overlap that is already there (BR-11) */
export async function allowOverlap(member: Member, input: Input<'allowOverlapSchema'>) {
  await editEvent(member, input.eventId, async (tx) => {
    await requirePerson(tx, member, input.employeeId)
    await findAssignment(tx, input)
    await allowPair(tx, member, input, input.key)
  }, { leaders: true })
}

const at = (p: Place) => and(eq(shiftAssignments.eventId, p.eventId), eq(shiftAssignments.shiftId, p.shiftId), eq(shiftAssignments.employeeId, p.employeeId))

async function findShift(tx: Tx, { eventId, shiftId }: Pick<Place, 'eventId' | 'shiftId'>) {
  // Read as the page reads it: the typed select misreads the years before 100 that old shifts can have.
  const [shift] = await rows<{ id: string; name: string } & Times>(
    tx,
    sql`select id, name, starts_at as "startsAt", ends_at as "endsAt" from event_shifts where id = ${shiftId} and event_id = ${eventId}`,
    ['startsAt', 'endsAt'],
  )
  if (!shift) throw new AppError('not_found')
  return shift
}

async function findAssignment(tx: Tx, place: Place) {
  const [assignment] = await tx.select().from(shiftAssignments).where(at(place))
  if (!assignment) throw new AppError('not_found')
  return assignment
}

function requireNotOver(shift: { name: string; endsAt: Date }) {
  if (shift.endsAt <= new Date()) throw new AppError('shift_over', { shift: shift.name })
}

/** Leaders cannot add teams: they only plan events that have theirs already. */
async function addTeams(tx: Tx, member: Member, eventId: string, teamIds: string[]) {
  const own = await teamChoices(tx, member)
  if (teamIds.some((id) => !own.some((team) => team.id === id))) throw new AppError('not_found')
  const added = await tx.insert(eventTeams).values(teamIds.map((teamId) => ({ companyId: member.companyId, eventId, teamId }))).onConflictDoNothing().returning({ id: eventTeams.teamId })
  if (added.length && !isManager(member)) throw new AppError('forbidden')
}

/** All of them people this member sees. The lock makes this and a simultaneous deactivation take turns, so nobody inactive ends up on a shift. */
async function requireActive(tx: Tx, member: Member, employeeIds: string[]) {
  const ids = [...new Set(employeeIds)]
  const found = await tx.select({ name: employees.fullName, deactivatedAt: employees.deactivatedAt }).from(employees).where(and(inArray(employees.id, ids), seesPerson(member, sql`employees.id`))).orderBy(employees.id).for('share')
  if (found.length < ids.length) throw new AppError('not_found')
  const inactive = found.filter((p) => p.deactivatedAt)
  if (inactive.length) throw new AppError('employee_inactive', { people: inactive.map((p) => p.name) })
}

type Times = { startsAt: Date; endsAt: Date }
const sameTimes = (a: Times, b: Times) => a.startsAt.getTime() === b.startsAt.getTime() && a.endsAt.getTime() === b.endsAt.getTime()

function requireTimes(typed: Pick<Input<'addShiftSchema'>, 'start' | 'end'>, timeZone: string, was?: Times): Times {
  const { times, problems } = readShiftTimes(typed, timeZone, was)
  if (!times) throw new AppError(problems[0]!.code)
  return times
}
