import { expect, test } from 'vitest'
import { relativeDay } from './times'

const zone = 'Europe/Skopje'

test('relativeDay handles DST spring-forward and fall-back without skipping or mislabeling tomorrow', () => {
  // Saturday 2026-03-28 23:30 CET (+01:00); clocks jump forward on Sun 2026-03-29 at 02:00.
  const beforeSpring = Date.parse('2026-03-28T22:30:00Z')
  expect(relativeDay('2026-03-29T10:00:00+02:00', zone, beforeSpring).key).toBe('tomorrow')
  expect(relativeDay('2026-03-30T10:00:00+02:00', zone, beforeSpring).key).toBeNull()

  // Sunday 2026-10-25 00:30 CEST (+02:00); clocks fall back at 03:00 (25-hour day).
  const onFallBack = Date.parse('2026-10-24T22:30:00Z')
  expect(relativeDay('2026-10-25T12:00:00+01:00', zone, onFallBack).key).toBe('today')
  expect(relativeDay('2026-10-26T10:00:00+01:00', zone, onFallBack).key).toBe('tomorrow')
})
