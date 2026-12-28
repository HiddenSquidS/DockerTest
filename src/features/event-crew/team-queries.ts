import { sql } from 'drizzle-orm'
import { seesEvent, seesPerson } from '@/db/scope'
import { rows, withCompany } from '@/db/with-company'
import { calledOffMark, type CalledOffMark } from '@/features/events/queries'
import { teamChoices, type Team } from '@/features/teams/queries'
import { AppError } from '@/lib/errors'
import { isLeader, isManager, type Member } from '@/lib/permissions'
import type { CrewCounts } from './crew-strip'

type Shown = { id: string; name: string; place: string; status: 'tentative' | 'confirmed' | 'cancelled'; mark: CalledOffMark | null; timeZone: string; startsAt: Date; endsAt: Date }
/** `teams`: those of the leader that work on it. `crew`: how the people of the leader's teams stand, on shifts that are not over */
export type TeamEvent = Shown & { teams: Team[]; shifts: number; crew: CrewCounts }
export type TeamEventPage = Shown & { address: string | null; companyZone: string }

/** Managers have their own screens, with their own rights. */
function requireLeader(member: Member) {
  if (isManager(member) || !isLeader(member)) throw new AppError('forbidden')
}

const shown = sql`e.id, e.name, e.location_name as place, e.status, ${calledOffMark} as mark, e.time_zone, e.starts_at, e.ends_at`
type ShownRow = Omit<Shown, 'timeZone' | 'startsAt' | 'endsAt'> & { time_zone: string; starts_at: Date; ends_at: Date }
const read = (e: ShownRow): Shown => ({ id: e.id, name: e.name, place: e.place, status: e.status, mark: e.mark, timeZone: e.time_zone, startsAt: e.starts_at, endsAt: e.ends_at })

/** "My team": the open events of the teams this person leads, soonest first, tentative ones too (FR-TEAM-4). */
export async function getTeamEvents(member: Member): Promise<{ teams: Team[]; companyZone: string; events: TeamEvent[] }> {
  requireLeader(member)
  type Row = ShownRow & { team_ids: string[]; shifts: number; accepted: number; waiting: number; declined: number; not_asked: number }
  return withCompany(member.companyId, member.userId, async (tx) => {
    const teams = await teamChoices(tx, member)
    const [company] = await rows<{ time_zone: string }>(tx, sql`select time_zone from companies where id = ${member.companyId}`)
    const found = await rows<Row>(tx, sql`
      select ${shown}, array(select x.team_id from event_teams x where x.event_id = e.id) as team_ids,
             (select count(*)::int from event_shifts s where s.event_id = e.id) as shifts, c.*
        from events e cross join lateral (
          select count(*) filter (where a.response = 'accepted')::int as accepted, count(*) filter (where a.response = 'pending' and a.asked_at is not null)::int as waiting,
                 count(*) filter (where a.response = 'declined')::int as declined, count(*) filter (where a.response = 'pending' and a.asked_at is null)::int as not_asked
            from shift_assignments a join event_shifts s on s.id = a.shift_id
           where a.event_id = e.id and s.ends_at > now() and ${seesPerson(member, sql`a.employee_id`)}) c
       where e.status <> 'cancelled' and e.id in (select app.open_events()) and ${seesEvent(member, sql`e.id`)}
       order by e.starts_at, e.id`, ['starts_at', 'ends_at'])
    return {
      teams, companyZone: company!.time_zone,
      events: found.map((e) => ({
        ...read(e), teams: teams.filter((team) => e.team_ids.includes(team.id)), shifts: e.shifts,
        crew: { accepted: e.accepted, waiting: e.waiting, declined: e.declined, notAsked: e.not_asked },
      })),
    }
  })
}

/** One of these events. A cancelled one stays, marked, until it would have closed, as for its crew (BR-5). */
export async function getTeamEvent(member: Member, eventId: string): Promise<TeamEventPage> {
  requireLeader(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    const [event] = await rows<ShownRow & { address: string | null; company_zone: string }>(tx, sql`
      select ${shown}, e.location_address as address, c.time_zone as company_zone
        from events e join companies c on c.id = e.company_id
       where e.id = ${eventId} and app.event_closes_at(e.id) > now() and ${seesEvent(member, sql`e.id`)}`, ['starts_at', 'ends_at'])
    if (!event) throw new AppError('not_found')
    return { ...read(event), address: event.address, companyZone: event.company_zone }
  })
}
