import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import { seesPerson } from '@/db/scope'
import { rows, withCompany } from '@/db/with-company'
import { eventNow } from '@/features/events/edit-event'
import { askBusy, isRefusal, type Busy } from '@/google/calendar'
import { GoogleError, googleIsOn } from '@/google/client'
import { errorFields, log } from '@/lib/log'
import { requirePlanner, type Member } from '@/lib/permissions'
import { accessWith, markRefused } from './permission'
import type { busySchema } from './schemas'

/** Planning does not wait longer for Google than this (FR-CAL-3). */
const PATIENCE_MS = 4_000
/** Opening the form again soon after does not ask again. Kept in memory only, and never longer. */
const KEEP_MS = 60_000

export type BusyAnswer = {
  /** When someone is busy during one of the shifts: times and nothing else */
  busy: (Busy & { employeeId: string; shiftId: string })[]
  /** Those who share it, and whose calendar could not be read now */
  unchecked: string[]
}
type Sharer = { id: string; employee_id: string; sealed: string; refused: boolean }

/** For the forms that assign people: who, of those this member may plan and who agreed to it, is busy during these shifts. */
export async function busyTimes(member: Member, input: z.output<typeof busySchema>): Promise<BusyAnswer> {
  const start = Date.now()
  requirePlanner(member)
  if (!googleIsOn()) return { busy: [], unchecked: [] }
  const { shifts, sharers } = await withCompany(member.companyId, member.userId, async (tx) => {
    const event = await eventNow(tx, member, input.eventId)
    if (event.status === 'cancelled' || event.closes_at <= new Date()) return { shifts: [], sharers: [] }
    return {
      shifts: await rows<{ id: string; startsAt: Date; endsAt: Date }>(tx, sql`
        select id, starts_at as "startsAt", ends_at as "endsAt" from event_shifts where event_id = ${input.eventId} and id = any (${sql.param(input.shiftIds)}::uuid[]) and ends_at > now() order by starts_at, id`, ['startsAt', 'endsAt']),
      sharers: await rows<Sharer>(tx, sql`
        select c.id, c.employee_id, c.refresh_token as sealed, c.refused_at is not null as refused
          from calendar_connections c join employees p on p.id = c.employee_id
         where c.shares_busy and c.ended_at is null and p.deactivated_at is null and ${seesPerson(member, sql`p.id`)}`),
    }
  })
  if (!shifts.length || !sharers.length) return { busy: [], unchecked: [] }

  const time = { startsAt: new Date(Math.min(...shifts.map((s) => +s.startsAt))), endsAt: new Date(Math.max(...shifts.map((s) => +s.endsAt))) }
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<null>((done) => (timer = setTimeout(done, PATIENCE_MS - (Date.now() - start), null)))
  const answers = await Promise.all(sharers.map(async (sharer) => ({ sharer, times: await Promise.race([busyDuring(member.companyId, sharer, time), late]) })))
  clearTimeout(timer)
  return {
    busy: answers.flatMap(({ sharer, times }) =>
      shifts.flatMap((s) => (times ?? []).filter((b) => b.startsAt < s.endsAt && b.endsAt > s.startsAt).map((b) => ({ employeeId: sharer.employee_id, shiftId: s.id, startsAt: b.startsAt, endsAt: b.endsAt })))),
    unchecked: answers.filter((a) => !a.times).map((a) => a.sharer.employee_id),
  }
}

type Kept<T> = Map<string, { until: number; value: Promise<T> }>
/** By the sealed permission, so that a new one never meets the key of the old one */
const keys: Kept<{ accessToken: string; expiresAt: Date }> = new Map()
const answers: Kept<Busy[]> = new Map()

/** The kept one, or a new one that is then kept. An error is not, so the next one asks again. */
function kept<T>(store: Kept<T>, name: string, make: () => Promise<T>, keepMs: number): Promise<T> {
  const now = Date.now()
  for (const [key, { until }] of store) if (until <= now) store.delete(key)
  const found = store.get(name)
  if (found) return found.value
  const value = make()
  store.set(name, { until: now + keepMs, value })
  value.catch(() => store.get(name)?.value === value && store.delete(name))
  return value
}

/** null: it could not be found out. Never throws: nobody listens any more once the time is up, but the answer is kept for the next time. */
async function busyDuring(companyId: string, sharer: Sharer, time: Busy): Promise<Busy[] | null> {
  if (sharer.refused) return null
  const ask = async () => {
    // Shorter than the hour for which Google makes them
    const { accessToken } = await kept(keys, sharer.sealed, () => accessWith(sharer.sealed), 45 * 60_000)
    return askBusy(accessToken, time, PATIENCE_MS)
  }
  try {
    return await kept(answers, `${sharer.sealed} ${+time.startsAt} ${+time.endsAt}`, () =>
      ask().catch((error: unknown) => {
        // The key may be older than the moment when the person took the permission back: a new one shows it.
        if (!(error instanceof GoogleError && error.status === 401)) throw error
        keys.delete(sharer.sealed)
        return ask()
      }), KEEP_MS)
  } catch (error) {
    if (error instanceof GoogleError) log.warn({ code: `google_${error.code}` }, 'busy times not read')
    else log.error(errorFields(error), 'busy times not read')
    if (isRefusal(error)) await markRefused(companyId, sharer, error).catch((e: unknown) => log.error(errorFields(e), 'refusal not saved'))
    return null
  }
}
