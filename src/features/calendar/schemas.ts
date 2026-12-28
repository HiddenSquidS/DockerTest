import { z } from 'zod'

export const kindSchema = z.object({ kind: z.enum(['personal', 'company']) })
export const busySchema = z.object({ eventId: z.uuid(), shiftIds: z.array(z.uuid()).min(1).max(500) })
