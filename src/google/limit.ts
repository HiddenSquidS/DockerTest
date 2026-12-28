const WINDOW_MS = 60_000
const MAX = 30 // the same as for sign-in with a password, see lib/auth.ts

let since = 0
const visits = new Map<string, number>()

/**
 * Each finished flow makes the server ask Google, and the limits of the login library do not cover our own routes.
 * So one address cannot do that without end. Kept in memory: there is one web server.
 */
export function tooOften(request: Request): boolean {
  if (process.env.NODE_ENV !== 'production' || process.env.AUTH_RATE_LIMIT === 'off') return false
  if (Date.now() - since > WINDOW_MS) {
    visits.clear()
    since = Date.now()
  }
  const address = request.headers.get('x-forwarded-for') ?? '' // from Caddy, which drops one that the visitor made up
  const count = (visits.get(address) ?? 0) + 1
  visits.set(address, count)
  return count > MAX
}
