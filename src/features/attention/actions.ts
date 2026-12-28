'use server'
import { action } from '@/lib/action'
import * as service from './service'

export const markTold = action(service.toldSchema, service.markTold)
