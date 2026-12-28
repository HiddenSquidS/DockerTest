import { sendEmail } from '@/channels/email'
import { poster } from '@/channels/http'
import { pushSender } from '@/channels/push'
import { smsProvider, smsSender } from '@/channels/sms'
import { closePool } from '@/db/client'
import { googleIsOn } from '@/google/client'
import { appUrl, env } from '@/lib/env'
import { log } from '@/lib/log'
import { runCalendars } from './calendars'
import { runWorker } from './run'

/** A missing setting stops the worker at once, with its name, instead of failing every message later. */
function checkSettings() {
  const live = process.env.SMS_PROVIDER === 'live' ? ['SMS_SENDER', 'SMS_BASE_URL', 'SMS_API_KEY'] : []
  for (const name of ['DATABASE_URL', 'SMTP_HOST', 'MAIL_FROM', ...live, ...(googleIsOn() ? ['BETTER_AUTH_SECRET'] : [])]) env(name)
  new URL(appUrl())
}

checkSettings()
const [push, sms] = [pushSender(poster()), smsSender(smsProvider())]
const stop = new AbortController()
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => stop.abort()) // the message or calendar entry being sent is finished first

log.info('worker started')
await Promise.all([
  runWorker({ email: async (m) => ({ outcome: await sendEmail(m) }), push, sms: async (m) => ({ outcome: await sms(m) }) }, stop.signal),
  runCalendars(stop.signal), // on its own: a slow Google holds up no message
])
await closePool()
log.info('worker stopped')
