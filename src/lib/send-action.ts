import type { ActionResult } from './action'
import { fromJson, toJson } from './json'

/** Longer than Caddy waits for an app that is just restarting (20 s) */
const PATIENCE_MS = 25_000
export const giveUp = () => AbortSignal.timeout(PATIENCE_MS)

export const KEY_HEADER = 'idempotency-key'
/** Which build a page is from, and which one answers. An older page may send what the app no longer understands. */
export const BUILD_HEADER = 'x-build'

let updated = false
/** Whether the server has another build by now. Next.js then loads the whole page again instead of refreshing it. */
export const isUpdated = () => updated

/** Requests that wait for an answer or never got one, by what they are about. `button`: what was pressed */
const unanswered = new Map<string, { wish: string; key: string; button: Element | null; page: string }>()
const currentPage = () => (typeof location === 'undefined' ? '' : location.pathname)

/**
 * What the person wants. Without what the page knew at that moment (its time, the overlaps it showed): it can learn
 * more between two presses, and the second is still the same wish.
 */
const wishOf = (input: unknown) => toJson({ ...(input as object), asOf: undefined, allowed: undefined })

/**
 * After something was saved, the page shows its real state: whoever then opens the same again and presses, wants it
 * again. Not if the button is still there, because the message beside it says that pressing it again is safe.
 */
export function forgetUnanswered() {
  const now = currentPage()
  for (const [about, { button, page }] of unanswered) if (!button?.isConnected || page !== now) unanswered.delete(about)
}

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
  const [body, wish] = [toJson(input), wishOf(input)]
  // One per action and the ids in it. Yes, no and yes again to one shift, all without an answer: the last yes is new.
  const about = `${path} ${wish.match(/[0-9a-f-]{36}/g)}`
  const before = unanswered.get(about)?.wish === wish ? unanswered.get(about) : undefined
  const active = document.activeElement
  // On Safari clicking a button leaves activeElement on document.body, which stays connected across dialog closes and navigations.
  const button = active && active !== document.body && active !== document.documentElement ? active : null
  const mine = { wish, key: before?.key ?? crypto.randomUUID(), button, page: currentPage() }
  const offline = !navigator.onLine
  unanswered.set(about, mine)
  const answered = () => unanswered.get(about) === mine && unanswered.delete(about)
  try {
    const headers = { 'content-type': 'application/json', [KEY_HEADER]: mine.key, [BUILD_HEADER]: process.env.BUILD! }
    const response = await fetch(path, { method: 'POST', headers, body, signal: giveUp() })
    const build = response.headers.get(BUILD_HEADER)
    if (build) updated = build !== process.env.BUILD
    if (response.status !== 200) throw new Error(`action ${response.status}`)
    const result = fromJson(await response.text()) as ActionResult<unknown>
    if (typeof result.ok !== 'boolean') throw new Error('not our answer')
    if (result.ok || result.error !== 'unexpected') answered()
    // A browser repeats a request by itself when the connection breaks. That is not worth a word.
    return result.ok ? { ...result, repeated: result.repeated && before !== undefined } : result
  } catch {
    if (!before && offline && !navigator.onLine) {
      answered()
      return { ok: false, error: 'offline' }
    }
    if (!unanswered.has(about)) unanswered.set(about, mine) // forgotten while it was under way
    return { ok: false, error: 'no_answer' }
  }
}

/** For what a screen only looks up. Nothing was to be saved, so the texts about saving do not fit. */
export async function loaded<T>(answer: Promise<ActionResult<T>>): Promise<ActionResult<T>> {
  const result = await answer
  return !result.ok && ['unexpected', 'no_answer', 'offline'].includes(result.error) ? { ok: false, error: 'not_loaded' } : result
}
