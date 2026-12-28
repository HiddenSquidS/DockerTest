import type { ActionResult } from './action'
import { fromJson, toJson } from './json'

/** Longer than Caddy waits for an app that is just restarting (20 s) */
const PATIENCE_MS = 25_000
export const giveUp = () => AbortSignal.timeout(PATIENCE_MS)

export const KEY_HEADER = 'idempotency-key'
/** Which build a page is from. An older page may send what the app no longer understands. */
export const BUILD_HEADER = 'x-build'

/** The keys of requests that wait for an answer or never got one, by what they ask for */
const unanswered = new Map<string, string>()

/**
 * After something was saved, the page shows its real state, so nobody is unsure any more: whoever then presses the same
 * as before wants it again. For example accept without an answer, decline, accept.
 */
export const forgetUnanswered = () => unanswered.clear()

type Actions<H> = { [K in keyof H]: H[K] extends (input: infer I, key: string) => infer R ? (input: I) => R : never }

/** The browser's side of a feature's handlers.ts: each action by its name, as a function that asks the server. */
export const actionsOf = <H>(area: string) =>
  new Proxy({}, { get: (_, name) => (input: unknown) => send(`/api/actions/${area}/${String(name)}`, input) }) as Actions<H>

/**
 * Not Next's Server Actions: those run one after the other and cannot be given up, so one without an answer holds back
 * all later ones and the menu. This one gives up. It never throws. Each press has a key; if nobody knows what became
 * of it, the same press again sends the same key, and the server does not save it twice.
 */
async function send(path: string, input: unknown): Promise<ActionResult<unknown>> {
  const body = toJson(input)
  const request = `${path} ${body}`
  const before = unanswered.get(request)
  const key = before ?? crypto.randomUUID()
  const offline = !navigator.onLine
  unanswered.set(request, key)
  try {
    const headers = { 'content-type': 'application/json', [KEY_HEADER]: key, [BUILD_HEADER]: process.env.BUILD! }
    const response = await fetch(path, { method: 'POST', headers, body, signal: giveUp() })
    if (response.status !== 200) throw new Error(`action ${response.status}`)
    const result = fromJson(await response.text()) as ActionResult<unknown>
    if (typeof result.ok !== 'boolean') throw new Error('not our answer')
    if (result.ok || result.error !== 'unexpected') unanswered.delete(request)
    // A browser repeats a request by itself when the connection breaks. That is not worth a word.
    return result.ok ? { ...result, repeated: result.repeated && before !== undefined } : result
  } catch {
    if (!before && offline && !navigator.onLine) {
      unanswered.delete(request)
      return { ok: false, error: 'offline' }
    }
    unanswered.set(request, key)
    return { ok: false, error: 'no_answer' }
  }
}

/** For what a screen only looks up. Nothing was to be saved, so the texts about saving do not fit. */
export async function loaded<T>(answer: Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  const result = await answer
  return !result.ok && ['unexpected', 'no_answer', 'offline'].includes(result.error) ? { ok: false, error: 'not_loaded' } : result
}
