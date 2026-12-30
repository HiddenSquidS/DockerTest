import { and, eq, isNull, ne, sql } from 'drizzle-orm'
import { companies, employees, pushSubscriptions, shiftAssignments } from '@/db/schema'
import { rows, withCompany, type Tx } from '@/db/with-company'
import { auth, endResetLinks } from '@/lib/auth'
import { AppError } from '@/lib/errors'
import { clearAttempts, countAttempt } from '@/lib/login-limit'
import type { Member } from '@/lib/permissions'
import { normalizePhone } from '@/lib/phone'
import { requireUnchanged } from '@/lib/unchanged'
import { placeText } from '@/messages/message'
import type { AnswerInput, PasswordInput, ProfileInput, PushInput } from './schemas'

/** Someone can be deactivated after this request was let in. The lock makes the two take turns, so nothing is saved for them afterwards (BR-12). */
async function stillActive(tx: Tx, { employeeId }: Member) {
  const found = await tx.select({ id: employees.id }).from(employees).where(and(eq(employees.id, employeeId), isNull(employees.deactivatedAt))).for('share')
  if (!found.length) throw new AppError('not_signed_in')
}

/**
 * The person answers one of their own shifts (query 5.9). The lock comes first, so that a move or cancellation at
 * the same moment is either seen here or waits until the answer is saved and then resets it.
 */
export function answerShift(member: Member, { shiftId, answer, startsAt, endsAt, place, address }: AnswerInput): Promise<AnswerInput['answer']> {
  return withCompany(member.companyId, member.userId, async (tx) => {
    await stillActive(tx, member)
    const [shift] = await rows<{ starts_at: Date; ends_at: Date; status: string; location_name: string; location_address: string | null }>(
      tx,
      sql`select s.starts_at, s.ends_at, e.status, e.location_name, e.location_address from events e join event_shifts s on s.event_id = e.id where s.id = ${shiftId} for share`,
      ['starts_at', 'ends_at'],
    )
    const mine = and(eq(shiftAssignments.shiftId, shiftId), eq(shiftAssignments.employeeId, member.employeeId))
    // A tentative event does not exist for its crew, also if they had been asked before it was restored.
    if (!shift || shift.status === 'tentative' || !(await tx.$count(shiftAssignments, mine))) throw new AppError('not_found')
    if (shift.status === 'cancelled') throw new AppError('event_cancelled')
    if (shift.ends_at <= new Date()) throw new AppError('shift_over')
    if (shift.starts_at.getTime() !== Date.parse(startsAt) || shift.ends_at.getTime() !== Date.parse(endsAt)) throw new AppError('shift_changed')
    if (shift.location_name !== place || shift.location_address !== address) throw new AppError('place_changed', { place: placeText({ name: shift.location_name, address: shift.location_address }) }) // an answer means that they know it (app.untold)

    const { rowCount } = await tx
      .update(shiftAssignments)
      .set({ response: answer, respondedAt: sql`now()`, respondedBy: member.employeeId })
      .where(and(mine, ne(shiftAssignments.response, answer)))
    if (rowCount && answer === 'declined') await tellWhoAssigned(tx, member, shiftId) // the same "no" twice is told once
    return answer
  })
}

/**
 * To whoever assigned them, if they can still plan this person on this event: a manager limited to teams, or a team leader,
 * needs one of their teams on the event and one with the person (BR-18, BR-19). If they cannot, are no longer active, or are
 * the person themselves: to all other owners.
 */
const tellWhoAssigned = (tx: Tx, member: Member, shiftId: string) =>
  tx.execute(sql`
    with said_no as (
      select * from shift_assignments where shift_id = ${shiftId} and employee_id = ${member.employeeId} and response = 'declined'
    ), planner as (
      select p.id from said_no a join employees p on p.id = a.assigned_by and p.id <> a.employee_id and p.deactivated_at is null
       where p.role <> 'employee' and not p.sees_only_teams
          or exists (select from team_members own join event_teams t on t.team_id = own.team_id
                      where t.event_id = a.event_id and own.employee_id = p.id and (own.is_leader or p.role <> 'employee'))
             and exists (select from team_members own join team_members t on t.team_id = own.team_id
                          where t.employee_id = a.employee_id and own.employee_id = p.id and (own.is_leader or p.role <> 'employee'))
    )
    insert into notifications (company_id, event_id, employee_id, kind, data)
    select a.company_id, a.event_id, m.id, 'declined', jsonb_build_object('employee_id', a.employee_id,
           'changes', jsonb_build_array(jsonb_build_object('shift_id', a.shift_id, 'change', 'declined')))
      from said_no a join employees m on m.id <> a.employee_id and m.deactivated_at is null
     where m.id in (select id from planner) or m.role = 'owner' and not exists (select from planner)`)

/** Returns what is saved now: the `was` of the next save. */
export function updateProfile(member: Member, { was, fullName, phone }: ProfileInput): Promise<ProfileInput['was']> {
  return withCompany(member.companyId, member.userId, async (tx) => {
    const saved = { fullName: employees.fullName, phone: employees.phone }
    const [me] = await tx.select({ ...saved, deactivatedAt: employees.deactivatedAt }).from(employees).where(eq(employees.id, member.employeeId)).for('update')
    if (!me || me.deactivatedAt) throw new AppError('not_signed_in')
    requireUnchanged(was, { fullName: me.fullName, phone: me.phone })
    const [company] = await tx.select({ country: companies.country }).from(companies).where(eq(companies.id, member.companyId))
    const [now] = await tx.update(employees).set({ fullName, phone: normalizePhone(phone, company!.country) }).where(eq(employees.id, member.employeeId)).returning(saved)
    return now!
  })
}

/**
 * Ends every other session and every open link to reset the password, disconnects Google, and stops push on every device:
 * someone who changes a password may have lost a phone. Sessions and Google go together with the old password (src/lib/auth.ts).
 * Wrong tries count like failed sign-ins. `headers` carry the login cookie of this request.
 */
export async function changePassword(member: Member, { current, next }: PasswordInput, headers: Headers): Promise<void> {
  const session = await auth.api.getSession({ headers, query: { disableRefresh: true } })
  if (!session) throw new AppError('not_signed_in')
  const email = session.user.email
  if (!(await countAttempt(email))) throw new AppError('too_many_attempts')
  try {
    await auth.api.changePassword({ headers, body: { currentPassword: current, newPassword: next } })
  } catch (error) {
    const code = (error as { body?: { code?: string } }).body?.code
    if (code === 'INVALID_PASSWORD' || code === 'PASSWORD_TOO_LONG') throw new AppError('wrong_password') // the new one was measured before
    if (code === 'PASSWORD_TOO_SHORT') throw new AppError('password_short')
    throw error
  }
  await clearAttempts(email)
  await endResetLinks(member.userId)
  await withCompany(member.companyId, member.userId, (tx) => tx.delete(pushSubscriptions).where(eq(pushSubscriptions.employeeId, member.employeeId)))
}

/** Sent again at each start. The same device with another person signed in changes hands. */
export async function savePush(member: Member, { endpoint, keys }: PushInput): Promise<void> {
  const device = { employeeId: member.employeeId, p256dh: keys.p256dh, auth: keys.auth }
  await withCompany(member.companyId, member.userId, async (tx) => {
    await stillActive(tx, member)
    await tx.insert(pushSubscriptions).values({ companyId: member.companyId, endpoint, ...device })
      .onConflictDoUpdate({ target: [pushSubscriptions.companyId, pushSubscriptions.endpoint], set: device })
  })
}

export async function removePush(member: Member, endpoint: string): Promise<void> {
  await withCompany(member.companyId, member.userId, (tx) =>
    tx.delete(pushSubscriptions).where(and(eq(pushSubscriptions.endpoint, endpoint), eq(pushSubscriptions.employeeId, member.employeeId))),
  )
}
