import { actionsOf } from '@/lib/send-action'
import type * as handlers from './handlers'

export const { disconnectGoogle } = actionsOf<typeof handlers>('google')
