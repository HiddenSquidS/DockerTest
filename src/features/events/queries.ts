import { eq, sql } from 'drizzle-orm'
import { companies } from '@/db/schema'
import { requireEvent, seesEvent } from '@/db/scope'
import { rows, withCompany } from '@/db/with-company'
import { openOverlaps, type Overlap } from '@/features/event-crew/overlaps'
import { gearClashes, type Clash } from '@/features/event-gear/queries'
import { teamChoices, type Team } from '@/features/teams/queries'
import { AppError } from '@/lib/errors'
import { requireManager, type Member } from '@/lib/permissions'
import { readPlan } from './plan'
import { hasTeam, teamsOf } from './teams'

export type EventStatus = 'tentative' | 'confirmed' | 'cancelled'
export type ListedEvent = {
  id: string
  name: string
  place: string
  status: EventStatus
  time_zone: string
  starts_at: Date
  ends_at: Date
  /** Shown in place of the status of an event that was called off (BR-7): it did not or does not take place */
  mark: CalledOffMark | null
  /** Those the member sees */
  teams: Team[]
  closed: boolean
  accepted: number
  waiting: number
  declined: number
  /** Gear that stops confirming, or needs replacing on a confirmed event */
  gear_problem: boolean
}
export type CalledOffMark = 'gearStillOut' | 'calledOff'
/** The mark of an event `e`. All of its gear can be back before the time that was entered for it. */
export const calledOffMark = sql`case when e.status = 'confirmed' and e.called_off_at is not null then
  case when exists (select from event_equipment g where g.event_id = e.id and g.gear_back_at > now()) then 'gearStillOut' else 'calledOff' end end`
export const PAGE_SIZE = 50
type Filter = { search?: string; cancelled?: boolean; team?: string }
type ListFilter = Filter & { view: 'upcoming' | 'past' }

const listed = (member: Member) => sql`e.id, e.name, e.location_name as place, e.status, e.time_zone, e.starts_at, e.ends_at,
  ${calledOffMark} as mark, ${teamsOf(member, sql`e.id`)} as teams`
/** What the member may see of the events `e`, and what they look for */
const matches = (member: Member, { search, cancelled, team }: Filter) => sql`
  ${seesEvent(member, sql`e.id`)} and
  (${cancelled ?? false} or e.status <> 'cancelled')
  and (${search ?? ''} = '' or strpos(lower(e.name || ' ' || e.location_name), lower(${search ?? ''})) > 0)
  and ${team ? hasTeam(member, sql`e.id`, team) : sql`true`}`
const inList = (member: Member, { view, ...filter }: ListFilter) => sql`${matches(member, filter)} and e.id ${view === 'past' ? sql`not in` : sql`in`} (select app.open_events())`

/** Upcoming are all open events, soonest first; past are the closed ones, latest first (FR-EVT-6). */
export async function listEvents(member: Member, { page = 1, ...filter }: ListFilter & { page?: number }): Promise<{ events: ListedEvent[]; more: boolean }> {
  requireManager(member)
  const past = filter.view === 'past'
  return withCompany(member.companyId, member.userId, async (tx) => {
    const found = await rows<ListedEvent>(tx, sql`
      with shown as materialized (
        select e.* from events e
         where ${inList(member, filter)}
         order by ${past ? sql`e.starts_at desc, e.id` : sql`e.starts_at, e.id`} limit ${PAGE_SIZE + 1} offset ${(page - 1) * PAGE_SIZE})
      select ${listed(member)}, ${past}::boolean as closed, c.accepted, c.waiting, c.declined,
             ${!past} and case e.status
               when 'tentative' then exists (select from app.gear_clashes(e.id) where problem <> 'also_tentative')
               when 'confirmed' then exists (select from event_equipment where event_id = e.id and needs_replacement) and e.called_off_at is null
               else false end as gear_problem
        from shown e
       cross join lateral (select count(*) filter (where a.response = 'accepted')::integer as accepted, count(*) filter (where a.response = 'pending')::integer as waiting,
                                  count(*) filter (where a.response = 'declined')::integer as declined
                             from shift_assignments a join event_shifts s on s.id = a.shift_id
                            where a.event_id = e.id and (${past} or s.ends_at > now())) c
       order by ${past ? sql`e.starts_at desc, e.id` : sql`e.starts_at, e.id`}`, ['starts_at', 'ends_at'])
    return { events: found.slice(0, PAGE_SIZE), more: found.length > PAGE_SIZE }
  })
}

/** The last page of a list that has any events, or 1 */
export async function lastPage(member: Member, filter: ListFilter): Promise<number> {
  requireManager(member)
  const [found] = await withCompany(member.companyId, member.userId, (tx) => rows<{ count: number }>(tx, sql`select count(*)::integer as count from events e where ${inList(member, filter)}`))
  return Math.max(1, Math.ceil(found!.count / PAGE_SIZE))
}

export type CalendarEvent = Pick<ListedEvent, 'id' | 'name' | 'place' | 'status' | 'time_zone' | 'starts_at' | 'ends_at' | 'mark' | 'teams'>
/** Events that touch a span of time, for the month view. */
export async function eventsBetween(member: Member, from: Date, to: Date, filter: Filter): Promise<CalendarEvent[]> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, (tx) =>
    rows<CalendarEvent>(tx, sql`select ${listed(member)} from events e where ${matches(member, filter)} and e.starts_at < ${to.toISOString()}::timestamptz and e.ends_at > ${from.toISOString()}::timestamptz order by e.starts_at, e.id`, ['starts_at', 'ends_at']),
  )
}

export type Answer = 'accepted' | 'pending' | 'declined'
type EventRow = {
  id: string
  name: string
  place: string
  address: string | null
  notes: string | null
  status: EventStatus
  version: number
  time_zone: string
  starts_at: Date
  ends_at: Date
  gear_out_at: Date
  gear_back_at: Date
  closes_at: Date
  /** Called off with gear still out: it only waits for that gear (BR-7) */
  called_off: boolean
  mark: CalledOffMark | null
  company_zone: string
  /** Those the member sees */
  teams: Team[]
  /** Different people, items and single pieces on it */
  people: number
  items: number
  pieces: number
}
export type EventPage = EventRow & {
  closed: boolean
  shifts: { id: string; name: string; from: Date; to: Date; answers: Answer[] }[]
  /** Gear lines with their own times */
  ownTimes: { name: string; quantity: number; from: Date; to: Date }[]
  /** While tentative and open: everything about its gear and crew that is worth knowing before confirming */
  clashes: Clash[]
  /** Those that nobody has allowed */
  overlaps: Overlap[]
}

export async function eventPage(member: Member, eventId: string): Promise<EventPage> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    const [event] = await rows<EventRow>(tx, sql`
      select e.id, e.name, e.location_name as place, e.location_address as address, e.notes, e.status, e.version, e.time_zone, e.starts_at, e.ends_at, e.gear_out_at, e.gear_back_at, e.called_off_at is not null as called_off, ${calledOffMark} as mark,
             app.event_closes_at(e.id) as closes_at, c.time_zone as company_zone, ${teamsOf(member, sql`e.id`)} as teams,
             (select count(distinct employee_id)::integer from shift_assignments where event_id = e.id) as people, g.items, g.pieces
        from events e join companies c on c.id = e.company_id
        cross join lateral (select count(distinct item_id)::integer as items, coalesce(sum(quantity), 0)::integer as pieces from event_equipment where event_id = e.id) g
       where e.id = ${eventId} and ${seesEvent(member, sql`e.id`)}`, ['starts_at', 'ends_at', 'gear_out_at', 'gear_back_at', 'closes_at'])
    if (!event) throw new AppError('not_found')
    const closed = event.closes_at <= new Date()
    const planning = event.status === 'tentative' && !closed
    return {
      ...event,
      closed,
      shifts: await rows<EventPage['shifts'][number]>(tx, sql`
        select s.id, s.name, s.starts_at as "from", s.ends_at as "to",
               coalesce((select json_agg(a.response order by a.response) from shift_assignments a where a.shift_id = s.id), '[]') as answers
          from event_shifts s where s.event_id = ${eventId} order by s.starts_at, s.ends_at, s.name`, ['from', 'to']),
      ownTimes: await rows<EventPage['ownTimes'][number]>(tx, sql`
        select item_name as name, quantity, gear_out_at as "from", gear_back_at as "to" from event_equipment where event_id = ${eventId} and has_own_times order by item_name`, ['from', 'to']),
      clashes: planning ? await gearClashes(tx, member, eventId) : [],
      overlaps: planning ? await openOverlaps(tx, member, eventId) : [],
    }
  })
}

/** What the edit and move forms start from. */
export async function eventForm(member: Member, eventId: string) {
  requireManager(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    await requireEvent(tx, member, eventId)
    const plan = await readPlan(tx, eventId)
    const [event] = await rows<{ teams: Team[]; name: string; place: string; address: string | null; notes: string | null; closed: boolean; calledOff: boolean }>(tx, sql`
      select name, location_name as place, location_address as address, notes, app.event_closes_at(id) <= now() as closed, called_off_at is not null as "calledOff", ${teamsOf(member, sql`events.id`)} as teams from events where id = ${eventId}`)
    return { plan, ...event!, choices: await teamChoices(tx, member) }
  })
}

/** The teams this manager can give to an event, or look for */
export async function eventTeamChoices(member: Member): Promise<Team[]> {
  requireManager(member)
  return withCompany(member.companyId, member.userId, (tx) => teamChoices(tx, member))
}

export async function newEventDefaults(member: Member) {
  requireManager(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    const [company] = await tx.select().from(companies).where(eq(companies.id, member.companyId))
    return { timeZone: company!.timeZone, prepMinutes: company!.defaultPrepMinutes, returnMinutes: company!.defaultReturnMinutes }
  })
}
