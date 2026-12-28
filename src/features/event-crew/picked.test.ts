import { describe, expect, test } from 'vitest'
import { chooseTeams, nobody, togglePerson, type PickedPeople } from './picked'

const people = [{ id: 'ana', teams: ['sound'] }, { id: 'filip', teams: ['sound', 'stage'] }, { id: 'sara', teams: ['stage'] }, { id: 'ivan', teams: [] }]
const choose = (now: PickedPeople, ...teams: string[]) => chooseTeams(now, teams, people)
const names = (now: PickedPeople) => Object.keys(now.picked).sort()

describe('choosing a whole team', () => {
  test('ticks its people, and no longer choosing it unticks them again', () => {
    const chosen = choose(nobody, 'sound')
    expect(names(chosen)).toEqual(['ana', 'filip'])
    expect(choose(chosen)).toEqual(nobody)
  })

  test('someone ticked by hand stays, with the job typed for them', () => {
    const byHand = { ...togglePerson(nobody, 'ana'), picked: { ana: 'Desk' } }
    const chosen = choose(byHand, 'sound')
    expect(chosen.picked).toEqual({ ana: 'Desk', filip: '' })
    expect(choose(chosen).picked).toEqual({ ana: 'Desk' })
  })

  test('someone in two chosen teams stays until neither is chosen', () => {
    const both = choose(choose(nobody, 'sound'), 'sound', 'stage')
    expect(names(both)).toEqual(['ana', 'filip', 'sara'])
    expect(names(choose(both, 'stage'))).toEqual(['filip', 'sara'])
    expect(names(choose(choose(both, 'stage')))).toEqual([])
  })

  test('unticked one by one, and ticked again by hand', () => {
    const chosen = togglePerson(choose(nobody, 'sound'), 'filip')
    expect(names(chosen)).toEqual(['ana'])
    expect(chosen.teams).toEqual(['sound'])
    expect(names(choose(togglePerson(chosen, 'filip')))).toEqual(['filip'])
    expect(names(choose(chosen, 'sound', 'stage'))).toEqual(['ana', 'filip', 'sara']) // the second team brings him back
  })
})
