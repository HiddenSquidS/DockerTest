import type { Answer, SendError } from './http'

export type Channel = 'email' | 'push' | 'sms'

/** What became of one attempt to send. `code` is a short word for the database, never the provider's own text. */
export type Outcome =
  | { result: 'sent' }
  | { result: 'skipped'; code: string } // nowhere to send it, or nothing left to say
  | { result: 'rejected'; code: string } // will never work
  | { result: 'retry'; code: string; afterSeconds?: number } // certainly not sent
  | { result: 'unknown'; code: string } // handed over, but no answer came: it may have been sent

export const sent: Outcome = { result: 'sent' }
export const unknown = (channel: Channel): Outcome => ({ result: 'unknown', code: `${channel}_unknown` })

/** 401 and 403 mean that our own key is wrong. They are tried again, so that the operator can put it right. */
export function fromAnswer(channel: Channel, { status, retryAfter }: Answer): Outcome {
  if (status >= 200 && status < 300) return sent
  const code = `${channel}_${status}`
  return status >= 500 || [401, 403, 408, 429].includes(status) ? { result: 'retry', code, afterSeconds: retryAfter } : { result: 'rejected', code }
}

export const fromSendError = (channel: Channel, error: SendError): Outcome =>
  error.reached ? unknown(channel) : { result: 'retry', code: `${channel}_${error.code}` }
