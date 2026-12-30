import { describe, expect, test } from 'vitest'
import { changeEnd, changeStart, timesOf, untouched, type TypedTimes } from './new-times'

const zone = 'Europe/Skopje'
const company = { prepMinutes: 120, returnMinutes: 60 }
const now = (typed: TypedTimes) => timesOf(typed, zone, company)
/** Sets the date or time of a field, as DateTimeInput passes it on */
const set = (typed: TypedTimes, field: 'start' | 'end', change: { date?: string; time?: string }) => {
  const [date = '', time = ''] = now(typed)[field].local.split('T')
  const [d, t] = [change.date ?? date, change.time ?? time]
  return (field === 'start' ? changeStart : changeEnd)(typed, { local: d || t ? `${d}T${t}` : '' })
}
/** A date typed on the keyboard: the browser passes on every year on the way */
const type = (typed: TypedTimes, field: 'start' | 'end', date: string) =>
  ['000', '00', '0', ''].reduce((at, zeros) => set(at, field, { date: zeros + date.slice(0, 4 - zeros.length) + date.slice(4) }), typed)
const shown = (typed: TypedTimes) => [now(typed).start.local, now(typed).end.local]

describe('the end of a new event', () => {
  test('follows the start by three hours, also while nobody has chosen a date', () => {
    expect(shown(untouched)).toEqual(['T20:00', 'T23:00'])
    expect(shown(set(untouched, 'start', { time: '22:30' }))).toEqual(['T22:30', 'T01:30'])
    const dated = type(untouched, 'start', '2027-03-12')
    expect(shown(dated)).toEqual(['2027-03-12T20:00', '2027-03-12T23:00'])
    expect(shown(set(dated, 'start', { time: '18:30' }))).toEqual(['2027-03-12T18:30', '2027-03-12T21:30'])
    expect(shown(set(dated, 'start', { time: '22:30' }))).toEqual(['2027-03-12T22:30', '2027-03-13T01:30'])
  })
  test('typed before the start, it stays', () => {
    expect(shown(type(type(untouched, 'end', '2027-03-14'), 'start', '2027-03-12'))).toEqual(['2027-03-12T20:00', '2027-03-14T23:00'])
  })
  test('a time chosen before the date stays, and gets the date', () => {
    const times = (from: string, to: string) => set(set(set(untouched, 'start', { time: from }), 'end', { time: to }), 'start', { date: '2027-04-20' })
    expect(shown(times('17:00', '21:00'))).toEqual(['2027-04-20T17:00', '2027-04-20T21:00'])
    expect(shown(times('10:00', '14:00'))).toEqual(['2027-04-20T10:00', '2027-04-20T14:00'])
    expect(shown(times('20:00', '02:00'))).toEqual(['2027-04-20T20:00', '2027-04-21T02:00'])
  })
  test('what was typed stays when the start changes, even if the start is later then', () => {
    const typed = set(set(set(untouched, 'start', { date: '2027-03-12' }), 'end', { date: '2027-03-14' }), 'end', { time: '12:00' })
    expect(shown(type(typed, 'start', '2027-03-19'))).toEqual(['2027-03-19T20:00', '2027-03-14T12:00'])
  })
  test('emptied, it stays empty until the start changes', () => {
    const emptied = set(set(untouched, 'start', { date: '2027-03-12' }), 'end', { date: '' })
    expect(shown(emptied)[1]).toBe('T23:00')
    expect(shown(set(emptied, 'start', { date: '2027-03-13' }))[1]).toBe('2027-03-13T23:00')
  })
  test('an emptied start leaves the end as it was', () => {
    const dated = set(untouched, 'start', { date: '2027-03-12' })
    expect(shown(set(dated, 'start', { date: '' }))).toEqual(['T20:00', '2027-03-12T23:00'])
    expect(shown(set(set(dated, 'start', { date: '' }), 'start', { time: '' }))).toEqual(['', '2027-03-12T23:00'])
  })
  test('which of two equal clock times was meant holds only for that night', () => {
    const chosen = changeEnd(set(set(untouched, 'start', { date: '2027-10-30' }), 'end', { time: '02:30' }), { local: '2027-10-31T02:30', which: 'later' })
    expect(now(chosen).end).toEqual({ local: '2027-10-31T02:30', which: 'later' })
    expect(now(set(chosen, 'start', { date: '2027-10-29' })).end.which).toBeUndefined()
  })
})

describe('gear times of a new event', () => {
  const dated = { ...set(untouched, 'start', { date: '2027-03-12' }), gear: {} }
  const gear = (typed: TypedTimes) => [now(typed).gearOut?.local, now(typed).gearBack?.local]
  test('are the usual ones until they are set, also when the start or the end changes', () => {
    expect(gear({ ...dated, gear: null })).toEqual([undefined, undefined])
    expect(gear(dated)).toEqual(['2027-03-12T18:00', '2027-03-13T00:00'])
    expect(gear(set(dated, 'end', { time: '22:00' }))).toEqual(['2027-03-12T18:00', '2027-03-12T23:00'])
    expect(gear({ ...untouched, gear: {} })).toEqual(['T20:00', 'T23:00'])
  })
  test('that were set stay', () => {
    const typed = { ...dated, gear: { out: { local: '2027-03-11T08:00' } } }
    expect(gear(type(typed, 'start', '2027-03-13'))).toEqual(['2027-03-11T08:00', '2027-03-14T00:00'])
  })
})
