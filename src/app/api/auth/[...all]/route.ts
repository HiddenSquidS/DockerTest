import { sql } from 'drizzle-orm'
import { publicQuery } from '@/db/with-company'
import { newPassword } from '@/features/people/schemas'
import { auth } from '@/lib/auth'
import { toAppError } from '@/lib/errors'
import { clearAttempts, countAttempt } from '@/lib/login-limit'
import { forOwnPages } from '@/lib/own-pages'
import { memberOf } from '@/lib/session'

// Everything else the login library offers stays unreachable. Changing a password goes through an action.
const allowed = new Set(['/sign-in/email', '/sign-out', '/request-password-reset', '/reset-password'])

export const POST = forOwnPages(async (request: Request) => {
  try {
    return await answer(request)
  } catch (error) {
    if (toAppError(error).code !== 'invalid') throw error
    return Response.json({ code: 'INVALID' }, { status: 400 }) // characters that no address or link has
  }
})

async function answer(request: Request) {
  const path = new URL(request.url).pathname.replace('/api/auth', '')
  if (!allowed.has(path)) return new Response(null, { status: 404 })
  if (path === '/reset-password') {
    const body = await request.clone().json().catch(() => null)
    if (typeof body?.newPassword === 'string' && !newPassword.safeParse(body.newPassword).success) {
      return Response.json({ code: 'PASSWORD_TOO_SHORT' }, { status: 400 })
    }
    return auth.handler(request)
  }
  if (path !== '/sign-in/email') return auth.handler(request)

  const body = await request.clone().json().catch(() => null)
  const email = typeof body?.email === 'string' ? body.email : ''
  if (!email) return Response.json({ code: 'INVALID_EMAIL_OR_PASSWORD' }, { status: 401 })
  if (!(await countAttempt(email))) return Response.json({ code: 'TOO_MANY_ATTEMPTS' }, { status: 429 })
  const response = await auth.handler(request)
  if (!response.ok) return response
  await clearAttempts(email)
  const { user } = await response.clone().json()
  if (await memberOf(user.id)) return response
  await publicQuery((tx) => tx.execute(sql`delete from auth.sessions where user_id = ${user.id}`))
  return Response.json({ code: 'NO_ACCESS' }, { status: 403 }) // deactivated (BR-12)
}
