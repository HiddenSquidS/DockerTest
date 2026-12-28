import { actionsOf } from '@/lib/send-action'
import type * as handlers from './handlers'

export const { createPerson, editPerson, deactivatePerson, reactivatePerson, invitePerson, revokeInvitation, acceptInvitation } = actionsOf<typeof handlers>('people')
