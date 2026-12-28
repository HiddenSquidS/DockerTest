'use server'
import { action, publicAction } from '@/lib/action'
import * as invitations from './invitations'
import { acceptSchema, deactivateSchema, editPersonSchema, inviteSchema, newPersonSchema, personSchema } from './schemas'
import * as people from './service'

export const createPerson = action(newPersonSchema, people.createPerson)
export const editPerson = action(editPersonSchema, people.editPerson)
export const deactivatePerson = action(deactivateSchema, people.deactivatePerson)
export const reactivatePerson = action(personSchema, people.reactivatePerson)
export const invitePerson = action(inviteSchema, invitations.invitePerson)
export const revokeInvitation = action(personSchema, invitations.revokeInvitation)
export const acceptInvitation = publicAction(acceptSchema, invitations.acceptInvitation)
