import { inArray, sql } from 'drizzle-orm'
import { pushSubscriptions } from '@/db/schema'
import { rows, withCompany, type Tx } from '@/db/with-company'
import { errorFields, log } from '@/lib/log'
import type { Channel, Outcome } from '@/channels/outcome'
import { namedIn, type Message } from '@/messages/message'
import { namedInSms } from '@/messages/sms'
import { readMessage } from './read-message'

/** `ended`: push devices that no longer exist */
export type Sender = (message: Message) => Promise<{ outcome: Outcome; ended?: string[] }>
export type Senders = Record<Channel, Sender>
/** `told`: what the person knows now, if it was sent (app.untold) */
type Done = { outcome: Outcome; ended?: string[]; told?: { until: string; shifts: string[]; place: boolean } }

type Claimed = { id: string; employee_id: string; event_id: string; attempts: number; last_error: string | null; expired: boolean }

const MINUTES = [1, 2, 5, 15, 30] // then every hour, until the message is 24 hours old

/**
 * Sends one due message of one company on one channel, and stores what became of it. The row stays locked while the
 * message is sent: a second worker skips it, and if this one dies the lock ends and the message is due again. So a
 * message can go out twice, but is never forgotten.
 */
export async function deliverOne(companyId: string, channel: Channel, senders: Senders): Promise<Outcome | null> {
  // withCompany() can run its function a second time, and after an error the outcome still has to be stored. What
  // was sent must not be sent again then, so the outcome is kept out here.
  let claimed: Claimed | undefined
  let done: Done | undefined
  const attempt = () =>
    withCompany(companyId, null, async (tx) => {
      const row: Claimed | undefined = claimed ? await claimAgain(tx, claimed.id, channel) : await claimNext(tx, channel)
      if (!row) return
      claimed = row
      // One text at a time for each person, event and channel: the next one leaves out what this one says.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`message ${channel} ${row.employee_id} ${row.event_id}`}, 0))`)
      done ??= await decide(tx, row, channel, senders)
      await store(tx, row, channel, done)
    })
  try {
    await attempt()
  } catch (error) {
    if (!claimed) throw error
    log.error({ channel, message: claimed.id, ...errorFields(error) }, 'could not finish a message')
    // Counted like any failed attempt. Otherwise this message would be the first in line for ever.
    done ??= { outcome: { result: 'retry', code: `${channel}_internal` } }
    await attempt()
  }
  return done?.outcome ?? null
}

/** Query 5.14. What the message says is read afterwards, so that an error there can be counted. */
const claimNext = async (tx: Tx, channel: Channel) =>
  (
    await rows<Claimed>(
      tx,
      sql`select d.notification_id as id, n.employee_id, n.event_id, d.attempts, d.last_error, n.created_at < now() - interval '24 hours' as expired
          from notification_deliveries d join notifications n on n.id = d.notification_id
          where d.status = 'pending' and d.channel = ${channel} and d.next_attempt_at <= now()
          order by d.next_attempt_at, n.created_at limit 1 for update of d skip locked`,
    )
  )[0]

const claimAgain = async (tx: Tx, id: string, channel: Channel) =>
  (
    await rows<Claimed>(
      tx,
      sql`select d.notification_id as id, n.employee_id, n.event_id, d.attempts, d.last_error, n.created_at < now() - interval '24 hours' as expired
          from notification_deliveries d join notifications n on n.id = d.notification_id
          where d.notification_id = ${id} and d.status = 'pending' and d.channel = ${channel} for update of d`,
    )
  )[0]

async function decide(tx: Tx, row: Claimed, channel: Channel, senders: Senders): Promise<Done> {
  const message = await readMessage(tx, row.id, channel)
  const skip = (code: string) => ({ outcome: { result: 'skipped', code } as const })
  if (!message.changes.length) return skip('outdated')
  if (!message.person.isActive) return skip('inactive')
  if (row.expired) return { outcome: { result: 'rejected', code: 'expired' } }
  if (channel === 'email' && !message.person.email) return skip('no_address')
  if (channel === 'push' && !message.person.devices.length) return skip('no_device')
  if (channel === 'sms') {
    if (!message.person.phone) return skip('no_address')
    if (!message.isUrgent) return skip('outdated') // what made it urgent is no longer true (BR-17)
  }
  const names = { email: () => ({ shifts: message.changes.map((c) => c.shiftId), place: true }), push: () => namedIn(message), sms: () => namedInSms(message) }[channel]()
  return Object.assign(await senders[channel](message), { told: { until: message.upTo, ...names } })
}

async function store(tx: Tx, row: Claimed, channel: Channel, { outcome, ended, told }: Done) {
  if (ended?.length) await tx.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, ended))
  // An earlier try that got no answer may have arrived. Whatever comes of this one, later messages have to know.
  const mark = row.last_error?.includes('unknown') && outcome.result !== 'unknown' ? 'unknown_' : ''
  const code = outcome.result === 'sent' ? null : mark + outcome.code
  // Without an answer it may have arrived: one more try, but not a third.
  const again = outcome.result === 'retry' || (outcome.result === 'unknown' && row.last_error !== code)
  const wait = Math.max((MINUTES[row.attempts] ?? 60) * 60, (outcome.result === 'retry' && outcome.afterSeconds) || 0)
  const status = again ? 'pending' : outcome.result === 'sent' || outcome.result === 'skipped' ? outcome.result : 'failed'
  const tried = outcome.result === 'skipped' || (outcome.result === 'rejected' && outcome.code === 'expired') ? 0 : 1
  await tx.execute(
    sql`update notification_deliveries d
        set attempts = attempts + ${tried}, last_error = ${code}, sent_at = case when ${status} = 'sent' then clock_timestamp() end,
            told_until = ${status === 'sent' ? told!.until : null}, told_shifts = ${status === 'sent' ? sql.param(told!.shifts) : null}::uuid[], told_place = ${status === 'sent' ? told!.place : null},
            next_attempt_at = clock_timestamp() + make_interval(secs => ${again ? wait : 0}),
            status = case when ${again} and clock_timestamp() + make_interval(secs => ${wait}) >= n.created_at + interval '24 hours' then 'failed' else ${status} end
        from notifications n
        where n.id = d.notification_id and d.notification_id = ${row.id} and d.channel = ${channel}`,
  )
}
