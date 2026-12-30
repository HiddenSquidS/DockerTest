import { beforeAll, describe, expect, test, vi } from 'vitest'
import type { NotificationKind } from '@/db/schema'
import type { Role } from '@/lib/permissions'
import { eventMail } from './mail'
import { headline, namedIn, type Change, type Message } from './message'
import { pushPayload } from './push'
import { namedInSms, smsText } from './sms'
import { plain, smsParts } from './sms-length'

beforeAll(() => {
  vi.stubEnv('APP_URL', 'https://crew.example.com')
  vi.setSystemTime('2027-01-10T12:00:00Z')
})

const skopje = (day: string, from: string, to: string) => ({ startsAt: new Date(`2027-03-${day}T${from}:00+01:00`), endsAt: new Date(`2027-03-${day}T${to}:00+01:00`) })
const asks: NotificationKind[] = ['times_changed', 'assigned', 'asked_again']

const change = (kind: NotificationKind, over: Partial<Change> = {}): Change => ({
  shiftId: 's1', kind, name: 'Set-up', duty: null, was: skopje('12', '08:00', '12:00'), now: skopje('12', '18:00', '23:00'), needsAnswer: asks.includes(kind), ...over,
})
type Over = Partial<Omit<Message, 'person' | 'event' | 'company'>> & { person?: Partial<Message['person']>; event?: Partial<Message['event']>; company?: Partial<Message['company']> }
const message = (changes: Change[], { person, event, company, ...over }: Over = {}): Message => ({
  id: '0b0f4a58-5a5e-4a63-9d3c-0d5f2a1c9e11', companyId: 'c', isUrgent: true, changes, seesEvent: true, upTo: '2027-01-10 12:00:00+00',
  person: { name: 'Ana Ilievska', role: 'employee', email: 'ana@example.com', phone: '+38970200002', hasLogin: true, isActive: true, devices: [], ...person },
  event: { id: 'e1', name: 'Summer Stage', place: { name: 'City Park', address: null }, timeZone: 'Europe/Skopje', ...skopje('12', '20:00', '23:00'), ...event },
  company: { name: 'Company A', phone: '+38970123456', contactEmail: null, timeZone: 'Europe/Skopje', ...company },
  ...over,
})
const noLogin = { person: { hasLogin: false } }
const longLatin = 'International Summer Stage Festival of Wind Orchestras and Friends from Everywhere, tenth edition 2027'
const longCyrillic = 'Меѓународен летен фестивал на дувачки оркестри и пријатели од сите страни, десетто издание 2027'

describe('SMS', () => {
  test('the examples of the tech stack document', () => {
    expect(smsText(message([change('times_changed')]))).toBe('Shift time changed for Summer Stage: now Fri 12 Mar 18:00-23:00. Please answer again: https://crew.example.com/me')
    expect(smsText(message([change('times_changed'), change('times_changed'), change('times_changed')], noLogin))).toBe(
      'Shift time changed for Summer Stage: now Fri 12 Mar 18:00-23:00, + 2 more. Please call Company A: +38970123456',
    )
  })

  test('each kind, with the times that matter', () => {
    expect(smsText(message([change('cancelled')]))).toBe('Cancelled: Summer Stage. You do not have to come Fri 12 Mar 08:00-12:00. See https://crew.example.com/me')
    expect(smsText(message([change('cancelled', { now: undefined })], noLogin))).toBe('Shift cancelled at Summer Stage: Fri 12 Mar 08:00-12:00. Questions? Call Company A: +38970123456')
    expect(smsText(message([change('assigned', { was: undefined })]))).toBe('Can you work at Summer Stage, Fri 12 Mar 18:00-23:00? Please answer: https://crew.example.com/me')
    expect(smsText(message([change('asked_again')], noLogin))).toBe('We ask again: can you work at Summer Stage, Fri 12 Mar 18:00-23:00? Please call Company A: +38970123456')
  })

  test('the most important change comes first, whatever its place in the list', () => {
    expect(smsText(message([change('location_changed'), change('cancelled', { was: skopje('14', '09:00', '10:00'), now: undefined })]))).toMatch(/^Shift cancelled at Summer Stage: Sun 14 Mar 09:00-10:00, \+ 1 more\./)
  })

  test('new times and a new place: both are said, and the place is cut before it is dropped', () => {
    const moved = (place: string, over: Over = {}, old: Message['oldPlace'] = { name: 'City Park', address: null }) => {
      const text = smsText(message([change('times_changed'), change('location_changed')], { oldPlace: old, ...over, event: { place: { name: place, address: 'Main street 1' }, ...over.event } }))
      const { basic, parts } = smsParts(text)
      expect([text, parts]).toEqual([text, basic ? 1 : 2])
      return text
    }
    expect(moved('City Hall')).toBe('Shift time changed for Summer Stage: now Fri 12 Mar 18:00-23:00. New place: City Hall. Please answer again: https://crew.example.com/me')
    expect(moved('City Hall', { event: { name: longLatin } })).toMatch(/^Shift time changed for Intern.*\.\.\.: now Fri 12 Mar 18:00-23:00\. New place: City Hall\. Please answer again: /)
    expect(moved(longLatin)).toMatch(/^Shift time changed: now Fri 12 Mar 18:00-23:00\. New place: Internation.*\.\.\.\. Please answer again: https:\/\/crew\.example\.com\/me$/)
    expect(moved('Градски парк')).toContain('New place: Градски парк.')
    expect(moved('City Hall', {}, { name: 'City Hall', address: null })).toContain('New place: City Hall, Main street 1.') // only the address is new
    expect(smsText(message([change('times_changed'), change('assigned')], { oldPlace: { name: 'City Hall', address: null }, event: { place: { name: 'Fort', address: null } } }))).toContain(', + 1 more. New place: Fort. ')
    vi.stubEnv('APP_URL', `https://${'a'.repeat(60)}.example.com`)
    expect(moved('City Hall')).toMatch(/^Shift time changed: now Fri 12 Mar 18:00-23:00\.( New place: City H.*)? Please answer again: https:/)
    vi.stubEnv('APP_URL', 'https://crew.example.com')
  })

  test('a new place the person does not know is named whatever the message is about, on every channel', () => {
    for (const kind of ['cancelled', 'times_changed', 'assigned', 'asked_again', 'removed', 'location_changed'] as const) {
      const moved = message([change(kind), change('assigned', { shiftId: 's2' })], { oldPlace: { name: 'City Park', address: null }, event: { place: { name: 'Fort', address: 'Hill 1' } } })
      if (kind !== 'removed' && kind !== 'location_changed') expect([kind, smsText(moved)]).toEqual([kind, expect.stringMatching(/, \+ 1 more[.?] New place: Fort\. /)])
      expect([kind, pushPayload(moved).notification.body]).toEqual([kind, expect.stringContaining('Fort')])
      expect([kind, eventMail(moved).text]).toEqual([kind, expect.stringMatching(/New place: Fort, Hill 1\nOld place: City Park/)])
    }
    const address = message([change('location_changed')], { oldPlace: { name: 'Fort', address: 'Gate 1' }, event: { place: { name: 'Fort', address: 'Gate 2' } } })
    expect(pushPayload(address).notification.body).toContain('Fort, Gate 2')
  })

  test('what a push or SMS says: the first shift, not "+ 1 more", a place only if it names it, and nothing if the new place did not fit', () => {
    const two = [change('times_changed'), change('times_changed', { shiftId: 's2' })]
    expect(namedIn(message(two))).toEqual({ shifts: ['s1'], place: false })
    expect(namedIn(message([...two, change('location_changed', { shiftId: 's3' })], { oldPlace: { name: 'Fort', address: null } }))).toEqual({ shifts: ['s1'], place: true })
    expect(namedIn(message([change('location_changed')], { oldPlace: { name: 'Fort', address: null } }))).toEqual({ shifts: [], place: true }) // no word about times
    expect(namedIn(message([change('cancelled'), change('cancelled', { shiftId: 's2' })])).shifts).toEqual(['s1', 's2']) // the whole event
    expect(namedIn(message([change('cancelled', { now: undefined }), change('cancelled', { shiftId: 's2', now: undefined })])).shifts).toEqual(['s1'])
    const moved = message(two, { oldPlace: { name: 'City Hall', address: null } })
    expect(namedInSms(moved)).toEqual({ shifts: ['s1'], place: true })
    vi.stubEnv('APP_URL', `https://${'a'.repeat(75)}.example.com`)
    expect([smsText(moved), namedInSms(moved)]).toEqual([expect.not.stringContaining('City Park'), { shifts: [], place: false }])
    vi.stubEnv('APP_URL', 'https://crew.example.com')
  })

  test('an event that takes place after all says so', () => {
    const back = [change('asked_again', { restored: true })]
    expect(smsText(message(back))).toBe('Summer Stage takes place after all. Can you work Fri 12 Mar 18:00-23:00? Please answer: https://crew.example.com/me')
    expect(pushPayload(message(back)).notification.title).toBe('Event takes place after all: can you work?')
    expect(eventMail(message(back))).toMatchObject({ subject: 'Takes place after all: Summer Stage', text: expect.stringContaining('The event takes place after all. Can you work on this shift?') })
  })

  test('a shift that only gets longer while it runs needs no answer', () => {
    expect(smsText(message([change('times_changed', { needsAnswer: false })]))).toMatch(/\. See https:\/\/crew\.example\.com\/me$/)
  })

  const names = ['X', 'Summer Stage', longLatin, 'Šabački “Čivijaški” vašar – Đorđe’s “big” night, open air at the old fortress', 'Летен фестивал', longCyrillic, 'Ѓорѓи Ќосев – концерт', 'Tools {event} & <b>'.repeat(5), '€[]{}~'.repeat(20)]
  const companies = [{}, { name: 'International Event Equipment and Services Company of Skopje' }, { name: 'Вардар Саунд' }]
  test('always fits: one part, or two if the name is Cyrillic; times and the way to answer are never cut', () => {
    for (const name of names)
      for (const company of companies)
        for (const hasLogin of [true, false])
          for (const kind of ['cancelled', 'times_changed', 'assigned', 'asked_again'] as const)
            for (const timeZone of ['Europe/Skopje', 'America/Argentina/Buenos_Aires']) {
              const text = smsText(message([change(kind), change('assigned'), change('assigned')], { event: { name, timeZone }, person: { hasLogin }, company }))
              const { basic, parts } = smsParts(text)
              expect([text, parts]).toEqual([text, basic ? 1 : expect.toSatisfy((n: number) => n <= 2)])
              if (!/\p{Script=Cyrillic}/u.test(name)) expect([text, basic]).toEqual([text, true])
              expect(text).toMatch(/Fri 12 Mar \d\d:00-\d\d:00/)
              expect(text.endsWith(hasLogin ? 'https://crew.example.com/me' : '+38970123456')).toBe(true)
            }
  })
  test('Cyrillic names stay as typed when they fit', () => {
    expect(smsText(message([change('assigned')], { event: { name: 'Ѓорѓи Ќосев – концерт' } }))).toContain('Ѓорѓи Ќосев - концерт')
  })
  test('a very long server address: shorter texts, never an error', () => {
    vi.stubEnv('APP_URL', `https://${'a'.repeat(90)}.example.com`)
    expect(smsText(message([change('times_changed')]))).toMatch(/^Your shifts have changed\. Please answer again: https:.*\/me$/)
    vi.stubEnv('APP_URL', `https://${'a'.repeat(60)}.example.com`)
    expect(smsText(message([change('times_changed')], { event: { name: longLatin } }))).toMatch(/^Shift time changed: now Fri 12 Mar 18:00-23:00\. Please answer again: https:/)
    vi.stubEnv('APP_URL', 'https://crew.example.com')
  })
  test('plain() replaces what would halve the length and keeps the rest', () => {
    expect(plain('Žeđ, “Café” – 18:00–23:00…\u202f€')).toBe('Zed, "Café" - 18:00-23:00... €')
    expect(plain('Ѐ Ѓ Ќ й ѝ')).toBe('Ѐ Ѓ Ќ й ѝ')
  })
  test('another time zone than the company is named', () => {
    expect(smsText(message([change('assigned')], { event: { timeZone: 'Europe/London' } }))).toContain('Fri 12 Mar 17:00-22:00 (London time)')
  })
})

describe('push', () => {
  test('title, short text, tag and full address', () => {
    expect(pushPayload(message([change('times_changed'), change('assigned')]))).toEqual({
      web_push: 8030,
      notification: {
        title: 'Shift time changed', body: 'Summer Stage: now Fri 12 Mar 18:00–23:00, + 1 more. Please answer again.',
        tag: '0b0f4a58-5a5e-4a63-9d3c-0d5f2a1c9e11', navigate: 'https://crew.example.com/me/events/e1',
      },
    })
  })
  test('addresses: My shifts when no longer on the event; the event page for managers', () => {
    expect(pushPayload(message([change('removed')], { seesEvent: false })).notification.navigate).toBe('https://crew.example.com/me')
    const saidNo = (role: Role) => pushPayload(message([change('declined', { was: undefined })], { person: { role }, declinedBy: 'Filip Dimov' })).notification
    const declined = saidNo('manager')
    expect(declined).toMatchObject({ title: 'Filip Dimov declined', body: 'Summer Stage: Fri 12 Mar 18:00–23:00', navigate: 'https://crew.example.com/events/e1' })
    expect(saidNo('employee').navigate).toBe('https://crew.example.com/team/events/e1') // a team leader
  })
  test('new times do not hide a new place', () => {
    const moved = message([change('times_changed'), change('location_changed'), change('assigned')], { oldPlace: { name: 'City Hall', address: null } })
    expect(pushPayload(moved).notification.body).toBe('Summer Stage: now Fri 12 Mar 18:00–23:00, + 1 more. New place: City Park. Please answer again.')
  })
  test('a new place names the place', () => {
    expect(pushPayload(message([change('location_changed')])).notification).toMatchObject({ title: 'New place', body: 'Summer Stage is now at City Park' })
  })
  test('never longer than a push service takes', () => {
    const payload = pushPayload(message([change('times_changed')], { event: { name: longCyrillic.repeat(50) } }))
    expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThan(3993)
  })
})

describe('email', () => {
  test('lists everything that changed, with old and new times and places', () => {
    const { subject, text, html } = eventMail(
      message([change('times_changed', { duty: 'Sound' }), change('times_changed', { name: 'Show' }), change('assigned', { name: 'Load-out', was: undefined }), change('removed', { name: 'Drive' })], {
        event: { place: { name: 'City Hall', address: 'Main street 1' } }, oldPlace: { name: 'City Park', address: null },
      }),
    )
    expect(subject).toBe('Shift time changed: Summer Stage')
    expect(text).toBe(`Summer Stage

Hello Ana Ilievska,

The time of these shifts has changed:

- Set-up
  New: Fri 12 Mar 18:00–23:00
  Old: Fri 12 Mar 08:00–12:00
  Your job: Sound

- Show
  New: Fri 12 Mar 18:00–23:00
  Old: Fri 12 Mar 08:00–12:00

You are asked to work on this shift:

- Load-out
  Fri 12 Mar 18:00–23:00

You are no longer on this shift:

- Drive
  Fri 12 Mar 08:00–12:00

Event: Fri 12 Mar 20:00–23:00
New place: City Hall, Main street 1
Old place: City Park

An earlier yes does not count for a new time, so please answer again.

Answer in the app: https://crew.example.com/me/events/e1

Questions? Call Company A: +389 70 123 456

Times are local time at the event (Europe/Skopje).
`)
    for (const line of ['Load-out', 'New: Fri 12 Mar 18:00–23:00', 'City Park', 'https://crew.example.com/me/events/e1']) expect(html).toContain(line)
  })
  test('without a login: no link, but the phone number', () => {
    const { text, html } = eventMail(message([change('assigned')], noLogin))
    expect(text).toContain('Please call Company A to say yes or no: +389 70 123 456')
    expect(text + html).not.toMatch(/href|crew\.example\.com/)
  })
  test('a cancelled event and a cancelled shift read differently', () => {
    expect(eventMail(message([change('cancelled')]))).toMatchObject({ subject: 'Cancelled: Summer Stage', text: expect.stringContaining('This event is cancelled.') })
    expect(eventMail(message([change('cancelled', { now: undefined })]))).toMatchObject({ subject: 'Shift cancelled: Summer Stage', text: expect.stringContaining('This shift is cancelled.') })
  })
  test('times are on the clock of the event', () => {
    expect(eventMail(message([change('assigned')], { event: { timeZone: 'Asia/Tokyo' } })).text).toMatch(/Sat 13 Mar 02:00–07:00[^]*\(Asia\/Tokyo\)/)
  })
  test('after a move to another time zone, old and new times each name their clock', () => {
    const was = { ...skopje('12', '18:00', '23:00'), oldTimeZone: 'Europe/Skopje' }
    const now = { startsAt: new Date('2027-03-12T18:00Z'), endsAt: new Date('2027-03-12T23:00Z') }
    const event = { event: { timeZone: 'Europe/London' } }
    expect(eventMail(message([change('times_changed', { was, now })], event)).text).toContain('New: Fri 12 Mar 18:00–23:00 (London time)\n  Old: Fri 12 Mar 18:00–23:00 (Skopje time)')
    expect(eventMail(message([change('removed', { was, now: undefined })], event)).text).toContain('Fri 12 Mar 18:00–23:00 (Skopje time)')
    expect(smsText(message([change('cancelled', { was, now: undefined })], event))).toContain('Shift cancelled at Summer Stage: Fri 12 Mar 18:00-23:00.')
  })
  test('to a manager: who said no, and what can be done', () => {
    const { subject, text } = eventMail(message([change('declined', { was: undefined })], { person: { role: 'owner' }, declinedBy: 'Filip Dimov' }))
    expect(subject).toBe('Filip Dimov declined: Summer Stage')
    expect(text).toContain('Open the event: https://crew.example.com/events/e1')
    expect(text).not.toContain('Questions?')
  })
  test('what people typed is text, not HTML, and a subject is one line', () => {
    const { subject, html } = eventMail(message([change('assigned', { name: '<img src=x onerror=alert(1)>' })], { event: { name: 'A\r\nBcc: x@example.com <b>&"' } }))
    expect(html).not.toMatch(/<img|<b>/)
    expect(html).toContain('&#60;img')
    expect(subject).toBe('New shift: A Bcc: x@example.com <b>&"')
  })
})

test('backticks normalize to GSM-7 and asked_again shares priority tier with assigned', () => {
  expect(plain('Rock `n` Roll')).toBe("Rock 'n' Roll")
  expect(smsParts(plain('Rock `n` Roll')).basic).toBe(true)
  const sooner = change('asked_again', { shiftId: 's1', now: skopje('12', '10:00', '12:00') })
  const later = change('assigned', { shiftId: 's2', now: skopje('20', '10:00', '12:00') })
  expect(headline(message([sooner, later])).first.shiftId).toBe('s1')
})
