import type { Candidate, TeamChoice } from './queries'

/** Id of a person or shift to the job typed for it */
export type Picked = Record<string, string>
/** `brought`: who was ticked by choosing a team, and by which ones. Someone ticked by hand is not in it. */
export type PickedPeople = { picked: Picked; teams: string[]; brought: Record<string, string[]> }
export const nobody: PickedPeople = { picked: {}, teams: [], brought: {} }

function without<T>(from: Record<string, T>, id: string) {
  const { [id]: _, ...rest } = from
  return rest
}

const MANY_TEAMS = 6
const FIRST_TEAMS = 4
/** Which teams stand above the people at first, so that these stay in sight in a company with many: the event's own and the chosen ones, then others. */
export function firstTeams(teams: TeamChoice[], chosen: string[]): string[] {
  if (teams.length <= MANY_TEAMS) return teams.map((team) => team.id)
  const near = teams.filter((team) => team.onEvent || chosen.includes(team.id))
  return [...near, ...teams.filter((team) => !near.includes(team)).slice(0, Math.max(0, FIRST_TEAMS - near.length))].map((team) => team.id)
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
