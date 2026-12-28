import { sql } from 'drizzle-orm'
import { AppError } from '@/lib/errors'
import { plansFor, type Member, type Role } from '@/lib/permissions'
import { rows, type Tx } from './with-company'

/**
 * For a change to people, teams, stock or settings: waits for the company's turn, like every save on an event (app.start_change). So
 * nobody's role, limit or teams change between the checks that follow and the save.
 */
export async function takeTurn(tx: Tx, member: Member): Promise<void> {
  await tx.execute(sql`select app.lock_gear()`)
  await requireSameRights(tx, member)
}

/** What decides what someone may do: compare app.companies_of_user(), from which each request reads it */
const rightsOf = (m: Pick<Member, 'role' | 'onlyTeams' | 'leads'>) => JSON.stringify([m.role, plansFor(m)?.toSorted()])

/**
 * The rights were read when the request came in, and an owner can take them away while it waits for its turn. Call it
 * once the turn has come: every change of rights takes the same turn, so from then on they stay as they are.
 */
export async function requireSameRights(tx: Tx, member: Member): Promise<void> {
  const [now] = await rows<{ role: Role; sees_only_teams: boolean; teams: string[]; leads: string[] }>(tx, sql`
    select p.role, p.sees_only_teams, array(select m.team_id from team_members m where m.employee_id = p.id) as teams,
           array(select m.team_id from team_members m where m.employee_id = p.id and m.is_leader) as leads
      from employees p where p.id = ${member.employeeId} and p.deactivated_at is null`)
  if (!now || rightsOf({ role: now.role, onlyTeams: now.sees_only_teams ? now.teams : null, leads: now.leads }) !== rightsOf(member)) throw new AppError('reload')
}
