'use server'
import { action } from '@/lib/action'
import * as schemas from './schemas'
import * as service from './service'

export const addShift = action(schemas.addShiftSchema, service.addShift)
export const changeShift = action(schemas.changeShiftSchema, service.changeShift)
export const deleteShift = action(schemas.shiftSchema, service.deleteShift)
export const assign = action(schemas.assignSchema, service.assign)
export const takeOff = action(schemas.placeSchema, service.takeOff)
export const changeDuty = action(schemas.dutySchema, service.changeDuty)
export const askAgain = action(schemas.askAgainSchema, service.askAgain)
export const recordAnswer = action(schemas.answerSchema, service.recordAnswer)
export const allowOverlap = action(schemas.allowOverlapSchema, service.allowOverlap)
