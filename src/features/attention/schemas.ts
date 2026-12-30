import { z } from 'zod'

export const toldSchema = z.object({ notificationIds: z.array(z.uuid()).min(1).max(1000) })
