import { actionsOf } from '@/lib/send-action'
import type * as handlers from './handlers'

export const {
  createEventAction, editEventAction, tryEditAction, moveEventAction, tryMoveAction, confirmEventAction,
  tryConfirmAction, cancelEventAction, tryCancelAction, callOffAction, restoreEventAction, saveNotesAction,
} = actionsOf<typeof handlers>('events')
