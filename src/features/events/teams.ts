import { and, eq, inArray, sql, type SQL } from 'drizzle-orm'
import { eventTeams } from '@/db/schema'
import type { Tx } from '@/db/with-company'
import { inOwnTeams, teamChoices } from '@/features/teams/queries'
import { AppError } from '@/lib/errors'
import { plansFor, type Member } from '@/lib/permissions'

/** The teams of an event for a query, as Team[]: for a limited manager only their own, like everything else (BR-18) */
export const teamsOf = (member: Member, eventId: SQL): SQL => sql`(
  select coalesce(json_agg(json_build_object('id', t.id, 'name', t.name) order by lower(t.name), t.id), '[]')
    from event_teams g join teams t on t.id = g.team_id where g.event_id = ${eventId} and ${inOwnTeams(member, sql`g.team_id`)})`

export const hasTeam = (member: Member, eventId: SQL, teamId: string): SQL =>
  sql`exists (select from event_teams g where g.event_id = ${eventId} and g.team_id = ${teamId} and ${inOwnTeams(member, sql`g.team_id`)})`

/**
 * Adds and removes teams of an event, inside the save of the rest of its form. Only the differences are sent, so a team
 * that came along with a shift meanwhile stays. An event of a limited manager always keeps one of their teams.
 */
export async function changeTeams(tx: Tx, member: Member, eventId: string, { add, remove }: { add: string[]; remove: string[] }) {
  if (add.length || remove.length) {
    const own = new Set((await teamChoices(tx, member)).map((team) => team.id))
    if ([...add, ...remove].some((id) => !own.has(id))) throw new AppError('not_found')
  }
  if (remove.length) await tx.delete(eventTeams).where(and(eq(eventTeams.eventId, eventId), inArray(eventTeams.teamId, remove)))
  if (add.length) await tx.insert(eventTeams).values(add.map((teamId) => ({ companyId: member.companyId, eventId, teamId }))).onConflictDoNothing()
  const own = plansFor(member)
  if (own && !(own.length && (await tx.$count(eventTeams, and(eq(eventTeams.eventId, eventId), inArray(eventTeams.teamId, own)))))) throw new AppError('team_needed')
}
