import { and, eq, sql } from 'drizzle-orm'
import { Client } from 'pg'
import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { POST as authPost } from '@/app/api/auth/[...all]/route'
import { GET as callback } from '@/app/api/google/callback/route'
import { GET as start } from '@/app/api/google/start/route'
import { employees, pushSubscriptions } from '@/db/schema'
import { accounts, sessions, users } from '@/db/schema/auth'
import { publicQuery, rows } from '@/db/with-company'
import { connectCalendar } from '@/features/calendar/service'
import { disconnectGoogle, waysToSignIn } from '@/features/google/service'
import { acceptInvitation, findInvitation, invitePerson, revokeInvitation } from '@/features/people/invitations'
import { changePassword, savePush } from '@/features/me/service'
import { deactivatePerson } from '@/features/people/service'
import { BUSY_SCOPE, CALENDAR_SCOPE, exchangeCode, GoogleError, googleIsOn, refreshAccessToken, revoke } from '@/google/client'
import { auth } from '@/lib/auth'
import { createLogin } from '@/lib/create-login'
import { toAppError } from '@/lib/errors'
import { log } from '@/lib/log'
import { sendMail } from '@/lib/mail'
import type { Member } from '@/lib/permissions'
import { memberOf } from '@/lib/session'
import { changeLoginEmail } from '../../scripts/lib/change-login-email'
import { installFakeGoogle, json, leaveGoogle, visitGoogle, type FakePerson, type Visit } from '../fake-google'
import { makeCompany } from './world'

// The login library reads these when it is loaded, before anything else here runs. The same as FAKE_CLIENT.
const request = vi.hoisted(() => {
  process.env.GOOGLE_CLIENT_ID = 'fake-client.apps.googleusercontent.com'
  process.env.GOOGLE_CLIENT_SECRET = 'fake-client-secret'
  return { headers: new Headers() }
})
vi.mock('next/headers', () => ({ headers: async () => request.headers }))
vi.mock('@/lib/mail', async (original) => ({ ...(await original<typeof import('@/lib/mail')>()), sendMail: vi.fn(async () => ({})) }))
vi.mock('@/features/calendar/service', () => ({ connectCalendar: vi.fn(async () => {}) }))
const connected = vi.mocked(connectCalendar)

const google = installFakeGoogle()
afterAll(google.restore)
const mail = vi.mocked(sendMail)
beforeEach(() => void (connected.mockClear(), mail.mockClear()))
afterEach(() => vi.restoreAllMocks())

const app = 'http://localhost:3000'
const password = 'a long enough password'
let count = 0
/** A new Google account. At gmail.com, so Google vouches for the address, unless another one is given. */
const someone = (over: Partial<FakePerson> = {}): FakePerson => ({ sub: `${Date.now()}${process.pid}${++count}`, email: `someone${process.pid}x${Date.now()}x${count}@gmail.com`, ...over })

/** A browser: keeps cookies, and follows our redirects as far as `go` says. */
function browser() {
  const jar = new Map<string, string>()
  const cookie = () => [...jar].map(([name, value]) => `${name}=${value}`).join('; ')
  const send = async (route: (request: Request, context: undefined) => Promise<Response>, address: string, extra: Record<string, string> = {}) => {
    const headers = new Headers({ cookie: cookie(), ...extra })
    request.headers = headers
    const response = await route(new Request(address, { headers }), undefined)
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = line.match(/^([^=]+)=([^;]*)/)!
      if (/max-age=0/i.test(line)) jar.delete(name!)
      else jar.set(name!, value!)
    }
    return response
  }
  const place = (response: Response) => response.headers.get('location')!.replace(app, '')
  const me = {
    jar, cookie, send,
    headers: () => new Headers({ cookie: cookie() }),
    /** Presses a link that leads to Google; gives its address there */
    start: async (query: string) => place(await send(start, `${app}/api/google/start?${query}`, { 'sec-fetch-site': 'same-origin' })),
    /** Comes back from Google; gives the page this ends on */
    back: async (address: string) => place(await send(callback, address, { 'sec-fetch-site': 'cross-site' })),
    /** There and back */
    go: async (query: string, person: FakePerson, visit?: Visit) => me.back(visitGoogle(await me.start(query), person, visit)),
    /** Who is signed in here */
    async member() {
      const session = await auth.api.getSession({ headers: new Headers({ cookie: cookie() }) })
      return session && memberOf(session.user.id)
    },
    async signIn(email: string, pw = password) {
      const response = await send(() => authPost(new Request(`${app}/api/auth/sign-in/email`, { method: 'POST', headers: { 'content-type': 'application/json', origin: app }, body: JSON.stringify({ email, password: pw }) })), app)
      return response.status
    },
  }
  return me
}

async function asMigrator() {
  const db = new Client({ connectionString: process.env.MIGRATOR_DATABASE_URL })
  await db.connect()
  return db
}

type Company = Awaited<ReturnType<typeof makeCompany>>
/** A person of this company who signs in with `password` */
async function signedUp(a: Company, over: Parameters<Company['person']>[0] = {}) {
  const person = await a.person(over)
  const userId = await createLogin({ email: person.email!, name: person.fullName, password })
  await a.run((tx) => tx.update(employees).set({ userId }).where(eq(employees.id, person.id)))
  return { ...person, email: person.email!, userId, member: (await memberOf(userId))! }
}
const signedInAs = async (email: string) => {
  const b = browser()
  expect(await b.signIn(email)).toBe(200)
  return b
}
const accountsOf = (userId: string) => publicQuery((tx) => tx.select().from(accounts).where(and(eq(accounts.userId, userId), eq(accounts.providerId, 'google'))))
const loginsOf = (email: string) => publicQuery((tx) => rows<{ id: string }>(tx, sql`select id from auth.users where lower(email) = lower(${email})`))
/** What the database knows of a Google account: connections, and logins and sessions under its address */
const traces = async ({ sub, email }: FakePerson) =>
  (await publicQuery((tx) => rows<{ connected: number; logins: number; sessions: number }>(tx, sql`select (select count(*)::int from auth.accounts where account_id = ${sub}) as connected,
    (select count(*)::int from auth.users where lower(email) = ${email}) as logins, (select count(*)::int from auth.sessions s join auth.users u on u.id = s.user_id where lower(u.email) = ${email}) as sessions`)))[0]
const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => toAppError(e).code)
const post = (path: string, body: object) => authPost(new Request(`${app}/api/auth/${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: app }, body: JSON.stringify(body) }))
/** To whom an email went that Google was connected */
const told = (subject = 'Google connected to your login') => mail.mock.calls.filter(([m]) => m.subject === subject).map(([m]) => m.to)
const flowsIn = (b: { jar: Map<string, string> }) => [...b.jar.keys()].filter((name) => name.startsWith('backline.google'))
/** Push on a device of this person, and on how many it is */
const turnOnPush = (p: { id: string; member: Member }) => savePush(p.member, { endpoint: `https://fcm.googleapis.com/fcm/send/${p.id}`, keys: { p256dh: 'key', auth: 'secret' } })
const devicesOf = (a: Company, p: { id: string }) => a.run((tx) => tx.$count(pushSubscriptions, eq(pushSubscriptions.employeeId, p.id)))
/** Asks for the link to set a new password and gives its token */
async function resetToken(email: string) {
  mail.mockClear()
  expect((await post('request-password-reset', { email })).status).toBe(200)
  await vi.waitFor(() => expect(mail).toHaveBeenCalledOnce())
  expect(mail.mock.calls[0]![0].to).toBe(email.toLowerCase())
  return /token=(\w+)/.exec(mail.mock.calls[0]![0].text)![1]!
}
const reset = async (email: string, newPassword: string) => expect((await post('reset-password', { token: await resetToken(email), newPassword })).status).toBe(200)
const invite = async (a: Company, person: { id: string }) => (await invitePerson(a.owner, { id: person.id, by: 'link' })).link.split('/invite/')[1]!

describe('signing in', () => {
  test('the first time by an address that Google vouches for, then by the account itself, whatever its address', async () => {
    const a = await makeCompany()
    const who = someone()
    const p = await signedUp(a, { email: who.email.toUpperCase() })
    const b = browser()
    expect(await b.go('for=signin&next=%2Fevents%3Fview%3Dmonth', who)).toBe('/events?view=month')
    expect((await b.member())?.employeeId).toBe(p.id)
    expect(await accountsOf(p.userId)).toEqual([expect.objectContaining({ accountId: who.sub, accessToken: null, refreshToken: null, idToken: null, scope: null, password: null })])

    const later = browser()
    expect(await later.go('for=signin', { ...who, email: 'new@elsewhere.example', email_verified: false })).toBe('/')
    expect((await later.member())?.employeeId).toBe(p.id)
    expect(await accountsOf(p.userId)).toEqual([expect.objectContaining({ accountId: who.sub, accessToken: null, refreshToken: null, idToken: null, scope: null })])
    expect(await b.signIn(p.email)).toBe(200) // the password goes on working
  })

  test('also for an address of a company that uses Google Workspace', async () => {
    const p = await signedUp(await makeCompany())
    const b = browser()
    expect(await b.go('for=signin', someone({ email: p.email, hd: 'example.com' }))).toBe('/')
    expect((await b.member())?.employeeId).toBe(p.id)
  })

  test('nobody gets in by an address Google does not vouch for, and hears the same as a stranger', async () => {
    const p = await signedUp(await makeCompany())
    const g = await signedUp(await makeCompany(), { email: someone().email })
    for (const who of [
      someone({ email: p.email }), // a private address, confirmed once
      someone({ email: p.email, hd: 'example.com', email_verified: false }),
      someone({ email: g.email, email_verified: false }),
      someone({ email: `${p.email}@gmail.com.evil.example` }),
      someone(), // nobody here
      someone({ email: 'stranger@example.com' }),
    ]) {
      const [b, before] = [browser(), await traces(who)]
      expect(await b.go('for=signin&next=%2Fpeople', who)).toBe('/sign-in?next=%2Fpeople&google=google_unknown')
      expect(b.jar.size).toBe(0)
      expect(await traces(who)).toEqual({ ...before, connected: 0, sessions: 0 })
    }
  })

  test('an address that was given to someone new does not open the login of who had it before', async () => {
    const first = someone()
    const p = await signedUp(await makeCompany(), { email: first.email })
    expect(await browser().go('for=signin', first)).toBe('/')
    expect(await browser().go('for=signin', someone({ email: first.email }))).toBe('/sign-in?google=google_unknown')
    expect((await accountsOf(p.userId)).map((x) => x.accountId)).toEqual([first.sub])
  })

  test('someone deactivated does not get in, known or not; nor a login without a person', async () => {
    const a = await makeCompany()
    const [known, unknown] = [someone(), someone()]
    const [p, q] = [await signedUp(a, { email: known.email }), await signedUp(a, { email: unknown.email })]
    const inside = browser()
    expect(await inside.go('for=signin', known)).toBe('/')
    for (const x of [p, q]) await deactivatePerson(a.owner, { id: x.id, shiftIds: [] })
    expect(await inside.member()).toBeNull()
    const before = [await traces(known), await traces(unknown)]
    for (const who of [known, unknown]) {
      const b = browser()
      expect(await b.go('for=signin', who)).toBe('/sign-in?google=employee_inactive')
      expect(await b.member()).toBeNull()
    }
    expect([await traces(known), await traces(unknown)]).toEqual(before)
    expect(await accountsOf(q.userId)).toEqual([])

    const leftOver = someone()
    await createLogin({ email: leftOver.email, name: 'Half finished', password })
    expect(await browser().go('for=signin', leftOver)).toBe('/sign-in?google=employee_inactive')
  })

  test('two companies: each Google account opens its own login only', async () => {
    const [x, y] = [someone(), someone()]
    const [a, b] = [await makeCompany('A'), await makeCompany('B')]
    const [p, q] = [await signedUp(a, { email: x.email }), await signedUp(b, { email: y.email })]
    const [m, n] = [browser(), browser()]
    await Promise.all([m.go('for=signin', x), n.go('for=signin', y)])
    expect([await m.member(), await n.member()]).toMatchObject([{ employeeId: p.id, companyId: a.companyId }, { employeeId: q.id, companyId: b.companyId }])
  })

  test('the first time twice at the same moment: both get in, one connection', async () => {
    const who = someone()
    const p = await signedUp(await makeCompany(), { email: who.email })
    expect(await Promise.all([browser(), browser(), browser()].map((b) => b.go('for=signin', who)))).toEqual(['/', '/', '/'])
    expect(await accountsOf(p.userId)).toHaveLength(1)
  })

  test('leads only to pages of this site', async () => {
    const who = someone()
    await signedUp(await makeCompany(), { email: who.email })
    for (const next of ['https://evil.example/x', '//evil.example', '/\\evil.example', '/\t/evil.example', `/${'x'.repeat(2000)}`]) expect(await browser().go(`for=signin&next=${encodeURIComponent(next)}`, who)).toBe('/')
  })
})

describe('the way there and back', () => {
  test('the question to Google, and the cookie', async () => {
    const b = browser()
    const response = await b.send(start, `${app}/api/google/start?for=signin`)
    const url = new URL(response.headers.get('location')!)
    expect([url.origin + url.pathname, response.status, response.headers.get('cache-control')]).toEqual(['https://accounts.google.com/o/oauth2/v2/auth', 302, 'no-store'])
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: process.env.GOOGLE_CLIENT_ID, redirect_uri: `${app}/api/google/callback`, response_type: 'code', scope: 'openid email profile', prompt: 'select_account',
      state: expect.stringMatching(/^[\w-]{43}$/), nonce: expect.stringMatching(/^[\w-]{43}$/), code_challenge: expect.stringMatching(/^[\w-]{43}$/), code_challenge_method: 'S256',
    })
    const line = response.headers.get('set-cookie')!
    expect(line).toMatch(/^backline\.google\.[0-9a-f]{12}=v1\.[\w-]+; Path=\/; Max-Age=600; HttpOnly; SameSite=Lax$/)
    for (const name of ['state', 'nonce']) expect(line).not.toContain(url.searchParams.get(name))

    vi.stubEnv('APP_URL', 'https://crew.example.com/')
    const secure = await b.send(start, 'http://web:3000/api/google/start?for=signin')
    vi.unstubAllEnvs()
    expect(secure.headers.get('set-cookie')).toMatch(/^__Host-backline\.google\.[0-9a-f]{12}=[^;]+; Path=\/; Max-Age=600; HttpOnly; SameSite=Lax; Secure$/)
    expect(new URL(secure.headers.get('location')!).searchParams.get('redirect_uri')).toBe('https://crew.example.com/api/google/callback')
  })

  test('what does not fit is not a page; another site cannot start it', async () => {
    const b = browser()
    for (const query of ['', 'for=', 'for=other', 'for=invite', 'for=invite&token=a/../b', 'for=signin&token=' + 'x'.repeat(43)]) expect((await b.send(start, `${app}/api/google/start?${query}`)).status).toBe(404)
    for (const site of ['cross-site', 'same-site']) expect((await b.send(start, `${app}/api/google/start?for=signin`, { 'sec-fetch-site': site })).status).toBe(403)
    expect(b.jar.size).toBe(0)
  })

  test('someone signed out goes to sign in first; the company calendar is for owners', async () => {
    const p = await signedUp(await makeCompany(), { role: 'manager' })
    expect(await browser().start('for=link')).toBe('/sign-in?next=%2Fprofile')
    expect(await browser().start('for=company')).toBe('/sign-in?next=%2Fsettings')
    expect(await (await signedInAs(p.email)).start('for=company')).toBe('/profile?google=forbidden')
  })

  test('a wrong answer opens nothing and does not even reach Google', async () => {
    const who = someone()
    const p = await signedUp(await makeCompany(), { email: who.email })
    const failed = '/sign-in?google=google_failed'
    google.requests.length = 0

    const wrongState = browser()
    const address = new URL(visitGoogle(await wrongState.start('for=signin'), who))
    address.searchParams.set('state', 'x'.repeat(43))
    expect(await wrongState.back(address.toString())).toBe(failed)
    expect(flowsIn(wrongState)).toHaveLength(1) // that of another tab, for all we know

    const noState = browser()
    const without = new URL(visitGoogle(await noState.start('for=signin'), who))
    without.searchParams.delete('state')
    expect(await noState.back(without.toString())).toBe(failed)

    const noCookie = visitGoogle(await browser().start('for=signin'), who)
    expect(await browser().back(noCookie)).toBe(failed)
    const otherBrowser = browser()
    await otherBrowser.start('for=signin')
    expect(await otherBrowser.back(noCookie)).toBe(failed) // someone else's answer

    const changed = browser()
    const back = visitGoogle(await changed.start('for=signin'), who)
    const [[name, value]] = [...changed.jar] as [[string, string]]
    changed.jar.set(name, value.slice(0, -5) + (value.at(-5) === 'A' ? 'B' : 'A') + value.slice(-4))
    expect(await changed.back(back)).toBe(failed)

    const late = browser()
    const tooLate = visitGoogle(await late.start('for=signin'), who)
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 11 * 60_000)
    expect(await late.back(tooLate)).toBe(failed)
    clock.mockRestore()

    const noCode = browser()
    const plain = new URL(visitGoogle(await noCode.start('for=signin'), who))
    plain.searchParams.delete('code')
    expect(await noCode.back(plain.toString())).toBe(failed)
    expect(google.requests).toEqual([])
    expect(await accountsOf(p.userId)).toEqual([])
  })

  test('an answer works once', async () => {
    const who = someone()
    await signedUp(await makeCompany(), { email: who.email })
    const b = browser()
    const address = visitGoogle(await b.start('for=signin'), who)
    const old = new Map(b.jar)
    expect(await b.back(address)).toBe('/')
    expect([...b.jar.keys()]).toEqual(['backline.session_token'])
    expect(await b.back(address)).toBe('/profile?google=google_failed') // still signed in, and without the cookie
    const thief = browser()
    for (const [name, value] of old) thief.jar.set(name, value)
    expect(await thief.back(address)).toBe('/sign-in?google=google_failed') // even with the cookie: Google takes a code once
    expect(await thief.member()).toBeNull()
  })

  test('two tabs: each comes back to where it was, in any order, and a wrong answer disturbs neither', async () => {
    const p = await signedUp(await makeCompany())
    const b = await signedInAs(p.email)
    const [who, calendar] = [someone(), someone()]
    const link = visitGoogle(await b.start('for=link'), who)
    const other = visitGoogle(await b.start('for=calendar'), calendar)
    expect(flowsIn(b)).toHaveLength(2)
    expect(await b.back(`${app}/api/google/callback?state=${'x'.repeat(43)}&code=made-up`)).toBe('/profile?google=google_failed')
    expect(await b.back(`${app}/api/google/callback?state=`)).toBe('/profile?google=google_failed')
    expect(flowsIn(b)).toHaveLength(2)
    const [first, second] = [...b.jar].filter(([name]) => name.startsWith('backline.google'))
    b.jar.set(first![0], second![1]) // the cookie of one under the name of the other
    expect(await b.back(link)).toBe('/profile?google=google_failed')
    b.jar.set(...first!)

    expect(await b.back(link)).toBe('/profile?google=link')
    expect(flowsIn(b)).toEqual([second![0]])
    expect(await b.back(other)).toBe('/profile?google=calendar')
    expect(connected.mock.lastCall![1]).toMatchObject({ sub: calendar.sub })
    expect(flowsIn(b)).toEqual([])
    expect((await accountsOf(p.userId)).map((x) => x.accountId)).toEqual([who.sub])
  })

  test('at most four at once: the oldest gives way, so that the cookies stay small', async () => {
    const who = someone()
    await signedUp(await makeCompany(), { email: who.email })
    const b = browser()
    const now = Date.now()
    const there: string[] = []
    const clock = vi.spyOn(Date, 'now')
    for (let i = 0; i < 6; i++) {
      clock.mockReturnValue(now + i)
      there.push(visitGoogle(await b.start(`for=signin&next=${encodeURIComponent(`/${i}?${'\\'.repeat(990)}`)}`), who))
    }
    clock.mockRestore()
    expect(flowsIn(b)).toHaveLength(4)
    expect(b.cookie().length).toBeGreaterThan(8_000) // else this test proves nothing
    expect(b.cookie().length).toBeLessThan(13_000) // the server takes 16 KB of headers
    for (const [name, value] of b.jar) expect(name.length + value.length).toBeLessThan(4096) // more is not kept by a browser
    expect(await b.back(there[1]!)).toBe('/sign-in?google=google_failed')
    expect(await b.back(there[2]!)).toMatch(/^\/2\?\\{990}$/)
    expect(await b.member()).not.toBeNull()

    // Letters outside ASCII are nine times as long in an address: rather the start page than a cookie the browser drops.
    expect(await browser().go(`for=signin&next=${encodeURIComponent(`/${'日'.repeat(900)}`)}`, who)).toBe('/')
  })

  test('a token that is not the answer to our question is refused', async () => {
    const who = someone()
    const p = await signedUp(await makeCompany(), { email: who.email })
    const now = Math.floor(Date.now() / 1000)
    const wrong: Visit[] = [
      { claims: { nonce: 'another' } }, { claims: { nonce: null } }, { claims: { aud: 'another-app' } }, { claims: { iss: 'https://evil.example' } },
      { claims: { iat: now - 7200, exp: now - 3600 } }, { claims: { iat: now - 7200 } }, { claims: { sub: null } }, { claims: { sub: '' } }, { claims: { email: null } }, { forged: true },
    ]
    for (const visit of wrong) expect([visit, await browser().go('for=signin', who, visit)]).toEqual([visit, '/sign-in?google=google_failed'])
    expect(await accountsOf(p.userId)).toEqual([])
    expect(await browser().go('for=signin', who, { claims: { iss: 'accounts.google.com' } })).toBe('/')
  })

  test('someone who presses Cancel at Google comes back to where they were', async () => {
    const p = await signedUp(await makeCompany())
    const b = browser()
    expect(await b.back(leaveGoogle(await b.start('for=signin&next=%2Fpeople')))).toBe('/sign-in?next=%2Fpeople&google=google_cancelled')
    const inside = await signedInAs(p.email)
    expect(await inside.back(leaveGoogle(await inside.start('for=link')))).toBe('/profile?google=google_cancelled')
  })

  test('Google out of order: a message for the person, and a line in the log without anything personal', async () => {
    const who = someone()
    await signedUp(await makeCompany(), { email: who.email })
    const lines: unknown[] = []
    for (const level of ['warn', 'error'] as const) vi.spyOn(log, level).mockImplementation((...args: unknown[]) => void lines.push(args))
    const undo = [
      google.handle('https://oauth2.googleapis.com/token', () => { throw new TypeError(`fetch failed for ${who.email}`) }),
      google.handle('https://oauth2.googleapis.com/token', () => new Response('<h1>Sorry</h1>', { status: 503 })),
      google.handle('https://oauth2.googleapis.com/token', () => json({ error: 'invalid_client', error_description: who.email }, 401)),
      google.handle('https://oauth2.googleapis.com/token', () => new Response('x'.repeat(2_000_000))),
      google.handle('https://oauth2.googleapis.com/token', () => new Response(null, { status: 302, headers: { location: 'https://evil.example' } })),
    ].reverse()
    for (const back of undo) {
      expect(await browser().go('for=signin', who)).toBe('/sign-in?google=google_failed')
      back()
    }
    const certs = google.handle('https://www.googleapis.com/oauth2/v3/certs', () => json({}, 500))
    expect(await browser().go('for=signin', who)).toBe('/sign-in?google=google_failed')
    certs()
    expect(lines.map((l) => (l as [{ code: string }])[0].code)).toEqual(['google_http_302', 'google_too_long', 'google_invalid_client', 'google_http_503', 'google_no_answer'])
    expect(JSON.stringify(lines)).not.toMatch(new RegExp(`${who.sub}|@|code\\.|access\\.`))
    expect(await browser().go('for=signin', who)).toBe('/')
  })

  test('one address cannot make the server ask Google without end', async () => {
    vi.stubEnv('NODE_ENV', 'production')
    vi.stubEnv('AUTH_RATE_LIMIT', '')
    google.requests.length = 0
    const from = async (address: string) => {
      const b = browser()
      const there = visitGoogle(await b.start('for=signin'), someone())
      await b.send(callback, there, { 'x-forwarded-for': address })
    }
    for (let i = 0; i < 35; i++) await from('192.0.2.1')
    const asked = () => google.requests.filter((r) => r.endsWith('/token')).length
    expect(asked()).toBe(30)
    await from('192.0.2.2')
    expect(asked()).toBe(31)
    for (let i = 0; i < 35; i++) await from(`2001:db8:1:2:${i.toString(16)}::1`) // one home
    expect(asked()).toBe(61)
    await from('2001:DB8:1:3::1')
    expect(asked()).toBe(62)
    await from('::ffff:192.0.2.1') // the first one again, written another way
    expect(asked()).toBe(62)
    await from('::ffff:192.0.2.3')
    expect(asked()).toBe(63)
    vi.unstubAllEnvs()
  })

  test('the login library opens no other door', async () => {
    const who = someone()
    await signedUp(await makeCompany(), { email: who.email })
    for (const path of ['sign-in/social', 'link-social', 'unlink-account', 'callback/google', 'sign-up/email', 'get-access-token', 'refresh-token', 'account-info', 'sign-in/social/', 'sign-in/email/../social', '%73ign-in/social'])
      expect([path, (await post(path, { provider: 'google', requestSignUp: true })).status]).toEqual([path, 404])
    expect(Object.keys(await import('@/app/api/auth/[...all]/route'))).toEqual(['POST'])

    // And if it were reachable: it connects and creates nothing, even with a token that is valid.
    const { challenge, nonce } = { nonce: 'n'.repeat(43), challenge: 'ungWv48Bz-pBQUDeXa4iI7ADYaOWF3qctBD_YfIAFa0' } // of the verifier "abc"
    for (const person of [who, someone()]) {
      const address = `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ response_type: 'code', code_challenge_method: 'S256', code_challenge: challenge, nonce, client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: `${app}/api/google/callback`, scope: 'openid email', state: 's' })}`
      const { idToken } = await exchangeCode(new URL(visitGoogle(address, person)).searchParams.get('code')!, 'abc')
      const before = await traces(person)
      await expect(auth.api.signInSocial({ body: { provider: 'google', requestSignUp: true, idToken: { token: idToken, nonce } } })).rejects.toThrow()
      expect(await traces(person)).toEqual(before)
    }
  })
})

describe('connecting in the profile', () => {
  test('any Google account; then it signs in, until it is disconnected', async () => {
    const a = await makeCompany()
    const p = await signedUp(a)
    const b = await signedInAs(p.email)
    const who = someone({ email: 'private@elsewhere.example', email_verified: false })
    expect(await waysToSignIn(p.member)).toEqual({ password: true, google: false })
    expect(await b.go('for=link', who)).toBe('/profile?google=link')
    expect(await b.go('for=link', who)).toBe('/profile?google=link') // once more is fine
    expect(await waysToSignIn(p.member)).toEqual({ password: true, google: true })
    const other = browser()
    expect(await other.go('for=signin', who)).toBe('/')
    expect((await other.member())?.employeeId).toBe(p.id)

    const second = someone()
    await turnOnPush(p)
    expect(await b.go('for=link', second)).toBe('/profile?google=replaced') // takes the place of the first
    expect([(await b.member())?.employeeId, await other.member(), await devicesOf(a, p)]).toEqual([p.id, null, 0]) // signed out elsewhere
    expect((await accountsOf(p.userId)).map((x) => x.accountId)).toEqual([second.sub])
    expect(await browser().go('for=signin', who)).toBe('/sign-in?google=google_unknown')

    expect(await other.go('for=signin', second)).toBe('/')
    await turnOnPush(p)
    const stranger = await signedInAs((await signedUp(a)).email)
    await disconnectGoogle(p.member, b.headers())
    expect(await waysToSignIn(p.member)).toEqual({ password: true, google: false })
    expect([(await b.member())?.employeeId, await other.member(), await devicesOf(a, p)]).toEqual([p.id, null, 0])
    expect(await stranger.member()).not.toBeNull()
    expect(await browser().go('for=signin', second)).toBe('/sign-in?google=google_unknown')
    expect(await codeOf(disconnectGoogle(p.member, b.headers()))).toBe('ok')
    expect(await codeOf(disconnectGoogle(p.member, new Headers()))).toBe('not_signed_in')
  })

  test('the address counts once: after disconnecting, Google works again only by connecting', async () => {
    const who = someone()
    const p = await signedUp(await makeCompany(), { email: who.email })
    const b = browser()
    expect(await b.go('for=signin', who)).toBe('/')
    await disconnectGoogle(p.member, b.headers())
    for (const same of [who, someone({ email: who.email })]) {
      expect(await browser().go('for=signin', same)).toBe('/sign-in?google=google_unknown')
      expect(await accountsOf(p.userId)).toEqual([])
    }
    expect(await b.go('for=link', who)).toBe('/profile?google=link')
    expect(await browser().go('for=signin', who)).toBe('/')
  })

  test('not one that belongs to another login, in this company or another', async () => {
    const [a, b] = [await makeCompany('A'), await makeCompany('B')]
    const who = someone()
    const [p, q, r] = [await signedUp(a), await signedUp(a), await signedUp(b)]
    expect(await (await signedInAs(p.email)).go('for=link', who)).toBe('/profile?google=link')
    for (const x of [q, r]) {
      expect(await (await signedInAs(x.email)).go('for=link', who)).toBe('/profile?google=google_taken')
      expect(await accountsOf(x.userId)).toEqual([])
    }
    const [shared, both] = [someone(), [await signedInAs(q.email), await signedInAs(r.email)]]
    const answers = await Promise.all(both.map((x) => x.go('for=link', shared))) // at the same moment
    expect(answers.sort()).toEqual(['/profile?google=google_taken', '/profile?google=link'])
  })

  test('only the login that started it can finish it', async () => {
    const a = await makeCompany()
    const [p, q] = [await signedUp(a), await signedUp(a)]
    const who = someone()
    const b = await signedInAs(p.email)
    const address = visitGoogle(await b.start('for=link'), who)
    expect(await b.signIn(q.email)).toBe(200) // in another tab
    expect(await b.back(address)).toBe('/profile?google=google_failed')

    const gone = await signedInAs(p.email)
    const later = visitGoogle(await gone.start('for=link'), who)
    gone.jar.delete('backline.session_token')
    expect(await gone.back(later)).toBe('/sign-in?next=%2Fprofile&google=not_signed_in')

    const out = await signedInAs(p.email)
    const tooLate = visitGoogle(await out.start('for=link'), who)
    await deactivatePerson(a.owner, { id: p.id, shiftIds: [] })
    expect(await out.back(tooLate)).toBe('/sign-in?next=%2Fprofile&google=not_signed_in')
    expect([...(await accountsOf(p.userId)), ...(await accountsOf(q.userId))]).toEqual([])
  })
})

describe('accepting an invitation with Google', () => {
  test('the link decides who it is; the login gets the address of the invitation', async () => {
    const a = await makeCompany()
    const p = await a.person({ email: 'Invited.Person@Example.com'.replace('Person', `p${Date.now()}`) })
    const token = await invite(a, p)
    const who = someone({ email: 'something@elsewhere.example', email_verified: false })
    const b = browser()
    expect(await b.go(`for=invite&token=${token}`, who)).toBe('/')
    const member = await b.member()
    expect(member).toMatchObject({ employeeId: p.id, companyId: a.companyId, role: 'employee' })
    expect(await loginsOf(p.email!)).toEqual([{ id: member!.userId }])
    expect(await loginsOf(who.email)).toEqual([])
    expect(await accountsOf(member!.userId)).toEqual([expect.objectContaining({ accountId: who.sub, idToken: null, accessToken: null })])
    expect(await findInvitation(token)).toBeUndefined()
    expect(await browser().go('for=signin', who)).toBe('/')
    expect(await browser().go(`for=invite&token=${token}`, someone())).toBe(`/invite/${token}?google=invitation_invalid`)
  })

  test('refused: a Google account of another login, a link that is cancelled, an address in use; nothing is left behind', async () => {
    const a = await makeCompany()
    const taken = someone()
    const q = await signedUp(await makeCompany('B'), { email: taken.email })
    await browser().go('for=signin', taken)
    const p = await a.person()
    const token = await invite(a, p)
    expect(await browser().go(`for=invite&token=${token}`, taken)).toBe(`/invite/${token}?google=google_taken`)
    expect(await loginsOf(p.email!)).toEqual([])
    await revokeInvitation(a.owner, { id: p.id })
    const revoked = browser()
    expect(await revoked.go(`for=invite&token=${token}`, someone())).toBe(`/invite/${token}?google=invitation_invalid`)
    expect(await revoked.member()).toBeNull()

    const same = await a.person({ email: q.email })
    const second = await invite(a, same)
    expect(await browser().go(`for=invite&token=${second}`, someone())).toBe(`/invite/${second}?google=email_in_use`)
  })

  test('a login left over from an unfinished try is replaced; two at once, with a password as well: one wins', async () => {
    const a = await makeCompany()
    const p = await a.person()
    const old = await createLogin({ email: p.email!, name: 'Half finished', password })
    const token = await invite(a, p)
    const b = browser()
    expect(await b.go(`for=invite&token=${token}`, someone())).toBe('/')
    expect((await b.member())?.userId).not.toBe(old)
    expect(await loginsOf(p.email!)).toHaveLength(1)

    const r = await a.person()
    const both = await invite(a, r)
    const results = await Promise.all([browser().go(`for=invite&token=${both}`, someone()), browser().go(`for=invite&token=${both}`, someone()), codeOf(acceptInvitation({ token: both, password }))])
    expect(results.filter((x) => x === '/' || x === 'ok')).toHaveLength(1)
    expect(results.filter((x) => x.includes('invitation_invalid'))).toHaveLength(2)
    expect(await loginsOf(r.email!)).toHaveLength(1)
  })

  test('a first password comes through the link for a forgotten one; only then can Google go', async () => {
    const a = await makeCompany()
    const p = await a.person()
    const who = someone()
    const b = browser()
    await b.go(`for=invite&token=${await invite(a, p)}`, who)
    const member = (await b.member())!
    expect(await waysToSignIn(member)).toEqual({ password: false, google: true })
    expect(await codeOf(disconnectGoogle(member, b.headers()))).toBe('last_way_to_sign_in')
    expect(await accountsOf(member.userId)).toHaveLength(1)
    expect(await browser().signIn(p.email!, password)).toBe(401)

    await reset(p.email!, password)
    expect(await b.member()).toBeNull() // signed out everywhere, as after every reset
    const back = await signedInAs(p.email!)
    expect(await browser().go('for=signin', who)).toBe('/')
    expect(await waysToSignIn(member)).toEqual({ password: true, google: true })
    expect(await codeOf(disconnectGoogle(member, back.headers()))).toBe('ok')
  })
})

describe('someone else connected their account, on a phone left unlocked', () => {
  /** Someone who accepted an invitation with Google and has no password */
  async function invited(a: Company) {
    const [p, who, b] = [await a.person(), someone(), browser()]
    expect(await b.go(`for=invite&token=${await invite(a, p)}`, who)).toBe('/')
    return { b, who, email: p.email!, member: (await b.member())! }
  }

  test('the login\'s own address hears of every account that is connected, once, and what to do', async () => {
    const p = await signedUp(await makeCompany())
    const b = await signedInAs(p.email)
    const [first, second] = [someone({ email: 'thief@elsewhere.example', email_verified: false }), someone()]
    await b.go('for=link', first)
    expect(told()).toEqual([p.email])
    const { text } = mail.mock.calls[0]![0]
    expect(text).toContain('“Forgot your password?”')
    expect(text).toContain(`${app}/forgot-password`)
    expect(text).not.toContain(first.email)
    await b.go('for=link', first) // connected already
    await browser().go('for=signin', first)
    expect(told()).toHaveLength(1)
    await b.go('for=link', second)
    expect(told()).toEqual([p.email, p.email])

    const who = someone()
    const q = await signedUp(await makeCompany(), { email: who.email })
    mail.mockClear()
    await Promise.all([browser(), browser()].map((x) => x.go('for=signin', who))) // recognised by the address
    await browser().go('for=signin', who)
    expect(told()).toEqual([q.email])
    expect(await (await signedInAs(p.email)).go('for=link', who)).toBe('/profile?google=google_taken')
    expect(told()).toHaveLength(1)
  })

  test('no email after accepting an invitation; one that cannot be sent changes nothing', async () => {
    const a = await makeCompany()
    await invited(a)
    expect(mail).not.toHaveBeenCalled()

    const logged = vi.spyOn(log, 'error').mockImplementation(() => {})
    const p = await signedUp(a)
    mail.mockRejectedValueOnce(Object.assign(new Error(`no such mailbox ${p.email}`), { responseCode: 535 }))
    expect(await (await signedInAs(p.email)).go('for=link', someone())).toBe('/profile?google=link')
    await vi.waitFor(() => expect(logged.mock.calls).toEqual([[{ code: 'email_535' }, 'email about a connected Google account not sent']]))
    expect(await accountsOf(p.userId)).toHaveLength(1)
  })

  test('a new password by a link disconnects it; until they connect it again, not even the owner of the address gets in with Google', async () => {
    const mine = someone()
    const [p, other] = [await signedUp(await makeCompany(), { email: mine.email }), await signedUp(await makeCompany('B'))]
    const thief = someone()
    const b = await signedInAs(p.email)
    await b.go('for=link', thief)
    const theirs = someone()
    await (await signedInAs(other.email)).go('for=link', theirs)

    await reset(p.email, 'a new long password')
    expect(await b.member()).toBeNull()
    expect(await waysToSignIn(p.member)).toEqual({ password: true, google: false })
    expect(await browser().go('for=signin', thief)).toBe('/sign-in?google=google_unknown')
    expect(await browser().go('for=signin', mine)).toBe('/sign-in?google=google_unknown')
    const back = browser()
    expect(await back.signIn(p.email, 'a new long password')).toBe(200)
    expect(await back.go('for=link', mine)).toBe('/profile?google=link')
    expect(await browser().go('for=signin', mine)).toBe('/')
    expect(await accountsOf(other.userId)).toHaveLength(1)
  })

  test('a link that is refused disconnects nothing', async () => {
    const p = await signedUp(await makeCompany())
    await (await signedInAs(p.email)).go('for=link', someone())
    const token = await resetToken(p.email)
    expect((await post('reset-password', { token, newPassword: 'short' })).status).toBe(400)
    expect((await post('reset-password', { token: 'made-up', newPassword: password })).status).toBe(400)
    await publicQuery((tx) => tx.execute(sql`update auth.verifications set expires_at = now() - interval '1 minute' where value = ${p.userId}`))
    expect((await post('reset-password', { token, newPassword: password })).status).toBe(400)
    expect(await accountsOf(p.userId)).toHaveLength(1)
  })

  test('if the password cannot be saved, Google stays and the link still works', async () => {
    const p = await signedUp(await makeCompany())
    await (await signedInAs(p.email)).go('for=link', someone())
    const token = await resetToken(p.email)
    const name = `refuse_${p.userId.replace(/\W/g, '')}`
    const db = await asMigrator()
    await db.query(`alter table auth.accounts add constraint "${name}" check (user_id <> '${p.userId}' or provider_id <> 'credential') not valid`)
    try {
      await post('reset-password', { token, newPassword: 'a new long password' }).then((r) => expect(r.status).toBe(500), () => {})
    } finally {
      await db.query(`alter table auth.accounts drop constraint "${name}"`)
      await db.end()
    }
    expect(await waysToSignIn(p.member)).toEqual({ password: true, google: true })
    expect((await post('reset-password', { token, newPassword: 'a new long password' })).status).toBe(200)
    expect(await waysToSignIn(p.member)).toEqual({ password: true, google: false })
  })

  test('a first password leaves the account of the invitation, the next one does not', async () => {
    const { email, member } = await invited(await makeCompany())
    await reset(email, password)
    expect(await waysToSignIn(member)).toEqual({ password: true, google: true })
    await reset(email, 'a new long password')
    expect(await waysToSignIn(member)).toEqual({ password: true, google: false })
  })

  test('but not an account that took its place: that email promised that a new password disconnects it', async () => {
    const { b, email, member } = await invited(await makeCompany())
    const thief = someone()
    expect(await b.go('for=link', thief)).toBe('/profile?google=replaced')
    expect(told()).toEqual([email])
    await reset(email, password)
    expect(await waysToSignIn(member)).toEqual({ password: true, google: false })
    expect(await browser().go('for=signin', thief)).toBe('/sign-in?google=google_unknown')
  })

  test('whoever is at Google while the password is set connects nothing', async () => {
    const p = await signedUp(await makeCompany())
    const token = await resetToken(p.email)
    const thief = await signedInAs(p.email)
    const address = visitGoogle(await thief.start('for=link'), someone())
    const forward = globalThis.fetch
    // Google answers only after the new password is saved; the request had been let in before.
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (...args) => {
      if (String(args[0]).endsWith('/token')) {
        expect((await post('reset-password', { token, newPassword: 'a new long password' })).status).toBe(200)
        expect(await browser().signIn(p.email, 'a new long password')).toBe(200) // the owner is back already
      }
      return forward(...args)
    })
    expect(await thief.back(address)).toBe('/sign-in?next=%2Fprofile&google=not_signed_in')
    expect(await accountsOf(p.userId)).toEqual([])
  })

  test('the same if it is being saved at that very moment', async () => {
    const p = await signedUp(await makeCompany())
    const thief = await signedInAs(p.email)
    const address = visitGoogle(await thief.start('for=link'), someone())
    let page: Promise<string>
    await publicQuery(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, p.userId)).for('update') // as a new password does
      await tx.delete(sessions).where(eq(sessions.userId, p.userId))
      page = thief.back(address)
      await new Promise((done) => setTimeout(done, 500))
    })
    expect(await page!).toBe('/sign-in?next=%2Fprofile&google=not_signed_in')
    expect(await accountsOf(p.userId)).toEqual([])
  })

  test('a new password waits for an account that is being connected, and disconnects it too', async () => {
    const p = await signedUp(await makeCompany())
    const token = await resetToken(p.email)
    let saved: Promise<Response>
    await publicQuery(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, p.userId)).for('update') // as connecting does
      saved = post('reset-password', { token, newPassword: 'a new long password' })
      await new Promise((done) => setTimeout(done, 500))
      await tx.insert(accounts).values({ id: `late-${p.userId}`, userId: p.userId, providerId: 'google', accountId: someone().sub })
    })
    expect((await saved!).status).toBe(200)
    expect(await accountsOf(p.userId)).toEqual([])
  })

  test('a new password in the profile disconnects it as well, and ends its session', async () => {
    const [p, other] = [await signedUp(await makeCompany()), await signedUp(await makeCompany('B'))]
    const [b, stranger, theirs] = [await signedInAs(p.email), browser(), await signedInAs(other.email)]
    const thief = someone()
    await b.go('for=link', thief)
    await theirs.go('for=link', someone())
    expect(await stranger.go('for=signin', thief)).toBe('/')
    expect(await codeOf(changePassword(p.member, { current: 'not this password', next: 'a new long password' }, b.headers()))).toBe('wrong_password')
    expect([await stranger.member(), await waysToSignIn(p.member)]).toEqual([p.member, { password: true, google: true }])

    await changePassword(p.member, { current: password, next: 'a new long password' }, b.headers())
    expect([await b.member(), await stranger.member(), await waysToSignIn(p.member)]).toEqual([p.member, null, { password: true, google: false }])
    expect(await browser().go('for=signin', thief)).toBe('/sign-in?google=google_unknown')
    expect([await theirs.member(), await waysToSignIn(other.member)]).toEqual([other.member, { password: true, google: true }])
  })

  test('if that password cannot be saved, Google and the other sessions stay', async () => {
    const p = await signedUp(await makeCompany())
    const [b, other] = [await signedInAs(p.email), await signedInAs(p.email)]
    await b.go('for=link', someone())
    const name = `refuse_${p.userId.replace(/\W/g, '')}`
    const db = await asMigrator()
    await db.query(`alter table auth.accounts add constraint "${name}" check (user_id <> '${p.userId}' or provider_id <> 'credential') not valid`)
    try {
      expect(await codeOf(changePassword(p.member, { current: password, next: 'a new long password' }, b.headers()))).toBe('unexpected')
    } finally {
      await db.query(`alter table auth.accounts drop constraint "${name}"`)
      await db.end()
    }
    expect([await other.member(), await waysToSignIn(p.member)]).toEqual([p.member, { password: true, google: true }])
  })

  test('nor does it help to be at Google while that password is saved', async () => {
    const p = await signedUp(await makeCompany())
    const [b, thief] = [await signedInAs(p.email), await signedInAs(p.email)]
    const address = visitGoogle(await thief.start('for=link'), someone())
    let saved: Promise<string>, page: Promise<string>
    await publicQuery(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, p.userId)).for('update')
      saved = codeOf(changePassword(p.member, { current: password, next: 'a new long password' }, b.headers())) // is first in the queue
      await new Promise((done) => setTimeout(done, 500))
      page = thief.back(address)
      await new Promise((done) => setTimeout(done, 500))
    })
    expect([await saved!, await page!]).toEqual(['ok', '/sign-in?next=%2Fprofile&google=not_signed_in'])
    expect(await accountsOf(p.userId)).toEqual([])
  })

  test('another address to sign in with (change-login-email) disconnects Google; the new address is no way in either, but a password for it is', async () => {
    const a = await makeCompany()
    const p = await signedUp(a)
    await (await signedInAs(p.email)).go('for=link', someone())
    const { who, member } = await invited(a)
    const next = someone()
    const db = await asMigrator()
    try {
      expect(await changeLoginEmail(db, p.userId, someone().email)).toEqual({ google: true, password: true })
      expect(await changeLoginEmail(db, p.userId, someone().email)).toEqual({ google: false, password: true })
      expect(await changeLoginEmail(db, member.userId, next.email)).toEqual({ google: true, password: false })
    } finally {
      await db.end()
    }
    expect(await waysToSignIn(p.member)).toEqual({ password: true, google: false })
    expect(await browser().go('for=signin', who)).toBe('/sign-in?google=google_unknown')
    expect(await browser().go('for=signin', next)).toBe('/sign-in?google=google_unknown')
    await reset(next.email, password)
    expect(await (await signedInAs(next.email)).go('for=link', next)).toBe('/profile?google=link')
    expect(await browser().go('for=signin', next)).toBe('/')

    // Someone who never used Google is still recognised by an address that Google vouches for, the new one too.
    const [q, fresh] = [await signedUp(a), someone()]
    const again = await asMigrator()
    expect(await changeLoginEmail(again, q.userId, fresh.email)).toEqual({ google: false, password: true })
    await again.end()
    expect(await browser().go('for=signin', fresh)).toBe('/')
  })
})

describe('permission for calendars', () => {
  test('asks for exactly what each purpose needs, and passes it on for the person who is signed in', async () => {
    const a = await makeCompany()
    const p = await signedUp(a)
    const [employee, owner] = [await signedInAs(p.email), browser()]
    await owner.signIn(a.email, a.password)
    const who = someone({ email: 'calendar@elsewhere.example', email_verified: false })
    for (const [b, member, purpose, page, scopes] of [
      [employee, p.member, 'calendar', '/profile', [CALENDAR_SCOPE]],
      [employee, p.member, 'busy', '/profile', [CALENDAR_SCOPE, BUSY_SCOPE]],
      [owner, a.owner, 'company', '/settings', [CALENDAR_SCOPE]],
    ] as const) {
      const address = await b.start(`for=${purpose}`)
      const asked = new URL(address).searchParams
      expect([asked.get('scope'), asked.get('access_type'), asked.get('prompt'), asked.get('include_granted_scopes')]).toEqual([['openid', 'email', ...scopes].join(' '), 'offline', 'consent select_account', null])
      connected.mockClear()
      expect(await b.back(visitGoogle(address, who))).toBe(`${page}?google=${purpose}`)
      expect(connected).toHaveBeenCalledExactlyOnceWith(member, { for: purpose, sub: who.sub, email: who.email, refreshToken: expect.stringMatching(/^refresh\./), scopes: expect.arrayContaining([...scopes]) }, expect.any(Headers))
      expect(await b.go(`for=${purpose}`, who, { scopes: ['openid', 'email', ...scopes.slice(1)] })).toBe(`${page}?google=google_calendar_refused`)
    }
    expect(await employee.go('for=busy', who, { scopes: ['openid', 'email', CALENDAR_SCOPE] })).toBe('/profile?google=google_calendar_refused')
    expect(await accountsOf(p.userId)).toEqual([]) // a calendar is not a way to sign in
    connected.mockRejectedValueOnce(new Error('something of ours'))
    expect(await employee.go('for=calendar', who)).toBe('/profile?google=google_failed')
  })

  test('the login\'s own address hears of a new calendar, once, and what to do; not when it is only renewed', async () => {
    const { connectCalendar: connect } = await vi.importActual<typeof import('@/features/calendar/service')>('@/features/calendar/service')
    const a = await makeCompany()
    const p = await signedUp(a)
    const personal = () => told('Google Calendar connected to your profile')
    const grant = (who: FakePerson, purpose: 'calendar' | 'busy' | 'company' = 'calendar') => ({ for: purpose, sub: who.sub, email: who.email, refreshToken: 'refresh.x', scopes: purpose === 'busy' ? [CALENDAR_SCOPE, BUSY_SCOPE] : [CALENDAR_SCOPE] })
    const [first, second] = [someone(), someone()]
    await connect(p.member, grant(first), null)
    expect(personal()).toEqual([p.email])
    const { text } = mail.mock.calls[0]![0]
    for (const part of ['Your shifts now go into a calendar', `${app}/forgot-password`, '“Disconnect calendar”', `${app}/profile`]) expect(text).toContain(part)
    expect(text).not.toContain(first.email)
    await connect(p.member, grant(first), null)
    await connect(p.member, grant(first, 'busy'), null)
    expect(personal()).toHaveLength(1)
    await connect(p.member, grant(second), null)
    expect(personal()).toHaveLength(2)
    await connect(p.member, grant(first), null) // had been replaced, so this is not a renewal
    expect(personal()).toHaveLength(3)

    await connect(a.owner, grant(someone(), 'company'), null)
    expect(told('Google account connected for the company calendar')).toEqual([a.email])
    expect(mail.mock.lastCall![0].text).toContain(`${app}/settings`)
    expect(await codeOf(connect(p.member, grant(someone(), 'company'), null))).toBe('forbidden')
    expect(mail).toHaveBeenCalledTimes(4)

    const logged = vi.spyOn(log, 'error').mockImplementation(() => {})
    mail.mockRejectedValueOnce(Object.assign(new Error(p.email), { responseCode: 535 }))
    await connect(p.member, grant(someone()), null)
    await vi.waitFor(() => expect(logged.mock.calls).toEqual([[{ code: 'email_535' }, 'email about a connected Google account not sent']]))
  })

  test('an owner who stops being one while at Google does not connect the company calendar', async () => {
    const a = await makeCompany()
    const p = await signedUp(a, { role: 'owner' })
    const b = await signedInAs(p.email)
    const address = visitGoogle(await b.start('for=company'), someone())
    await a.run((tx) => tx.update(employees).set({ role: 'manager' }).where(eq(employees.id, p.id)))
    expect(await b.back(address)).toBe('/profile?google=forbidden')
    expect(connected).not.toHaveBeenCalled()
  })

  test('a revoked session cannot connect a calendar while Google answers', async () => {
    const { connectCalendar: connect } = await vi.importActual<typeof import('@/features/calendar/service')>('@/features/calendar/service')
    const p = await signedUp(await makeCompany())
    const token = await resetToken(p.email)
    const thief = await signedInAs(p.email)
    const address = visitGoogle(await thief.start('for=calendar'), someone())
    connected.mockImplementationOnce(connect)
    const forward = globalThis.fetch
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (...args) => {
      if (String(args[0]).endsWith('/token')) {
        expect((await post('reset-password', { token, newPassword: 'a new long password' })).status).toBe(200)
      }
      return forward(...args)
    })
    expect(await thief.back(address)).toBe('/sign-in?next=%2Fprofile&google=not_signed_in')
  })

  test('a permission gives access keys until it is given back or withdrawn', async () => {
    const b = await signedInAs((await signedUp(await makeCompany())).email)
    const give = async () => {
      await b.go('for=calendar', someone())
      return connected.mock.lastCall![1].refreshToken
    }
    const [one, two] = [await give(), await give()]
    expect(await refreshAccessToken(one)).toMatchObject({ accessToken: expect.stringMatching(/^access\./), scopes: expect.arrayContaining([CALENDAR_SCOPE]) })
    await revoke(one)
    await revoke(one) // gone already
    google.withdraw(two)
    for (const token of [one, two]) await expect(refreshAccessToken(token)).rejects.toEqual(new GoogleError('invalid_grant', 400))
  })
})

test('Google is on with both settings and off with none; one alone is a mistake with a name', async () => {
  expect(googleIsOn()).toBe(true)
  vi.stubEnv('GOOGLE_CLIENT_SECRET', '')
  expect(() => googleIsOn()).toThrow('Only GOOGLE_CLIENT_ID is set')
  vi.stubEnv('GOOGLE_CLIENT_ID', '')
  expect(googleIsOn()).toBe(false)
  expect((await browser().send(start, `${app}/api/google/start?for=signin`)).status).toBe(404)
  expect((await browser().send(callback, `${app}/api/google/callback`)).status).toBe(404)
  vi.unstubAllEnvs()
})
