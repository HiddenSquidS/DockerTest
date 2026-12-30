import { setTimeout as sleep } from 'node:timers/promises'
import { sql, type SQL } from 'drizzle-orm'
import { publicQuery, rows, withCompany, type Tx } from '@/db/with-company'
import { accessWith } from '@/features/calendar/permission'
import type { CalendarKind } from '@/features/calendar/service'
import { CalendarGone, isAboutOne, isOurFault, isRefusal, makeCalendar, putEntry, removeEntry, renameCalendar } from '@/google/calendar'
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
// worker dies, it is due again after that. If someone connects anew or disconnects during a round, the round notices at
// its next step (`same`) and stops.
//
// Each step is written down twice: before Google is asked, as begun, and after its answer, as done. So if the answer is
// lost, or the worker dies in between, we still know that the entry may stand there: whatever becomes of the plan
// meanwhile, the step counts as open, and is done again or undone.

/** Longer than a round can take: its last step begins before ROUND_MS is over and is a few questions, each with a time limit */
const LEASE = sql`interval '2 minutes'`
/** So that one calendar with many changes, or a slow answer, does not hold up the others */
const ROUND_MS = 20_000
const AT_ONCE = 5
const PER_COMPANY = 50
/** After so many entries in a row that fail otherwise than by being refused as wrong, it is Google that is out of order. */
const TOO_MANY = 3

const MINUTES = [1, 2, 5, 15, 30] // then every hour
/** After an entry that Google does not take as it is. The other changes of this calendar should not wait an hour for it. */
const REJECTED_MINUTES = 15
/**
 * A calendar in which nothing changes is visited this often all the same. Only so do we learn that the permission was taken
 * back, and Google does not end it as unused.
 */
const CHECK = sql`interval '1 day'`
/** What the calendars are called after, and their time zone; `m` is the company. Stored as calendar_label once Google has it. */
const LABEL = sql`m.name || ', ' || m.time_zone`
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
  /** The label it has at Google, and the one it should have */
  calendar_label: string | null
  label: string
  company: string
  time_zone: string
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
      select c.id from calendar_connections c join companies m on m.id = c.company_id
       where c.next_attempt_at <= now()
         and (c.ended_at is not null or c.refused_at is null and (c.synced_at is null or c.synced_at < now() - ${CHECK} or c.attempts > 0
              or c.calendar_id is not null and c.calendar_label is distinct from ${LABEL} or exists (select from app.calendar_changes(c.id))))
       order by c.next_attempt_at limit ${PER_COMPANY}`)
    return found.map((c) => c.id)
  })
}

const claim = async (companyId: string, id: string): Promise<Connection | undefined> =>
  withCompany(companyId, null, async (tx) => {
    const [c] = await rows<Omit<Connection, 'companyId'>>(tx, sql`
      update calendar_connections c set next_attempt_at = now() + ${LEASE} from companies m
       where m.id = c.company_id and c.id = (select id from calendar_connections where id = ${id} and next_attempt_at <= now() and (ended_at is not null or refused_at is null) for update skip locked)
      returning c.id, c.kind, c.google_sub as sub, c.refresh_token as sealed, c.calendar_id, c.calendar_label, ${LABEL} as label, m.name as company, m.time_zone,
                c.ended_at is not null as ended, coalesce(c.ended_at < now() - ${GOODBYE}, false) as last_try, c.attempts`)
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

/** `content_hash` of an entry while Google is asked, which never equals a real one. It still says what was tried. */
const begun = (hash: SQL) => sql`'?' || coalesce(${hash}, '')`

/**
 * Oldest first. What has been tried just like this before without success comes last, so that it never keeps the others
 * from their turn, and in any order, because the time may be over before all of it has been tried again.
 */
const readChanges = (c: Connection) =>
  withCompany(c.companyId, null, (tx) =>
    rows<Change>(tx, sql`
      select * from (select x.*, n.content_hash is not distinct from ${begun(sql`x.content_hash`)} as was_tried
                       from app.calendar_changes(${c.id}) x left join calendar_entries n on n.connection_id = ${c.id} and n.subject_id = x.subject_id) x
       order by was_tried, case when was_tried then random() end, ends_at, subject_id`))

/** The first error of an entry that Google does not take. The other entries went ahead. */
class Rejected extends Error {
  constructor(readonly first: GoogleError) {
    super('rejected')
  }
}

async function bring(c: Connection, goOn: () => boolean): Promise<Result> {
  const { accessToken } = await accessWith(c.sealed)
  for (let isFresh = false; ; isFresh = true) {
    if (!c.calendar_id) {
      const created = await makeOne(c, accessToken)
      if (!created) return 'gone'
      c.calendar_id = created
      isFresh = true
    }
    try {
      const renamed = await rename(c, accessToken)
      if (renamed === 'gone') return 'gone'
      return await send(c, accessToken, goOn, renamed)
    } catch (error) {
      // Deleted by the person at Google. Not twice in one round: Google can take a moment to know a new calendar.
      if (!(error instanceof CalendarGone)) throw error
      if (isFresh) throw new GoogleError('notFound', 404)
      if (!(await forgetCalendar(c))) return 'gone'
    }
  }
}

/**
 * Calendars that were made, until their id is stored. If only the database failed, the next round uses the same one. If the
 * worker dies in between, the person gets a second one, and the first stays empty: Google does not let us look for it.
 */
const MAX_MADE = 500
const made = new Map<string, { id: string; label: string }>()

async function makeOne(c: Connection, accessToken: string): Promise<string | null> {
  const key = `${c.id}:${c.sealed}`
  const one = made.get(key) ?? { id: await makeCalendar(accessToken, textOf(c)), label: c.label }
  if (!made.has(key) && made.size >= MAX_MADE) made.delete(made.keys().next().value!)
  made.set(key, one)
  const [saved] = await withCompany(c.companyId, null, (tx) =>
    rows(tx, sql`update calendar_connections set calendar_id = ${one.id}, calendar_label = ${one.label} where ${same(c)} and calendar_id is null returning 1`))
  made.delete(key)
  if (!saved) return null
  c.calendar_label = one.label
  return one.id
}

const textOf = (c: Connection) => ({ ...calendarText(c.kind, c.company), timeZone: c.time_zone })

/** After the company has got another name or time zone. If Google does not take it, the entries go ahead: the error is given back. */
async function rename(c: Connection, accessToken: string): Promise<GoogleError | 'gone' | undefined> {
  if (c.calendar_label === c.label) return
  const store = async (label: string | null) =>
    (await withCompany(c.companyId, null, (tx) =>
      rows(tx, sql`update calendar_connections set calendar_label = ${label} where ${same(c)} and calendar_id = ${c.calendar_id} returning 1`))).length > 0
  if (!(await store(null))) return 'gone' // begun
  try {
    await renameCalendar(accessToken, c.calendar_id!, textOf(c))
  } catch (error) {
    if (isAboutOne(error) || (error instanceof GoogleError && error.status === undefined)) return error
    throw error
  }
  if (!(await store(c.label))) return 'gone'
  c.calendar_label = c.label
}

async function forgetCalendar(c: Connection): Promise<boolean> {
  const cleared = await withCompany(c.companyId, null, async (tx) => {
    const [updated] = await rows(tx, sql`update calendar_connections set calendar_id = null, calendar_label = null where ${same(c)} and calendar_id = ${c.calendar_id} returning 1`)
    if (!updated) return false
    await tx.execute(sql`delete from calendar_entries where connection_id = ${c.id}`)
    return true
  })
  if (cleared) c.calendar_id = null
  return cleared
}

/** Sends what is missing, one after the other. `first`: an error from before that did not end the round */
async function send(c: Connection, accessToken: string, goOn: () => boolean, first?: GoogleError): Promise<Result> {
  let [inTime, inARow] = [true, 0]
  for (const change of await readChanges(c)) {
    inTime = goOn()
    if (!inTime || inARow === TOO_MANY) break
    if (!(await begin(c, change))) return 'gone'
    try {
      if (change.content) await putEntry(accessToken, c.calendar_id!, change.subject_id, entryText(c.kind, change.content), !change.is_new)
      else await removeEntry(accessToken, c.calendar_id!, change.subject_id)
    } catch (error) {
      if (!isAboutOne(error)) throw error
      first ??= error
      inARow = error.status === 400 ? 0 : inARow + 1
      continue
    }
    inARow = 0
    if (!(await note(c, change))) return 'gone'
  }
  // Also if the time was up: the pause is for them, and the line in the log.
  if (first) throw new Rejected(first)
  return inTime ? 'done' : 'more'
}

/** The connection as this round took it: not connected anew, ended or erased meanwhile */
const same = (c: Connection): SQL => sql`id = ${c.id} and refresh_token = ${c.sealed} and (ended_at is not null) = ${c.ended}`

/** Before Google is asked: from now on the entry may stand there, until the later of the two times. false: the round is over. */
const begin = (c: Connection, { subject_id, content_hash, ends_at }: Change): Promise<boolean> =>
  withCompany(c.companyId, null, async (tx) => {
    const [now] = await rows(tx, sql`select 1 from calendar_connections where ${same(c)} for key share`)
    if (!now) return false
    await tx.execute(sql`insert into calendar_entries (company_id, connection_id, subject_id, content_hash, ends_at) values (${c.companyId}, ${c.id}, ${subject_id}, ${begun(sql`${content_hash}::text`)}, ${ends_at})
      on conflict (company_id, connection_id, subject_id) do update set content_hash = excluded.content_hash, ends_at = greatest(calendar_entries.ends_at, excluded.ends_at)`)
    return true
  })

/** Writes down what now stands at Google. That is true whatever became of the connection. false: the round is over. */
const note = (c: Connection, { subject_id, content, content_hash, ends_at }: Change): Promise<boolean> =>
  withCompany(c.companyId, null, async (tx) => {
    const [now] = await rows<{ same: boolean }>(tx, sql`select (${same(c)}) as same from calendar_connections where id = ${c.id} for key share`)
    if (!now) return false
    await tx.execute(
      content
        ? sql`update calendar_entries set content_hash = ${content_hash}, ends_at = ${ends_at} where connection_id = ${c.id} and subject_id = ${subject_id}`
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
  if (await keepPermission(c)) return 'gone'
  // Someone who connects the same account again in this very second has to do it once more: "Connect again" says so.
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
 * Nor is it given back if the row is no longer the one this round took: then someone has just connected this account anew.
 */
const keepPermission = async (c: Connection): Promise<boolean> => {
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
    return isShared || !(await rows(tx, sql`select 1 from calendar_connections where ${same(c)}`)).length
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
  else if (isRejected && error.status! < 500) log.error(about, 'Google does not take an entry or the name of a calendar')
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
