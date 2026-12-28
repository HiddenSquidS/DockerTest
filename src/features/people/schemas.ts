import { z } from 'zod'
import { isPhone } from '@/lib/phone'

/** The messages are keys under people.problems. */
const text = (max: number) => z.string().trim().max(max, 'tooLong')

export const NAME_LENGTH = 120
export const fullName = text(NAME_LENGTH).min(1, 'name')

const details = {
  fullName,
  role: z.enum(['owner', 'manager', 'employee']),
  email: z.union([z.literal(''), z.email('email').max(254, 'tooLong')], 'email'),
  phone: text(40),
  notes: text(2000),
}
export const newPersonSchema = z.object(details)
export type PersonInput = z.infer<typeof newPersonSchema>
/** For the form, which knows the company's country: marks a wrong phone number together with the other mistakes. */
export const personFormSchema = (country: string) => z.object({ ...details, phone: details.phone.refine((phone) => isPhone(phone, country), 'phone_invalid') })

export const personSchema = z.object({ id: z.uuid() })
export const editPersonSchema = z.object({ id: z.uuid(), ...details })
/** `shiftIds` are the shifts the manager was shown before confirming (BR-12). */
export const deactivateSchema = z.object({ id: z.uuid(), shiftIds: z.array(z.uuid()) })
export const inviteSchema = z.object({ id: z.uuid(), by: z.enum(['email', 'link']) })
export const acceptSchema = z.object({ token: z.string(), password: z.string().max(128) })

/** The limits of the login library, as keys under people.auth. */
export const passwordProblem = (password: string) => (password.length < 12 ? 'passwordShort' : password.length > 128 ? 'passwordLong' : null)
