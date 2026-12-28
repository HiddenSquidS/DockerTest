'use server'
import { headers } from 'next/headers'
import { action } from '@/lib/action'
import { passwordSchema, profileSchema } from './schemas'
import * as service from './service'

export const updateProfile = action(profileSchema, service.updateProfile)
export const changePassword = action(passwordSchema, async (member, input) => service.changePassword(member, input, await headers()))
