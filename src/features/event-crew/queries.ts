import { sql } from 'drizzle-orm'
import { seesEvent, seesPerson } from '@/db/scope'
import { rows, withCompany, type Tx } from '@/db/with-company'
import { eventNow } from '@/features/events/edit-event'
import { planningNames } from '@/features/people/namesakes'
import { teamChoices, type Team } from '@/features/teams/queries'
import { googleIsOn } from '@/google/client'
import { AppError } from '@/lib/errors'
import { isManager, requirePlanner, type Member } from '@/lib/permissions'
import { formatPhone } from '@/lib/phone'
import { smsIsOn } from '@/lib/sms'
import { findOverlaps, type Overlap } from './overlaps'

export type Channel = 'email' | 'push' | 'sms'
/** `retrying`: it failed so far. `failed`: given up. `impossible`: nowhere to send it (FR-NOT-2). */
export type Undelivered = { channel: Channel; state: 'retrying' | 'failed' | 'impossible'; noAddress: boolean }
/** The number to dial, and as people write it */
export type Phone = { number: string; text: string }
/** How the app can contact someone (FR-CREW-3) */
export type Reach = 'normal' | 'sms_only' | 'none'

export type CrewMember = {
  employeeId: string
  name: string
  /** This member may plan the person. If not, there is their name, job and answer, and for a manager whether the app reaches them: nothing else to know (BR-18, BR-19). */
  mine: boolean
  active: boolean
  phone: Phone | null
  email: string | null
  reach: Reach
  duty: string | null
  response: 'pending' | 'accepted' | 'declined'
  askedAt: Date | null
  askedBecause: 'assigned' | 'times_changed' | 'restored' | 'asked_again'
  respondedAt: Date | null
  /** Set if someone else recorded the answer */
  recordedBy: string | null
  undelivered: Undelivered[]
  overlaps: Overlap[]
}
export type CrewShift = { id: string; name: string; startsAt: Date; endsAt: Date; over: boolean; crew: CrewMember[] }
export type Candidate = { id: string; name: string; phone: Phone | null; /** To find them by; not for leaders (BR-19) */ email: string | null; reach: Reach; /** Ids, of those the member can choose from */ teams: string[]; busy: { shiftId: string; other: BusyWith }[]; /** Agreed that planners see when they are busy in their own calendar (FR-CAL-3) */ sharesBusy: boolean }
/** Without names and id if the member may not see that event */
export type BusyWith = { eventId: string | null; name: string | null; startsAt: Date; endsAt: Date; eventName: string | null; tentative: boolean; timeZone: string }

/** A team that can be added to a shift as a whole. `onEvent`: it works on the event already */
export type TeamChoice = Team & { onEvent: boolean }

/**
 * Everything the crew part of the event page shows, and the people and teams who could still be added. For a team
 * leader too, as long as the event is open.
 */
export async function getCrew(member: Member, eventId: string) {
  requirePlanner(member)
  return withCompany(member.companyId, member.userId, async (tx) => {
    const event = await eventNow(tx, member, eventId)
    const now = new Date()
    if (!isManager(member) && event.closes_at <= now) throw new AppError('not_found')
    const readOnly = event.status === 'cancelled' ? ('cancelled' as const) : event.closes_at <= now ? ('closed' as const) : null
    const nameOf = await planningNames(tx, member)
    const crew = await crewOf(tx, member, eventId)
    const undelivered = await undeliveredOf(tx, eventId)
    const overlaps = await findOverlaps(tx, member, sql`s.event_id = ${eventId}`)
    const shifts = await rows<{ id: string; name: string; starts_at: Date; ends_at: Date }>(
      tx, sql`select id, name, starts_at, ends_at from event_shifts where event_id = ${eventId} order by starts_at, ends_at, name`, ['starts_at', 'ends_at'],
    )
    return {
      calledOff: event.called_off_at !== null,
      event: { id: event.id, status: event.status, timeZone: event.time_zone, startsAt: event.starts_at, endsAt: event.ends_at, gearOutAt: event.gear_out_at, gearBackAt: event.gear_back_at },
      readOnly,
      shifts: shifts.map((s): CrewShift => ({
        id: s.id, name: s.name, startsAt: s.starts_at, endsAt: s.ends_at, over: s.ends_at <= now,
        crew: crew.filter((c) => c.shift_id === s.id).map((c) => ({
          employeeId: c.employee_id, name: nameOf(c.employee_id, c.full_name), mine: c.mine, active: c.active, duty: c.duty,
          phone: c.mine ? phoneOf(c) : null, email: c.mine && isManager(member) ? c.email : null, reach: c.mine || isManager(member) ? reachOf(c) : 'normal',
          response: c.response, askedAt: c.asked_at, askedBecause: c.asked_because, respondedAt: c.responded_at, recordedBy: c.recorded_by,
          undelivered: undelivered.filter((u) => c.mine && u.employee_id === c.employee_id).map((u) => ({
            channel: u.channel, state: u.state, noAddress: { email: !c.email, push: !c.has_push, sms: !c.phone }[u.channel],
          })),
          overlaps: overlaps.filter((o) => o.shift.id === s.id && o.employeeId === c.employee_id),
        })),
      })),
      candidates: readOnly ? [] : await candidatesFor(tx, member, eventId, nameOf),
      teams: readOnly ? [] : await teamsFor(tx, member, eventId),
    }
  })
}

/** A leader cannot add a team to the event, so they get those of theirs that are on it. */
async function teamsFor(tx: Tx, member: Member, eventId: string): Promise<TeamChoice[]> {
  const on = await rows<{ team_id: string }>(tx, sql`select team_id from event_teams where event_id = ${eventId}`)
  const choices = (await teamChoices(tx, member)).map((team) => ({ ...team, onEvent: on.some((x) => x.team_id === team.id) }))
  return isManager(member) ? choices : choices.filter((team) => team.onEvent)
}

type Contact = { phone: string | null; email: string | null; has_push: boolean }
const phoneOf = (p: Contact): Phone | null => (p.phone ? { number: p.phone, text: formatPhone(p.phone) } : null)
const reachOf = (p: Contact): Reach => (p.email || p.has_push ? 'normal' : p.phone && smsIsOn() ? 'sms_only' : 'none')

function crewOf(tx: Tx, member: Member, eventId: string) {
  type Row = Contact & Pick<CrewMember, 'mine' | 'active' | 'duty' | 'response'> & {
    shift_id: string; employee_id: string; full_name: string; asked_at: Date | null; asked_because: CrewMember['askedBecause']; responded_at: Date | null; recorded_by: string | null
  }
  return rows<Row>(tx, sql`
    select a.shift_id, a.employee_id, p.full_name, ${seesPerson(member, sql`p.id`)} as mine, p.deactivated_at is null as active, p.phone, p.email,
           exists (select from push_subscriptions x where x.employee_id = p.id) as has_push,
           a.duty, a.response, a.asked_at, a.asked_because, a.responded_at, r.full_name as recorded_by
      from shift_assignments a
      join employees p on p.id = a.employee_id
      left join employees r on r.id = a.responded_by and r.id <> a.employee_id
     where a.event_id = ${eventId} order by p.full_name, p.id`, ['asked_at', 'responded_at'])
}

/** Per person and channel, the newest message that is still true, if it did not get through that way. */
function undeliveredOf(tx: Tx, eventId: string) {
  return rows<{ employee_id: string; channel: Channel; state: Undelivered['state'] }>(tx, sql`
    with live as materialized (
      select n.id, n.employee_id, n.created_at from notifications n
       where n.event_id = ${eventId} and n.kind <> 'declined' and n.handled_at is null and app.live_changes(n.id) is not null)
    select employee_id, channel, case status when 'pending' then 'retrying' when 'failed' then 'failed' else 'impossible' end as state
      from (select distinct on (l.employee_id, d.channel) l.employee_id, d.channel, d.status, d.attempts, d.last_error
              from live l join notification_deliveries d on d.notification_id = l.id
             where not (d.status = 'skipped' and d.last_error like '%outdated' and exists (    -- an earlier one has said it: that one counts
                     select from live o join notification_deliveries x on x.notification_id = o.id and x.channel = d.channel
                      where o.employee_id = l.employee_id and x.told_until >= l.created_at))
             order by l.employee_id, d.channel, l.created_at desc) newest
     where status = 'failed' or status = 'pending' and attempts > 0 or status = 'skipped' and last_error not like '%outdated'
     order by channel`)
}

/** Active people this member may plan, and with which other shift each is busy during the shifts of this event that are still ahead (query 5.6). */
async function candidatesFor(tx: Tx, member: Member, eventId: string, nameOf: (id: string, name: string) => string): Promise<Candidate[]> {
  const teams = (await teamChoices(tx, member)).map((team) => team.id)
  const people = await rows<Contact & { id: string; full_name: string; teams: string[]; shares_busy: boolean }>(tx, sql`
    select p.id, p.full_name, p.phone, p.email, exists (select from push_subscriptions x where x.employee_id = p.id) as has_push,
           array(select m.team_id from team_members m where m.employee_id = p.id and m.team_id = any (${sql.param(teams)}::uuid[])) as teams,
           ${googleIsOn()} and exists (select from calendar_connections c where c.employee_id = p.id and c.shares_busy and c.ended_at is null) as shares_busy
      from employees p where p.deactivated_at is null and ${seesPerson(member, sql`p.id`)} order by p.full_name, p.id`)
  const busy = await rows<{ shift_id: string; employee_id: string; name: string; starts_at: Date; ends_at: Date; event_id: string; event_name: string; seen: boolean; status: string; time_zone: string; my_time_zone: string }>(tx, sql`
    select me.id as shift_id, a.employee_id, o.name, o.starts_at, o.ends_at, e.id as event_id, e.name as event_name, ${seesEvent(member, sql`e.id`)} as seen, e.status, e.time_zone, mine.time_zone as my_time_zone
      from event_shifts me join events mine on mine.id = me.event_id
      join event_shifts o on o.id <> me.id and o.period && me.period and o.ends_at > now()
      join events e on e.id = o.event_id and e.status <> 'cancelled'
      join shift_assignments a on a.shift_id = o.id and a.response <> 'declined' and ${seesPerson(member, sql`a.employee_id`)}
     where me.event_id = ${eventId} and me.ends_at > now()
     order by o.starts_at, o.id`, ['starts_at', 'ends_at'])
  return people.map((p) => ({
    id: p.id, name: nameOf(p.id, p.full_name), phone: phoneOf(p), email: isManager(member) ? p.email : null, reach: reachOf(p), teams: p.teams, sharesBusy: p.shares_busy,
    busy: busy.filter((b) => b.employee_id === p.id).map((b) => ({
      shiftId: b.shift_id,
      other: {
        startsAt: b.starts_at, endsAt: b.ends_at, tentative: b.status === 'tentative',
        ...(b.seen ? { eventId: b.event_id, name: b.name, eventName: b.event_name, timeZone: b.time_zone } : { eventId: null, name: null, eventName: null, timeZone: b.my_time_zone }),
      },
    })),
  }))
}
