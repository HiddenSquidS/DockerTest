import 'server-only'
import type { z } from 'zod'
import { type ErrorCode, toAppError } from './errors'
import { errorFields, log } from './log'
import type { Member } from './permissions'
import { memberAction } from './session'

export type ActionResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: ErrorCode; details?: Record<string, unknown>; fields?: Record<string, string> }

/**
 * Makes a Server Action: checks the login, checks the input again on the server, runs the service, and turns
 * errors into a code the form can show. The service itself checks the role.
 *
 *   'use server'
 *   export const renameItem = action(renameItemSchema, itemService.rename)     // rename(member, input)
 */
export function action<S extends z.ZodType, T>(schema: S, service: (member: Member, input: z.output<S>) => Promise<T>) {
  return async (input: z.input<S>): Promise<ActionResult<T>> => {
    try {
      const member = await memberAction()
      const parsed = schema.safeParse(input)
      if (!parsed.success)
        return { ok: false, error: 'invalid', fields: Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message])) }
      return { ok: true, data: await service(member, parsed.data) }
    } catch (error) {
      const e = toAppError(error)
      if (e.code === 'unexpected') log.error(errorFields(error), 'action failed')
      return { ok: false, error: e.code, details: e.details }
    }
  }
}
