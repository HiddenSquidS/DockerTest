import * as webpush from 'web-push'
import { env } from '@/lib/env'
import { isPushEndpoint } from '@/lib/push-endpoint'
import type { Device, Message } from '@/messages/message'
import { pushPayload } from '@/messages/push'
import { SendError, type Post } from './http'
import { fromAnswer, fromSendError, type Outcome } from './outcome'

/** Sends to every device of the person. `ended`: devices the push service no longer knows, to be deleted. */
export function pushSender(post: Post) {
  webpush.setVapidDetails(env('VAPID_SUBJECT'), env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY')) // refuses wrong keys at the start
  return async (message: Message): Promise<{ outcome: Outcome; ended: string[] }> => {
    const payload = JSON.stringify(pushPayload(message))
    const results = await Promise.all(message.person.devices.map(async (device) => ({ id: device.id, outcome: await toDevice(post, device, payload, message) })))
    return { outcome: together(results.map((r) => r.outcome)), ended: results.filter((r) => r.outcome.result === 'skipped').map((r) => r.id) }
  }
}

const ended: Outcome = { result: 'skipped', code: 'no_device' }

async function toDevice(post: Post, { endpoint, p256dh, auth }: Device, payload: string, message: Message): Promise<Outcome> {
  if (!isPushEndpoint(endpoint)) return ended
  let request: webpush.RequestDetails & { body: Buffer }
  try {
    request = webpush.generateRequestDetails({ endpoint, keys: { p256dh, auth } }, payload, {
      TTL: 24 * 60 * 60, // for a phone that is switched off
      urgency: message.isUrgent ? 'high' : 'normal',
      topic: message.id.replaceAll('-', ''), // a repeat replaces the first one
    })
  } catch {
    return ended // keys that no browser would give: nothing can ever be sent there
  }
  try {
    const answer = await post(endpoint, request.headers as Record<string, string>, request.body)
    return answer.status === 404 || answer.status === 410 ? ended : fromAnswer('push', answer)
  } catch (error) {
    if (error instanceof SendError) return fromSendError('push', error)
    throw error
  }
}

/** One device is enough. Otherwise the outcome with the best chance counts; repeats do no harm, thanks to the topic. */
const together = (outcomes: Outcome[]): Outcome =>
  (['sent', 'retry', 'unknown', 'rejected'] as const).map((r) => outcomes.find((o) => o.result === r)).find(Boolean) ?? ended
