import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { appUrl } from '@/lib/env'
import { open, seal } from '@/lib/secret-box'
import { authorizationUrl, BUSY_SCOPE, CALENDAR_SCOPE, SIGN_IN_SCOPES } from './client'

/**
 * What someone goes to Google for:
 *   signin, link, invite     to be recognised: sign in, connect the account to a login, accept an invitation
 *   calendar, busy, company  to give a lasting permission: own shifts, busy times as well, the company calendar
 */
export const purposes = ['signin', 'link', 'invite', 'calendar', 'busy', 'company'] as const
export type Purpose = (typeof purposes)[number]
export type CalendarPurpose = Extract<Purpose, 'calendar' | 'busy' | 'company'>

/**
 * What has to be allowed. The whole of it each time: Google gives a new permission, which replaces the one before, and
 * does not add up earlier ones by itself. (It could, with include_granted_scopes. Then a permission would hold more
 * than its purpose needs, such as that of another calendar.)
 */
export const calendarScopes: Record<CalendarPurpose, string[]> = {
  calendar: [CALENDAR_SCOPE],
  busy: [CALENDAR_SCOPE, BUSY_SCOPE],
  company: [CALENDAR_SCOPE],
}
export const isForCalendar = (purpose: Purpose): purpose is CalendarPurpose => purpose in calendarScopes

const flowSchema = z.object({
  for: z.enum(purposes),
  state: z.string().min(1),
  nonce: z.string().min(1),
  verifier: z.string().min(1),
  until: z.number(),
  /** signin: where to go afterwards */
  next: z.string().optional(),
  /** invite: the token of the invitation */
  token: z.string().optional(),
  /** All others: the login that started it, and no other may finish it */
  userId: z.string().optional(),
})
export type Flow = z.infer<typeof flowSchema>

const LIFETIME_S = 10 * 60
const secret = () => randomBytes(32).toString('base64url')

/** In one browser at once, for example in two tabs. More would soon be too much for the header that carries them all. */
const MAX_FLOWS = 4

/**
 * The browser keeps a cookie for each time someone goes to Google (`address`), until they are back. It is sealed: nobody
 * can read or make one. If there are too many, `cookies` also removes the oldest.
 */
export function startFlow(about: Pick<Flow, 'for' | 'next' | 'token' | 'userId'>, request: Request): { address: string; cookies: string[] } {
  const flow: Flow = { ...about, state: secret(), nonce: secret(), verifier: secret(), until: Date.now() + LIFETIME_S * 1000 }
  const address = authorizationUrl({
    scopes: isForCalendar(about.for) ? ['openid', 'email', ...calendarScopes[about.for]] : SIGN_IN_SCOPES,
    state: flow.state,
    nonce: flow.nonce,
    challenge: createHash('sha256').update(flow.verifier).digest('base64url'),
    offline: isForCalendar(about.for),
  })
  const others = flowCookies(request).map(([name, value]) => ({ name, until: unseal(value)?.until ?? 0 })).sort((a, b) => b.until - a.until)
  const tooMany = others.slice(MAX_FLOWS - 1).map(({ name }) => cookie(name, '', 0))
  return { address, cookies: [cookie(nameFor(flow.state), seal('google-flow', JSON.stringify(flow)), LIFETIME_S), ...tooMany] }
}

/** What this browser went to Google for with this `state`; null if that was not here, or too long ago. */
export function readFlow(request: Request, state: string): Flow | null {
  const [, value] = flowCookies(request).find(([name]) => name === nameFor(state)) ?? []
  const flow = value ? unseal(value) : null
  return flow && isSame(flow.state, state) && flow.until > Date.now() ? flow : null
}

/** Removes the cookie that belongs to `state`, if there is one. Another tab can still be on its way. */
export const endFlow = (request: Request, state: string) => flowCookies(request).filter(([name]) => name === nameFor(state)).map(([name]) => cookie(name, '', 0))

function unseal(value: string): Flow | null {
  const text = open('google-flow', value)
  return text ? (flowSchema.safeParse(JSON.parse(text)).data ?? null) : null
}

const hash = (text: string) => createHash('sha256').update(text).digest()
const isSame = (a: string, b: string) => timingSafeEqual(hash(a), hash(b))

const isHttps = () => appUrl().startsWith('https:')
/** With __Host-, browsers refuse such a cookie from another address of our domain, for example the firm's website. */
const prefix = () => (isHttps() ? '__Host-backline.google.' : 'backline.google.')
const nameFor = (state: string) => prefix() + hash(state).toString('hex').slice(0, 12)
/** Name and value of each */
const flowCookies = (request: Request) =>
  (request.headers.get('cookie') ?? '').split(/; */).filter((c) => c.startsWith(prefix())).map((c) => [c.slice(0, c.indexOf('=')), c.slice(c.indexOf('=') + 1)] as const)
/** Lax: it has to come along when Google sends the browser back. */
const cookie = (name: string, value: string, seconds: number) => `${name}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${isHttps() ? '; Secure' : ''}`

/** The page that a flow belongs to: it started there, and its result is shown there. */
export function pageOf(flow: Pick<Flow, 'for' | 'next' | 'token'>, result?: string): string {
  const page = flow.for === 'signin' ? '/sign-in' : flow.for === 'invite' ? `/invite/${flow.token}` : flow.for === 'company' ? '/settings' : '/profile'
  const query = new URLSearchParams({ ...(flow.for === 'signin' && flow.next && flow.next !== '/' && { next: flow.next }), ...(result && { google: result }) }).toString()
  return query ? `${page}?${query}` : page
}
