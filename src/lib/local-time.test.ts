import { expect, test } from 'vitest'
import { typedInWords } from './local-time'

test('what stands in a date field, in words and always with the year', () => {
  expect(typedInWords('2027-01-09T18:00')).toBe('Sat 9 Jan 2027, 18:00')
  expect(typedInWords('2027-09-01T')).toBe('Wed 1 Sept 2027'.replace('Sept', new Intl.DateTimeFormat('en-GB', { month: 'short' }).format(new Date('2027-09-01'))))
  for (const unfinished of ['', 'T20:00', '0002-01-09T18:00']) expect(typedInWords(unfinished)).toBe('')
})
