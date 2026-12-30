import { z } from 'zod'
import { pickedTeamsSchema } from '@/features/teams/schemas'
import { isPhone } from '@/lib/phone'
import { cleanText, text } from '@/lib/text'

// The messages are keys under people.problems, for readProblem().
export const fullName = text(120).min(1, 'name')
export const optionalEmail = text(254).refine((email) => email === '' || z.email().safeParse(email).success, 'email')

const details = {
  fullName,
  role: z.enum(['owner', 'manager', 'employee']),
  email: optionalEmail,
  phone: text(40),
  notes: text(2000),
  /** For a manager, and only an owner decides it: they see only the events and people of their teams (BR-18). */
  seesOnlyTeams: z.boolean().optional(),
  /** Left out: their teams stay as they are. */
  teams: pickedTeamsSchema.optional(),
}
export const newPersonSchema = z.object(details)
export type PersonInput = z.infer<typeof newPersonSchema>
/** What the form holds: there, everything about teams is present. */
export type PersonValues = Required<PersonInput>
/**
 * For the form, which knows the company's country and whether a team must be ticked: marks a wrong phone number and a
 * missing team together with the other mistakes.
 */
export const personFormSchema = (country: string, needsTeam: (input: PersonValues) => boolean) =>
  z.object({ ...details, seesOnlyTeams: z.boolean(), teams: pickedTeamsSchema, phone: details.phone.refine((phone) => isPhone(phone, country), 'phone_invalid') })
    .refine((input) => !needsTeam(input) || input.teams.chosen.length > 0, { path: ['teams'], error: 'team_needed', when: () => true })

export const personSchema = z.object({ id: z.uuid() })
/** Everything the form holds, as it is saved: what `was` compares (src/lib/unchanged.ts). `teams`: their ids */
const savedPerson = z.object({
  fullName: z.string(), role: details.role, email: z.string().nullable(), phone: z.string().nullable(), notes: z.string().nullable(),
  seesOnlyTeams: z.boolean(), teams: z.array(z.uuid()),
})
export type SavedPerson = z.infer<typeof savedPerson>
export const editPersonSchema = z.object({ id: z.uuid(), was: savedPerson, ...details })
/** `shiftIds` are the shifts the manager was shown before confirming (BR-12). */
export const deactivateSchema = z.object({ id: z.uuid(), shiftIds: z.array(z.uuid()).max(5000) })
export const inviteSchema = z.object({ id: z.uuid(), by: z.enum(['email', 'link']) })

const PASSWORD_LENGTH = 128
/** The limits of the login library and our own, as keys under people.auth. Every form that sets a password shows it. */
export const passwordProblem = (password: string) =>
  password.length < 12 ? 'passwordShort' : password.length > PASSWORD_LENGTH ? 'passwordLong' : cleanText(password) ? null : 'passwordBlank'
/** One that is too short has an error of its own, from the login library. */
export const newPassword = z.string().max(PASSWORD_LENGTH).refine((password) => cleanText(password) !== '')
export const acceptSchema = z.object({ token: z.string(), password: newPassword })
