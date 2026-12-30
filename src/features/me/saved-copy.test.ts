import { expect, test, vi } from 'vitest'
import { forgetCopy, isUsable } from './saved-copy'
import { ownShifts, type MyEvent } from './types'

const copy = { person: 'ana', savedAt: '2027-03-01T10:00:00.000Z', company: { name: 'x', phone: '+38970111222' }, events: [] }
const day = 24 * 60 * 60 * 1000
const saved = Date.parse(copy.savedAt)

test('a saved copy is shown for 14 days, and only to the person it belongs to', () => {
  expect(isUsable(copy, 'ana', saved + 13.9 * day)).toBe(true)
  expect(isUsable(copy, 'ana', saved + 14 * day)).toBe(false)
  expect(isUsable(copy, 'ben', saved)).toBe(false)
  expect(isUsable(copy, null, saved)).toBe(false)
})

test('at sign-out the messages still shown on the phone go too, also if storing is blocked', async () => {
  const closed: string[] = []
  const shown = ['Shift time changed', 'Event cancelled'].map((title) => ({ close: () => closed.push(title) }))
  vi.stubGlobal('window', { caches: { delete: () => Promise.reject(new Error('blocked')) } })
  vi.stubGlobal('navigator', { serviceWorker: { getRegistration: async () => ({ getNotifications: async () => shown }) } })
  await forgetCopy()
  expect(closed).toEqual(['Shift time changed', 'Event cancelled'])
  for (const without of [{}, { serviceWorker: { getRegistration: async () => undefined } }]) {
    vi.stubGlobal('navigator', without)
    await expect(forgetCopy()).resolves.toBeUndefined()
  }
  vi.unstubAllGlobals()
})

test('own shifts: soonest first, without those that ended since the copy was saved; cancelled ones stay', () => {
  const event = (id: string, cancelled: boolean, shifts: [string, string, boolean][]): MyEvent => ({
    id, cancelled, name: id, place: 'x', address: null, timeZone: 'Europe/Skopje', startsAt: '', endsAt: '', gearOutAt: '', gearBackAt: '', notes: null, gear: [],
    shifts: shifts.map(([startsAt, endsAt, own]) => ({ id: startsAt, name: startsAt, startsAt, endsAt, crew: [], mine: own ? { answer: 'pending', duty: null, again: null, oldStartsAt: null, oldEndsAt: null } : null })),
  })
  const events = [
    event('festival', false, [['2027-03-05T08:00:00.000Z', '2027-03-05T12:00:00.000Z', true], ['2027-03-02T08:00:00.000Z', '2027-03-02T12:00:00.000Z', true], ['2027-03-09T08:00:00.000Z', '2027-03-09T12:00:00.000Z', false]]),
    event('off', true, [['2027-03-01T08:00:00.000Z', '2027-03-01T12:00:00.000Z', true]]),
  ]
  expect(ownShifts(events, Date.parse('2027-03-03T00:00:00Z')).map((s) => s.name)).toEqual(['2027-03-01T08:00:00.000Z', '2027-03-05T08:00:00.000Z'])
})
