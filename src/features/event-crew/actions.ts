import { actionsOf } from '@/lib/send-action'
import type * as handlers from './handlers'

export const { addShift, changeShift, deleteShift, assign, takeOff, changeDuty, askAgain, recordAnswer, allowOverlap } = actionsOf<typeof handlers>('event-crew')
