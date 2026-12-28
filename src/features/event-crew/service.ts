import { and, eq, inArray } from 'drizzle-orm'
import type { z } from 'zod'
import { employees, eventShifts, shiftAssignments } from '@/db/schema'
import type { Tx } from '@/db/with-company'
import { editEvent } from '@/features/events/edit-event'
import { AppError } from '@/lib/errors'
import { readLocalTime, writeLocalTime, type LocalTime } from '@/lib/local-time'
import type { Member } from '@/lib/permissions'
import { allowPair, settleOverlaps } from './overlaps'
import type * as schemas from './schemas'

type Input<K extends keyof typeof schemas> = z.output<(typeof schemas)[K]>
type Place = { eventId: string; shiftId: string; employeeId: string }

export async function addShift(member: Member, input: Input<'addShiftSchema'>) {
  const { result, told } = await editEvent(member, input.eventId, async (tx, event) => {
    const startsAt = readLocalTime(input.start, event.time_zone)
    const endsAt = readLocalTime(input.end, event.time_zone)
    if (endsAt <= startsAt) throw new AppError('shift_times_order')
    const [shift] = await tx.insert(eventShifts).values({ companyId: member.companyId, eventId: event.id, name: input.name, startsAt, endsAt }).returning({ id: eventShifts.id })
    return shift!.id
  })
  return { shiftId: result, told }
}

export async function changeShift(member: Member, input: Input<'changeShiftSchema'>) {
  const { told } = await editEvent(member, input.eventId, async (tx, event) => {
    const shift = await findShift(tx, input)
    if (shift.name !== input.was.name || !sameTimes(shift, input.was)) throw new AppError('reload')
    const startsAt = moment(input.start, shift.startsAt, event.time_zone)
    const endsAt = moment(input.end, shift.endsAt, event.time_zone)
    if (endsAt <= startsAt) throw new AppError('shift_times_order')
    await tx.update(eventShifts).set({ name: input.name, startsAt, endsAt }).where(eq(eventShifts.id, shift.id))
    if (sameTimes(shift, { startsAt, endsAt })) return
    const crew = await tx.select({ shiftId: shiftAssignments.shiftId, employeeId: shiftAssignments.employeeId }).from(shiftAssignments).where(eq(shiftAssignments.shiftId, shift.id))
    await settleOverlaps(tx, member, crew, input.allowed)
  })
  return { told }
}

export async function deleteShift(member: Member, input: Input<'shiftSchema'>) {
  const { told } = await editEvent(member, input.eventId, async (tx) => {
    const shift = await findShift(tx, input)
    await tx.delete(eventShifts).where(eq(eventShifts.id, shift.id))
  })
  return { told }
}

/** Several people on one shift, or one person on several. All or nothing. */
export async function assign(member: Member, input: Input<'assignSchema'>) {
  const { told } = await editEvent(member, input.eventId, async (tx) => {
    for (const shiftId of new Set(input.places.map((p) => p.shiftId))) requireNotOver(await findShift(tx, { eventId: input.eventId, shiftId }))
    await requireActive(tx, input.places.map((p) => p.employeeId))

    const already = await tx
      .select({ shiftId: shiftAssignments.shiftId, employeeId: shiftAssignments.employeeId, name: employees.fullName })
      .from(shiftAssignments)
      .innerJoin(employees, eq(employees.id, shiftAssignments.employeeId))
      .where(eq(shiftAssignments.eventId, input.eventId))
    const twice = already.filter((a) => input.places.some((p) => p.shiftId === a.shiftId && p.employeeId === a.employeeId))
    if (twice.length) throw new AppError('already_on_shift', { people: twice.map((a) => a.name) })

    await tx.insert(shiftAssignments).values(input.places.map((p) => ({ ...p, companyId: member.companyId, eventId: input.eventId, assignedBy: member.employeeId })))
    await settleOverlaps(tx, member, input.places, input.allowed)
  })
  return { told }
}

export async function takeOff(member: Member, input: Input<'placeSchema'>) {
  const { told } = await editEvent(member, input.eventId, async (tx) => {
    const { rowCount } = await tx.delete(shiftAssignments).where(at(input))
    if (!rowCount) throw new AppError('not_found')
  })
  return { told }
}

export async function changeDuty(member: Member, input: Input<'dutySchema'>) {
  await editEvent(member, input.eventId, async (tx) => {
    const { rowCount } = await tx.update(shiftAssignments).set({ duty: input.duty }).where(at(input))
    if (!rowCount) throw new AppError('not_found')
  })
}

/** Back from "no" to waiting for an answer (FR-CREW-7) */
export async function askAgain(member: Member, input: Input<'askAgainSchema'>) {
  const { told } = await editEvent(member, input.eventId, async (tx) => {
    requireNotOver(await findShift(tx, input))
    await requireActive(tx, [input.employeeId])
    const { response } = await findAssignment(tx, input)
    if (response !== 'declined') throw new AppError('reload')
    await tx.update(shiftAssignments).set({ response: 'pending', respondedAt: null, respondedBy: null }).where(at(input))
    await settleOverlaps(tx, member, [input], input.allowed)
  })
  return { told }
}

/** For people without a login, or who answered by phone (FR-CREW-5) */
export async function recordAnswer(member: Member, input: Input<'answerSchema'>) {
  await editEvent(member, input.eventId, async (tx, event) => {
    if (event.status !== 'confirmed') throw new AppError('event_not_confirmed')
    const shift = await findShift(tx, input)
    requireNotOver(shift)
    if (!sameTimes(shift, input.was)) throw new AppError('shift_changed')
    await requireActive(tx, [input.employeeId])
    await findAssignment(tx, input)
    await tx.update(shiftAssignments).set({ response: input.response, respondedAt: new Date(), respondedBy: member.employeeId }).where(at(input))
    await settleOverlaps(tx, member, [input], input.allowed)
  })
}

/** The manager accepts an overlap that is already there (BR-11) */
export async function allowOverlap(member: Member, input: Input<'allowOverlapSchema'>) {
  await editEvent(member, input.eventId, async (tx) => {
    await findAssignment(tx, input)
    await allowPair(tx, member, input, input.key)
  })
}

const at = (p: Place) => and(eq(shiftAssignments.eventId, p.eventId), eq(shiftAssignments.shiftId, p.shiftId), eq(shiftAssignments.employeeId, p.employeeId))

async function findShift(tx: Tx, { eventId, shiftId }: Pick<Place, 'eventId' | 'shiftId'>) {
  const [shift] = await tx.select().from(eventShifts).where(and(eq(eventShifts.id, shiftId), eq(eventShifts.eventId, eventId)))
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

/** The lock makes this and a simultaneous deactivation take turns, so nobody inactive ends up on a shift. */
async function requireActive(tx: Tx, employeeIds: string[]) {
  const ids = [...new Set(employeeIds)]
  const found = await tx.select({ name: employees.fullName, deactivatedAt: employees.deactivatedAt }).from(employees).where(inArray(employees.id, ids)).orderBy(employees.id).for('share')
  if (found.length < ids.length) throw new AppError('not_found')
  const inactive = found.filter((p) => p.deactivatedAt)
  if (inactive.length) throw new AppError('employee_inactive', { people: inactive.map((p) => p.name) })
}

type Times = { startsAt: Date; endsAt: Date }
const sameTimes = (a: Times, b: Times) => a.startsAt.getTime() === b.startsAt.getTime() && a.endsAt.getTime() === b.endsAt.getTime()

/** Forms have whole minutes: a time that was not touched keeps its exact moment. */
function moment(typed: LocalTime, before: Date, timeZone: string) {
  const shown = writeLocalTime(before, timeZone)
  return typed.local === shown.local && typed.which === shown.which ? before : readLocalTime(typed, timeZone)
}
