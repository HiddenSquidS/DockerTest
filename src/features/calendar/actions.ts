import { actionsOf } from '@/lib/send-action'
import type * as handlers from './handlers'

export const { disconnectCalendar, stopSharingBusy, busyTimes } = actionsOf<typeof handlers>('calendar')
