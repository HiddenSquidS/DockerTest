'use server'
import { action } from '@/lib/action'
import { cancelEvent, callOffEvent, confirmEvent, createEvent, restoreEvent, saveNotes, tryCancel, tryConfirm } from './service'
import { saveEdit, saveMove, tryEditTimes, tryMove } from './save-times'
import { callOffSchema, cancelEventSchema, confirmEventSchema, createEventSchema, editEventSchema, eventRefSchema, moveEventSchema, saveNotesSchema } from './schemas'

export const createEventAction = action(createEventSchema, createEvent)
export const editEventAction = action(editEventSchema, saveEdit)
export const tryEditAction = action(editEventSchema, tryEditTimes)
export const moveEventAction = action(moveEventSchema, saveMove)
export const tryMoveAction = action(moveEventSchema, tryMove)
export const confirmEventAction = action(confirmEventSchema, confirmEvent)
export const tryConfirmAction = action(eventRefSchema, tryConfirm)
export const cancelEventAction = action(cancelEventSchema, cancelEvent)
export const tryCancelAction = action(eventRefSchema, tryCancel)
export const callOffAction = action(callOffSchema, callOffEvent)
export const restoreEventAction = action(eventRefSchema, restoreEvent)
export const saveNotesAction = action(saveNotesSchema, saveNotes)
