import { auth } from '@/lib/auth'
import { clearAttempts, countAttempt } from '@/lib/login-limit'

// Everything else the login library offers stays unreachable. Changing a password goes through a Server Action.
const allowed = new Set(['/sign-in/email', '/sign-out', '/request-password-reset', '/reset-password'])

export async function POST(request: Request) {
  const path = new URL(request.url).pathname.replace('/api/auth', '')
  if (!allowed.has(path)) return new Response(null, { status: 404 })
  if (path !== '/sign-in/email') return auth.handler(request)

  const body = await request.clone().json().catch(() => null)
  const email = typeof body?.email === 'string' ? body.email : ''
  if (!email) return Response.json({ code: 'INVALID_EMAIL_OR_PASSWORD' }, { status: 401 })
  if (!(await countAttempt(email))) return Response.json({ code: 'TOO_MANY_ATTEMPTS' }, { status: 429 })
  const response = await auth.handler(request)
  if (response.ok) await clearAttempts(email)
  return response
}
