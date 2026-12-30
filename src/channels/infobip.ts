import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { appUrl, env } from '@/lib/env'
import { SendError, type Post } from './http'
import { fromAnswer, fromSendError } from './outcome'
import type { SmsProvider } from './sms'

const status = z.object({ groupName: z.string() })
const answerSchema = z.object({ messages: z.array(z.object({ status })) })
const reportSchema = z.object({ results: z.array(z.object({ callbackData: z.string(), status })) })

/** Final states of a message. Anything else, such as PENDING, is still on its way. */
const refused = ['UNDELIVERABLE', 'EXPIRED', 'REJECTED']

/** An old alert must not arrive the next day. */
const HOURS_TO_TRY = 4

/**
 * Infobip, SMS API version 3. Written from the public documentation as seen in searches, never tried with a real
 * account: see "SMS" in docs/operations.md for the checks to do first.
 */
export const infobip = (post: Post): SmsProvider => ({
  async send({ to, text, reference }) {
    const body = {
      messages: [
        {
          sender: env('SMS_SENDER'),
          destinations: [{ to: to.replace('+', '') }],
          content: { text },
          options: { validityPeriod: { amount: HOURS_TO_TRY, timeUnit: 'HOURS' } },
          webhooks: { delivery: { url: `${appUrl()}/api/sms/report` }, callbackData: reference },
        },
      ],
    }
    try {
      const answer = await post(
        `https://${env('SMS_BASE_URL').replace(/^https?:\/\/|\/+$/g, '')}/sms/3/messages`,
        { authorization: `App ${env('SMS_API_KEY')}`, 'content-type': 'application/json', accept: 'application/json' },
        JSON.stringify(body),
      )
      const outcome = fromAnswer('sms', answer)
      // "200 OK" can still say no inside, for example when the account has run out of money.
      const inside = answerSchema.safeParse(parseJson(answer.body)).data?.messages[0]?.status.groupName
      return outcome.result === 'sent' && inside && refused.includes(inside) ? { result: 'rejected', code: 'sms_refused' } : outcome
    } catch (error) {
      if (error instanceof SendError) return fromSendError('sms', error)
      throw error
    }
  },

  readReport(headers, body) {
    const raw = headers.get('x-hub-signature') ?? ''
    if (!/^sha256=[0-9a-f]{64}$/i.test(raw)) return null
    const expected = createHmac('sha256', env('SMS_REPORT_SECRET')).update(body).digest()
    const given = Buffer.from(raw.slice('sha256='.length), 'hex')
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
    const results = reportSchema.safeParse(parseJson(body)).data?.results ?? []
    return results
      .filter((r) => r.status.groupName === 'DELIVERED' || refused.includes(r.status.groupName))
      .map((r) => ({ reference: r.callbackData, delivered: r.status.groupName === 'DELIVERED' }))
  },
})

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
