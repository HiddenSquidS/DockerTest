import { actionsOf } from '@/lib/send-action'
import type * as handlers from './handlers'

export const { createTeam, renameTeam, deleteTeam, addMembers, removeMember, setLeader } = actionsOf<typeof handlers>('teams')
