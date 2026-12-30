import { myEvents } from '@/features/me/queries'
import { auth } from '@/lib/auth'
import { forOwnPages } from '@/lib/own-pages'
import { memberOf } from '@/lib/session'

/**
 * The copy that phones keep for offline reading. The service worker erases it when this says that nobody is signed in.
 * Every signed-in page asks for it when it opens, so this is also where a login in use is made to last another 30 days.
 */
export const GET = forOwnPages(async (request) => {
  const { response: session, headers } = await auth.api.getSession({ headers: request.headers, returnHeaders: true })
  const member = session && (await memberOf(session.user.id))
  if (!member) return Response.json({ signedOut: true }, { status: 401, headers: { 'cache-control': 'no-store' } })
  const answer = Response.json(await myEvents(member), { headers: { 'cache-control': 'no-store' } })
  for (const cookie of headers.getSetCookie()) answer.headers.append('set-cookie', cookie)
  return answer
})
