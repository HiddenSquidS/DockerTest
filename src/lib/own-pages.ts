import { appUrl } from './env'

type Handler = (request: Request) => Promise<Response>

/**
 * For every route handler that uses the login cookie. The browser sends it along from other addresses of our domain
 * too, for example from the firm's website, so a request from a page that is not ours is refused. Server Actions and
 * /api/auth have checks of their own.
 */
export const forOwnPages = (handler: Handler): Handler => async (request) =>
  fromOwnPage(request) ? handler(request) : new Response(null, { status: 403 })

function fromOwnPage({ method, headers }: Request) {
  const origin = headers.get('origin')
  if (origin || method !== 'GET') return origin === new URL(appUrl()).origin // browsers send it with everything but GET
  return ['same-origin', 'none', null].includes(headers.get('sec-fetch-site')) // none: opened by hand
}
