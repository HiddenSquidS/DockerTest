import { z } from 'zod'
import { optionalEmail } from '@/features/people/schemas'
import { isPhone } from '@/lib/phone'
import { text } from '@/lib/text'

// The messages are keys under people.problems, for readProblem().

/** The highest numbers only catch typing errors. */
const whole = (max: number, problem: string) => z.number(problem).int(problem).min(0, problem).max(max, problem)

export const companyName = text(120).min(1, 'companyName')

/** Everything the form holds, as it is saved: what `was` compares (src/lib/unchanged.ts) */
const savedSettings = z.object({
  name: z.string(), timeZone: z.string(), prepMinutes: z.number(), returnMinutes: z.number(), urgentHours: z.number(),
  country: z.string(), contactPhone: z.string(), contactEmail: z.string().nullable(),
})
export type SavedSettings = z.infer<typeof savedSettings>

export const settingsSchema = z.object({
  name: companyName,
  timeZone: z.string().min(1),
  prepMinutes: whole(10_080, 'minutes'),
  returnMinutes: whole(10_080, 'minutes'),
  urgentHours: whole(720, 'hours'),
  country: z.string().regex(/^[A-Z]{2}$/),
  contactPhone: text(40).min(1, 'contactPhone'),
  contactEmail: optionalEmail,
}).refine((s) => isPhone(s.contactPhone, s.country), { path: ['contactPhone'], error: 'phone_invalid', when: () => true }) // together with the other mistakes
export const saveSettingsSchema = z.object({ was: savedSettings, settings: settingsSchema })
