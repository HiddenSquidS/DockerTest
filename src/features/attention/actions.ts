import { actionsOf } from '@/lib/send-action'
import type * as handlers from './handlers'

export const { markTold } = actionsOf<typeof handlers>('attention')
