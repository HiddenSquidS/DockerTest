import { expect, test } from 'vitest'
import { menuOf } from './menu'

test('"My team" is there for employees who lead a team, and for nobody else', () => {
  const team = ['a team']
  expect(menuOf({ role: 'employee', leads: team })).toEqual({ main: ['me', 'team', 'profile'], side: [] })
  expect(menuOf({ role: 'employee', leads: [] })).toEqual({ main: ['me', 'profile'], side: [] })
  // They plan these events on their own screens.
  for (const leads of [team, []]) {
    expect(menuOf({ role: 'manager', leads })).toEqual({ main: ['home', 'events', 'inventory', 'people', 'me'], side: ['profile'] })
    expect(menuOf({ role: 'owner', leads })).toEqual({ main: ['home', 'events', 'inventory', 'people', 'me'], side: ['settings', 'profile'] })
  }
})
