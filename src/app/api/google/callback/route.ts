import { connectCalendar } from '@/features/calendar/service'
import { acceptWithGoogle, linkGoogle, openSession, recognise } from '@/features/google/service'
import { exchangeCode, GoogleError, googleIsOn } from '@/google/client'
import { calendarScopes, endFlow, isForCalendar, pageOf, readFlow, type Flow } from '@/google/flow'
import { readIdToken } from '@/google/id-token'
import { tooOften } from '@/google/limit'
import { appUrl } from '@/lib/env'
import { AppError, toAppError } from '@/lib/errors'
import { errorFields, log } from '@/lib/log'
import { currentMember } from '@/lib/session'

/** Where to go now, and the cookies of a new session */
type Outcome = { path: string; cookies?: string[] }

/**
 * Google sends the browser back here, whatever it was asked for. The request comes from a page of Google, so it cannot
 * be checked with forOwnPages(). Instead it must bring the state of a cookie that this browser got at the start.
 */
export async function GET(request: Request) {
  if (!googleIsOn()) return new Response(null, { status: 404 })
  const state = new URL(request.url).searchParams.get('state') ?? ''
  const flow = readFlow(request, state)
  const { path, cookies = [] } = flow ? await finish(flow, request) : { path: pageOf({ for: (await currentMember()) ? 'link' : 'signin' }, 'google_failed') }
  const headers = new Headers({ location: appUrl() + path, 'cache-control': 'no-store' })
  for (const cookie of [...endFlow(request, state), ...cookies]) headers.append('set-cookie', cookie)
  return new Response(null, { status: 302, headers })
}

async function finish(flow: Flow, request: Request): Promise<Outcome> {
  try {
    return await answer(flow, request)
  } catch (error) {
    const code = error instanceof GoogleError ? 'google_failed' : toAppError(error).code
    if (error instanceof GoogleError) log.warn({ code: `google_${error.code}`, for: flow.for }, 'Google refused or did not answer')
    if (code === 'unexpected') log.error(errorFields(error), 'coming back from Google failed')
    if (code === 'not_signed_in') return { path: pageOf({ for: 'signin', next: pageOf(flow) }, code) }
    if (code === 'forbidden' && flow.for === 'company') return { path: pageOf({ for: 'link' }, code) }
    return { path: pageOf(flow, code === 'unexpected' ? 'google_failed' : code) }
  }
}

async function answer(flow: Flow, request: Request): Promise<Outcome> {
  const said = new URL(request.url).searchParams
  if (said.get('error') === 'access_denied') throw new AppError('google_cancelled')
  const code = said.get('code')
  if (!code || tooOften(request)) throw new AppError('google_failed')

  const member = flow.userId ? await currentMember() : null
  if (flow.userId && !member) throw new AppError('not_signed_in')
  if (member && member.userId !== flow.userId) throw new AppError('google_failed') // someone else has signed in meanwhile

  const { idToken, refreshToken, scopes } = await exchangeCode(code, flow.verifier)
  const person = await readIdToken(idToken, flow.nonce)
  if (!person) throw new AppError('google_failed')

  if (isForCalendar(flow.for)) {
    if (flow.for === 'company' && member!.role !== 'owner') throw new AppError('forbidden')
    if (!calendarScopes[flow.for].every((scope) => scopes.includes(scope))) throw new AppError('google_calendar_refused') // the person can untick them at Google
    if (!refreshToken) throw new AppError('google_failed')
    await connectCalendar(member!, { for: flow.for, sub: person.sub, email: person.email, refreshToken, scopes }, request.headers)
    return { path: pageOf(flow, flow.for) }
  }
  if (flow.for === 'link') {
    return { path: pageOf(flow, await linkGoogle(member!, person, request.headers)) }
  }
  const userId = flow.for === 'invite' ? await acceptWithGoogle(flow.token!, person) : await recognise(person)
  return { path: flow.next ?? '/', cookies: await openSession(userId, idToken, flow.nonce) }
}
