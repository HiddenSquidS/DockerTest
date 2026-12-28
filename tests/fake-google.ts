import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto'

// Google for the tests, without a network: installFakeGoogle() takes the place of fetch for Google's two addresses.
// Nothing in src knows about it. The integration tests call it; for the browser tests tests/fake-google-preload.mjs
// puts it into the server. That is why it imports only parts of Node and has no TypeScript that needs a compiler.

export const FAKE_CLIENT = { GOOGLE_CLIENT_ID: 'fake-client.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'fake-client-secret' }

export type FakePerson = { sub: string; email: string; email_verified?: boolean; hd?: string; name?: string }
export type Visit = {
  /** Which boxes the person leaves ticked. Without it, all of them */
  scopes?: string[]
  /** Replaces parts of the ID token, for tokens that must be refused; null leaves one out */
  claims?: Record<string, unknown>
  /** Signs it with a key that is not Google's */
  forged?: boolean
  /** When the person's main calendar is busy. Goes along in the tokens, for the browser tests; others use setBusy() */
  busy?: FakeBusy[]
}
export type FakeBusy = { start: string; end: string }
type Grant = Visit & { person: FakePerson; scopes: string[]; nonce: string; challenge: string; redirect: string; client: string; offline: boolean; id: string }

const pack = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
const unpack = <T>(text: string) => JSON.parse(Buffer.from(text, 'base64url').toString()) as T
const newId = () => randomBytes(8).toString('hex')

/**
 * What the person does at accounts.google.com: `address` is where the app sent the browser, the answer is where Google
 * sends it back to. The code carries everything in itself, because in the browser tests this runs in another process
 * than the server that exchanges it.
 */
export function visitGoogle(address: string, person: FakePerson, visit: Visit = {}): string {
  const asked = new URL(address)
  if (asked.origin + asked.pathname !== 'https://accounts.google.com/o/oauth2/v2/auth') throw new Error('This is not the sign-in page of Google')
  const ask = (name: string) => asked.searchParams.get(name) ?? ''
  if (ask('response_type') !== 'code' || ask('code_challenge_method') !== 'S256') throw new Error('Google would refuse this')
  const grant: Grant = {
    ...visit, person, scopes: visit.scopes ?? ask('scope').split(' '), nonce: ask('nonce'), challenge: ask('code_challenge'),
    redirect: ask('redirect_uri'), client: ask('client_id'), offline: ask('access_type') === 'offline', id: newId(),
  }
  const back = new URL(grant.redirect)
  back.search = new URLSearchParams({ state: ask('state'), code: `code.${pack(grant)}`, scope: grant.scopes.join(' ') }).toString()
  return back.toString()
}

/** The person presses Cancel. */
export function leaveGoogle(address: string): string {
  const asked = new URL(address).searchParams
  const back = new URL(asked.get('redirect_uri')!)
  back.search = new URLSearchParams({ state: asked.get('state')!, error: 'access_denied' }).toString()
  return back.toString()
}

const KID = 'fake-key-1'
const [googles, someoneElses] = [1, 2].map(() => generateKeyPairSync('rsa', { modulusLength: 2048 }))

function idToken({ person, nonce, client, claims, forged }: Grant): string {
  const now = Math.floor(Date.now() / 1000)
  const said: Record<string, unknown> = { iss: 'https://accounts.google.com', aud: client, azp: client, iat: now, exp: now + 3600, nonce, email_verified: true, name: 'Someone at Google', ...person, ...claims }
  for (const [name, value] of Object.entries(said)) if (value === null) delete said[name]
  const content = `${pack({ alg: 'RS256', kid: KID, typ: 'JWT' })}.${pack(said)}`
  return `${content}.${createSign('RSA-SHA256').update(content).sign((forged ? someoneElses : googles)!.privateKey).toString('base64url')}`
}

/** What a refresh or access token stands for. `grant`: the same for all tokens of one permission */
export type FakeToken = { sub: string; email: string; scopes: string[]; grant: string; busy?: FakeBusy[] }
export type FakeEntry = { id: string; status: string; summary: string; location?: string; description?: string; transparency?: string; start: { dateTime: string; timeZone?: string }; end: { dateTime: string; timeZone?: string } }
export type FakeCalendar = { id: string; sub: string; summary: string; description?: string; timeZone?: string; /** With those that were deleted: status "cancelled" */ entries: Map<string, FakeEntry> }
type Handler = (request: Request) => Response | Promise<Response>

export const json = (value: unknown, status = 200) => Response.json(value, { status })
/** Errors of the calendar API look like this */
export const refusal = (code: number, reason: string) => json({ error: { code, message: reason, errors: [{ domain: 'global', reason, message: reason }] } }, code)
const CALENDARS = 'https://www.googleapis.com/calendar/v3/'
const MAY_WRITE = 'https://www.googleapis.com/auth/calendar.app.created'
const MAY_SEE_BUSY = 'https://www.googleapis.com/auth/calendar.freebusy'
const hosts = ['https://oauth2.googleapis.com/', 'https://www.googleapis.com/']

export function installFakeGoogle() {
  const before = globalThis.fetch
  const used = new Set<string>()
  const revoked = new Set<string>()
  const handlers = new Map<string, Handler>()
  const requests: string[] = []
  /** Google ends all that an account has allowed the app, not only the one token (revoke, or by the person). */
  const grants = new Map<string, Set<string>>()
  const calendars = new Map<string, FakeCalendar>()
  const busy = new Map<string, FakeBusy[]>()

  const ours = (form: URLSearchParams) => form.get('client_id') === FAKE_CLIENT.GOOGLE_CLIENT_ID && form.get('client_secret') === FAKE_CLIENT.GOOGLE_CLIENT_SECRET
  const accessFor = (token: FakeToken) => ({ access_token: `access.${pack(token)}`, expires_in: 3599, token_type: 'Bearer', scope: token.scopes.join(' ') })
  /** The permission behind a token; null if it is made up or was given back */
  const permission = (token: string | null | undefined, kind: 'refresh' | 'access') => {
    if (!token?.startsWith(`${kind}.`)) return null
    const known = unpack<FakeToken>(token.slice(kind.length + 1))
    return revoked.has(known.grant) ? null : known
  }

  const remember = ({ sub, grant }: FakeToken) => void grants.set(sub, (grants.get(sub) ?? new Set()).add(grant))
  const end = ({ sub, grant }: FakeToken) => [grant, ...(grants.get(sub) ?? [])].forEach((g) => revoked.add(g))

  handlers.set('https://oauth2.googleapis.com/token', async (request) => {
    const form = new URLSearchParams(await request.text())
    if (!ours(form)) return json({ error: 'invalid_client' }, 401)
    if (form.get('grant_type') === 'refresh_token') {
      const known = permission(form.get('refresh_token'), 'refresh')
      return known ? json(accessFor(known)) : json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400)
    }
    const code = form.get('code') ?? ''
    if (!code.startsWith('code.') || used.has(code)) return json({ error: 'invalid_grant', error_description: 'Bad Request' }, 400)
    used.add(code)
    const grant = unpack<Grant>(code.slice(5))
    const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')
    if (challenge !== grant.challenge || form.get('redirect_uri') !== grant.redirect || form.get('client_id') !== grant.client) return json({ error: 'invalid_grant' }, 400)
    const token: FakeToken = { sub: grant.person.sub, email: grant.person.email, scopes: grant.scopes, grant: grant.id, ...(grant.busy && { busy: grant.busy }) }
    remember(token)
    return json({ ...accessFor(token), id_token: idToken(grant), ...(grant.offline && { refresh_token: `refresh.${pack(token)}` }) })
  })
  handlers.set('https://oauth2.googleapis.com/revoke', async (request) => {
    const token = new URLSearchParams(await request.text()).get('token')
    const known = permission(token, 'refresh') ?? permission(token, 'access')
    if (!known) return json({ error: 'invalid_token', error_description: 'Token expired or revoked' }, 400)
    end(known)
    return new Response(null, { status: 200 })
  })
  handlers.set('https://www.googleapis.com/oauth2/v3/certs', () => json({ keys: [{ ...googles!.publicKey.export({ format: 'jwk' }), kid: KID, alg: 'RS256', use: 'sig' }] }))

  const calendarApi: Handler = async (request) => {
    const who = permission(request.headers.get('authorization')?.replace('Bearer ', ''), 'access')
    if (!who) return refusal(401, 'authError')
    const path = decodeURIComponent(request.url.slice(CALENDARS.length))
    const body = request.method === 'GET' || request.method === 'DELETE' ? undefined : await request.json()
    if (!who.scopes.includes(path === 'freeBusy' ? MAY_SEE_BUSY : MAY_WRITE)) return refusal(403, 'insufficientPermissions')
    if (path === 'freeBusy') {
      if (request.method !== 'POST' || !(Date.parse(body.timeMin) < Date.parse(body.timeMax))) return refusal(400, 'timeRangeEmpty')
      const during = (busy.get(who.sub) ?? who.busy ?? []).filter((b) => Date.parse(b.start) < Date.parse(body.timeMax) && Date.parse(b.end) > Date.parse(body.timeMin))
      return json({ kind: 'calendar#freeBusy', calendars: Object.fromEntries(body.items.map(({ id }: { id: string }) => [id, id === 'primary' ? { busy: during } : { errors: [{ domain: 'global', reason: 'notFound' }], busy: [] }])) })
    }
    if (path === 'calendars' && request.method === 'POST') {
      if (!body.summary) return refusal(400, 'required')
      const calendar: FakeCalendar = { ...body, id: `${newId()}@group.calendar.google.com`, sub: who.sub, entries: new Map() }
      calendars.set(calendar.id, calendar)
      return json({ kind: 'calendar#calendar', id: calendar.id, summary: calendar.summary })
    }
    const renamed = request.method === 'PATCH' && calendars.get(path.match(/^calendars\/([^/]+)$/)?.[1] ?? '')
    if (renamed && renamed.sub === who.sub) {
      Object.assign(renamed, body)
      return json({ kind: 'calendar#calendar', id: renamed.id, summary: renamed.summary })
    }
    const [, calendarId, entryId] = path.match(/^calendars\/([^/]+)\/events(?:\/([^/]+))?$/) ?? []
    const calendar = calendars.get(calendarId ?? '')
    if (calendar?.sub !== who.sub) return refusal(404, 'notFound')
    const { entries } = calendar
    const before = entries.get(entryId ?? body?.id)
    if (request.method === 'DELETE') {
      if (!before) return refusal(404, 'notFound')
      if (before.status === 'cancelled') return refusal(410, 'deleted')
      before.status = 'cancelled'
      return new Response(null, { status: 204 })
    }
    if (request.method === 'POST' && !entryId) {
      if (!/^[a-v0-9]{5,1024}$/.test(body.id)) return refusal(400, 'invalid')
      if (before) return refusal(409, 'duplicate')
    } else if (request.method !== 'PUT' || !entryId) return refusal(404, 'notFound')
    else if (!before) return refusal(404, 'notFound')
    if (!(Date.parse(body.start?.dateTime) < Date.parse(body.end?.dateTime))) return refusal(400, 'timeRangeEmpty')
    const entry: FakeEntry = { status: 'confirmed', ...body, id: entryId ?? body.id }
    entries.set(entry.id, entry)
    return json({ kind: 'calendar#event', id: entry.id, status: entry.status })
  }
  handlers.set(CALENDARS, calendarApi)

  const answer: typeof fetch = async (input, init) => {
    const address = input instanceof Request ? input.url : String(input)
    if (!hosts.some((host) => address.startsWith(host))) return before(input, init)
    const request = new Request(input, init)
    requests.push(`${request.method} ${address.split('?')[0]}`)
    const [found] = [...handlers].filter(([start]) => address.startsWith(start)).sort(([a], [b]) => b.length - a.length)
    return found ? found[1](request) : json({ error: { code: 404, errors: [{ reason: 'notFound' }] } }, 404)
  }
  globalThis.fetch = answer

  return {
    /** What was asked of Google, as "POST https://oauth2.googleapis.com/token" */
    requests,
    /** Answers all addresses that start like this, instead of what did before: for the calendar, or to be out of order. Gives back a way to undo it. */
    handle(start: string, handler: Handler) {
      const earlier = handlers.get(start)
      handlers.set(start, handler)
      return () => void (earlier ? handlers.set(start, earlier) : handlers.delete(start))
    },
    /** Who asks with `Authorization: Bearer ...`; null if that is no longer allowed */
    whoAsks: (request: Request) => permission(request.headers.get('authorization')?.replace('Bearer ', ''), 'access'),
    /** The person takes the permission back at Google. */
    withdraw: (refreshToken: string) => end(unpack<FakeToken>(refreshToken.slice('refresh.'.length))),
    /** A lasting permission, as if the person had been at Google */
    permit(person: FakePerson, scopes: string[]) {
      const token: FakeToken = { sub: person.sub, email: person.email, scopes, grant: newId() }
      remember(token)
      return `refresh.${pack(token)}`
    },
    /** The calendars the app has made in this account */
    calendarsOf: (sub: string) => [...calendars.values()].filter((c) => c.sub === sub),
    /** The person deletes a calendar at Google. */
    deleteCalendar: (id: string) => void calendars.delete(id),
    setBusy: (sub: string, times: FakeBusy[]) => void busy.set(sub, times),
    /** For a handler that lets some requests through */
    calendarApi,
    isRevoked: (refreshToken: string) => permission(refreshToken, 'refresh') === null,
    restore: () => void (globalThis.fetch = before),
  }
}
export type FakeGoogle = ReturnType<typeof installFakeGoogle>
