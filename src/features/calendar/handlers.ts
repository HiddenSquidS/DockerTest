import { z } from 'zod'
import { action } from '@/lib/action'
import { busyTimes as findBusyTimes } from './busy'
import { busySchema, kindSchema } from './schemas'
import * as service from './service'

export const disconnectCalendar = action(kindSchema, service.disconnectCalendar)
export const stopSharingBusy = action(z.object({}), service.stopSharingBusy)
export const busyTimes = action(busySchema, findBusyTimes)
