import { describe, expect, test, vi } from 'vitest'
import { addLocal, formatRange, localShift, occurrenceOf, toInstant, toLocal } from './time'

const zone = 'Europe/Skopje' // 2027: forward 28 March 02:00, back 31 October 03:00

describe('local time and moments', () => {
  test('there and back', () => {
    const at = toInstant('2027-07-01T18:00', zone)
    expect(at.toISOString()).toBe('2027-07-01T16:00:00.000Z')
    expect(toLocal(at, zone)).toBe('2027-07-01T18:00')
  })
  test('a skipped time is refused', () => {
    expect(() => toInstant('2027-03-28T02:30', zone)).toThrow(expect.objectContaining({ code: 'local_time_missing' }))
  })
  test('a repeated time asks which one', () => {
    expect(() => toInstant('2027-10-31T02:30', zone)).toThrow(expect.objectContaining({ code: 'local_time_twice' }))
    const [a, b] = [toInstant('2027-10-31T02:30', zone, 'earlier'), toInstant('2027-10-31T02:30', zone, 'later')]
    expect(b.getTime() - a.getTime()).toBe(3_600_000)
    expect([occurrenceOf(a, zone), occurrenceOf(b, zone), occurrenceOf(toInstant('2027-07-01T18:00', zone), zone)]).toEqual(['earlier', 'later', undefined])
  })
  test('moved by a week over a clock change, 08:00 stays 08:00', () => {
    const by = localShift('2027-03-26T20:00', '2027-04-02T20:00')
    expect(addLocal('2027-03-26T08:00', by)).toBe('2027-04-02T08:00')
  })
  test('nonsense is refused', () => {
    expect(() => toInstant('soon', zone)).toThrow(expect.objectContaining({ code: 'invalid' }))
  })
})

test('ranges name the second date only when it differs, and the year once, unless it is the current one', () => {
  const at = (s: string) => toInstant(s, zone)
  vi.useFakeTimers({ now: at('2030-06-01T12:00') })
  expect(formatRange(at('2030-03-12T18:00'), at('2030-03-13T02:00'), zone)).toBe('Tue 12 Mar 18:00 – Wed 13 Mar 02:00')
  expect(formatRange(at('2030-12-31T20:00'), at('2031-01-01T02:00'), zone)).toBe('Tue 31 Dec 20:00 – Wed 1 Jan 2031 02:00')
  expect(formatRange(at('2029-12-31T20:00'), at('2030-01-01T02:00'), zone)).toBe('Mon 31 Dec 20:00 – Tue 1 Jan 2030 02:00')
  expect(formatRange(at('2031-03-12T18:00'), at('2031-03-12T23:00'), zone)).toBe('Wed 12 Mar 2031 18:00–23:00')
  expect(formatRange(at('2031-03-12T18:00'), at('2031-03-13T02:00'), zone)).toBe('Wed 12 Mar 18:00 – Thu 13 Mar 2031 02:00')
  vi.useRealTimers()
})
