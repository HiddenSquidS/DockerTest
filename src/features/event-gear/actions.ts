'use server'
import { action } from '@/lib/action'
import * as schema from './schemas'
import * as service from './service'

export const loadStock = action(schema.stockSchema, service.stock)
export const loadUnits = action(schema.itemStockSchema, service.units)
export const loadReplacements = action(schema.lineSchema, service.replacements)
export const addGear = action(schema.addGearSchema, service.addGear)
export const addUnits = action(schema.addUnitsSchema, service.addUnits)
export const replaceUnit = action(schema.replaceUnitSchema, service.replaceUnit)
export const setQuantity = action(schema.setQuantitySchema, service.setQuantity)
export const setTimes = action(schema.setTimesSchema, service.setTimes)
export const removeGear = action(schema.removeGearSchema, service.removeGear)
