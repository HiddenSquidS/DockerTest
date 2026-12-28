import { sql, type SQL } from 'drizzle-orm'
import { AppError } from '@/lib/errors'
import { plansFor, type Member } from '@/lib/permissions'
import { rows, type Tx } from './with-company'

// Who sees which events and people (BR-18, BR-19). The policies in the database keep companies apart; teams are kept apart
// here. Every query that names an event or a person must use one of these, or hide the name.

const list = (teams: string[]) => sql`array[${sql.join(teams.map((id) => sql`${id}`), sql`, `)}]::uuid[]`

/** A condition on an event's id, for a query: `where ${seesEvent(member, sql`e.id`)}` */
export function seesEvent(member: Member, eventId: SQL): SQL {
  const teams = plansFor(member)
  if (teams === null) return sql`true`
  if (teams.length === 0) return sql`false`
  return sql`exists (select from event_teams seen where seen.event_id = ${eventId} and seen.team_id = any (${list(teams)}))`
}

/** A condition on a person's id */
export function seesPerson(member: Member, employeeId: SQL): SQL {
  const teams = plansFor(member)
  if (teams === null) return sql`true`
  if (teams.length === 0) return sql`false`
  return sql`exists (select from team_members seen where seen.employee_id = ${employeeId} and seen.team_id = any (${list(teams)}))`
}

/** An event outside the teams does not exist for this person, as one of another company. */
export async function requireEvent(tx: Tx, member: Member, eventId: string): Promise<void> {
  const [found] = await rows(tx, sql`select 1 from events where id = ${eventId} and ${seesEvent(member, sql`events.id`)}`)
  if (!found) throw new AppError('not_found')
}
export async function requirePerson(tx: Tx, member: Member, employeeId: string): Promise<void> {
  const [found] = await rows(tx, sql`select 1 from employees where id = ${employeeId} and ${seesPerson(member, sql`employees.id`)}`)
  if (!found) throw new AppError('not_found')
}
