import { appUrl, env } from '@/lib/env'

export const SIGN_IN_SCOPES = ['openid', 'email', 'profile']
/** Calendars that the app itself has made, and no others */
export const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created'
/** When someone is busy, and nothing else */
export const BUSY_SCOPE = 'https://www.googleapis.com/auth/calendar.freebusy'

const TIMEOUT_MS = 10_000
const MAX_ANSWER = 1024 * 1024

/** Whether the server has been set up for Google. Half of it is a mistake, which stops the server like a missing setting. */
export function googleIsOn(): boolean {
  const set = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'].filter((name) => process.env[name])
  if (set.length === 1) throw new Error(`Only ${set[0]} is set. Google needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET; without Google, leave both empty.`)
  return set.length === 2
}

/** Has to be entered at Google exactly like this. */
export const redirectAddress = () => `${appUrl()}/api/google/callback`

/** `code` is Google's own word for it, such as `invalid_grant`, or `no_answer`. Never holds a token, an address or an answer. */
export class GoogleError extends Error {
  constructor(
    readonly code: string,
    readonly status?: number,
  ) {
    super(`google ${code}`)
    this.name = 'GoogleError'
  }
}

/** Where the browser goes to ask the person. `offline`: also for a permission that lasts, for calendars. */
export function authorizationUrl(ask: { scopes: string[]; state: string; nonce: string; challenge: string; offline: boolean }): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.search = new URLSearchParams({
    client_id: env('GOOGLE_CLIENT_ID'),
    redirect_uri: redirectAddress(),
    response_type: 'code',
    scope: ask.scopes.join(' '),
    state: ask.state,
    nonce: ask.nonce,
    code_challenge: ask.challenge,
    code_challenge_method: 'S256',
    // Always lets them choose the account: with only one signed in, Google would take that one, also if it was the wrong one.
    // Google gives a lasting permission only together with its question, so that is asked each time.
    ...(ask.offline ? { access_type: 'offline', prompt: 'consent select_account' } : { prompt: 'select_account' }),
  }).toString()
  return url.toString()
}

type Tokens = { access_token?: unknown; expires_in?: unknown; refresh_token?: unknown; id_token?: unknown; scope?: unknown }

const text = (value: unknown) => (typeof value === 'string' && value ? value : null)
const scopesOf = ({ scope }: Tokens) => text(scope)?.split(' ') ?? []

const askForTokens = async (form: Record<string, string>) =>
  (await askGoogle('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ client_id: env('GOOGLE_CLIENT_ID'), client_secret: env('GOOGLE_CLIENT_SECRET'), ...form }),
  })) as Tokens

/** Turns the code from the callback into tokens. A code works once, and only with the `verifier` it was asked for with. */
export async function exchangeCode(code: string, verifier: string): Promise<{ idToken: string; refreshToken: string | null; scopes: string[] }> {
  const tokens = await askForTokens({ grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: redirectAddress() })
  const idToken = text(tokens.id_token)
  if (!idToken) throw new GoogleError('no_id_token')
  return { idToken, refreshToken: text(tokens.refresh_token), scopes: scopesOf(tokens) }
}

/** A key for about an hour. GoogleError `invalid_grant`: the permission is gone, and only the person can give it again. */
export async function refreshAccessToken(refreshToken: string): Promise<{ accessToken: string; expiresAt: Date; scopes: string[] }> {
  const tokens = await askForTokens({ grant_type: 'refresh_token', refresh_token: refreshToken })
  const accessToken = text(tokens.access_token)
  if (!accessToken) throw new GoogleError('no_access_token')
  return { accessToken, expiresAt: new Date(Date.now() + (Number(tokens.expires_in) || 0) * 1000), scopes: scopesOf(tokens) }
}

/** Gives a permission back. Fine too if it was gone already. */
export async function revoke(token: string): Promise<void> {
  try {
    await askGoogle('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token }) })
  } catch (error) {
    if (!(error instanceof GoogleError && error.code === 'invalid_token')) throw error
  }
}

type GoogleHost = 'https://oauth2.googleapis.com/' | 'https://www.googleapis.com/'

/** One question to Google, answered in JSON (null if the answer is empty). Everything but success is a GoogleError. */
export async function askGoogle(url: `${GoogleHost}${string}`, { timeoutMs = TIMEOUT_MS, ...init }: RequestInit & { timeoutMs?: number } = {}): Promise<unknown> {
  let status: number, body: string
  try {
    // Never followed to another address: tokens go along with the request.
    const response = await fetch(url, { ...init, cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
    status = response.status
    body = await read(response)
  } catch (error) {
    throw error instanceof GoogleError ? error : new GoogleError('no_answer')
  }
  const answer = parse(body)
  if (status < 200 || status > 299) throw new GoogleError(reason(answer) ?? `http_${status}`, status)
  if (answer === undefined) throw new GoogleError('not_json', status)
  return answer
}

async function read(response: Response): Promise<string> {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of response.body ?? []) {
    size += part.length
    if (size > MAX_ANSWER) throw new GoogleError('too_long', response.status)
    parts.push(part)
  }
  return Buffer.concat(parts).toString('utf8')
}

function parse(body: string): unknown {
  if (!body) return null
  try {
    return JSON.parse(body)
  } catch {
    return undefined
  }
}

/** {"error":"invalid_grant"} for tokens, {"error":{"errors":[{"reason":"rateLimitExceeded"}]}} for calendars */
function reason(answer: unknown): string | undefined {
  const error = (answer as { error?: string | { errors?: { reason?: string }[] } } | null | undefined)?.error
  const word = typeof error === 'string' ? error : error?.errors?.[0]?.reason
  return typeof word === 'string' && /^\w{1,40}$/.test(word) ? word : undefined
}
