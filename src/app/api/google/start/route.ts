import { z } from 'zod'
import { googleIsOn } from '@/google/client'
import { pageOf, purposes, startFlow } from '@/google/flow'
import { appUrl } from '@/lib/env'
import { nextPath } from '@/lib/next-path'
import { forOwnPages } from '@/lib/own-pages'
import { currentMember } from '@/lib/session'

const askSchema = z.object({
  for: z.enum(purposes),
  next: z.string().transform(nextPath).pipe(z.string().max(1000)).optional().catch(undefined), // it has to fit into a cookie
  // In the address, like in that of the page this comes from. Both answers send the browser on at once, nothing
  // writes our addresses down, and Google never gets to see it (Referrer-Policy).
  token: z.string().regex(/^[\w-]{20,100}$/).optional(),
})

const goTo = (address: string, cookies: string[] = []) =>
  new Response(null, { status: 302, headers: [['location', address], ['cache-control', 'no-store'], ...cookies.map((cookie): [string, string] => ['set-cookie', cookie])] })

/**
 * Sends the browser to Google: `<a href="/api/google/start?for=...">`, a plain link, because Next's own would load it in
 * advance. Only from our own pages, so that nobody can be made to connect an account without wanting to.
 */
export const GET = forOwnPages(async (request) => {
  const ask = askSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))
  if (!googleIsOn() || !ask.success || (ask.data.for === 'invite') !== (ask.data.token !== undefined)) return new Response(null, { status: 404 })
  const { for: purpose, token } = ask.data

  if (purpose === 'signin' || purpose === 'invite') {
    const { address, cookies } = startFlow(purpose === 'invite' ? { for: purpose, token } : { for: purpose, next: ask.data.next }, request)
    return goTo(address, cookies)
  }
  const member = await currentMember()
  if (!member) return goTo(appUrl() + pageOf({ for: 'signin', next: pageOf({ for: purpose }) }))
  if (purpose === 'company' && member.role !== 'owner') return goTo(appUrl() + pageOf({ for: 'link' }, 'forbidden'))
  const { address, cookies } = startFlow({ for: purpose, userId: member.userId }, request)
  return goTo(address, cookies)
})
