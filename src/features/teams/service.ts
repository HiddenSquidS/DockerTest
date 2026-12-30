import { and, eq, inArray, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { employees, teamMembers, teams } from '@/db/schema'
import { takeTurn } from '@/db/turn'
import { rows, withCompany, type Tx } from '@/db/with-company'
import { AppError } from '@/lib/errors'
import { requireOwner, requireSeesAll, type Member } from '@/lib/permissions'
import { inOwnTeams } from './queries'
import type * as s from './schemas'

type Id = z.output<typeof s.teamSchema>

/** In the company's turn, like every change to a person: a team or a limit cannot change between a check here and the save. */
async function save<T>(member: Member, fn: (tx: Tx) => Promise<T>): Promise<T> {
  requireSeesAll(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    await takeTurn(tx, member)
    return fn(tx)
  })
}

const changed = ({ rowCount }: { rowCount: number | null }) => {
  if (!rowCount) throw new AppError('not_found')
}

export const createTeam = (member: Member, input: z.output<typeof s.newTeamSchema>) =>
  save(member, async (tx) => {
    const [team] = await tx.insert(teams).values({ companyId: member.companyId, name: input.name }).returning({ id: teams.id })
    return team!
  })

export const renameTeam = (member: Member, input: z.output<typeof s.renameTeamSchema>) =>
  save(member, async (tx) => changed(await tx.update(teams).set({ name: input.name }).where(eq(teams.id, input.id))))

/** Its people and events stay. Whoever saw something only because of this team sees less from now on, never more (FR-TEAM-1). */
export const deleteTeam = (member: Member, input: Id) =>
  save(member, async (tx) => changed(await tx.delete(teams).where(eq(teams.id, input.id))))

/** The teams of a limited manager decide what they see, so only an owner changes them (requirements, section 2). */
async function requireMayChangeTeams(tx: Tx, member: Member, employeeIds: string[]) {
  const people = await tx.select().from(employees).where(inArray(employees.id, employeeIds))
  if (people.length < new Set(employeeIds).size) throw new AppError('not_found')
  if (people.some((p) => p.seesOnlyTeams)) requireOwner(member)
  return people
}

const requireTeams = async (tx: Tx, ids: string[]) => {
  if ((await tx.$count(teams, inArray(teams.id, ids))) < new Set(ids).size) throw new AppError('not_found')
}

export const addMembers = (member: Member, input: z.output<typeof s.addMembersSchema>) =>
  save(member, async (tx) => {
    await requireTeams(tx, [input.id])
    const people = await requireMayChangeTeams(tx, member, input.employeeIds)
    if (people.some((p) => p.deactivatedAt)) throw new AppError('employee_inactive')
    await tx.insert(teamMembers).values(people.map((p) => ({ companyId: member.companyId, teamId: input.id, employeeId: p.id }))).onConflictDoNothing()
  })

const place = (input: z.output<typeof s.memberSchema>) => and(eq(teamMembers.teamId, input.id), eq(teamMembers.employeeId, input.employeeId))

/** Someone who is not in the team any more is fine: that is what was asked for. */
export const removeMember = (member: Member, input: z.output<typeof s.memberSchema>) =>
  save(member, async (tx) => {
    await requireMayChangeTeams(tx, member, [input.employeeId])
    await tx.delete(teamMembers).where(place(input))
  })

export const setLeader = (member: Member, input: z.output<typeof s.leaderSchema>) =>
  save(member, async (tx) => {
    const [person] = await requireMayChangeTeams(tx, member, [input.employeeId])
    if (input.leader && person!.deactivatedAt) throw new AppError('employee_inactive')
    changed(await tx.update(teamMembers).set({ isLeader: input.leader }).where(place(input)))
  })

/**
 * The teams ticked in the form of a person, within the transaction that saves the person, whose rights are checked
 * already. Who leads a team stays as it is. A limited manager can only move people in and out of their own teams, and
 * nobody out of all of these (BR-18): that person would be gone for them.
 */
export async function saveTeamsOf(tx: Tx, member: Member, employeeId: string, { shown, chosen }: z.output<typeof s.pickedTeamsSchema>, allowAdd = true) {
  const named = [...shown, ...chosen]
  if (member.onlyTeams && named.some((id) => !member.onlyTeams!.includes(id))) throw new AppError('not_found')
  const dropped = shown.filter((id) => !chosen.includes(id))
  if (dropped.length) await tx.delete(teamMembers).where(and(eq(teamMembers.employeeId, employeeId), inArray(teamMembers.teamId, dropped)))
  if (chosen.length) {
    await requireTeams(tx, chosen)
    if (!allowAdd) {
      const current = new Set((await tx.select({ teamId: teamMembers.teamId }).from(teamMembers).where(eq(teamMembers.employeeId, employeeId))).map((m) => m.teamId))
      if (chosen.some((id) => !current.has(id))) throw new AppError('employee_inactive')
    }
    await tx.insert(teamMembers).values([...new Set(chosen)].map((teamId) => ({ companyId: member.companyId, teamId, employeeId }))).onConflictDoNothing()
  }
  if (member.onlyTeams && !(await isInTeam(tx, employeeId, member))) throw new AppError('team_needed')
}

/** Whether someone is in any team, or in any that `of` may choose from */
export async function isInTeam(tx: Tx, employeeId: string, of?: Member): Promise<boolean> {
  const found = await rows(tx, sql`select 1 from team_members m where m.employee_id = ${employeeId} and ${of ? inOwnTeams(of, sql`m.team_id`) : sql`true`} limit 1`)
  return found.length > 0
}
