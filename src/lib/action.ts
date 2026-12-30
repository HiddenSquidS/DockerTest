import 'server-only'
import type { z } from 'zod'
import { press } from '@/db/with-company'
import { type ErrorCode, toAppError } from './errors'
import { errorFields, log } from './log'
import type { Member } from './permissions'
import { memberAction } from './session'

export type ActionResult<T> =
  /** `repeated`: the same press was answered before, and this is that answer */
  | { ok: true; data: T; repeated?: boolean }
  | { ok: false; error: ErrorCode; details?: Record<string, unknown>; fields?: Record<string, string> }

/**
 * What a button or form can ask for: checks the login, checks the input again on the server, runs the service, and
 * turns errors into a code the form can show. The service itself checks the role. Used in the handlers.ts of a feature;
 * `key` is that of the press, from send-action.ts.
 *
 *   export const renameItem = action(renameItemSchema, itemService.rename)     // rename(member, input)
 */
export function action<S extends z.ZodType, T>(schema: S, service: (member: Member, input: z.output<S>) => Promise<T>) {
  return (input: z.input<S>, key: string) => run(schema, input, key, memberAction, service)
}

/** For the few actions of someone who is not signed in. The service must check what they bring, such as a link's token. */
export function publicAction<S extends z.ZodType, T>(schema: S, service: (input: z.output<S>) => Promise<T>) {
  return (input: z.input<S>, key: string) => run(schema, input, key, async () => null, (_, parsed) => service(parsed))
}

async function run<S extends z.ZodType, M extends Member | null, T>(schema: S, input: z.input<S>, key: string, whoIs: () => Promise<M>, service: (who: M, input: z.output<S>) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const who = await whoIs()
    const parsed = check(schema, input)
    if (!parsed?.success)
      return { ok: false, error: 'invalid', fields: Object.fromEntries((parsed?.error.issues ?? []).map((i) => [i.path.join('.'), i.message])) }
    return await once(`${who?.userId} ${key}`, key, () => service(who, parsed.data))
  } catch (error) {
    const e = toAppError(error)
    if (e.code === 'unexpected') log.error(errorFields(error), 'action failed')
    return { ok: false, error: e.code, details: e.details }
  }
}

/** Nothing, if the input is so far from what a form sends that one of the schema's own rules stumbles over it */
function check<S extends z.ZodType>(schema: S, input: unknown) {
  try {
    return schema.safeParse(input)
  } catch {
    return undefined
  }
}

const KEEP_MS = 10 * 60_000
const answers = new Map<string, Promise<unknown>>()

/**
 * The same press again, while the first is still being worked on or soon after, gets the first one's answer, so that
 * the page can go on as usual. Kept in memory only: it can hold an invitation link. When it is gone, withCompany()
 * still refuses to save again, with `already_saved`. Not kept: a refusal, which has saved nothing, and what was only
 * looked up, which can be big and has saved nothing either.
 */
async function once<T>(id: string, key: string, work: () => Promise<T>): Promise<ActionResult<T>> {
  const first = answers.get(id) as Promise<T> | undefined
  if (first) return { ok: true, data: await first, repeated: true }
  const now = { key, saved: false }
  const answer = press.run(now, work)
  answers.set(id, answer)
  const forget = () => answers.delete(id)
  // A login is saved without withCompany(), so `saved` does not say it. But those actions return nothing.
  answer.then((data) => (now.saved || data === undefined ? setTimeout(forget, KEEP_MS).unref() : forget()), forget)
  return { ok: true, data: await answer }
}
