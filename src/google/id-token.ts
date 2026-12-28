import { verifyGoogleIdToken } from 'better-auth/social-providers'
import { env } from '@/lib/env'

const TIMEOUT_MS = 10_000

/** `sub` is Google's own number of the account. It stays when the address changes. */
export type GooglePerson = { sub: string; email: string; vouched: boolean }

/**
 * Who Google says this is; null if the token is not from Google, not for this app, too old, or not the answer to our
 * question (`nonce`). The login library checks the signature with Google's keys.
 */
export async function readIdToken(token: string, nonce: string): Promise<GooglePerson | null> {
  if (!nonce) return null // the library would leave out that check
  const claims = await inTime(verifyGoogleIdToken({ token, nonce, audience: env('GOOGLE_CLIENT_ID') }))
  if (!claims || typeof claims.sub !== 'string' || !claims.sub || typeof claims.email !== 'string') return null
  const email = claims.email.toLowerCase()
  // Google vouches only for its own addresses and those of its business customers (`hd`). For any other it knows
  // that a link sent there was opened once, perhaps years ago (FR-ACC-7).
  const vouched = claims.email_verified === true && (email.endsWith('@gmail.com') || (typeof claims.hd === 'string' && claims.hd !== ''))
  return { sub: claims.sub, email, vouched }
}

/** The library asks Google for its keys without a time limit. */
async function inTime<T>(answer: Promise<T>): Promise<T | null> {
  let timer: NodeJS.Timeout
  const late = new Promise<null>((done) => (timer = setTimeout(done, TIMEOUT_MS, null)))
  return Promise.race([answer, late]).finally(() => clearTimeout(timer))
}
