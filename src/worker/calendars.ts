import { setTimeout as sleep } from 'node:timers/promises'
import { sql, type SQL } from 'drizzle-orm'
import { publicQuery, rows, withCompany, type Tx } from '@/db/with-company'
import { accessWith } from '@/features/calendar/permission'
import type { CalendarKind } from '@/features/calendar/service'
import { CalendarGone, isOurFault, isRefusal, makeCalendar, putEntry, removeEntry } from '@/google/calendar'
import { GoogleError, googleIsOn, revoke } from '@/google/client'
import { errorFields, log } from '@/lib/log'
import { open } from '@/lib/secret-box'
import { calendarText, entryText, type Content } from './calendar-entry'

// Brings the Google calendars in line with the app (FR-CAL-1, FR-CAL-2, FR-CAL-4). The database works out what is missing
// (app.calendar_changes), so no change can be forgotten, and after any failure the next round carries on.
//
// Unlike deliver.ts, no row stays locked while Google is asked. A message must not go out twice, but an entry can be sent
// twice without harm, because its id is ours. A lock would make people wait for Google when they connect or disconnect.
// Instead a round sets next_attempt_at a little ahead, and nobody else takes this calendar until then; if the
// worker dies, it is due again after that. Each step is stored at once. If someone connects anew or disconnects during a
// round, the round notices at its next step (`same`) and stops.

/** Longer than a round can take: its last step begins before ROUND_MS is over and is a few questions, each with a time limit */
const LEASE = sql`interval '2 minutes'`
/** So that one calendar with many changes, or a slow answer, does not hold up the others */
const ROUND_MS = 20_000
const AT_ONCE = 5
const PER_COMPANY = 50

const MINUTES = [1, 2, 5, 15, 30] // then every hour
/** After an entry that Google does not take as it is. The other changes of this calendar should not wait an hour for it. */
const REJECTED_MINUTES = 15
/** How long a calendar that was disconnected is tried. The same as in scripts/lib/erase-person.ts. */
const GOODBYE = sql`interval '1 day'`

type Connection = {
  id: string
  companyId: string
  kind: CalendarKind
  sub: string
  /** The permission as it is stored. Another one each time someone connects, so it also tells whether that has happened. */
  sealed: string
  calendar_id: string | null
  ended: boolean
  /** Ended for so long that this is the last try */
  last_try: boolean
  attempts: number
}
type Change = { subject_id: string; content: Content | null; content_hash: string | null; ends_at: string; is_new: boolean }

export const allCompanies = () => publicQuery((tx) => rows<{ id: string }>(tx, sql`select app.company_ids() as id`)).then((found) => found.map((c) => c.id))

/** Keeps all calendars in line until `stop`; the step under way is finished first. */
export async function runCalendars(stop: AbortSignal, { pauseMs = 5_000, companies = allCompanies } = {}) {
  while (!stop.aborted) {
    const found = await visitCalendars(stop, companies).catch((error: unknown) => {
      log.error(errorFields(error), 'cannot read the calendars')
      return false
    })
    // Without Google there is only what was disconnected before, and that can wait.
    if (!found) await sleep(googleIsOn() ? pauseMs : 60 * 60_000, undefined, { signal: stop }).catch(() => {})
  }
}

/** One round over everything that is due, a few calendars at the same time. An error in one does not stop the others. */
export async function visitCalendars(stop: AbortSignal, companies = allCompanies): Promise<boolean> {
  const due: { companyId: string; id: string }[] = []
  for (const companyId of await companies()) {
    try {
      due.push(...(await findDue(companyId)).map((id) => ({ companyId, id })))
    } catch (error) {
      log.error({ company: companyId, ...errorFields(error) }, 'cannot read the calendars of this company')
    }
  }
  const found = due.length > 0
  const lane = async () => {
    for (let next = due.shift(); next && !stop.aborted; next = due.shift()) {
      const { companyId, id } = next
      await visit(companyId, id, stop).catch((error: unknown) => log.error({ company: companyId, ...errorFields(error) }, 'could not finish a calendar')) // due again when the lease is over
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, lane))
  return found
}

/** One query per company, however many calendars are in place. Without Google, nothing can be done but forget. */
function findDue(companyId: string): Promise<string[]> {
  return withCompany(companyId, null, async (tx) => {
    if (!googleIsOn()) {
      await tx.execute(sql`delete from calendar_connections where ended_at < now() - ${GOODBYE}`)
      return []
    }
    const found = await rows<{ id: string }>(tx, sql`
      select c.id from calendar_connections c
       where c.next_attempt_at <= now()
         and (c.ended_at is not null or c.refused_at is null and (c.synced_at is null or c.attempts > 0 or exists (select from app.calendar_changes(c.id))))
       order by c.next_attempt_at limit ${PER_COMPANY}`)
    return found.map((c) => c.id)
  })
}

const claim = async (companyId: string, id: string): Promise<Connection | undefined> =>
  withCompany(companyId, null, async (tx) => {
    const [c] = await rows<Omit<Connection, 'companyId'>>(tx, sql`
      update calendar_connections set next_attempt_at = now() + ${LEASE}
       where id = (select id from calendar_connections where id = ${id} and next_attempt_at <= now() and (ended_at is not null or refused_at is null) for update skip locked)
      returning id, kind, google_sub as sub, refresh_token as sealed, calendar_id, ended_at is not null as ended, coalesce(ended_at < now() - ${GOODBYE}, false) as last_try, attempts`)
    return c && { ...c, companyId }
  })

async function visit(companyId: string, id: string, stop: AbortSignal) {
  const c = await claim(companyId, id)
  if (!c) return // another worker has it
  const until = Date.now() + ROUND_MS
  const goOn = () => !stop.aborted && Date.now() < until
  try {
    const done = await (c.ended ? leave(c, goOn) : bring(c, goOn))
    if (done !== 'gone') await release(c, done)
  } catch (error) {
    await fail(c, error)
  }
}

/** done: everything is in place. more: the time was up. gone: the row was deleted, or belongs to a new permission. */
type Result = 'done' | 'more' | 'gone'

const readChanges = (c: Connection) => withCompany(c.companyId, null, (tx) => rows<Change>(tx, sql`select * from app.calendar_changes(${c.id})`))

/** The first error of an entry that Google does not take. The other entries go ahead. */
class Rejected extends Error {
  constructor(readonly first: GoogleError) {
    super('rejected')
  }
}

async function bring(c: Connection, goOn: () => boolean): Promise<Result> {
  const { accessToken } = await accessWith(c.sealed)
  for (let isFresh = false; ; isFresh = true) {
    c.calendar_id ??= await makeOne(c, accessToken)
    try {
      return await send(c, accessToken, goOn)
    } catch (error) {
      // Deleted by the person at Google. Not twice in one round: Google can take a moment to know a new calendar.
      if (!(error instanceof CalendarGone)) throw error
      if (isFresh) throw new GoogleError('notFound', 404)
      await forgetCalendar(c)
    }
  }
}

/**
 * Calendars that were made, until their id is stored. If only the database failed, the next round uses the same one. If the
 * worker dies in between, the person gets a second one, and the first stays empty: Google does not let us look for it.
 */
const made = new Map<string, string>()

async function makeOne(c: Connection, accessToken: string): Promise<string> {
  let id = made.get(c.id)
  if (!id) {
    const [company] = await withCompany(c.companyId, null, (tx) => rows<{ name: string; time_zone: string }>(tx, sql`select name, time_zone from companies`))
    id = await makeCalendar(accessToken, { ...calendarText(c.kind, company!.name), timeZone: company!.time_zone })
    made.set(c.id, id)
  }
  await withCompany(c.companyId, null, (tx) => tx.execute(sql`update calendar_connections set calendar_id = ${id} where id = ${c.id}`))
  made.delete(c.id)
  return id
}

async function forgetCalendar(c: Connection) {
  await withCompany(c.companyId, null, async (tx) => {
    await tx.execute(sql`update calendar_connections set calendar_id = null where id = ${c.id}`)
    await tx.execute(sql`delete from calendar_entries where connection_id = ${c.id}`)
  })
  c.calendar_id = null
}

/** Sends what is missing, oldest first, one after the other */
async function send(c: Connection, accessToken: string, goOn: () => boolean): Promise<Result> {
  let rejected: GoogleError | undefined
  for (const change of await readChanges(c)) {
    if (!goOn()) return 'more'
    try {
      if (change.content) await putEntry(accessToken, c.calendar_id!, change.subject_id, entryText(c.kind, change.content), !change.is_new)
      else await removeEntry(accessToken, c.calendar_id!, change.subject_id)
    } catch (error) {
      if (!(error instanceof GoogleError && error.status === 400)) throw error
      rejected ??= error
      continue
    }
    if (!(await note(c, change))) return 'gone'
  }
  if (rejected) throw new Rejected(rejected)
  return 'done'
}

/** The connection as this round took it: not connected anew, ended or erased meanwhile */
const same = (c: Connection): SQL => sql`id = ${c.id} and refresh_token = ${c.sealed} and (ended_at is not null) = ${c.ended}`

/** Writes down what now stands at Google. That is true whatever became of the connection. false: the round is over. */
const note = (c: Connection, { subject_id, content, content_hash, ends_at }: Change): Promise<boolean> =>
  withCompany(c.companyId, null, async (tx) => {
    const [now] = await rows<{ same: boolean }>(tx, sql`select (${same(c)}) as same from calendar_connections where id = ${c.id} for key share`)
    if (!now) return false
    await tx.execute(
      content
        ? sql`insert into calendar_entries (company_id, connection_id, subject_id, content_hash, ends_at) values (${c.companyId}, ${c.id}, ${subject_id}, ${content_hash}, ${ends_at})
              on conflict (company_id, connection_id, subject_id) do update set content_hash = excluded.content_hash, ends_at = excluded.ends_at`
        : sql`delete from calendar_entries where connection_id = ${c.id} and subject_id = ${subject_id}`,
    )
    return now.same
  })

/** FR-CAL-4: what is still ahead goes, what is over stays, and the permission goes back to Google. */
async function leave(c: Connection, goOn: () => boolean): Promise<Result> {
  try {
    if (c.calendar_id) {
      const { accessToken } = await accessWith(c.sealed)
      const result = await send(c, accessToken, goOn)
      if (result !== 'done') return result
    }
  } catch (error) {
    // Google has ended the permission itself, or has not answered properly for a day: nothing more can be done there.
    if (!isRefusal(error) && !c.last_try) throw error
  }
  if (await forgetIfShared(c)) return 'gone'
  // Someone who connects the same account again at this very moment has to do it once more: "Connect again" says so.
  const refreshToken = open('calendar-permission', c.sealed)
  if (refreshToken) {
    await revoke(refreshToken).catch((error: unknown) => {
      if (!c.last_try) throw error
    })
  }
  await withCompany(c.companyId, null, (tx) => tx.execute(sql`delete from calendar_connections where ${same(c)}`))
  return 'gone'
}

/**
 * Giving back one permission ends everything that this Google account has allowed the app: the personal calendar beside that
 * of the company, or one in another company. So as long as another connection needs it, only our row goes, and the last one
 * gives it back. The lock is for two that end at the same moment: each would leave it to the other. One that Google
 * refuses anyway has nothing to lose.
 */
const forgetIfShared = async (c: Connection): Promise<boolean> => {
  const companies = await allCompanies()
  return publicQuery(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`calendar ${c.sub}`}, 0))`)
    let isShared = false
    for (const id of companies) {
      await enter(tx, id)
      isShared ||= (await rows(tx, sql`select 1 from calendar_connections where google_sub = ${c.sub} and id <> ${c.id} and refused_at is null limit 1`)).length > 0
      if (isShared) break
    }
    await enter(tx, c.companyId)
    if (isShared) await tx.execute(sql`delete from calendar_connections where ${same(c)}`)
    return isShared
  })
}
const enter = (tx: Tx, companyId: string) => tx.execute(sql`select set_config('app.company_id', ${companyId}, true)`)

const release = (c: Connection, done: Result) =>
  withCompany(c.companyId, null, (tx) =>
    tx.execute(sql`update calendar_connections set next_attempt_at = now(), attempts = 0, last_error = null, synced_at = case when ${done === 'done'} then now() else synced_at end where ${same(c)}`))

/** Codes only: `google_` and Google's own word for it, or `google_internal` for an error of ours. */
async function fail(c: Connection, thrown: unknown) {
  const isRejected = thrown instanceof Rejected
  const error = isRejected ? thrown.first : thrown
  const code = `google_${error instanceof GoogleError ? error.code : 'internal'}`
  const about = { calendar: c.kind, company: c.companyId, code }
  if (!(error instanceof GoogleError)) log.error({ ...about, ...errorFields(error) }, 'could not bring a calendar up to date')
  else if (isRejected) log.error(about, 'Google does not take an entry of a calendar')
  else if (isOurFault(error)) log.error(about, 'Google refuses the app: check the settings')
  else log.warn(about, isRefusal(error) ? 'permission for a calendar is gone' : 'calendar not up to date, trying again')

  const refused = !c.ended && !isRejected && isRefusal(error)
  const minutes = Math.min(MINUTES[c.attempts] ?? 60, isRejected ? REJECTED_MINUTES : 60)
  await withCompany(c.companyId, null, (tx) =>
    tx.execute(sql`update calendar_connections
      set last_error = ${code}, attempts = case when ${refused} then 0 else attempts + 1 end, refused_at = case when ${refused} then now() end,
          next_attempt_at = now() + case when ${refused} then interval '0' else make_interval(mins => ${minutes}) end
      where ${same(c)}`))
}
