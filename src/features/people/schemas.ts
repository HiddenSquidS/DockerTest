import { z } from 'zod'
import { pickedTeamsSchema } from '@/features/teams/schemas'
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
export const editPersonSchema = z.object({ id: z.uuid(), ...details })
/** `shiftIds` are the shifts the manager was shown before confirming (BR-12). */
export const deactivateSchema = z.object({ id: z.uuid(), shiftIds: z.array(z.uuid()) })
export const inviteSchema = z.object({ id: z.uuid(), by: z.enum(['email', 'link']) })
export const acceptSchema = z.object({ token: z.string(), password: z.string().max(128) })

/** The limits of the login library, as keys under people.auth. */
export const passwordProblem = (password: string) => (password.length < 12 ? 'passwordShort' : password.length > 128 ? 'passwordLong' : null)
