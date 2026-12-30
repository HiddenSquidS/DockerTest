import { z } from 'zod'
import { fullName, newPassword } from '@/features/people/schemas'
import { isPushEndpoint } from '@/lib/push-endpoint'
import { text } from '@/lib/text'

export const answerSchema = z.object({
  shiftId: z.uuid(),
  answer: z.enum(['accepted', 'declined']),
  /** The times and the place the person was looking at */
  startsAt: z.iso.datetime(),
  endsAt: z.iso.datetime(),
  place: z.string(),
  address: z.string().nullable(),
})
export type AnswerInput = z.infer<typeof answerSchema>

/** The messages are keys under people.problems. `was`: the details as they were saved when the form was opened (src/lib/unchanged.ts) */
export const profileSchema = z.object({
  was: z.object({ fullName: z.string(), phone: z.string().nullable() }),
  fullName,
  phone: text(40),
})
export type ProfileInput = z.infer<typeof profileSchema>

export const passwordSchema = z.object({
  current: z.string().min(1),
  next: newPassword,
})
export type PasswordInput = z.infer<typeof passwordSchema>

/** What PushSubscription.toJSON() gives */
export const pushSchema = z.object({
  endpoint: z.string().max(2000).refine(isPushEndpoint),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
})
export type PushInput = z.infer<typeof pushSchema>
