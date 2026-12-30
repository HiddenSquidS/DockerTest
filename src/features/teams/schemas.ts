import { z } from 'zod'
import { text } from '@/lib/text'

// Messages are keys of teams.problems in messages/en, for readProblem().

const name = text(80).min(1, 'name')

export const teamSchema = z.object({ id: z.uuid() })
export const newTeamSchema = z.object({ name })
export const renameTeamSchema = z.object({ id: z.uuid(), name })
export const addMembersSchema = z.object({ id: z.uuid(), employeeIds: z.array(z.uuid()).min(1).max(1000) })
export const memberSchema = z.object({ id: z.uuid(), employeeId: z.uuid() })
export const leaderSchema = z.object({ id: z.uuid(), employeeId: z.uuid(), leader: z.boolean() })

/** The teams a form offered, and those ticked in it. Any other team of the person, such as one made meanwhile, stays as it is. */
const ids = z.array(z.uuid()).max(1000)
export const pickedTeamsSchema = z.object({ shown: ids, chosen: ids })
export type PickedTeams = z.infer<typeof pickedTeamsSchema>
