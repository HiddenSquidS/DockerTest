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

/** The browser keeps `cookie` while the person is at Google (`address`). It is sealed: nobody can read or make one. */
export function startFlow(about: Pick<Flow, 'for' | 'next' | 'token' | 'userId'>): { address: string; cookie: string } {
  const flow: Flow = { ...about, state: secret(), nonce: secret(), verifier: secret(), until: Date.now() + LIFETIME_S * 1000 }
  const address = authorizationUrl({
    scopes: isForCalendar(about.for) ? ['openid', 'email', ...calendarScopes[about.for]] : SIGN_IN_SCOPES,
    state: flow.state,
    nonce: flow.nonce,
    challenge: createHash('sha256').update(flow.verifier).digest('base64url'),
    offline: isForCalendar(about.for),
  })
  return { address, cookie: cookie(seal('google-flow', JSON.stringify(flow)), LIFETIME_S) }
}

/** What this browser went to Google for; null if that was not here, or too long ago. */
export function readFlow(request: Request): Flow | null {
  const value = request.headers.get('cookie')?.split(/; */).find((c) => c.startsWith(`${cookieName()}=`))?.slice(cookieName().length + 1)
  const text = value && open('google-flow', value)
  const flow = text ? flowSchema.safeParse(JSON.parse(text)).data : null
  return flow && flow.until > Date.now() ? flow : null
}

export const endFlow = () => cookie('', 0)

export function isSameState(flow: Flow, state: string | null): boolean {
  const [a, b] = [flow.state, state ?? ''].map((s) => createHash('sha256').update(s).digest())
  return timingSafeEqual(a!, b!)
}

const isHttps = () => appUrl().startsWith('https:')
/** With __Host-, browsers refuse such a cookie from another address of our domain, for example the firm's website. */
const cookieName = () => (isHttps() ? '__Host-backline.google' : 'backline.google')
/** Lax: it has to come along when Google sends the browser back. */
const cookie = (value: string, seconds: number) => `${cookieName()}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${isHttps() ? '; Secure' : ''}`

/** The page that a flow belongs to: it started there, and its result is shown there. */
export function pageOf(flow: Pick<Flow, 'for' | 'next' | 'token'>, result?: string): string {
  const page = flow.for === 'signin' ? '/sign-in' : flow.for === 'invite' ? `/invite/${flow.token}` : flow.for === 'company' ? '/settings' : '/profile'
  const query = new URLSearchParams({ ...(flow.for === 'signin' && flow.next && flow.next !== '/' && { next: flow.next }), ...(result && { google: result }) }).toString()
  return query ? `${page}?${query}` : page
}
