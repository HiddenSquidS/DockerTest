import { env } from '@/lib/env'
import type { Message } from '@/messages/message'
import { smsText } from '@/messages/sms'
import { poster } from './http'
import { infobip } from './infobip'
import { sent, type Outcome } from './outcome'

export type Report = { reference: string; delivered: boolean }

export interface SmsProvider {
  /** `reference` comes back in the delivery report. */
  send(sms: { to: string; text: string; reference: string }): Promise<Outcome>
  /** null: the signature is wrong. Empty: genuine, but nothing final yet. */
  readReport(headers: Headers, body: string): Report[] | null
}

/** For development: shows the message instead of sending it. */
const console_: SmsProvider = {
  send: async ({ to, text }) => {
    console.log(`SMS to ${to}: ${text}`)
    return sent
  },
  readReport: () => null,
}

const off: SmsProvider = {
  send: async () => ({ result: 'skipped', code: 'sms_off' }),
  readReport: () => null,
}

export function smsProvider(): SmsProvider {
  const choice = env('SMS_PROVIDER')
  if (choice === 'live') return infobip(poster())
  if (choice === 'off') return off
  // It prints names and phone numbers, which must never reach a log on the server.
  if (choice === 'log' && process.env.NODE_ENV !== 'production') return console_
  throw new Error('SMS_PROVIDER must be live or off (log only in development)')
}

export const smsSender = (provider: SmsProvider) => (message: Message) =>
  provider.send({ to: message.person.phone!, text: smsText(message), reference: `${message.companyId}_${message.id}` })
