import { expect, test } from 'vitest'
import { dayOf, followStart, readShiftTimes } from './shift-times'

const zone = 'Europe/Skopje'
const year = new Date().getFullYear() + 1
const at = (local: string) => ({ local })
const problems = (start: string, end: string, was?: { startsAt: Date; endsAt: Date }) => readShiftTimes({ start: at(start), end: at(end) }, zone, was).problems

test('a wrong year is marked at its own field, a half-typed time and the wrong order too', () => {
  expect(problems(`${year}-07-01T08:00`, `${year}-07-01T12:00`)).toEqual([])
  expect(problems(`${year + 100}-07-01T08:00`, `${year}-07-01T12:00`)).toEqual([{ key: 'start', code: 'time_far_off' }])
  expect(problems(`${year}-07-01T08:00`, '1999-07-01T12:00')).toEqual([{ key: 'end', code: 'time_far_off' }])
  expect(problems(`${year}-07-01T08:00`, `${year + 2}-07-01T12:00`)).toEqual([{ key: 'end', code: 'time_too_long' }])
  expect(problems('0002-07-01T08:00', '')).toEqual([{ key: 'start', code: 'invalid' }, { key: 'end', code: 'invalid' }])
  expect(problems(`${year}-07-01T08:00`, `${year}-07-01T08:00`)).toEqual([{ key: 'end', code: 'shift_times_order' }])
})

test('another start day takes the end day along, whatever the date says while it is typed', () => {
  const type = (from: string, end: string, ...typed: string[]) =>
    typed.reduce((now, date) => followStart(now, at(date && `${date}T18:00`)), { day: dayOf(at(from)), end: at(end) }).end.local
  expect(type('2027-03-31', '2027-03-31T23:00', '', '2027-02-01', '2027-02-15')).toBe('2027-02-15T23:00') // 31 February is no date
  expect(type('2027-01-20', '2027-01-20T23:00', '2027-02-20', '2027-02-01', '0002-02-01', '0020-02-01', '0202-02-01', '2028-02-01')).toBe('2028-02-01T23:00')
  expect(type('2027-01-02', '2027-01-03T02:00', '2027-01-31', '2027-12-31', '0002-12-31', '0020-12-31', '0202-12-31', '2026-12-31')).toBe('2027-01-01T02:00')
  expect(type('2027-01-20', '', '2027-01-21')).toBe('') // nothing to take along yet
})

test('times nobody touched stay as they are, to the second and however long the shift is', () => {
  const was = { startsAt: new Date('2020-01-01T07:00:12.345Z'), endsAt: new Date('2023-01-01T07:00Z') }
  expect(readShiftTimes({ start: at('2020-01-01T08:00'), end: at('2023-01-01T08:00') }, zone, was)).toEqual({ times: was, problems: [] })
  expect(problems('2020-01-01T09:00', '2023-01-01T08:00', was)).toEqual([{ key: 'end', code: 'time_too_long' }])
})
