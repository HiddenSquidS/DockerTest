import { actionsOf } from '@/lib/send-action'
import type * as handlers from './handlers'

export const {
  createItem, updateItem, changeTracking, setCount, archiveItem, restoreItem,
  deleteItem, addUnits, updateUnit, takeOutOfService, returnToService, retireUnit,
  deleteUnit, createCategory, renameCategory, deleteCategory,
} = actionsOf<typeof handlers>('inventory')
