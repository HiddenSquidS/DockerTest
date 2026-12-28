import { appUrl } from './env'


/**
 * For every route handler that uses the login cookie. The browser sends it along from other addresses of our domain
 * too, for example from the firm's website, so a request from a page that is not ours is refused. /api/auth
 * has a check of its own.
 */
export const forOwnPages = <C>(handler: (request: Request, context: C) => Promise<Response>) => async (request: Request, context: C) =>
  fromOwnPage(request) ? handler(request, context) : new Response(null, { status: 403 })

function fromOwnPage({ method, headers }: Request) {
  const origin = headers.get('origin')
  if (origin || method !== 'GET') return origin === new URL(appUrl()).origin // browsers send it with everything but GET
  return ['same-origin', 'none', null].includes(headers.get('sec-fetch-site')) // none: opened by hand
}
