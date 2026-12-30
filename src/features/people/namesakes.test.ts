import { expect, test } from 'vitest'
import { tellApart } from './namesakes'

const person = (teams: string | null, phone: string | null, email: string | null) => ({ teams, phone, email })

test('people of one name are told apart by the first thing that differs for all', () => {
  expect(tellApart([person('Sound', '070 1', 'a@x'), person('Light', '070 1', 'b@x')])).toEqual(['Sound', 'Light'])
  expect(tellApart([person('Sound', '070 1', 'a@x'), person('Sound', '070 2', 'b@x')])).toEqual(['070 1', '070 2'])
  expect(tellApart([person('Sound', null, 'a@x'), person(null, '070 2', 'b@x')])).toEqual(['a@x', 'b@x'])
  expect(tellApart([person('Sound', '070 1', null), person('Sound', null, null)])).toEqual(['Sound, 070 1', 'Sound'])
})
