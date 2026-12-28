import { askGoogle, GoogleError } from './client'

// The few addresses of the Google Calendar API that the app uses. An access token opens only calendars that the app has made
// itself, and with the second permission when someone is busy (see client.ts).

const API = 'https://www.googleapis.com/calendar/v3'

const ask = (token: string, method: string, path: string, body?: object, timeoutMs?: number) =>
  askGoogle(`${API}/${path}`, {
    method, timeoutMs, headers: { authorization: `Bearer ${token}`, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body),
  })

export type Entry = {
  summary: string
  location: string
  /** Google reads it as HTML */
  description: string
  start: { dateTime: string; timeZone: string }
  end: { dateTime: string; timeZone: string }
  status: 'confirmed' | 'tentative'
  /** opaque: the person is busy then */
  transparency: 'opaque' | 'transparent'
}

/** The calendar is not there any more: the person has deleted it at Google. */
export class CalendarGone extends Error {}

export type CalendarText = { summary: string; description: string; timeZone: string }

/**
 * Makes a calendar and gives its id. Google makes another one each time it is asked, and does not let us look for one we
 * made before. So this waits longer for the answer than others do.
 */
export async function makeCalendar(token: string, calendar: CalendarText): Promise<string> {
  const made = (await ask(token, 'POST', 'calendars', calendar, 25_000)) as { id?: unknown } | null
  if (typeof made?.id !== 'string' || !made.id) throw new GoogleError('no_id')
  return made.id
}

const has = (error: unknown, ...status: number[]) => error instanceof GoogleError && status.includes(error.status!)
const calendarPath = (calendarId: string) => `calendars/${encodeURIComponent(calendarId)}`
const entries = (calendarId: string) => `${calendarPath(calendarId)}/events`
/** Gives a calendar of ours another name or time zone. */
export const renameCalendar = (token: string, calendarId: string, calendar: CalendarText): Promise<unknown> =>
  ask(token, 'PATCH', calendarPath(calendarId), calendar).catch((error: unknown) => {
    throw has(error, 404) ? new CalendarGone() : error
  })

/** Google allows the digits and a to v in an id that we give. A uuid without its dashes has only those. */
const entryId = (subjectId: string) => subjectId.replaceAll('-', '')

/**
 * Puts an entry in place, whatever is there. Its id is ours, so the same entry never stands there twice, also if we do not
 * know whether an earlier try has worked. `known`: we believe that it is there, which only decides what is tried first:
 *   changing it  404 if the person's calendar has lost it
 *   adding it    409 if it is there, also as one that was deleted: Google keeps those, and changing one brings it back
 */
export async function putEntry(token: string, calendarId: string, subjectId: string, entry: Entry, known: boolean): Promise<void> {
  const change = () => ask(token, 'PUT', `${entries(calendarId)}/${entryId(subjectId)}`, entry)
  const add = () =>
    ask(token, 'POST', entries(calendarId), { id: entryId(subjectId), ...entry }).catch((error: unknown) => {
      throw has(error, 404) ? new CalendarGone() : error // an address without the id of an entry: only the calendar can be missing
    })
  try {
    await (known ? change() : add())
  } catch (error) {
    if (!has(error, known ? 404 : 409)) throw error
    await (known ? add() : change())
  }
}

/** Fine too if it, or the whole calendar, is gone already */
export async function removeEntry(token: string, calendarId: string, subjectId: string): Promise<void> {
  try {
    await ask(token, 'DELETE', `${entries(calendarId)}/${entryId(subjectId)}`)
  } catch (error) {
    if (!has(error, 404, 410)) throw error
  }
}

export type Busy = { startsAt: Date; endsAt: Date }

/** When this person is busy in their main calendar. Shifts that the app has put into a calendar of its own are not in it. */
export async function askBusy(token: string, { startsAt, endsAt }: Busy, timeoutMs: number): Promise<Busy[]> {
  const body = { timeMin: startsAt.toISOString(), timeMax: endsAt.toISOString(), items: [{ id: 'primary' }] }
  const answer = (await ask(token, 'POST', 'freeBusy', body, timeoutMs)) as { calendars?: Record<string, { errors?: unknown[]; busy?: { start?: string; end?: string }[] }> } | null
  const [calendar] = Object.values(answer?.calendars ?? {})
  if (!calendar?.busy || calendar.errors?.length) throw new GoogleError('no_busy_times')
  const busy = calendar.busy.map((b) => ({ startsAt: new Date(b.start ?? NaN), endsAt: new Date(b.end ?? NaN) }))
  if (busy.some((b) => !(b.startsAt < b.endsAt))) throw new GoogleError('no_busy_times')
  return busy
}

/**
 * Whether only the person can help, by giving the permission again. Not so if Google refuses the app itself
 * (`isOurFault`), has had too many questions, or is out of order.
 */
export const isRefusal = (error: unknown): boolean =>
  error instanceof GoogleError &&
  !isOurFault(error) &&
  (error.status === 401 || ['invalid_grant', 'unauthorized_client', 'insufficientPermissions', 'forbidden'].includes(error.code))

/** The settings are wrong, or the calendar API is not turned on for them (operations.md, section 17). */
export const isOurFault = (error: unknown): boolean =>
  error instanceof GoogleError && ['invalid_client', 'deleted_client', 'disabled_client', 'accessNotConfigured'].includes(error.code)

/**
 * Google does not take this one entry, as far as we can tell, so the others may still work. Not so if the answer is about
 * the permission, the app or a limit on questions, or if there was none.
 */
export const isAboutOne = (error: unknown): error is GoogleError =>
  error instanceof GoogleError && error.status !== undefined && error.status !== 429 && !/Exceeded$/.test(error.code) && !isRefusal(error) && !isOurFault(error)
