import { expect, test } from 'vitest'
import { matches } from './search'

const ana = { name: 'Ана Ilievska', email: 'ana@demo.example', phone: '+38970200002' }

test.each(['', 'ilie', 'АНА', 'demo.ex', '070 200', '070/200-002', '+389 70 2', '38970200002'])('found by "%s"', (q) => expect(matches(ana, q)).toBe(true))
test.each(['marko', '071', '99', 'ana 070'])('not found by "%s"', (q) => expect(matches(ana, q)).toBe(false))
test('someone without contact details is found by name only', () => {
  const p = { name: 'Goran 7', email: null, phone: null }
  expect([matches(p, 'gor'), matches(p, '070')]).toEqual([true, false])
})
