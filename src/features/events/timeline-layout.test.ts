import { describe, expect, test } from 'vitest'
import { toInstant, toLocal } from '@/lib/time'
import { groupByTimes, layoutAxis } from './timeline-layout'

const zone = 'Europe/Skopje'
const at = (local: string) => toInstant(local, zone, 'earlier')
const axis = (from: string, to: string) => layoutAxis([{ from: at(from), to: at(to) }], zone)
const clock = (d: Date) => toLocal(d, zone).slice(5)

describe('axis', () => {
  test('a three-hour gig: edges on whole steps, a label every quarter of an hour, fewer on a phone', () => {
    const a = axis('2027-06-11T20:00', '2027-06-11T23:00')
    expect([clock(a.from), clock(a.to)]).toEqual(['06-11T20:00', '06-11T23:00'])
    expect(a.hours.map((h) => clock(h.at).slice(6))).toContain('20:15')
    expect(a.hours.filter((h) => h.narrow).map((h) => clock(h.at).slice(6))).toEqual(['20:00', '20:30', '21:00', '21:30', '22:00', '22:30', '23:00'])
    expect(a.days).toHaveLength(1)
  })

  test('an evening past midnight shows where the day changes', () => {
    const a = axis('2027-06-11T12:00', '2027-06-12T02:00')
    expect(a.days.map((d) => clock(d.at))).toEqual(['06-11T12:00', '06-12T00:00'])
    expect(a.days[1]!.x).toBeCloseTo((12 / 14) * 100)
    expect(a.days.map((d) => d.narrow)).toEqual([true, true])
  })

  test('a five-day festival: one mark per day, and noon where there is room', () => {
    const a = axis('2027-06-10T08:00', '2027-06-14T14:00')
    expect([clock(a.from), clock(a.to)]).toEqual(['06-10T00:00', '06-15T00:00'])
    expect(a.days).toHaveLength(5)
    expect(a.days.every((d) => d.wide && d.narrow)).toBe(true)
    expect(a.hours.some((h) => h.narrow)).toBe(false)
  })

  test('two weeks on a phone: every second day is named, none run into each other', () => {
    const a = axis('2027-06-01T08:00', '2027-06-14T14:00')
    expect(a.hours).toEqual([])
    const named = a.days.filter((d) => d.narrow)
    for (const [i, d] of named.entries()) expect((named[i + 1]?.x ?? 100) - d.x).toBeGreaterThanOrEqual(13)
  })

  // Once a mistyped year drew a line for every day until then, and the server answered nobody meanwhile.
  test.each([
    ['2027-06-01T08:00', '2027-07-02T07:00', 'day'], ['2027-06-01T08:00', '2027-09-30T14:00', 'week'], ['2027-06-01T08:00', '2028-05-30T14:00', 'month'],
    ['2027-06-01T08:00', '2072-06-01T14:00', 'year'], ['2027-06-01T08:00', '9999-12-31T14:00', 'year'], ['0207-06-01T08:00', '2027-06-01T14:00', 'year'],
  ])('from %s to %s there are few marks, one for each %s, and names that fit', (from, to, unit) => {
    const a = axis(from, to)
    expect(a.unit).toBe(unit)
    expect(a.hours).toEqual([])
    expect(a.days.length).toBeLessThanOrEqual(33)
    expect(a.days.map((d) => d.x)).toEqual(a.days.map((d) => d.x).sort((x, y) => x - y))
    expect([a.from <= at(from), a.to >= at(to)]).toEqual([true, true])
    for (const size of ['wide', 'narrow'] as const) {
      const named = a.days.filter((d) => d[size])
      expect(named.length).toBeGreaterThan(2)
      for (const [i, d] of named.entries()) expect((named[i + 1]?.x ?? 103) - d.x).toBeGreaterThanOrEqual(13.9)
    }
  })

  test('weeks begin on Mondays, months on the first, years in January', () => {
    const starts = (to: string) => axis('2027-06-03T08:00', to).days.slice(0, 3).map((d) => toLocal(d.at, zone))
    expect(starts('2027-08-20T08:00')).toEqual(['2027-06-03T00:00', '2027-06-07T00:00', '2027-06-14T00:00'])
    expect(starts('2028-06-01T08:00')).toEqual(['2027-06-03T00:00', '2027-07-01T00:00', '2027-08-01T00:00'])
    expect(starts('2097-06-01T08:00')).toEqual(['2027-06-03T00:00', '2028-01-01T00:00', '2031-01-01T00:00'])
  })

  test('a short first evening gives its label up for the day after it', () => {
    expect(axis('2027-06-11T23:30', '2027-06-12T09:00').days.map((d) => d.narrow)).toEqual([false, true])
  })

  test('the night the clocks go forward is an hour shorter', () => {
    const a = axis('2027-03-27T00:00', '2027-03-29T00:00')
    const [first, second] = a.days
    expect((100 - second!.x) / (second!.x - first!.x)).toBeCloseTo(23 / 24)
  })

  test('the night the clocks go back has every hour once', () => {
    const a = axis('2027-10-31T00:00', '2027-10-31T05:00')
    const times = a.hours.map((h) => h.at.getTime())
    expect(new Set(times).size).toBe(times.length)
    expect([...times].sort()).toEqual(times)
  })

  test('places spans and the present moment', () => {
    const a = axis('2027-06-11T12:00', '2027-06-12T00:00')
    expect(a.place({ from: at('2027-06-11T15:00'), to: at('2027-06-11T18:00') })).toEqual({ left: 25, width: 25 })
    expect(a.x(at('2027-06-11T18:00'))).toBe(50)
    expect(a.x(at('2027-06-13T18:00'))).toBeNull()
  })
})

test('gear with the same own times is one row', () => {
  const [a, b] = [{ from: at('2027-06-11T12:00'), to: at('2027-06-12T00:00') }, { from: at('2027-06-10T12:00'), to: at('2027-06-12T00:00') }]
  expect(groupByTimes([{ ...a, name: 'PA', quantity: 1 }, { ...b, name: 'Mixer', quantity: 1 }, { ...a, name: 'PA', quantity: 1 }, { ...a, name: 'Cable', quantity: 20 }])).toEqual([
    { ...b, items: [{ name: 'Mixer', quantity: 1 }] },
    { ...a, items: [{ name: 'PA', quantity: 2 }, { name: 'Cable', quantity: 20 }] },
  ])
})
