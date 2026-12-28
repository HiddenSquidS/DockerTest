import { actionsOf } from '@/lib/send-action'
import type * as handlers from './handlers'

export const { updateProfile, changePassword, answerShift } = actionsOf<typeof handlers>('me')
