'use server'
import { action } from '@/lib/action'
import * as s from './schemas'
import * as service from './service'

export const createItem = action(s.newItemSchema, service.createItem)
export const updateItem = action(s.editItemSchema, service.updateItem)
export const changeTracking = action(s.changeTrackingSchema, service.changeTracking)
export const setCount = action(s.setCountSchema, service.setCount)
export const archiveItem = action(s.idSchema, service.archiveItem)
export const restoreItem = action(s.idSchema, service.restoreItem)
export const deleteItem = action(s.idSchema, service.deleteItem)

export const addUnits = action(s.addUnitsSchema, service.addUnits)
export const updateUnit = action(s.editUnitSchema, service.updateUnit)
export const takeOutOfService = action(s.outOfServiceSchema, service.takeOutOfService)
export const returnToService = action(s.returnToServiceSchema, service.returnToService)
export const retireUnit = action(s.idSchema, service.retireUnit)
export const deleteUnit = action(s.idSchema, service.deleteUnit)

export const createCategory = action(s.newCategorySchema, service.createCategory)
export const renameCategory = action(s.renameCategorySchema, service.renameCategory)
export const deleteCategory = action(s.idSchema, service.deleteCategory)
