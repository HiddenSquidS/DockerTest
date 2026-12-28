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
  return async (input: z.input<S>) => run(schema, input, memberAction, service)
}

/** For the few actions of someone who is not signed in. The service must check what they bring, such as a link's token. */
export function publicAction<S extends z.ZodType, T>(schema: S, service: (input: z.output<S>) => Promise<T>) {
  return async (input: z.input<S>) => run(schema, input, async () => {}, (_, parsed) => service(parsed))
}

async function run<S extends z.ZodType, M, T>(schema: S, input: z.input<S>, whoIs: () => Promise<M>, service: (who: M, input: z.output<S>) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const who = await whoIs()
    const parsed = schema.safeParse(input)
    if (!parsed.success)
      return { ok: false, error: 'invalid', fields: Object.fromEntries(parsed.error.issues.map((i) => [i.path.join('.'), i.message])) }
    return { ok: true, data: await service(who, parsed.data) }
  } catch (error) {
    const e = toAppError(error)
    if (e.code === 'unexpected') log.error(errorFields(error), 'action failed')
    return { ok: false, error: e.code, details: e.details }
  }
}
