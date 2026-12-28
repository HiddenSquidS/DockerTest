import { describe, expect, it } from 'vitest'
import { readFilter, shiftMonth } from './filter'
import { fullRange, shortRange, typedRange } from './format'
import { readNewTimes, type NewTimes } from './times'

const now = new Date('2027-01-10T12:00Z')
const usual = { prepMinutes: 120, returnMinutes: 60 }
const evening: NewTimes = { timeZone: 'Europe/Skopje', start: { local: '2027-03-12T20:00' }, end: { local: '2027-03-12T23:00' }, gearOut: null, gearBack: null }
const problems = (change: Partial<NewTimes>) => readNewTimes({ ...evening, ...change }, usual, now).problems

describe('times of a new event', () => {
  it('works out gear times from the company, unless they are given', () => {
    expect(readNewTimes(evening, usual, now).times).toMatchObject({ gearOut: new Date('2027-03-12T17:00Z'), gearBack: new Date('2027-03-12T23:00Z') })
    expect(readNewTimes({ ...evening, gearOut: { local: '2027-03-12T08:00' } }, usual, now).times).toMatchObject({ gearOut: new Date('2027-03-12T07:00Z'), gearBack: new Date('2027-03-12T23:00Z') })
  })
  it('names each time that is wrong', () => {
    expect(problems({ start: { local: 'T20:00' }, end: { local: '' } })).toEqual([{ key: 'start', code: 'invalid' }, { key: 'end', code: 'invalid' }])
    expect(problems({ end: { local: '2027-03-12T20:00' } })).toEqual([{ key: 'end', code: 'event_times_order' }])
    expect(problems({ gearOut: { local: '2027-03-12T20:01' }, gearBack: { local: '2027-03-12T22:00' } })).toEqual([{ key: 'gearOut', code: 'event_times_order' }, { key: 'gearBack', code: 'event_times_order' }])
    expect(problems({ start: { local: '2027-03-28T02:30' }, end: { local: '2027-03-28T05:00' } })).toEqual([{ key: 'start', code: 'local_time_missing' }])
    expect(problems({ start: { local: '2027-10-31T01:00' }, end: { local: '2027-10-31T02:30' } })).toEqual([{ key: 'end', code: 'local_time_twice' }])
  })
  it('refuses an event whose gear would already be back', () => {
    expect(problems({ start: { local: '2027-01-09T20:00' }, end: { local: '2027-01-09T23:00' } })).toEqual([{ key: 'end', code: 'gear_back_in_past' }])
    expect(problems({ start: { local: '2027-01-09T20:00' }, end: { local: '2027-01-09T23:00' }, gearBack: { local: '2027-01-10T09:00' } })).toEqual([{ key: 'gearBack', code: 'gear_back_in_past' }])
  })
})

describe('times as text', () => {
  const [from, to] = [new Date('2031-01-09T15:30Z'), new Date('2031-01-13T19:30Z')]
  it('name the year once, or not at all', () => {
    expect(fullRange(from, to, 'Europe/Skopje')).toBe('Thu 9 Jan 16:30 – Mon 13 Jan 2031 20:30')
    expect(shortRange(from, to, 'Europe/Skopje')).toBe('Thu 9 Jan 16:30 – Mon 13 Jan 20:30')
    expect(fullRange(new Date('2030-12-31T19:00Z'), new Date('2031-01-01T01:00Z'), 'Europe/Skopje')).toBe('Tue 31 Dec 2030 20:00 – Wed 1 Jan 2031 02:00')
  })
  it('are empty while half typed', () => {
    expect(typedRange({ from: { local: '2031-01-09T16:30' }, to: { local: 'T20:30' } })).toBe('')
    expect(typedRange({ from: { local: '2031-01-09T16:30' }, to: { local: '2031-01-09T20:30' } })).toBe('Thu 9 Jan 2031 16:30–20:30')
  })
})

describe('the address of the events page', () => {
  it('falls back to the ordinary list when it makes no sense', () => {
    expect(readFilter({ view: 'week', month: '2027-13', page: '-3', cancelled: 'yes' })).toEqual({ view: 'upcoming', search: '', cancelled: false, page: 1, month: undefined })
    expect(readFilter({ view: 'month', month: '2027-02', q: ' jazz ', cancelled: '1' })).toEqual({ view: 'month', search: 'jazz', cancelled: true, page: 1, month: '2027-02' })
  })
  it('steps over the end of a year', () => {
    expect([shiftMonth('2026-12', 1), shiftMonth('2027-01', -1)]).toEqual(['2027-01', '2026-12'])
  })
})
