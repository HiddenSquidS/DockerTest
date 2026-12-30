import { expect, test } from 'vitest'
import { acceptSchema, newPersonSchema, passwordProblem } from './schemas'

test('a password: 12 to 128 characters, and not only spaces', () => {
  expect(['x'.repeat(11), 'x'.repeat(12), 'x'.repeat(128), 'x'.repeat(129), ' '.repeat(12), '\u200B'.repeat(12), 'a b c d e f '].map(passwordProblem))
    .toEqual(['passwordShort', null, null, 'passwordLong', 'passwordBlank', 'passwordBlank', null])
  expect(acceptSchema.safeParse({ token: 'x', password: ' '.repeat(12) }).success).toBe(false)
})

test('a text that is too long names its limit, a name that cannot be seen is none', () => {
  const problems = (over: object) => newPersonSchema.safeParse({ fullName: 'Nina', role: 'employee', email: '', phone: '', notes: '', ...over }).error?.issues.map((i) => i.message)
  expect(problems({ fullName: 'x'.repeat(121) })).toEqual(['tooLong:120'])
  expect(problems({ notes: 'x'.repeat(2001) })).toEqual(['tooLong:2000'])
  expect(problems({ email: `${'x'.repeat(260)}@example.com` })?.[0]).toBe('tooLong:254')
  expect([problems({ fullName: '\u200B ' }), problems({ email: 'nobody' }), problems({ email: ' nina@example.com ' })]).toEqual([['name'], ['email'], undefined])
})
