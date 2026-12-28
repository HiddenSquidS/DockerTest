'use server'
import { headers } from 'next/headers'
import { action } from '@/lib/action'
import { answerSchema, passwordSchema, profileSchema } from './schemas'
import * as service from './service'

export const answerShift = action(answerSchema, service.answerShift)
export const updateProfile = action(profileSchema, service.updateProfile)
export const changePassword = action(passwordSchema, async (member, input) => service.changePassword(member, input, await headers()))
