import { action } from '@/lib/action'
import { toldSchema } from './schemas'
import * as service from './service'

export const markTold = action(toldSchema, service.markTold)
