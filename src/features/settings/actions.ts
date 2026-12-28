'use server'
import { action } from '@/lib/action'
import { settingsSchema } from './schemas'
import { saveSettings as save } from './service'

export const saveSettings = action(settingsSchema, save)
