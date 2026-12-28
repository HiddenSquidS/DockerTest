import { setTimeout as sleep } from 'node:timers/promises'
import { sql } from 'drizzle-orm'
import { publicQuery, rows } from '@/db/with-company'
import type { Channel } from '@/channels/outcome'
import { errorFields, log } from '@/lib/log'
import { deliverOne, type Senders } from './deliver'

const channels: Channel[] = ['email', 'push', 'sms']

/** So that one company with many messages does not hold up the others */
const AT_ONCE = 20

/** Sends due messages until `stop`. Each channel has its own loop: a hanging mail server does not hold up an SMS. */
export async function runWorker(senders: Senders, stop: AbortSignal, pauseMs = 2_000) {
  await Promise.all(
    channels.map(async (channel) => {
      while (!stop.aborted) {
        const found = await visitCompanies(channel, senders, stop).catch((error: unknown) => {
          log.error({ channel, ...errorFields(error) }, 'cannot read the queue')
          return false
        })
        if (!found) await sleep(pauseMs, undefined, { signal: stop }).catch(() => {}) // a stop ends the pause
      }
    }),
  )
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
