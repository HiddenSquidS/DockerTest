import { createECDH, createHmac, randomBytes } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { Client } from 'pg'
import * as webpush from 'web-push'
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest'
import { POST as smsReport } from '@/app/api/sms/report/route'
import { sendEmail } from '@/channels/email'
import { poster } from '@/channels/http'
import { infobip } from '@/channels/infobip'
import type { Channel } from '@/channels/outcome'
import { pushSender } from '@/channels/push'
import { smsSender } from '@/channels/sms'
import { applyReport } from '@/channels/sms-report'
import { saveEvent } from '@/db/save-event'
import { employees, events, eventShifts, notificationDeliveries, pushSubscriptions, shiftAssignments } from '@/db/schema'
import { rows, type Tx } from '@/db/with-company'
import { getAttention } from '@/features/attention/queries'
import { getCrew } from '@/features/event-crew/queries'
import { deliverOne, type Senders } from '@/worker/deliver'
import { readMessage } from '@/worker/read-message'
import { fakeHttps, fakeSmtp, toFake, type Received } from './fake-providers'
import { hoursFromNow, makeCompany } from './world'

/** Every row of the table in section 6 of the tech stack document, with the real sending code and fake providers. */
let provider: Awaited<ReturnType<typeof fakeHttps>>
let mail: Awaited<ReturnType<typeof fakeSmtp>>
let senders: Senders
beforeAll(async () => {
  provider = await fakeHttps()
  mail = await fakeSmtp()
  const vapid = webpush.generateVAPIDKeys()
  const settings = {
    SMTP_PORT: String(mail.port), VAPID_SUBJECT: 'mailto:ops@example.com', VAPID_PUBLIC_KEY: vapid.publicKey, VAPID_PRIVATE_KEY: vapid.privateKey,
    SMS_PROVIDER: 'live', SMS_SENDER: 'Backline', SMS_BASE_URL: 'abc.api.infobip.com', SMS_API_KEY: 'the-key', SMS_REPORT_SECRET: 'the-secret',
  }
  for (const [name, value] of Object.entries(settings)) vi.stubEnv(name, value)
  const post = poster(toFake(provider.port), 500)
  const sms = smsSender(infobip(post))
  senders = { email: async (m) => ({ outcome: await sendEmail(m, 500) }), push: pushSender(post), sms: async (m) => ({ outcome: await sms(m) }) }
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

const smsTexts = () => provider.received.filter((r) => r.path === '/sms/3/messages').map((r: Received) => JSON.parse(r.body.toString()).messages[0].content.text as string)
const mails = () => mail.received.map((m) => m.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))))

async function asAdmin(query: string, values: string[] = []) {
  const admin = new Client({ connectionString: process.env.TEST_ADMIN_URL })
  await admin.connect()
  const result = await admin.query<Record<string, unknown>>(query, values)
  await admin.end()
  return result.rows
}

async function world() {
  const c = await makeCompany('Vardar Sound')
  const deliver = (channel: Channel, over: Partial<Senders> = {}) => deliverOne(c.companyId, channel, { ...senders, ...over })
  const api = {
    ...c, deliver,
    /** Sends everything that is due */
    async deliverAll(channels: Channel[] = ['email', 'push', 'sms']) {
      for (const channel of channels) while (await deliver(channel));
    },
    save: (eventId: string, fn: (tx: Tx) => Promise<unknown>) => c.run((tx) => saveEvent(tx, eventId, () => fn(tx))),
    /** A confirmed event with one shift and these people on it; they have been asked. */
    async confirmed(people: { id: string }[], over: Parameters<typeof c.event>[0] = {}) {
      const event = await c.event(over)
      const shift = await c.shift(event)
      if (people.length) await c.run((tx) => tx.insert(shiftAssignments).values(people.map((p) => ({ companyId: c.companyId, eventId: event.id, shiftId: shift.id, employeeId: p.id, assignedBy: c.owner.employeeId }))))
      await api.status(event.id, 'confirmed')
      return { event, shift }
    },
    status: (eventId: string, status: 'confirmed' | 'cancelled' | 'tentative') => api.save(eventId, (tx) => tx.update(events).set({ status }).where(eq(events.id, eventId))),
    moveShift: (eventId: string, shiftId: string, startsAt: Date, endsAt: Date) => api.save(eventId, (tx) => tx.update(eventShifts).set({ startsAt, endsAt }).where(eq(eventShifts.id, shiftId))),
    async device(employeeId: string, path = randomBytes(6).toString('hex')) {
      const keys = createECDH('prime256v1')
      const [row] = await c.run((tx) =>
        tx.insert(pushSubscriptions).values({ companyId: c.companyId, employeeId, endpoint: `https://web.push.apple.com/${path}`, p256dh: keys.generateKeys('base64url'), auth: randomBytes(16).toString('base64url') }).returning())
      return row!
    },
    /** The rows of a person's messages, oldest first: { email: 'sent:1', sms: 'pending:sms_503:1' } */
    states: (employeeId: string) =>
      c.run(async (tx) => {
        const list = await rows<{ id: string; kind: string; states: Record<string, string> }>(
          tx,
          sql`select n.id, n.kind, jsonb_object_agg(d.channel, concat_ws(':', d.status, d.last_error, d.attempts)) as states
              from notifications n join notification_deliveries d on d.notification_id = n.id where n.employee_id = ${employeeId} group by n.id order by n.created_at`)
        return list.map((m) => ({ kind: m.kind, ...m.states }))
      }),
    messageOf: async (employeeId: string) => (await c.run((tx) => rows<{ id: string }>(tx, sql`select id from notifications where employee_id = ${employeeId} order by created_at desc limit 1`)))[0]!.id,
    makeDue: () => c.run((tx) => tx.update(notificationDeliveries).set({ nextAttemptAt: new Date(Date.now() - 1000) }).where(eq(notificationDeliveries.status, 'pending'))),
    /** Minutes until the next try of the only pending row of a channel */
    waiting: async (channel: Channel) =>
      Math.round((await c.run((tx) => rows<{ minutes: number }>(tx, sql`select extract(epoch from next_attempt_at - now())::float / 60 as minutes from notification_deliveries where status = 'pending' and channel = ${channel}`)))[0]!.minutes),
    /** The app itself may not change when a message was written, so tests do it as the superuser. */
    age: async (id: string, interval: string) => {
      await asAdmin('update notifications set created_at = now() - $2::interval where id = $1', [id, interval])
    },
  }
  return api
}

describe('a message makes up for what the person missed', () => {
  const newPlace = (w: Awaited<ReturnType<typeof world>>, eventId: string, locationName: string) => w.save(eventId, (tx) => tx.update(events).set({ locationName }).where(eq(events.id, eventId)))
  const untold = async (w: Awaited<ReturnType<typeof world>>, person: { id: string }) =>
    (await getAttention(w.owner)).flatMap((e) => e.causes).flatMap((c) => (c.kind === 'message' && c.employeeId === person.id ? [{ changes: c.changes.map((x) => x.change), oldPlace: c.oldPlace }] : []))
  /** What the event page shows beside the only person of the shift */
  const undelivered = async (w: Awaited<ReturnType<typeof world>>, eventId: string) => (await getCrew(w.owner, eventId)).shifts[0]!.crew[0]!.undelivered
  const hours = (at: Date, h: number) => new Date(+at + h * 3_600_000)

  test('a new place that reached nobody is in the next SMS about the times', async () => {
    const w = await world()
    const person = await w.person({ email: null })
    const { event, shift } = await w.confirmed([person], { inHours: 24 })
    await w.deliverAll()
    await newPlace(w, event.id, 'Fort')
    await w.deliverAll()
    expect(await untold(w, person)).toEqual([{ changes: [], oldPlace: 'City Park' }]) // a new place alone is not worth an SMS
    await w.moveShift(event.id, shift.id, hours(shift.startsAt, 1), hours(shift.endsAt, 1))
    await w.deliverAll()
    expect(smsTexts().at(-1)).toContain('New place: Fort.')
    expect(await untold(w, person)).toEqual([])
  })

  test('if the new place does not fit into the SMS, a manager still has to tell them', async () => {
    const w = await world()
    const person = await w.person({ email: null })
    const { event, shift } = await w.confirmed([person], { inHours: 24 })
    await w.deliverAll()
    await newPlace(w, event.id, 'Fort')
    await w.moveShift(event.id, shift.id, hours(shift.startsAt, 1), hours(shift.endsAt, 1))
    const login = (await makeCompany()).owner.userId // with a login, the text ends with the long address
    const appUrl = process.env.APP_URL
    vi.stubEnv('APP_URL', `https://${'a'.repeat(75)}.example.com`)
    await w.run((tx) => tx.update(employees).set({ userId: login }).where(eq(employees.id, person.id)))
    await w.deliverAll()
    vi.stubEnv('APP_URL', appUrl)
    expect(smsTexts().at(-1)).not.toContain('Fort')
    expect(await untold(w, person)).toEqual([{ changes: ['times_changed'], oldPlace: 'City Park' }])
  })

  test('new times that reached nobody are not hidden by a later push about the place', async () => {
    const w = await world()
    const person = await w.person({ email: null, phone: null })
    const { event, shift } = await w.confirmed([person], { inHours: 24 })
    const other = await w.shift(event, { name: 'Late', startsAt: hours(shift.endsAt, 1), endsAt: hours(shift.endsAt, 3) })
    await w.save(event.id, (tx) => tx.insert(shiftAssignments).values({ companyId: w.companyId, eventId: event.id, shiftId: other.id, employeeId: person.id }))
    await w.device(person.id)
    await w.deliverAll()
    provider.react = () => ({ status: 400 })
    await w.save(event.id, (tx) => tx.update(eventShifts).set({ startsAt: sql`starts_at + interval '1 hour'`, endsAt: sql`ends_at + interval '1 hour'` }).where(eq(eventShifts.eventId, event.id)))
    await w.deliverAll()
    provider.react = () => ({ status: 201 })
    await newPlace(w, event.id, 'Fort')
    await w.deliverAll()
    // The push says the place and the times of the first shift. The second one is only "+ 1 more".
    expect((await w.states(person.id)).at(-1)).toMatchObject({ kind: 'location_changed', push: 'sent:1' })
    const [last] = await w.run((tx) => tx.select().from(notificationDeliveries).where(eq(notificationDeliveries.status, 'sent')).orderBy(sql`sent_at desc`).limit(1))
    expect(last).toMatchObject({ toldPlace: true, toldShifts: [shift.id] })
  })

  test('a retry names the place of now, also one that was not worth a message', async () => {
    const w = await world()
    const person = await w.person({ phone: null })
    const { event } = await w.confirmed([person], { inHours: 24 })
    await w.deliverAll()
    mail.react = () => '451 later'
    await w.status(event.id, 'cancelled')
    await w.deliverAll()
    await w.status(event.id, 'tentative')
    await newPlace(w, event.id, 'Fort')
    mail.react = () => undefined
    await w.makeDue()
    await w.deliverAll()
    expect(mails().at(-1)).toContain('Place: Fort')
    mail.react = (step) => (step === 'RCPT' ? '550 no such user' : undefined)
    await w.status(event.id, 'confirmed')
    await w.deliverAll()
    expect(await untold(w, person)).toEqual([{ changes: ['asked_again'], oldPlace: null }])
  })

  test('a cancellation does not count as telling the new place', async () => {
    const w = await world()
    const person = await w.person({ email: null })
    const { event } = await w.confirmed([person], { inHours: 24 })
    await w.deliverAll()
    await newPlace(w, event.id, 'Fort')
    await w.status(event.id, 'cancelled')
    await w.deliverAll()
    expect(smsTexts().at(-1)).toMatch(/^Cancelled: (?!.*Fort)/)
    await w.status(event.id, 'tentative')
    await w.status(event.id, 'confirmed')
    await w.deliverAll()
    expect(smsTexts().at(-1)).toMatch(/^Summer Stage takes place after all\. .* New place: Fort\./)
    expect(await untold(w, person)).toEqual([])
  })

  test('moved and moved back before they heard: no message', async () => {
    const w = await world()
    const person = await w.person()
    const { event, shift } = await w.confirmed([person], { inHours: 24 })
    await w.deliverAll()
    await w.moveShift(event.id, shift.id, hours(shift.startsAt, 1), hours(shift.endsAt, 1))
    await w.moveShift(event.id, shift.id, shift.startsAt, shift.endsAt)
    await w.deliverAll()
    expect((await w.states(person.id)).slice(1)).toEqual([
      { kind: 'times_changed', email: 'skipped:outdated:0', push: 'skipped:outdated:0', sms: 'skipped:outdated:0' },
      { kind: 'times_changed', email: 'skipped:outdated:0', push: 'skipped:outdated:0', sms: 'skipped:outdated:0' },
    ])
  })

  test('an SMS with the new place that never arrived is not covered by a later one without it', async () => {
    const w = await world()
    const person = await w.person({ email: null })
    const { event, shift } = await w.confirmed([person], { inHours: 24 })
    await w.deliverAll()
    await w.save(event.id, async (tx) => {
      await tx.update(events).set({ locationName: 'Fort' }).where(eq(events.id, event.id))
      await tx.update(eventShifts).set({ startsAt: hours(shift.startsAt, 1) }).where(eq(eventShifts.id, shift.id))
    })
    await w.deliverAll()
    const withPlace = await w.messageOf(person.id)
    await w.moveShift(event.id, shift.id, hours(shift.startsAt, 2), hours(shift.endsAt, 2))
    await w.deliverAll()
    expect(smsTexts().slice(1).map((t) => t.includes('Fort'))).toEqual([true, false]) // told once
    expect(await untold(w, person)).toEqual([])
    await applyReport({ reference: `${w.companyId}_${withPlace}`, delivered: false }) // hours later
    expect(await untold(w, person)).toEqual([{ changes: [], oldPlace: 'City Park' }])
  })

  test('a push about the place does not count as telling the new times', async () => {
    const w = await world()
    const person = await w.person({ email: null })
    const { event, shift } = await w.confirmed([person], { inHours: 24 })
    await w.deliverAll()
    await w.moveShift(event.id, shift.id, hours(shift.startsAt, 1), hours(shift.endsAt, 1))
    await w.deliverAll()
    const moved = await w.messageOf(person.id)
    await w.device(person.id)
    await newPlace(w, event.id, 'Fort')
    await w.deliverAll()
    expect((await w.states(person.id)).at(-1)).toMatchObject({ kind: 'location_changed', push: 'sent:1' })
    expect(await untold(w, person)).toEqual([])
    await applyReport({ reference: `${w.companyId}_${moved}`, delivered: false })
    expect(await untold(w, person)).toEqual([{ changes: ['times_changed'], oldPlace: null }])
  })

  test('told by SMS, the email still says it when it gets through, also after a push about the place', async () => {
    const w = await world()
    const person = await w.person()
    const { event, shift } = await w.confirmed([person], { inHours: 24 })
    await w.deliverAll()
    mail.react = () => '451 later'
    await w.moveShift(event.id, shift.id, hours(shift.startsAt, 1), hours(shift.endsAt, 1))
    await w.deliverAll()
    await w.device(person.id)
    await newPlace(w, event.id, 'Fort')
    await w.deliverAll()
    mail.react = () => undefined
    await w.makeDue()
    await w.deliverAll()
    expect((await w.states(person.id)).slice(1)).toMatchObject([{ kind: 'times_changed', email: 'sent:2' }, { kind: 'location_changed', email: 'skipped:outdated:1' }])
    expect(mails().at(-1)).toMatch(/New: .*\s+Old: [^]*New place: Fort\s+Old place: City Park/) // both in one email
  })

  test('moved and moved back while it is unclear whether the first SMS arrived: they are told the times again', async () => {
    const w = await world()
    const person = await w.person({ email: null })
    const { event, shift } = await w.confirmed([person], { inHours: 24 })
    await w.deliverAll()
    provider.react = () => 'hang'
    await w.moveShift(event.id, shift.id, hours(shift.startsAt, 1), hours(shift.endsAt, 1))
    await w.deliverAll()
    expect((await w.states(person.id)).at(-1)).toMatchObject({ sms: 'pending:sms_unknown:1' })
    await w.makeDue() // the retry comes first, and finds nothing left to say
    provider.react = () => ({ status: 201 })
    await w.moveShift(event.id, shift.id, shift.startsAt, shift.endsAt)
    await w.deliverAll()
    expect((await w.states(person.id)).slice(1)).toMatchObject([{ sms: 'skipped:unknown_outdated:1' }, { kind: 'times_changed', sms: 'sent:1' }])
    expect(smsTexts().at(-1)).toMatch(/^Shift time changed/)
  })

  test.each([['busy', '451 later', 'skipped:unknown_outdated:2'], ['refusing', '550 no', 'failed:unknown_email_550:2']])('an email that may have arrived is not forgotten when the next try finds the server %s', async (_, answer, stored) => {
    const w = await world()
    const person = await w.person({ phone: null })
    const { event, shift } = await w.confirmed([person], { inHours: 24 })
    await w.deliverAll()
    mail.react = (step) => (step === 'message' ? 'cut' : undefined)
    await w.moveShift(event.id, shift.id, hours(shift.startsAt, -3), shift.endsAt)
    await w.deliverAll()
    mail.react = (step) => (step === 'message' ? answer : undefined)
    await w.makeDue()
    await w.deliverAll()
    mail.react = () => undefined
    await w.moveShift(event.id, shift.id, shift.startsAt, shift.endsAt)
    await w.makeDue()
    await w.deliverAll()
    expect((await w.states(person.id)).slice(1)).toMatchObject([{ email: stored }, { kind: 'times_changed', email: 'sent:1' }])
  })

  test('an SMS that did not arrive stays marked when a later message had nothing to add to it', async () => {
    const w = await world()
    const person = await w.person()
    const { event, shift } = await w.confirmed([person], { inHours: 24 })
    await w.deliverAll()
    await w.moveShift(event.id, shift.id, hours(shift.startsAt, 1), hours(shift.endsAt, 1))
    const first = await w.messageOf(person.id)
    await w.moveShift(event.id, shift.id, hours(shift.startsAt, 2), hours(shift.endsAt, 2))
    await w.deliverAll()
    expect((await w.states(person.id)).slice(1)).toMatchObject([{ sms: 'sent:1' }, { sms: 'skipped:outdated:0' }])
    await applyReport({ reference: `${w.companyId}_${first}`, delivered: false })
    expect(await undelivered(w, event.id)).toContainEqual(expect.objectContaining({ channel: 'sms', state: 'failed' }))
  })

  test('refused, then moved back: nothing is left to deliver, and nothing is marked', async () => {
    const w = await world()
    const person = await w.person()
    const { event, shift } = await w.confirmed([person], { inHours: 24 })
    await w.deliverAll()
    mail.react = (step) => (step === 'message' ? '550 no' : undefined)
    provider.react = () => ({ status: 400 })
    await w.moveShift(event.id, shift.id, hours(shift.startsAt, 1), hours(shift.endsAt, 1))
    await w.deliverAll()
    expect(await undelivered(w, event.id)).toContainEqual(expect.objectContaining({ channel: 'sms', state: 'failed' }))
    await w.moveShift(event.id, shift.id, shift.startsAt, shift.endsAt)
    await w.deliverAll()
    expect(await undelivered(w, event.id)).toEqual([])
  })

  test('a new place saved together with times that were then put back is still told, without an SMS', async () => {
    const w = await world()
    const person = await w.person()
    const { event, shift } = await w.confirmed([person], { inHours: 24 })
    await w.deliverAll()
    const [sentMails, sentSms] = [mails().length, smsTexts().length]
    await w.save(event.id, async (tx) => {
      await tx.update(events).set({ locationName: 'Fort' }).where(eq(events.id, event.id))
      await tx.update(eventShifts).set({ startsAt: hours(shift.startsAt, 1) }).where(eq(eventShifts.id, shift.id))
    })
    await w.moveShift(event.id, shift.id, shift.startsAt, shift.endsAt)
    await w.deliverAll()
    expect(mails()).toHaveLength(sentMails + 1)
    expect(mails().at(-1)).toMatch(/New place: Fort\s+Old place: City Park/)
    expect(smsTexts()).toHaveLength(sentSms)
    expect(await untold(w, person)).toEqual([])
  })

  test('the place changed and changed back while it is unclear whether the first email arrived: told again', async () => {
    const w = await world()
    const person = await w.person({ phone: null })
    const { event } = await w.confirmed([person], { inHours: 24 })
    await w.deliverAll()
    mail.react = (step) => (step === 'message' ? 'cut' : undefined)
    await newPlace(w, event.id, 'Fort')
    await w.deliverAll()
    mail.react = () => undefined
    await newPlace(w, event.id, 'City Park')
    await w.deliverAll()
    expect((await w.states(person.id)).at(-1)).toMatchObject({ kind: 'location_changed', email: 'sent:1' })
    expect(mails().at(-1)).toMatch(/New place: City Park\s+Old place: Fort/)
  })
})

describe('several changes that waited: each channel tells them once, with what the person knew', () => {
  const day = '2031-03-12T'
  const at = (hour: string) => new Date(`${day}${hour}:00Z`) // Skopje is an hour ahead
  /** Someone who was asked for 18:00–23:00 on every channel; then `then` happens, and `mails` and `texts` are what came of it. */
  async function known({ told = true, ...over }: { told?: boolean; email?: string | null; phone?: string | null } = {}) {
    const w = await world()
    const person = await w.person(over)
    await w.device(person.id)
    const { event, shift } = await w.confirmed([person], { startsAt: at('17:00'), endsAt: at('22:00') })
    if (told) await w.deliverAll()
    mail.received.length = provider.received.length = 0
    const move = (hour: string) => w.moveShift(event.id, shift.id, at(hour), at('22:00'))
    const place = (locationName: string) => w.save(event.id, (tx) => tx.update(events).set({ locationName }).where(eq(events.id, event.id)))
    const pushes = () => provider.received.length - smsTexts().length
    return { w, person, event, shift, move, place, pushes }
  }
  const mailTexts = () => mails().map((m) => Buffer.from(m, 'latin1').toString())
  const times = (hour: string) => `Wed 12 Mar 2031 ${hour}–23:00`

  test('the worker was away during three changes', async () => {
    const { w, move, pushes } = await known()
    for (const hour of ['15:00', '14:00', '12:15']) await move(hour)
    await w.deliverAll()
    expect(mails()).toHaveLength(1)
    expect(mailTexts()[0]).toContain(`New: ${times('13:15')}\r\n  Old: ${times('18:00')}`)
    expect(smsTexts()).toEqual([expect.stringContaining('now Wed 12 Mar 2031 13:15-23:00')])
    expect(pushes()).toBe(1)
  })

  test('only the mail server was away: SMS told each change, the email tells them together', async () => {
    const { w, move, pushes } = await known()
    mail.react = () => '451 later'
    for (const hour of ['14:00', '12:15']) {
      await move(hour)
      await w.deliverAll()
    }
    expect([smsTexts().length, pushes()]).toEqual([2, 2])
    mail.react = () => undefined
    mail.received.length = 0
    await w.makeDue()
    await w.deliverAll()
    expect(mails()).toHaveLength(1)
    expect(mailTexts()[0]).toContain(`New: ${times('13:15')}\r\n  Old: ${times('18:00')}`)
  })

  test('the later message comes first on one channel, after another has told both: still no time that nobody was told', async () => {
    const { w, person, move } = await known()
    mail.react = () => '451 later'
    await move('14:00')
    await w.deliver('email')
    mail.react = () => undefined
    mail.received.length = 0
    await move('12:15')
    await w.deliverAll(['sms', 'push', 'email']) // the first email waits a minute
    expect(mails()).toHaveLength(1)
    expect(mailTexts()[0]).toContain(`New: ${times('13:15')}\r\n  Old: ${times('18:00')}`)
    await w.makeDue()
    await w.deliverAll()
    expect(await w.states(person.id)).toMatchObject([{ email: 'sent:1' }, { email: 'skipped:outdated:1' }, { email: 'sent:1' }])
  })

  test('asked and changed while the worker was away: one question, and no SMS weeks ahead (BR-17)', async () => {
    for (const channels of [['email', 'push', 'sms'], ['sms', 'push', 'email']] as Channel[][]) {
      const { w, move, pushes } = await known({ told: false })
      await move('10:00')
      await w.deliverAll(channels)
      expect(mails()).toHaveLength(1)
      expect(mailTexts()[0]).toContain('Subject: New shift: Summer Stage')
      expect(mailTexts()[0]).toContain(times('11:00'))
      expect(mailTexts()[0]).not.toContain('Old:')
      expect([pushes(), smsTexts()]).toEqual([1, []])
    }
  })

  test('three new places', async () => {
    const { w, place, pushes } = await known()
    for (const name of ['Fort', 'Hall 1', 'Hall 2']) await place(name)
    await w.deliverAll()
    expect(mails()).toHaveLength(1)
    expect(mailTexts()[0]).toMatch(/New place: Hall 2\s+Old place: City Park/)
    expect(pushes()).toBe(1)
  })

  test('new times, then a new place: one text on each channel says both', async () => {
    const { w, move, place, pushes } = await known()
    await move('15:00')
    await place('Fort')
    await w.deliverAll()
    expect(mails()).toHaveLength(1)
    expect(mailTexts()[0]).toMatch(new RegExp(`New: ${times('16:00')}\\s+Old: ${times('18:00')}[^]*New place: Fort\\s+Old place: City Park`))
    expect([pushes(), smsTexts()]).toEqual([1, [expect.stringContaining('New place: Fort.')]])
  })

  test('two shifts changed twice: the email once, and the SMS does not repeat itself', async () => {
    const { w, person, event, move } = await known()
    const late = await w.shift(event, { name: 'Late', startsAt: at('22:30'), endsAt: at('23:30') })
    await w.save(event.id, (tx) => tx.insert(shiftAssignments).values({ companyId: w.companyId, eventId: event.id, shiftId: late.id, employeeId: person.id }))
    await w.deliverAll()
    mail.received.length = provider.received.length = 0
    for (const minutes of [10, 20]) await w.save(event.id, (tx) => tx.update(eventShifts).set({ startsAt: sql`starts_at + make_interval(mins => ${minutes})` }).where(eq(eventShifts.eventId, event.id)))
    await w.deliverAll()
    expect(mails()).toHaveLength(1)
    expect(mailTexts()[0]).toMatch(new RegExp(`New: ${times('18:30')}\\s+Old: ${times('18:00')}`))
    expect(smsTexts()).toEqual([expect.stringMatching(/18:30-23:00, \+ 1 more/), expect.stringMatching(/now Thu 13 Mar 2031 00:00-00:30\./)])
    mail.received.length = 0
    await move('16:00')
    await w.deliverAll()
    expect(mailTexts()[0]).toContain(`Old: ${times('18:30')}`)
  })

  test('cancelled, confirmed again and cancelled: one cancellation, with the times they knew', async () => {
    const { w, event, move, pushes } = await known()
    await move('14:00')
    for (const status of ['cancelled', 'tentative', 'confirmed', 'cancelled'] as const) await w.status(event.id, status)
    await w.deliverAll()
    expect(mails()).toHaveLength(1)
    expect(mailTexts()[0]).toContain(times('18:00'))
    expect(smsTexts()).toEqual([expect.stringMatching(/^Cancelled: .*18:00-23:00/)])
    expect(pushes()).toBe(1)
  })

  test('taken off after a change that did not reach them: every channel says the times they knew', async () => {
    const { w, person, event, move } = await known({ phone: null })
    await move('14:00')
    await w.save(event.id, (tx) => tx.delete(shiftAssignments).where(eq(shiftAssignments.employeeId, person.id)))
    await w.deliverAll(['push', 'email'])
    expect(mailTexts()).toEqual([expect.stringContaining(times('18:00'))])
    expect(mailTexts()[0]).toContain('You are off a shift')
  })

  test('no, yes and no again: the manager hears it once', async () => {
    const { w, person, event, shift } = await known()
    const no = async () => {
      const data = JSON.stringify({ employee_id: person.id, changes: [{ shift_id: shift.id, change: 'declined' }] })
      await w.run((tx) => tx.execute(sql`insert into notifications (company_id, event_id, employee_id, kind, data) values (${w.companyId}, ${event.id}, ${w.owner.employeeId}, 'declined', ${data}::jsonb)`))
    }
    await w.run((tx) => tx.update(shiftAssignments).set({ response: 'declined', respondedAt: new Date(), respondedBy: person.id }))
    await no()
    await no()
    await w.deliverAll()
    expect(await w.states(w.owner.employeeId)).toMatchObject([{ email: 'sent:1' }, { email: 'skipped:outdated:0' }])
    await no()
    await w.deliverAll()
    expect(mails()).toHaveLength(2)
  })

  test('two workers at the same moment: the second waits, and finds it told', async () => {
    const { w, move } = await known()
    await move('14:00')
    await move('12:15')
    let sending = 0
    const slowly: Partial<Senders> = { email: async (m) => {
      sending++
      await new Promise((r) => setTimeout(r, 200))
      return senders.email(m)
    } }
    const outcomes = await Promise.all([w.deliver('email', slowly), w.deliver('email', slowly)])
    expect([sending, mails().length]).toEqual([1, 1])
    expect(outcomes.map((o) => o!.result).sort()).toEqual(['sent', 'skipped'])
  })

  test('a wrong year from before the app refused it, which ends in the year 10000 of world time, stops no message', async () => {
    const w = await world()
    const ana = await w.person()
    const { event, shift } = await w.confirmed([ana])
    await w.deliverAll()
    const ends = (at: string) => w.save(event.id, (tx) => tx.execute(sql`update event_shifts set ends_at = ${at} where id = ${shift.id}`))
    await ends('10000-01-01T04:00Z')
    await w.deliverAll()
    await ends(shift.endsAt.toISOString())
    await w.deliverAll()
    expect(await w.states(ana.id)).toMatchObject(Array(3).fill({ email: 'sent:1' }))
  })

  test('refused by the provider, moved back, and the retry comes first: they heard nothing, so nothing is said', async () => {
    const { w, person, move } = await known({ email: null })
    provider.react = () => ({ status: 503 })
    await move('14:00')
    await w.deliverAll()
    await w.makeDue()
    provider.react = () => ({ status: 201 })
    provider.received.length = 0
    await move('17:00')
    await w.deliverAll()
    expect((await w.states(person.id)).slice(1)).toMatchObject([{ sms: 'skipped:outdated:1', push: 'skipped:outdated:1' }, { sms: 'skipped:outdated:0', push: 'skipped:outdated:0' }])
    expect(provider.received).toEqual([])
  })

  test('no answer on two channels, then moved back: both correct what may have arrived', async () => {
    const { w, person, move } = await known()
    provider.react = () => 'hang'
    mail.react = (step) => (step === 'message' ? 'cut' : undefined)
    await move('14:00')
    await w.deliverAll()
    provider.react = () => ({ status: 201 })
    mail.react = () => undefined
    mail.received.length = provider.received.length = 0
    await move('17:00')
    await w.makeDue()
    await w.deliverAll()
    expect((await w.states(person.id)).at(-1)).toMatchObject({ email: 'sent:1', push: 'sent:1', sms: 'sent:1' })
    expect(mailTexts()).toEqual([expect.stringContaining(`New: ${times('18:00')}\r\n  Old: ${times('15:00')}`)])
    expect(smsTexts()).toHaveLength(1)
  })
})

describe('what happened, and what becomes of the row', () => {
  test('accepted: email and push always, SMS only when it is urgent', async () => {
    const w = await world()
    const [soon, later] = [await w.person({ fullName: 'Ana Ilievska' }), await w.person()]
    await w.device(soon.id)
    await w.confirmed([soon], { inHours: 24 })
    await w.confirmed([later], { inHours: 24 * 14 })
    await w.deliverAll()
    expect(await w.states(soon.id)).toEqual([{ kind: 'assigned', email: 'sent:1', push: 'sent:1', sms: 'sent:1' }])
    expect(await w.states(later.id)).toEqual([{ kind: 'assigned', email: 'sent:1', push: 'skipped:no_device:0' }])
    expect(smsTexts()).toHaveLength(1)
    expect(smsTexts()[0]).toMatch(/^Can you work at Summer Stage, .* Please call Vardar Sound: \+38970123456$/)
    expect(mails().find((m) => m.includes('Ana Ilievska'))).toContain('You are asked to work on this shift:')
  })

  test('nowhere to send it: not possible', async () => {
    const w = await world()
    const person = await w.person({ email: null, phone: null })
    await w.confirmed([person], { inHours: 24 })
    await w.deliverAll()
    expect(await w.states(person.id)).toEqual([{ kind: 'assigned', email: 'skipped:no_address:0', push: 'skipped:no_device:0', sms: 'skipped:no_address:0' }])
  })

  test('person deactivated meanwhile', async () => {
    const w = await world()
    const person = await w.person()
    await w.confirmed([person], { inHours: 24 })
    await w.run((tx) => tx.update(employees).set({ deactivatedAt: new Date() }).where(eq(employees.id, person.id)))
    await w.deliverAll()
    expect(await w.states(person.id)).toEqual([{ kind: 'assigned', email: 'skipped:inactive:0', push: 'skipped:inactive:0', sms: 'skipped:inactive:0' }])
    expect(mail.received.length + provider.received.length).toBe(0)
  })

  test('older than 24 hours, for example because the worker was stopped: not sent any more', async () => {
    const w = await world()
    const person = await w.person()
    await w.confirmed([person], { inHours: 24 * 10 })
    await w.age(await w.messageOf(person.id), '25 hours')
    await w.deliverAll(['email'])
    expect(await w.states(person.id)).toMatchObject([{ email: 'failed:expired:0' }])
    expect(mail.received).toEqual([])
  })

  test('provider down: again after 1, 2, 5, 15 and 30 minutes, then every hour, and given up after 24 hours', async () => {
    const w = await world()
    const person = await w.person()
    await w.confirmed([person], { inHours: 24 })
    provider.react = () => ({ status: 503 })
    for (const [attempt, minutes] of [1, 2, 5, 15, 30, 60, 60].entries()) {
      await w.deliver('sms')
      expect(await w.states(person.id)).toMatchObject([{ sms: `pending:sms_503:${attempt + 1}` }])
      expect(await w.waiting('sms')).toBe(minutes)
      expect(await w.deliver('sms')).toBeNull() // not due yet
      await w.makeDue()
    }
    await w.age(await w.messageOf(person.id), '23 hours 30 minutes')
    await w.deliver('sms')
    expect(await w.states(person.id)).toMatchObject([{ sms: 'failed:sms_503:8' }])
  })

  test('the provider asks for a longer pause', async () => {
    const w = await world()
    await w.confirmed([await w.person()], { inHours: 24 })
    provider.react = () => ({ status: 429, headers: { 'retry-after': '3000' } })
    await w.deliver('sms')
    expect(await w.waiting('sms')).toBe(50)
  })

  test('an impossible number or address: failed at once', async () => {
    const w = await world()
    const person = await w.person()
    await w.confirmed([person], { inHours: 24 })
    provider.react = () => ({ status: 400 })
    mail.react = (step) => (step === 'RCPT' ? '550 no such person' : undefined)
    await w.deliverAll()
    expect(await w.states(person.id)).toMatchObject([{ email: 'failed:email_550:1', sms: 'failed:sms_400:1' }])
  })

  test('sent, but no answer came: one more try, not a third', async () => {
    const w = await world()
    const person = await w.person()
    await w.confirmed([person], { inHours: 24 })
    provider.react = () => 'hang'
    mail.react = (step) => (step === 'message' ? 'cut' : undefined)
    await w.deliverAll()
    expect(await w.states(person.id)).toMatchObject([{ email: 'pending:email_unknown:1', sms: 'pending:sms_unknown:1' }])
    await w.makeDue()
    await w.deliverAll()
    expect(await w.states(person.id)).toMatchObject([{ email: 'failed:email_unknown:2', sms: 'failed:sms_unknown:2' }])
    expect([mail.received.length, provider.received.length]).toEqual([2, 2])
  })

  test('no answer, then a clear refusal, then no answer: only two in a row count', async () => {
    const w = await world()
    const person = await w.person()
    await w.confirmed([person], { inHours: 24 })
    for (const reaction of ['hang', { status: 503 }, 'hang'] as const) {
      provider.react = () => reaction
      await w.makeDue()
      await w.deliver('sms')
    }
    expect(await w.states(person.id)).toMatchObject([{ sms: 'pending:sms_unknown:3' }])
  })

  test('a device that is gone is deleted; with the others it still counts as sent', async () => {
    const w = await world()
    const person = await w.person()
    const [gone, kept] = [await w.device(person.id), await w.device(person.id)]
    await w.confirmed([person])
    provider.react = ({ path }) => ({ status: gone.endpoint.endsWith(path) ? 410 : 201 })
    await w.deliver('push')
    expect(await w.states(person.id)).toMatchObject([{ push: 'sent:1' }])
    expect(await w.run((tx) => tx.select({ id: pushSubscriptions.id }).from(pushSubscriptions))).toEqual([{ id: kept.id }])

    provider.react = () => ({ status: 404 })
    await w.confirmed([person])
    await w.deliver('push')
    expect((await w.states(person.id))[1]).toMatchObject({ push: 'skipped:no_device:0' })
  })

  test('our key is refused: the device stays, and it is tried again', async () => {
    const w = await world()
    const person = await w.person()
    await w.device(person.id)
    await w.confirmed([person])
    provider.react = () => ({ status: 403 })
    await w.deliver('push')
    expect(await w.states(person.id)).toMatchObject([{ push: 'pending:push_403:1' }])
    expect(await w.run((tx) => tx.$count(pushSubscriptions))).toBe(1)
  })
})

describe('errors of our own', () => {
  const broken = async () => {
    throw new TypeError('cannot read a property of Ana Ilievska')
  }
  test('are counted and wait like any other, so that the next message gets its turn', async () => {
    const w = await world()
    const [first, second] = [await w.person(), await w.person()]
    await w.confirmed([first])
    await w.confirmed([second])
    expect(await w.deliver('email', { email: broken })).toMatchObject({ code: 'email_internal' })
    expect(await w.states(first.id)).toMatchObject([{ email: 'pending:email_internal:1' }])
    expect(await w.waiting('email').catch(() => 0)).toBeLessThanOrEqual(1)
    await w.deliver('email')
    expect(await w.states(second.id)).toMatchObject([{ email: 'sent:1' }])
  })

  test('a message that cannot even be read is counted too', async () => {
    const w = await world()
    const [first, second] = [await w.person(), await w.person()]
    const { event } = await w.confirmed([])
    await w.run((tx) => tx.execute(sql`insert into notifications (company_id, event_id, employee_id, kind, data)
      values (${w.companyId}, ${event.id}, ${first.id}, 'removed', '{"changes": [{"shift_id": "not-an-id", "change": "removed"}]}')`))
    await w.confirmed([second])
    await w.deliverAll(['email'])
    expect(await w.states(first.id)).toMatchObject([{ email: 'pending:email_internal:1' }])
    expect(await w.states(second.id)).toMatchObject([{ email: 'sent:1' }])
  })

  test('a deadlock or a lost connection after sending does not send again', async () => {
    const w = await world()
    const person = await w.person()
    await w.confirmed([person])
    // The sender breaks the transaction it runs in, after the mail has left: what follows fails like a deadlock would.
    let sent = 0
    const thenDeadlock = (code: string): Partial<Senders> => ({
      email: async (m) => {
        sent++
        const { outcome } = await senders.email(m)
        return { outcome, get ended(): string[] | undefined {
          if (sent++ > 1) return undefined
          throw Object.assign(new Error(), { code })
        } }
      },
    })
    await w.deliver('email', thenDeadlock('40P01'))
    expect([mail.received.length, await w.states(person.id)]).toMatchObject([1, [{ email: 'sent:1' }]])

    const other = await w.person()
    await w.confirmed([other])
    sent = 0
    await w.deliver('email', thenDeadlock('57P01'))
    expect([mail.received.length, await w.states(other.id)]).toMatchObject([2, [{ email: 'sent:1' }]])
  })
})

describe('only what is still true is sent (FR-NOT-2)', () => {
  const failing = async (w: Awaited<ReturnType<typeof world>>) => {
    provider.react = () => ({ status: 503 })
    await w.deliverAll(['sms'])
    provider.react = () => ({ status: 200 })
    provider.received.length = 0
  }
  test('a time change after the event was cancelled: only the cancellation goes out', async () => {
    const w = await world()
    const person = await w.person()
    const { event, shift } = await w.confirmed([person])
    await w.deliverAll()
    mail.received.length = 0
    await w.moveShift(event.id, shift.id, hoursFromNow(100), hoursFromNow(104))
    await failing(w)
    await w.status(event.id, 'cancelled')
    await w.makeDue()
    await w.deliverAll()
    expect(await w.states(person.id)).toEqual([
      { kind: 'assigned', email: 'sent:1', push: 'skipped:no_device:0' },
      { kind: 'times_changed', email: 'skipped:outdated:0', push: 'skipped:outdated:0', sms: 'skipped:outdated:1' },
      { kind: 'cancelled', email: 'sent:1', push: 'skipped:no_device:0', sms: 'sent:1' },
    ])
    expect(smsTexts()).toEqual([expect.stringMatching(/^Cancelled: Summer Stage\./)])
  })

  test('a shift moved to a time already over: its people hear it, and are not asked to answer', async () => {
    const w = await world()
    const person = await w.person()
    const { event, shift } = await w.confirmed([person])
    await w.deliverAll()
    mail.received.length = 0
    await w.moveShift(event.id, shift.id, hoursFromNow(-6), hoursFromNow(-2))
    await w.deliverAll()
    expect(await w.states(person.id)).toMatchObject([{ kind: 'assigned' }, { kind: 'times_changed', email: 'sent:1', sms: 'sent:1' }])
    const message = await w.run(async (tx) => readMessage(tx, await w.messageOf(person.id), 'push'))
    expect(message.changes).toMatchObject([{ kind: 'times_changed', needsAnswer: false }])
  })

  test('a cancellation still goes out when the event was only restored, not when it was confirmed again', async () => {
    const w = await world()
    const [a, b] = [await w.person(), await w.person()]
    for (const [person, confirmAgain] of [[a, false], [b, true]] as const) {
      const { event } = await w.confirmed([person])
      await w.deliverAll()
      await w.status(event.id, 'cancelled')
      await failing(w)
      await w.status(event.id, 'tentative')
      if (confirmAgain) await w.status(event.id, 'confirmed')
      await w.makeDue()
      await w.deliverAll()
    }
    expect((await w.states(a.id))[1]).toMatchObject({ kind: 'cancelled', email: 'sent:1', sms: 'sent:2' })
    expect(await w.states(b.id)).toMatchObject([{ kind: 'assigned' }, { kind: 'cancelled', email: 'skipped:outdated:0', sms: 'skipped:outdated:1' }, { kind: 'asked_again', email: 'sent:1' }])
    expect(mails().at(-1)).toContain('The event takes place after all. Can you work on this shift?')
  })

  test('a request after the person has answered or was taken off', async () => {
    const w = await world()
    const [answered, taken] = [await w.person(), await w.person()]
    const { event } = await w.confirmed([answered, taken], { inHours: 24 })
    await w.run((tx) => tx.update(shiftAssignments).set({ response: 'accepted', respondedAt: new Date(), respondedBy: answered.id }).where(eq(shiftAssignments.employeeId, answered.id)))
    await w.save(event.id, (tx) => tx.delete(shiftAssignments).where(eq(shiftAssignments.employeeId, taken.id)))
    await w.deliverAll()
    expect(await w.states(answered.id)).toMatchObject([{ kind: 'assigned', email: 'skipped:outdated:0', sms: 'skipped:outdated:0' }])
    expect(await w.states(taken.id)).toMatchObject([{ kind: 'assigned', email: 'skipped:outdated:0' }, { kind: 'removed', email: 'sent:1' }])
  })

  test('new times, names and places are read when it is sent; old ones come from the message', async () => {
    const w = await world()
    const person = await w.person()
    const { event, shift } = await w.confirmed([person], { startsAt: new Date('2031-03-12T17:00Z'), endsAt: new Date('2031-03-12T22:00Z') })
    await w.deliverAll()
    mail.received.length = 0
    await w.save(event.id, async (tx) => {
      await tx.update(eventShifts).set({ startsAt: new Date('2031-03-13T17:00Z'), endsAt: new Date('2031-03-13T22:00Z') }).where(eq(eventShifts.id, shift.id))
      await tx.update(events).set({ locationName: 'City Hall' }).where(eq(events.id, event.id))
    })
    await w.run((tx) => tx.update(events).set({ name: 'Winter Stage' }).where(eq(events.id, event.id)))
    await w.deliverAll()
    const text = Buffer.from(mails()[0]!, 'latin1').toString()
    for (const part of ['Subject: Shift time changed: Winter Stage', 'New: Thu 13 Mar 2031 18:00–23:00', 'Old: Wed 12 Mar 2031 18:00–23:00', 'New place: City Hall', 'Old place: City Park']) expect(text).toContain(part)
    expect(smsTexts()[0]).toBe('Shift time changed for Winter Stage: now Thu 13 Mar 2031 18:00-23:00. New place: City Hall. Please call Vardar Sound: +38970123456')
  })

  test('another time zone: old times stay as they were told', async () => {
    const w = await world()
    const person = await w.person()
    const { event, shift } = await w.confirmed([person], { startsAt: new Date('2031-03-12T17:00Z'), endsAt: new Date('2031-03-12T22:00Z') })
    await w.deliverAll()
    mail.received.length = 0
    await w.save(event.id, async (tx) => {
      await tx.update(events).set({ timeZone: 'Europe/London' }).where(eq(events.id, event.id))
      await tx.update(eventShifts).set({ startsAt: new Date('2031-03-12T18:00Z'), endsAt: new Date('2031-03-12T23:00Z') }).where(eq(eventShifts.id, shift.id))
    })
    await w.deliverAll()
    const text = Buffer.from(mails()[0]!, 'latin1').toString()
    for (const part of ['New: Wed 12 Mar 2031 18:00–23:00 (London time)', 'Old: Wed 12 Mar 2031 18:00–23:00 (Skopje time)']) expect(text).toContain(part)
  })

  test('a deleted shift is named after what it was', async () => {
    const w = await world()
    const person = await w.person()
    const { event, shift } = await w.confirmed([person], { startsAt: new Date('2031-03-12T17:00Z'), endsAt: new Date('2031-03-12T22:00Z') })
    await w.deliverAll()
    await w.save(event.id, (tx) => tx.delete(eventShifts).where(eq(eventShifts.id, shift.id)))
    await w.deliverAll()
    expect(smsTexts()).toEqual(['Shift cancelled at Summer Stage: Wed 12 Mar 2031 18:00-23:00. Questions? Call Vardar Sound: +38970123456'])
  })

  test('a "no" goes to the manager who assigned the person', async () => {
    const w = await world()
    const person = await w.person({ fullName: 'Filip Dimov' })
    const { shift } = await w.confirmed([person])
    await w.run(async (tx) => {
      await tx.update(shiftAssignments).set({ response: 'declined', respondedAt: new Date(), respondedBy: person.id }).where(eq(shiftAssignments.employeeId, person.id))
      const data = JSON.stringify({ employee_id: person.id, changes: [{ shift_id: shift.id, change: 'declined' }] })
      await tx.execute(sql`insert into notifications (company_id, event_id, employee_id, kind, data) values (${w.companyId}, ${shift.eventId}, ${w.owner.employeeId}, 'declined', ${data}::jsonb)`)
    })
    await w.deliverAll()
    expect(await w.states(w.owner.employeeId)).toEqual([{ kind: 'declined', email: 'sent:1', push: 'skipped:no_device:0' }])
    expect(mails()[0]).toContain('Subject: Filip Dimov declined: Summer Stage')
    expect(mails()[0]).toContain(`http://localhost:3000/events/${shift.eventId}`)
  })
})

describe('delivery reports', () => {
  const report = (body: unknown, secret = 'the-secret') => {
    const text = JSON.stringify(body)
    return smsReport(new Request('http://localhost/api/sms/report', { method: 'POST', body: text, headers: { 'x-hub-signature': `sha256=${createHmac('sha256', secret).update(text).digest('hex')}` } }))
  }
  const result = (companyId: string, id: string, groupName = 'UNDELIVERABLE') => ({ callbackData: `${companyId}_${id}`, status: { groupName } })

  test('undelivered becomes failed; one request can hold many, also nonsense and other companies', async () => {
    const [w, other] = [await world(), await world()]
    const [a, b, c] = [await w.person(), await w.person(), await w.person()]
    await w.confirmed([a, b, c], { inHours: 24 })
    await w.deliverAll(['sms'])
    const [idA, idB, idC] = [await w.messageOf(a.id), await w.messageOf(b.id), await w.messageOf(c.id)]
    const response = await report({
      results: [result(w.companyId, idA), result(other.companyId, idB), { callbackData: 'x', status: { groupName: 'EXPIRED' } }, result(w.companyId, idB, 'DELIVERED'), result(w.companyId, idC, 'EXPIRED')],
    })
    expect(response.status).toBe(200)
    expect([await w.states(a.id), await w.states(b.id), await w.states(c.id)]).toMatchObject([[{ sms: 'failed:sms_undelivered:1' }], [{ sms: 'sent:1' }], [{ sms: 'failed:sms_undelivered:1' }]])
  })

  test('a wrong signature changes nothing', async () => {
    const w = await world()
    const person = await w.person()
    await w.confirmed([person], { inHours: 24 })
    await w.deliverAll(['sms'])
    expect((await report({ results: [result(w.companyId, await w.messageOf(person.id))] }, 'guessed')).status).toBe(401)
    expect(await w.states(person.id)).toMatchObject([{ sms: 'sent:1' }])
  })

  test('a report that arrives before "sent" is stored waits for it', async () => {
    const w = await world()
    const person = await w.person()
    await w.confirmed([person], { inHours: 24 })
    const id = await w.messageOf(person.id)
    let reported: Promise<Response> | undefined
    provider.react = async () => {
      reported = report({ results: [result(w.companyId, id)] })
      await new Promise((r) => setTimeout(r, 250)) // the report is now waiting for the row
      return { status: 200 }
    }
    await w.deliver('sms')
    expect((await reported!).status).toBe(200)
    expect(await w.states(person.id)).toMatchObject([{ sms: 'failed:sms_undelivered:1' }])
  })

  test('without a live provider the address does not exist', async () => {
    vi.stubEnv('SMS_PROVIDER', 'off')
    expect((await report({ results: [] })).status).toBe(404)
    vi.stubEnv('SMS_PROVIDER', 'live')
  })
})

test('last_error holds short codes only', async () => {
  const codes = (await asAdmin('select distinct last_error from notification_deliveries where last_error is not null')).map((r) => r.last_error)
  expect(codes.length).toBeGreaterThan(5)
  for (const code of codes) expect(code).toMatch(/^[a-z0-9_]{1,50}$/)
})
