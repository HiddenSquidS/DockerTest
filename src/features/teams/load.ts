import { sql } from 'drizzle-orm'
import { rows, withCompany } from '@/db/with-company'
import { planningNames } from '@/features/people/namesakes'
import { AppError } from '@/lib/errors'
import { requireManager, requireSeesAll, type Member, type Role } from '@/lib/permissions'
import { teamChoices, type Team } from './queries'

// What the screens about teams show. teamChoices() is apart, in queries.ts: events and people need it too.

/** The teams offered in the form of a person and in the filter of the list */
export async function offeredTeams(member: Member): Promise<Team[]> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, (tx) => teamChoices(tx, member))
}

export type TeamRow = Team & { people: number; inactive: number; leaders: string[] }

export async function listTeams(member: Member): Promise<TeamRow[]> {
  requireSeesAll(member)
  return withCompany(member.companyId, member.userId, (tx) =>
    rows<TeamRow>(tx, sql`
      select t.id, t.name, count(p.id) filter (where p.deactivated_at is null)::int as people, count(p.id) filter (where p.deactivated_at is not null)::int as inactive,
             coalesce(array_agg(p.full_name order by lower(p.full_name), p.id) filter (where m.is_leader and p.deactivated_at is null), '{}') as leaders
        from teams t left join team_members m on m.team_id = t.id left join employees p on p.id = m.employee_id
       group by t.id order by lower(t.name), t.id`),
  )
}

type Contact = { id: string; name: string; email: string | null; phone: string | null }
export type TeamPerson = Contact & {
  role: Role
  inactive: boolean
  leader: boolean
  /** Whether they can sign in. Without that, being a leader is of no use yet. */
  login: boolean
  /** Whether the member may change their teams: for someone limited to teams, only an owner */
  changeable: boolean
  /** They see only their teams, and this is the only one: without it they see nothing. */
  last_view: boolean
}
export type TeamDetails = Team & {
  members: TeamPerson[]
  /** Who can be added */
  others: Contact[]
  /** How many events of the team are open, cancelled ones left out */
  open_events: number
}

export async function getTeam(member: Member, id: string): Promise<TeamDetails> {
  requireSeesAll(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    const [team] = await rows<Team>(tx, sql`select id, name from teams where id = ${id}`)
    if (!team) throw new AppError('not_found')
    const isOwner = member.role === 'owner'
    const members = await rows<TeamPerson>(tx, sql`
      select p.id, p.full_name as name, p.email, p.phone, p.role, p.deactivated_at is not null as inactive, m.is_leader as leader, p.user_id is not null as login,
             ${isOwner} or not p.sees_only_teams as changeable,
             p.sees_only_teams and p.deactivated_at is null and not exists (select from team_members o where o.employee_id = p.id and o.team_id <> m.team_id) as last_view
        from team_members m join employees p on p.id = m.employee_id where m.team_id = ${id}
       order by p.deactivated_at is not null, lower(p.full_name), p.id`)
    const others = await rows<Contact>(tx, sql`
      select p.id, p.full_name as name, p.email, p.phone from employees p
       where p.deactivated_at is null and (${isOwner} or not p.sees_only_teams)
         and not exists (select from team_members m where m.employee_id = p.id and m.team_id = ${id})
       order by lower(p.full_name), p.id`)
    const nameOf = await planningNames(tx, member)
    const named = <P extends Contact>(people: P[]) => people.map((p) => ({ ...p, name: nameOf(p.id, p.name) }))
    const [open] = await rows<{ count: number }>(tx, sql`
      select count(*)::int as count from event_teams et join events e on e.id = et.event_id
       where et.team_id = ${id} and e.status <> 'cancelled' and e.id in (select app.open_events())`)
    return { ...team, members: named(members), others: named(others), open_events: open!.count }
  })
}
