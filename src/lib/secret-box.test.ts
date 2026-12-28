import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { open, seal } from './secret-box'

beforeEach(() => void vi.stubEnv('BETTER_AUTH_SECRET', 'one-secret-one-secret-one-secret-00'))
afterEach(() => vi.unstubAllEnvs())

test('opens what it sealed, and never seals the same way twice', () => {
  const [a, b] = [seal('calendar-permission', 'Ѓорѓи 1//token'), seal('calendar-permission', 'Ѓорѓи 1//token')]
  expect(a).not.toBe(b)
  expect(a).not.toContain('token')
  expect([open('calendar-permission', a), open('calendar-permission', b)]).toEqual(['Ѓорѓи 1//token', 'Ѓорѓи 1//token'])
  expect(open('google-flow', seal('google-flow', ''))).toBe('')
})

test('does not open what was changed, cut, or sealed for something else', () => {
  const box = seal('google-flow', 'secret')
  expect(open('calendar-permission', box)).toBeNull()
  for (let i = 3; i < box.length - 1; i++) expect(open('google-flow', box.slice(0, i) + (box[i] === 'A' ? 'B' : 'A') + box.slice(i + 1))).toBeNull()
  for (const broken of ['', 'v1.', 'v2.' + box.slice(3), box.slice(0, -4), box + 'AAAA', 'nonsense']) expect(open('google-flow', broken)).toBeNull()
})

test('after the secret has changed, nothing opens any more', () => {
  const box = seal('calendar-permission', 'secret')
  vi.stubEnv('BETTER_AUTH_SECRET', 'another-secret-another-secret-00000')
  expect(open('calendar-permission', box)).toBeNull()
})
