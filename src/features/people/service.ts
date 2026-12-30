import { eq, inArray, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { saveEvent } from '@/db/save-event'
import { requirePerson } from '@/db/scope'
import { companies, employees } from '@/db/schema'
import { sessions } from '@/db/schema/auth'
import { takeTurn } from '@/db/turn'
import { rows, withCompany, type Tx } from '@/db/with-company'
import { inOwnTeams, leadsElsewhere } from '@/features/teams/queries'
import { isInTeam, saveTeamsOf } from '@/features/teams/service'
import { AppError } from '@/lib/errors'
import { requireCanManage, requireManager, requireOwner, requireSeesAll, type Member } from '@/lib/permissions'
import { normalizePhone } from '@/lib/phone'
import { requireUnchanged } from '@/lib/unchanged'
import type { deactivateSchema, editPersonSchema, PersonInput, personSchema, SavedPerson } from './schemas'

type Person = typeof employees.$inferSelect

/**
 * Every change to an existing person: checks that this member sees them and may change them, and that nobody else does
 * at the same moment. The company's turn comes first, the same order as every save on an event.
 */
export async function changePerson<T>(member: Member, id: string, fn: (tx: Tx, person: Person) => Promise<T>): Promise<T> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    await takeTurn(tx, member)
    const [person] = await tx.select().from(employees).where(eq(employees.id, id)).for('update')
    if (!person) throw new AppError('not_found')
    await requirePerson(tx, member, person.id)
    requireCanManage(member, person)
    return fn(tx, person)
  })
}

/**
 * Whoever holds the email address or the link of someone can sign in as them. So a limited manager leaves both alone for
 * someone who leads a team outside their own: they would get to see its events and people (FR-ACC-3).
 */
export async function requireSignInIsOurs(tx: Tx, member: Member, employeeId: string) {
  const [found] = await rows<{ elsewhere: boolean }>(tx, sql`select ${leadsElsewhere(member, sql`${employeeId}::uuid`)} as elsewhere`)
  if (found!.elsewhere) throw new AppError('sign_in_by_others')
}

async function columns(tx: Tx, input: PersonInput, before?: Person) {
  const [company] = await tx.select({ country: companies.country }).from(companies)
  return {
    fullName: input.fullName,
    role: input.role,
    email: input.email.toLowerCase() || null,
    phone: normalizePhone(input.phone, company!.country),
    notes: input.notes || null,
    seesOnlyTeams: input.role === 'manager' && (input.seesOnlyTeams ?? before?.seesOnlyTeams ?? false), // the limit ends with the role
  }
}

export async function createPerson(member: Member, input: PersonInput): Promise<{ id: string }> {
  requireCanManage(member, input)
  return withCompany(member.companyId, member.userId, async (tx) => {
    await takeTurn(tx, member)
    const [person] = await tx.insert(employees).values({ companyId: member.companyId, ...(await columns(tx, input)) }).returning()
    await saveTeamsOf(tx, member, person!.id, input.teams ?? { shown: [], chosen: [] })
    if (person!.seesOnlyTeams && !(await isInTeam(tx, person!.id))) throw new AppError('team_needed')
    return { id: person!.id }
  })
}

const valuesOf = ({ fullName, role, email, phone, notes, seesOnlyTeams }: Omit<SavedPerson, 'teams'>) => ({ fullName, role, email, phone, notes, seesOnlyTeams })

/** Of the teams the form offered. One that has gone meanwhile does not count: the save says that by itself. */
async function requireSamePerson(tx: Tx, member: Member, person: Person, was: SavedPerson, shown: string[] = []) {
  const offered = shown.length
    ? await rows<{ id: string; joined: boolean }>(tx, sql`
        select t.id, exists (select from team_members m where m.team_id = t.id and m.employee_id = ${person.id}) as joined
          from teams t where ${inArray(sql`t.id`, shown)} and ${inOwnTeams(member, sql`t.id`)} order by t.id`)
    : []
  requireUnchanged(
    { ...valuesOf(was), teams: offered.filter((t) => was.teams.includes(t.id)).map((t) => t.id) },
    { ...valuesOf(person), teams: offered.filter((t) => t.joined).map((t) => t.id) },
  )
}

/**
 * A new email cancels an open invitation (database trigger). It does not change the address someone signs in with.
 * Someone limited to teams needs one, unless their last one has gone before: then a new phone number can still be saved.
 * Returns what is saved now: the `was` of the next save.
 */
export async function editPerson(member: Member, input: z.infer<typeof editPersonSchema>): Promise<SavedPerson> {
  return changePerson(member, input.id, async (tx, person) => {
    await requireSamePerson(tx, member, person, input.was, input.teams?.shown)
    if (input.role !== person.role) requireOwner(member)
    const sawNothing = person.seesOnlyTeams && !(await isInTeam(tx, person.id))
    const now = await columns(tx, input, person)
    if (now.email !== person.email) await requireSignInIsOurs(tx, member, person.id)
    await tx.update(employees).set(now).where(eq(employees.id, person.id))
    if (input.teams) await saveTeamsOf(tx, member, person.id, input.teams, !person.deactivatedAt)
    if (now.seesOnlyTeams && !sawNothing && !(await isInTeam(tx, person.id))) throw new AppError('team_needed')
    return { ...now, teams: input.teams?.chosen ?? input.was.teams }
  })
}

/**
 * BR-12, in one transaction: declines the shifts that have not ended, as this manager, and closes the login. The
 * database cancels an open invitation and removes the devices.
 */
export async function deactivatePerson(member: Member, input: z.infer<typeof deactivateSchema>): Promise<void> {
  requireSeesAll(member) // their shifts may be on any event
  await changePerson(member, input.id, async (tx, person) => {
    if (person.deactivatedAt) throw new AppError('reload')
    const open = await rows<{ shift_id: string; event_id: string }>(
      tx,
      sql`select a.shift_id, a.event_id from shift_assignments a join event_shifts s on s.id = a.shift_id
          where a.employee_id = ${person.id} and a.response <> 'declined' and s.ends_at > now()`,
    )
    if (open.some((s) => !input.shiftIds.includes(s.shift_id))) throw new AppError('reload')
    for (const eventId of [...new Set(open.map((s) => s.event_id))].sort())
      await saveEvent(tx, eventId, () =>
        tx.execute(sql`
          update shift_assignments a set response = 'declined', responded_at = now(), responded_by = ${member.employeeId}
          from event_shifts s
          where s.id = a.shift_id and s.ends_at > now() and a.event_id = ${eventId} and a.employee_id = ${person.id} and a.response <> 'declined'`),
      )
    await tx.update(employees).set({ deactivatedAt: new Date() }).where(eq(employees.id, person.id))
    if (person.userId) await tx.delete(sessions).where(eq(sessions.userId, person.userId))
  })
}

export async function reactivatePerson(member: Member, input: z.infer<typeof personSchema>): Promise<void> {
  requireSeesAll(member)
  await changePerson(member, input.id, (tx, person) => tx.update(employees).set({ deactivatedAt: null }).where(eq(employees.id, person.id)))
}
