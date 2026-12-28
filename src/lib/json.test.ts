import { expect, test } from 'vitest'
import { fromJson, toJson } from './json'

test('dates stay dates, wherever they are; texts that look like one stay texts', () => {
  const value = { at: new Date('2027-03-12T18:00:00.500Z'), text: '2027-03-12T18:00:00.500Z', list: [new Date(0), null, 1], nested: { until: new Date(5) } }
  expect(fromJson(toJson(value))).toEqual(value)
  expect(fromJson(toJson(new Date(7)))).toEqual(new Date(7))
})

test('a date that is none does not become 1970', () => {
  expect((fromJson(toJson({ at: new Date(NaN) })) as { at: Date }).at.getTime()).toBeNaN()
})
