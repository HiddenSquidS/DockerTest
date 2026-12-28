import { setTimeout as sleep } from 'node:timers/promises'
import { sql } from 'drizzle-orm'
import { publicQuery, rows } from '@/db/with-company'
import type { Channel } from '@/channels/outcome'
import { errorFields, log } from '@/lib/log'
import { deliverOne, type Senders } from './deliver'

const channels: Channel[] = ['email', 'push', 'sms']

/** So that one company with many messages does not hold up the others */
const AT_ONCE = 20

/** Sends due messages until `stop`, and cleans up once a day. Each channel has its own loop: a hanging mail server does not hold up an SMS. */
export async function runWorker(senders: Senders, stop: AbortSignal, pauseMs = 2_000) {
  await Promise.all([
    cleanUpDaily(stop),
    ...channels.map(async (channel) => {
      while (!stop.aborted) {
        const found = await visitCompanies(channel, senders, stop).catch((error: unknown) => {
          log.error({ channel, ...errorFields(error) }, 'cannot read the queue')
          return false
        })
        if (!found) await sleep(pauseMs, undefined, { signal: stop }).catch(() => {}) // a stop ends the pause
      }
    }),
  ])
}

/** Sessions, reset links and counted sign-ins hold personal data, and nobody needs them once they have ended (NFR-7). Nor the keys of saves: no page repeats one after days. */
async function cleanUpDaily(stop: AbortSignal) {
  while (!stop.aborted) {
    await publicQuery(async (tx) => {
      await tx.execute(sql`delete from auth.sessions where expires_at < now()`)
      await tx.execute(sql`delete from auth.verifications where expires_at < now()`)
      await tx.execute(sql`delete from auth.login_attempts where window_started_at < now() - interval '15 minutes'`)
      for (const { id } of await rows<{ id: string }>(tx, sql`select app.company_ids() as id`)) {
        await tx.execute(sql`select set_config('app.company_id', ${id}, true)`)
        await tx.execute(sql`delete from saved_requests where created_at < now() - interval '2 days'`)
      }
    }).catch((error: unknown) => log.error(errorFields(error), 'could not delete what has ended'))
    await sleep(24 * 60 * 60 * 1000, undefined, { signal: stop }).catch(() => {})
  }
}

/** One round over all companies. An error in one of them does not stop the others. */
async function visitCompanies(channel: Channel, senders: Senders, stop: AbortSignal): Promise<boolean> {
  let found = false
  for (const { id } of await publicQuery((tx) => rows<{ id: string }>(tx, sql`select app.company_ids() as id`))) {
    try {
      for (let i = 0; i < AT_ONCE && !stop.aborted; i++) {
        const outcome = await deliverOne(id, channel, senders)
        if (!outcome) break
        found = true
        logOutcome(channel, outcome)
      }
    } catch (error) {
      log.error({ channel, company: id, ...errorFields(error) }, 'cannot send for this company')
    }
  }
  return found
}

/** Codes only. A refused key is an error of ours that nobody else will notice; other failures are shown to managers. */
function logOutcome(channel: Channel, outcome: Awaited<ReturnType<typeof deliverOne>> & object) {
  if (outcome.result === 'sent') return log.info({ channel }, 'sent')
  const { result, code } = outcome
  if (/_(401|403|53\d)$/.test(code)) return log.error({ channel, code }, 'the provider refuses our key or password: check the settings')
  log[result === 'skipped' ? 'info' : 'warn']({ channel, result, code }, 'not sent')
}
