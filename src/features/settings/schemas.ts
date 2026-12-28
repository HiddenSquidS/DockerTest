import { z } from 'zod'

/** The messages are keys under people.problems. The highest numbers only catch typing errors. */
const whole = (max: number) => z.number('number').int('number').min(0, 'number').max(max, 'number')

export const settingsSchema = z.object({
  name: z.string().trim().min(1, 'companyName').max(120, 'tooLong'),
  timeZone: z.string().min(1),
  prepMinutes: whole(10_080),
  returnMinutes: whole(10_080),
  urgentHours: whole(720),
  country: z.string().regex(/^[A-Z]{2}$/),
  contactPhone: z.string().trim().min(1, 'contactPhone').max(40, 'tooLong'),
  contactEmail: z.union([z.literal(''), z.email('email').max(254, 'tooLong')], 'email'),
})
