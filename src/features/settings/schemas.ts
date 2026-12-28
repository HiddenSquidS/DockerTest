import { z } from 'zod'
import { isPhone } from '@/lib/phone'

/** The messages are keys under people.problems. The highest numbers only catch typing errors. */
const whole = (max: number, problem: string) => z.number(problem).int(problem).min(0, problem).max(max, problem)

export const settingsSchema = z.object({
  name: z.string().trim().min(1, 'companyName').max(120, 'tooLong'),
  timeZone: z.string().min(1),
  prepMinutes: whole(10_080, 'minutes'),
  returnMinutes: whole(10_080, 'minutes'),
  urgentHours: whole(720, 'hours'),
  country: z.string().regex(/^[A-Z]{2}$/),
  contactPhone: z.string().trim().min(1, 'contactPhone').max(40, 'tooLong'),
  contactEmail: z.union([z.literal(''), z.email('email').max(254, 'tooLong')], 'email'),
}).refine((s) => isPhone(s.contactPhone, s.country), { path: ['contactPhone'], error: 'phone_invalid', when: () => true }) // together with the other mistakes
