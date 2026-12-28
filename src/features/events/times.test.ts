import { describe, expect, test } from 'vitest'
import type { LocalTime } from '@/lib/local-time'
import { toInstant } from '@/lib/time'
import { happened, leftAlready, outsideGearTimes, proposeEdit, proposeMove, readTimes, toInput, usualGearTimes, type EventPlan, type FormTimes, type PlanItem } from './times'

const zone = 'Europe/Skopje' // 2027: forward 28 March 02:00, back 31 October 03:00
const at = (local: string, tz = zone) => toInstant(local, tz, 'earlier').toISOString().replace('Z', '000Z')
const l = (local: string): LocalTime => ({ local })
const item = (key: string, from: string, to: string): PlanItem => ({ key, kind: key.startsWith('shift') ? 'shift' : 'unit', ids: [key], name: key, from: at(from), to: at(to) })

const plan = (over: Partial<EventPlan> = {}): EventPlan => ({
  eventId: 'e', version: 1, status: 'confirmed', timeZone: zone, hasGear: true,
  start: at('2027-06-11T18:00'), end: at('2027-06-13T23:00'), gearOut: at('2027-06-11T08:00'), gearBack: at('2027-06-14T10:00'), items: [], ...over,
})
const before = new Date(at('2027-06-01T12:00'))
const during = new Date(at('2027-06-12T12:00')) // the gear is out, the event is running
const none = new Set<string>()
const spans = (t: FormTimes, key: string) => [t.items[key]!.from.local, t.items[key]!.to.local]

describe('move event', () => {
  test('everything moves by the same amount', () => {
    const p = plan({ items: [item('shift1', '2027-06-11T08:00', '2027-06-11T12:00'), item('pa', '2027-06-10T09:00', '2027-06-12T09:00')] })
    const t = proposeMove(p, l('2027-06-18T19:30'), zone, before, none)
    expect([t.gearOut, t.start, t.end, t.gearBack].map((x) => x.local)).toEqual(['2027-06-18T09:30', '2027-06-18T19:30', '2027-06-21T00:30', '2027-06-21T11:30'])
    expect(spans(t, 'shift1')).toEqual(['2027-06-18T09:30', '2027-06-18T13:30'])
    expect(spans(t, 'pa')).toEqual(['2027-06-17T10:30', '2027-06-19T10:30'])
  })

  test('by a week over a clock change: an 08:00 shift stays at 08:00', () => {
    const p = plan({ start: at('2027-03-26T18:00'), end: at('2027-03-26T23:00'), gearOut: at('2027-03-26T08:00'), gearBack: at('2027-03-27T01:00'), items: [item('shift1', '2027-03-26T08:00', '2027-03-26T12:00')] })
    const t = proposeMove(p, l('2027-04-02T18:00'), zone, new Date(at('2027-03-01T00:00')), none)
    expect(spans(t, 'shift1')).toEqual(['2027-04-02T08:00', '2027-04-02T12:00'])
  })

  test('a time that lands where the clocks repeat or skip is asked for, not guessed', () => {
    const p = plan({ start: at('2027-10-23T20:00'), end: at('2027-10-24T02:30'), gearOut: at('2027-10-23T20:00'), gearBack: at('2027-10-24T02:30') })
    const t = proposeMove(p, l('2027-10-30T20:00'), zone, before, none)
    expect(t.end).toEqual({ local: '2027-10-31T02:30' })
    const { problems } = readTimes(p, toInput(p, t, zone, []), before)
    expect(problems.map((x) => [x.key, x.code])).toEqual([['end', 'local_time_twice'], ['gearBack', 'local_time_twice']])
  })

  test('what has already happened stays: gear that is out, a started shift, a finished line', () => {
    const p = plan({
      items: [
        item('shift-over', '2027-06-11T08:00', '2027-06-11T12:00'), item('shift-running', '2027-06-12T08:00', '2027-06-12T20:00'), item('shift-ahead', '2027-06-13T08:00', '2027-06-13T20:00'),
        item('line-over', '2027-06-11T08:00', '2027-06-12T08:00'), item('line-out', '2027-06-12T08:00', '2027-06-13T08:00'), item('line-ahead', '2027-06-13T08:00', '2027-06-14T08:00'),
      ],
    })
    expect(p.items.map((i) => happened(i, during))).toEqual(['over', 'started', null, 'over', 'out', null])
    const t = proposeMove(p, l('2027-06-12T18:00'), zone, during, none) // one day later
    expect([t.gearOut.local, t.gearBack.local]).toEqual(['2027-06-11T08:00', '2027-06-15T10:00'])
    expect(spans(t, 'shift-over')).toEqual(['2027-06-11T08:00', '2027-06-11T12:00'])
    expect(spans(t, 'shift-running')).toEqual(['2027-06-12T08:00', '2027-06-12T20:00'])
    expect(spans(t, 'shift-ahead')).toEqual(['2027-06-14T08:00', '2027-06-14T20:00'])
    expect(spans(t, 'line-over')).toEqual(['2027-06-11T08:00', '2027-06-12T08:00'])
    expect(spans(t, 'line-out')).toEqual(['2027-06-12T08:00', '2027-06-14T08:00'])
    expect(spans(t, 'line-ahead')).toEqual(['2027-06-14T08:00', '2027-06-15T08:00'])

    const ticked = proposeMove(p, l('2027-06-12T18:00'), zone, during, new Set(['shift-running', 'line-over']))
    expect(spans(ticked, 'shift-running')).toEqual(['2027-06-13T08:00', '2027-06-13T20:00'])
    expect(spans(ticked, 'line-over')).toEqual(['2027-06-12T08:00', '2027-06-13T08:00'])
    expect(spans(ticked, 'shift-over')).toEqual(['2027-06-11T08:00', '2027-06-11T12:00'])
  })

  test('an event without gear has none that is out', () => {
    expect(proposeMove(plan({ hasGear: false }), l('2027-06-12T18:00'), zone, during, none).gearOut.local).toBe('2027-06-12T08:00')
  })

  test('a new zone keeps clock times and moves the moments; what happened keeps its moment', () => {
    const p = plan({ items: [item('shift1', '2027-06-13T08:00', '2027-06-13T12:00')] })
    const early = proposeMove(p, l('2027-06-11T18:00'), 'Europe/London', before, none)
    expect([early.gearOut.local, early.end.local, ...spans(early, 'shift1')]).toEqual(['2027-06-11T08:00', '2027-06-13T23:00', '2027-06-13T08:00', '2027-06-13T12:00'])
    const { changes, problems } = readTimes(p, toInput(p, early, 'Europe/London', ['shift1']), before)
    expect(problems).toEqual([])
    expect(changes.start?.toISOString()).toBe('2027-06-11T17:00:00.000Z') // 18:00 in London, an hour later than in Skopje
    const late = proposeMove(p, l('2027-06-11T18:00'), 'Europe/London', during, none)
    expect(late.gearOut.local).toBe('2027-06-11T07:00') // the same moment, on the new clock
    expect(readTimes(p, toInput(p, late, 'Europe/London', []), during).changes.gearOut).toBeUndefined()
  })
})

describe('edit times', () => {
  const p = plan({
    items: [
      item('shift-whole', '2027-06-11T08:00', '2027-06-14T10:00'), item('shift-own', '2027-06-12T08:00', '2027-06-12T12:00'),
      item('spare', '2027-06-12T09:15', '2027-06-14T10:00'), item('pa', '2027-06-10T08:00', '2027-06-11T09:00'),
    ],
  })
  const typed = { start: l('2027-06-11T18:00'), end: l('2027-06-13T23:00') }

  test('gear times follow by the same amount; only shifts and lines equal to them follow', () => {
    const t = proposeEdit(p, { start: l('2027-06-11T17:00'), end: l('2027-06-14T01:00') }, before, none)
    expect([t.gearOut.local, t.gearBack.local]).toEqual(['2027-06-11T07:00', '2027-06-14T12:00'])
    expect(t.follow).toEqual(['shift-whole', 'spare'])
    expect(spans(t, 'shift-whole')).toEqual(['2027-06-11T07:00', '2027-06-14T12:00'])
    expect(spans(t, 'spare')).toEqual(['2027-06-12T09:15', '2027-06-14T12:00'])
    expect(spans(t, 'shift-own')).toEqual(['2027-06-12T08:00', '2027-06-12T12:00'])
  })
  test('one that was unticked stays, and is still listed', () => {
    const t = proposeEdit(p, { ...typed, end: l('2027-06-14T01:00') }, before, new Set(['spare']))
    expect(t.follow).toEqual(['shift-whole', 'spare'])
    expect(spans(t, 'spare')).toEqual(['2027-06-12T09:15', '2027-06-14T10:00'])
  })
  test('gear that is out keeps its time when the start changes; a typed time always wins', () => {
    expect(proposeEdit(p, { ...typed, start: l('2027-06-12T18:00') }, during, none).gearOut.local).toBe('2027-06-11T08:00')
    expect(proposeEdit(p, { ...typed, gearBack: l('2027-06-15T10:00') }, before, none)).toMatchObject({ gearBack: l('2027-06-15T10:00'), follow: ['shift-whole', 'spare'] })
  })
  test('what has already happened stays: a shift that is over is not listed, one that runs only ends later', () => {
    const p = plan({
      items: [
        item('shift-over', '2027-06-11T08:00', '2027-06-11T10:00'), item('shift-running', '2027-06-11T08:00', '2027-06-14T10:00'),
        item('line-over', '2027-06-11T08:00', '2027-06-11T20:00'), item('line-out', '2027-06-11T08:00', '2027-06-14T10:00'),
      ],
    })
    const t = proposeEdit(p, { ...typed, gearOut: l('2027-06-11T11:00'), end: l('2027-06-14T01:00') }, during, none)
    expect(t.follow).toEqual(['shift-running', 'line-out'])
    expect(spans(t, 'shift-over')).toEqual(['2027-06-11T08:00', '2027-06-11T10:00'])
    expect(spans(t, 'shift-running')).toEqual(['2027-06-11T08:00', '2027-06-14T12:00'])
    expect(spans(t, 'line-out')).toEqual(['2027-06-11T08:00', '2027-06-14T12:00'])
    expect(proposeEdit(p, { ...typed, gearOut: l('2027-06-11T11:00') }, before, none).follow).toHaveLength(4)
  })
  test('nothing changed: nothing follows, and a half-typed time moves nothing', () => {
    expect(proposeEdit(p, typed, before, none).follow).toEqual([])
    expect(proposeEdit(p, { ...typed, start: l('T18:00') }, before, none).follow).toEqual([])
  })
  test('own gear times outside the new gear times are pointed out', () => {
    expect(outsideGearTimes(p, proposeEdit(p, typed, before, none)).map((i) => i.key)).toEqual(['pa'])
  })
})

describe('reading the form', () => {
  const exact = plan({ items: [{ key: 'spare', kind: 'unit', ids: ['spare'], name: 'spare', from: '2027-06-12T09:15:42.123456Z', to: at('2027-06-14T10:00') }] })

  test('a time nobody changed is left out, seconds and all', () => {
    const t = proposeMove(exact, l('2027-06-11T18:00'), zone, before, none)
    expect(t.items.spare!.from.local).toBe('2027-06-12T11:15')
    expect(readTimes(exact, toInput(exact, t, zone, ['spare']), before)).toEqual({ changes: { start: undefined, end: undefined, gearOut: undefined, gearBack: undefined, items: [] }, problems: [] })
  })

  const read = (over: Partial<Record<'start' | 'end' | 'gearOut' | 'gearBack', string>>, items: Record<string, [string, string]> = {}, now = before) => {
    const p = plan({ items: Object.keys(items).map((k) => item(k, '2027-06-12T08:00', '2027-06-12T12:00')) })
    const t = proposeEdit(p, { start: l('2027-06-11T18:00'), end: l('2027-06-13T23:00') }, now, none)
    for (const [k, v] of Object.entries(over)) t[k as 'start'] = l(v)
    for (const [k, [from, to]] of Object.entries(items)) t.items[k] = { from: l(from), to: l(to) }
    return readTimes(p, toInput(p, t, zone, Object.keys(items)), now).problems
  }
  test('the order of times', () => {
    expect(read({})).toEqual([])
    expect(read({ end: '2027-06-11T17:00' })).toEqual([{ key: 'end', code: 'event_times_order' }])
    expect(read({ gearOut: '2027-06-11T18:01' })).toEqual([{ key: 'gearOut', code: 'event_times_order' }])
    expect(read({ gearBack: '2027-06-13T22:59' })).toEqual([{ key: 'gearBack', code: 'event_times_order' }])
    expect(read({}, { shift1: ['2027-06-12T12:00', '2027-06-12T12:00'], pa: ['2027-06-12T12:00', '2027-06-12T08:00'] })).toEqual([
      { key: 'shift1', side: 'to', code: 'shift_times_order' }, { key: 'pa', side: 'to', code: 'own_times_order' },
    ])
  })
  test('gear back cannot be earlier than now, unless it was so already', () => {
    expect(read({ end: '2027-06-12T10:00', gearBack: '2027-06-12T11:00' }, {}, during)).toEqual([{ key: 'gearBack', code: 'gear_back_in_past' }])
    expect(read({}, { pa: ['2027-06-12T08:00', '2027-06-12T11:00'] }, during)).toEqual([{ key: 'pa', side: 'to', code: 'gear_back_in_past' }])
    expect(read({}, { pa: ['2027-06-12T08:00', '2027-06-12T12:00'] }, new Date(at('2027-06-13T12:00')))).toEqual([])
  })
  test('unfinished and impossible times', () => {
    expect(read({ start: 'T18:00' })).toEqual([{ key: 'start', code: 'invalid' }])
    expect(read({ start: '2027-03-28T02:30' })).toEqual([{ key: 'start', code: 'local_time_missing' }])
  })
})

test('a passed gear-out time set to a later one: the gear may be gone already', () => {
  const p = plan({ items: [item('pa', '2027-06-12T08:00', '2027-06-14T12:00')] })
  const t = proposeEdit(p, { start: l('2027-06-12T18:00'), end: l('2027-06-13T23:00'), gearOut: l('2027-06-12T14:00') }, during, none)
  t.items.pa = { from: l('2027-06-13T08:00'), to: l('2027-06-14T12:00') }
  const { changes } = readTimes(p, toInput(p, t, zone, ['pa']), during)
  expect(leftAlready(p, changes, during).map((x) => x.key)).toEqual(['gearOut', 'pa'])
  expect(leftAlready(p, changes, before)).toEqual([])
  expect(leftAlready({ ...p, hasGear: false }, changes, during).map((x) => x.key)).toEqual(['pa'])
})

test('usual gear times', () => {
  const t = usualGearTimes(new Date('2027-06-11T18:00Z'), new Date('2027-06-11T23:00Z'), { prepMinutes: 90, returnMinutes: 30 })
  expect([t.gearOut.toISOString(), t.gearBack.toISOString()]).toEqual(['2027-06-11T16:30:00.000Z', '2027-06-11T23:30:00.000Z'])
})
