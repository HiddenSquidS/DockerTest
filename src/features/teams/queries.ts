import { sql, type SQL } from 'drizzle-orm'
import { rows, type Tx } from '@/db/with-company'
import { plansFor, type Member } from '@/lib/permissions'

export type Team = { id: string; name: string }

/** A condition on a team's id: any, or for someone who is limited to teams or leads some, those */
export function inOwnTeams(member: Member, teamId: SQL): SQL {
  const teams = plansFor(member)
  if (teams === null) return sql`true`
  return sql`${teamId} = any (array[${sql.join(teams.map((id) => sql`${id}`), sql`, `)}]::uuid[])`
}

/** A condition on a person: they lead a team that is not among the member's own, so they may do things there that the member may not. */
export const leadsElsewhere = (member: Member, employeeId: SQL): SQL =>
  sql`exists (select from team_members led where led.employee_id = ${employeeId} and led.is_leader and not (${inOwnTeams(member, sql`led.team_id`)}))`

/** The teams this person may give to an event or a person: all, or the ones they are limited to or lead. */
export const teamChoices = (tx: Tx, member: Member): Promise<Team[]> =>
  rows<Team>(tx, sql`select id, name from teams where ${inOwnTeams(member, sql`teams.id`)} order by lower(name), id`)
