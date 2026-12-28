import { appUrl } from '@/lib/env'
import { sendMail } from '@/lib/mail'
import { eventMail } from '@/messages/mail'
import type { Message } from '@/messages/message'
import { safeCode } from './http'
import { sent, unknown, type Outcome } from './outcome'

type SmtpError = { code?: string; originalCode?: string; command?: string; responseCode?: number }

/** One email about an event. A repeat carries the same Message-ID, so that mail programs can show it once. */
export async function sendEmail(message: Message, timeoutMs = 10_000): Promise<Outcome> {
  const mail = eventMail(message)
  let handedOver = false
  try {
    await sendMail({
      ...mail,
      to: message.person.email!,
      replyTo: message.company.contactEmail ?? undefined,
      messageId: `<${message.id}@${new URL(appUrl()).hostname}>`,
      signal: AbortSignal.timeout(timeoutMs),
      onHandedOver: () => (handedOver = true),
    })
    return sent
  } catch (error) {
    return fromSmtpError(error as SmtpError, handedOver)
  }
}

function fromSmtpError(error: SmtpError, handedOver: boolean): Outcome {
  const { responseCode, command = '' } = error
  if (responseCode) {
    const code = `email_${responseCode}`
    // Only a "no" to the recipient or to the message itself is final. Refused before that, our own settings are wrong.
    const final = responseCode >= 500 && ['RCPT TO', 'DATA'].includes(command)
    return { result: final ? 'rejected' : 'retry', code }
  }
  if (handedOver) return unknown('email')
  if (error.code === 'EENVELOPE') return { result: 'rejected', code: 'email_address' } // not an address at all
  return { result: 'retry', code: `email_${error.code === 'EABORT' ? 'timeout' : safeCode({ code: error.originalCode ?? error.code })}` }
}
