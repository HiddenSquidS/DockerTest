import { action } from '@/lib/action'
import { saveSettingsSchema } from './schemas'
import { saveSettings as save } from './service'

export const saveSettings = action(saveSettingsSchema, save)
