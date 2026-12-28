import type { Candidate } from './queries'

/** Id of a person or shift to the job typed for it */
export type Picked = Record<string, string>
/** `brought`: who was ticked by choosing a team, and by which ones. Someone ticked by hand is not in it. */
export type PickedPeople = { picked: Picked; teams: string[]; brought: Record<string, string[]> }
export const nobody: PickedPeople = { picked: {}, teams: [], brought: {} }

function without<T>(from: Record<string, T>, id: string) {
  const { [id]: _, ...rest } = from
  return rest
}

export const toggle = (picked: Picked, id: string): Picked => (id in picked ? without(picked, id) : { ...picked, [id]: '' })
/** By hand: whoever is ticked again now stays, also without the team. */
export const togglePerson = (now: PickedPeople, id: string): PickedPeople => ({ ...now, picked: toggle(now.picked, id), brought: without(now.brought, id) })

/** Ticks the people of a team that was chosen; for one that is no longer, unticks those whom nothing else brought (FR-TEAM-3). */
export function chooseTeams(now: PickedPeople, teams: string[], people: Pick<Candidate, 'id' | 'teams'>[]): PickedPeople {
  let { picked, brought } = now
  for (const team of teams.filter((id) => !now.teams.includes(id)))
    for (const { id } of people.filter((p) => p.teams.includes(team))) {
      if (id in picked && !brought[id]) continue // ticked by hand
      picked = { ...picked, [id]: picked[id] ?? '' }
      brought = { ...brought, [id]: [...(brought[id] ?? []), team] }
    }
  for (const team of now.teams.filter((id) => !teams.includes(id)))
    for (const [id, by] of Object.entries(brought).filter(([, by]) => by.includes(team))) {
      const left = by.filter((x) => x !== team)
      if (!left.length) picked = without(picked, id)
      brought = left.length ? { ...brought, [id]: left } : without(brought, id)
    }
  return { picked, brought, teams }
}
