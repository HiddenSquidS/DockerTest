// A worker process for worker.test.ts: the real worker and channels, connected to the fake providers.
import { sendEmail } from '@/channels/email'
import { poster } from '@/channels/http'
import { infobip } from '@/channels/infobip'
import { pushSender } from '@/channels/push'
import { smsSender } from '@/channels/sms'
import { closePool } from '@/db/client'
import { runWorker } from '@/worker/run'
import { toFake } from './fake-providers'

const post = poster(toFake(Number(process.env.FAKE_HTTPS_PORT)), 4_000)
const sms = smsSender(infobip(post))
const stop = new AbortController()
process.once('SIGTERM', () => stop.abort())
await runWorker({ email: async (m) => ({ outcome: await sendEmail(m, 4_000) }), push: pushSender(post), sms: async (m) => ({ outcome: await sms(m) }) }, stop.signal, 100)
await closePool()
console.log('stopped cleanly')
