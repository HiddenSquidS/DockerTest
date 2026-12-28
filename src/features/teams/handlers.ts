import { action } from '@/lib/action'
import { addMembersSchema, leaderSchema, memberSchema, newTeamSchema, renameTeamSchema, teamSchema } from './schemas'
import * as teams from './service'

export const createTeam = action(newTeamSchema, teams.createTeam)
export const renameTeam = action(renameTeamSchema, teams.renameTeam)
export const deleteTeam = action(teamSchema, teams.deleteTeam)
export const addMembers = action(addMembersSchema, teams.addMembers)
export const removeMember = action(memberSchema, teams.removeMember)
export const setLeader = action(leaderSchema, teams.setLeader)
