import { actionsOf } from '@/lib/send-action'
import type * as handlers from './handlers'

export const { loadStock, loadUnits, loadReplacements, addGear, addUnits, replaceUnit, setQuantity, setTimes, removeGear } = actionsOf<typeof handlers>('event-gear')
