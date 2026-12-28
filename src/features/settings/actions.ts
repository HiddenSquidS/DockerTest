import { actionsOf } from '@/lib/send-action'
import type * as handlers from './handlers'

export const { saveSettings } = actionsOf<typeof handlers>('settings')
