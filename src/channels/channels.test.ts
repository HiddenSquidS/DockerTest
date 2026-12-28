import { createECDH, createHmac, randomBytes } from 'node:crypto'
import * as webpush from 'web-push'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Message } from '@/messages/message'
import { fakeHttps, fakeSmtp, toFake } from '../../tests/integration/fake-providers'
import { sendEmail } from './email'
import { poster } from './http'
import { infobip } from './infobip'
import { pushSender } from './push'
import { smsProvider } from './sms'

let provider: Awaited<ReturnType<typeof fakeHttps>>
let mail: Awaited<ReturnType<typeof fakeSmtp>>
beforeAll(async () => {
  provider = await fakeHttps()
  mail = await fakeSmtp()
  const vapid = webpush.generateVAPIDKeys()
  const settings = {
    APP_URL: 'https://crew.example.com', SMTP_HOST: 'localhost', SMTP_PORT: String(mail.port), VAPID_SUBJECT: 'mailto:ops@example.com', VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey,
    SMS_SENDER: 'Backline', SMS_BASE_URL: 'https://abc.api.infobip.com/', SMS_API_KEY: 'the-key', SMS_REPORT_SECRET: 'the-secret',
  }
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value)
})
afterAll(async () => {
  await provider.close()
  await mail.close()
})
beforeEach(() => {
  provider.received.length = mail.received.length = 0
  provider.react = () => ({ status: 201 })
  mail.react = () => undefined
})
const post = () => poster(toFake(provider.port), 400)

const device = (endpoint = 'https://web.push.apple.com/one', id = 'd1') => {
  const keys = createECDH('prime256v1')
  return { id, endpoint, p256dh: keys.generateKeys('base64url'), auth: randomBytes(16).toString('base64url') }
}
const times = { startsAt: new Date('2027-03-12T17:00Z'), endsAt: new Date('2027-03-12T22:00Z') }
const message = (person: Partial<Message['person']> = {}): Message => ({
  id: '0b0f4a58-5a5e-4a63-9d3c-0d5f2a1c9e11', companyId: 'c', isUrgent: true, seesEvent: true, upTo: '2027-01-10 12:00:00+00',
  changes: [{ shiftId: 's', kind: 'assigned', name: 'Set-up', duty: null, now: times, needsAnswer: true }],
  person: { name: 'Ana', role: 'employee', email: 'ana@example.com', phone: '+38970200002', hasLogin: true, isActive: true, devices: [], ...person },
  event: { id: 'e1', name: 'Summer Stage', place: { name: 'City Park', address: null }, timeZone: 'Europe/Skopje', ...times },
  company: { name: 'Company A', phone: '+38970123456', contactEmail: 'office@example.com', timeZone: 'Europe/Skopje' },
})

describe('push', () => {
  const send = (...devices: ReturnType<typeof device>[]) => pushSender(post())(message({ devices }))

  test('the request: encrypted, kept a day, urgent, and a repeat replaces it', async () => {
    expect(await send(device())).toEqual({ outcome: { result: 'sent' }, ended: [] })
    const [request] = provider.received
    expect(request!.headers).toMatchObject({ ttl: '86400', urgency: 'high', topic: '0b0f4a585a5e4a639d3c0d5f2a1c9e11', 'content-encoding': 'aes128gcm', authorization: expect.stringMatching(/^vapid t=/) })
    expect(request!.body.toString('latin1')).not.toContain('Summer Stage')
  })
  test('one device is enough, and one that is gone is reported', async () => {
    provider.react = ({ path }) => ({ status: path === '/two' ? 410 : 201 })
    expect(await send(device(), device('https://web.push.apple.com/two', 'd2'))).toEqual({ outcome: { result: 'sent' }, ended: ['d2'] })
  })
  test.each([
    [404, { result: 'skipped', code: 'no_device' }, ['d1']],
    [410, { result: 'skipped', code: 'no_device' }, ['d1']],
    [403, { result: 'retry', code: 'push_403' }, []], // our key is wrong; the device stays
    [429, { result: 'retry', code: 'push_429', afterSeconds: 600 }, []],
    [503, { result: 'retry', code: 'push_503', afterSeconds: 600 }, []],
    [413, { result: 'rejected', code: 'push_413' }, []],
  ])('answer %i', async (status, outcome, ended) => {
    provider.react = () => ({ status, ...(status !== 403 && { headers: { 'retry-after': '600' } }) })
    expect(await send(device())).toEqual({ outcome, ended })
  })
  test('no answer, or cut off after connecting: may have arrived', async () => {
    for (const reaction of ['hang', 'cut'] as const) {
      provider.react = () => reaction
      expect((await send(device())).outcome).toEqual({ result: 'unknown', code: 'push_unknown' })
    }
  })
  test('other addresses are never called, and broken keys do not stop the other devices', async () => {
    const other = { ...device('https://db:5432/x', 'd2') }
    const broken = { ...device('https://web.push.apple.com/three', 'd3'), p256dh: 'x' }
    expect(await send(other, broken, device())).toEqual({ outcome: { result: 'sent' }, ended: ['d2', 'd3'] })
    expect(provider.received.map((r) => r.path)).toEqual(['/one'])
  })
})

describe('HTTP', () => {
  test('nobody listens: certainly not sent', async () => {
    await expect(poster({ hostname: '127.0.0.1', port: 1 })('https://web.push.apple.com/', {}, '')).rejects.toMatchObject({ code: 'econnrefused', reached: false })
  })
  test('Retry-After as a date', async () => {
    provider.react = () => ({ status: 503, headers: { 'retry-after': new Date(Date.now() + 90_000).toUTCString() } })
    const { retryAfter } = await post()('https://web.push.apple.com/', {}, '')
    expect(retryAfter).toBeGreaterThan(80)
    expect(retryAfter).toBeLessThanOrEqual(90)
  })
})

describe('SMS through Infobip', () => {
  const sms = { to: '+38970200002', text: 'Hello', reference: 'c_n' }
  const send = () => infobip(post()).send(sms)

  test('the request', async () => {
    provider.react = () => ({ status: 200, body: JSON.stringify({ messages: [{ status: { groupName: 'PENDING' } }] }) })
    expect(await send()).toEqual({ result: 'sent' })
    const [request] = provider.received
    expect([request!.path, request!.headers.authorization]).toEqual(['/sms/3/messages', 'App the-key'])
    expect(JSON.parse(request!.body.toString())).toEqual({
      messages: [{
        sender: 'Backline', destinations: [{ to: '38970200002' }], content: { text: 'Hello' }, options: { validityPeriod: { amount: 4, timeUnit: 'HOURS' } },
        webhooks: { delivery: { url: 'https://crew.example.com/api/sms/report' }, callbackData: 'c_n' },
      }],
    })
  })
  test.each([
    [{ status: 200, body: '{"messages":[{"status":{"groupName":"REJECTED"}}]}' }, { result: 'rejected', code: 'sms_refused' }], // for example: no money left
    [{ status: 200, body: 'not JSON' }, { result: 'sent' }],
    [{ status: 400 }, { result: 'rejected', code: 'sms_400' }],
    [{ status: 401 }, { result: 'retry', code: 'sms_401' }],
    [{ status: 429, headers: { 'retry-after': '90' } }, { result: 'retry', code: 'sms_429', afterSeconds: 90 }],
    [{ status: 500 }, { result: 'retry', code: 'sms_500' }],
    ['hang' as const, { result: 'unknown', code: 'sms_unknown' }],
  ])('answer %j', async (reaction, outcome) => {
    provider.react = () => reaction
    expect(await send()).toEqual(outcome)
  })

  const signed = (body: string, secret = 'the-secret') => infobip(post()).readReport(new Headers({ 'x-hub-signature': `sha256=${createHmac('sha256', secret).update(body).digest('hex')}` }), body)
  const report = (reference: string, groupName: string) => ({ callbackData: reference, status: { groupName } })
  test('reports: many in one request, final ones only', () => {
    expect(signed(JSON.stringify({ results: [report('a', 'DELIVERED'), report('b', 'UNDELIVERABLE'), report('c', 'PENDING'), report('d', 'EXPIRED')] }))).toEqual([
      { reference: 'a', delivered: true }, { reference: 'b', delivered: false }, { reference: 'd', delivered: false },
    ])
    expect(signed('{"something":"else"}')).toEqual([])
    expect(signed('not JSON')).toEqual([])
  })
  test('reports with a wrong or missing signature are refused', () => {
    const body = JSON.stringify({ results: [report('b', 'UNDELIVERABLE')] })
    expect(signed(body, 'another secret')).toBeNull()
    expect(infobip(post()).readReport(new Headers(), body)).toBeNull()
  })

  test('which provider: off sends nothing, and "log" is refused on a server because it prints phone numbers', async () => {
    vi.stubEnv('SMS_PROVIDER', 'off')
    expect(await smsProvider().send(sms)).toEqual({ result: 'skipped', code: 'sms_off' })
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('SMS_PROVIDER', 'log')
    expect(() => smsProvider()).toThrow(/live or off/)
  })
})

describe('email', () => {
  test('what is sent', async () => {
    expect(await sendEmail(message())).toEqual({ result: 'sent' })
    expect(mail.received[0]).toMatch(/^Message-ID: <0b0f4a58-5a5e-4a63-9d3c-0d5f2a1c9e11@crew\.example\.com>\r$/m)
    expect(mail.received[0]).toMatch(/^Reply-To: office@example\.com\r$/m)
    expect(mail.received[0]).toMatch(/^To: ana@example\.com\r$/m)
    expect(mail.received[0]).toMatch(/multipart\/alternative/)
  })
  test.each([
    ['RCPT', '550 no such person', { result: 'rejected', code: 'email_550' }],
    ['RCPT', '451 later please', { result: 'retry', code: 'email_451' }],
    ['message', '554 looks like spam', { result: 'rejected', code: 'email_554' }],
    ['message', '452 mailbox full', { result: 'retry', code: 'email_452' }],
    ['MAIL', '553 sender not allowed', { result: 'retry', code: 'email_553' }], // our settings
    ['message', 'hang', { result: 'unknown', code: 'email_unknown' }],
    ['message', 'cut', { result: 'unknown', code: 'email_unknown' }],
    ['greeting', 'hang', { result: 'retry', code: 'email_timeout' }],
    ['RCPT', 'hang', { result: 'retry', code: 'email_timeout' }],
    ['RCPT', 'cut', { result: 'retry', code: 'email_econnection' }],
  ])('%s answered with %s', async (step, answer, outcome) => {
    mail.react = (s) => (s === step ? answer : undefined)
    expect(await sendEmail(message(), 500)).toEqual(outcome)
  })
  test('something that is no address', async () => {
    expect(await sendEmail(message({ email: 'nonsense' }))).toEqual({ result: 'rejected', code: 'email_address' })
  })
})
