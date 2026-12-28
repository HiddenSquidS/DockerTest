import { giveUp } from '@/lib/send-action'

type Answer = 'ok' | 'offline' | { status: number; code?: string }

/** Calls the login library. Only through /api/auth do its limits against guessing apply. */
export async function postAuth(path: 'sign-in/email' | 'request-password-reset' | 'reset-password', body: Record<string, string>): Promise<Answer> {
  try {
    const response = await fetch(`/api/auth/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: giveUp() })
    if (response.ok) return 'ok'
    const { code } = await response.json().catch(() => ({}))
    return { status: response.status, code }
  } catch {
    return 'offline'
  }
}

/** After signing in. A full load, so that nothing of an earlier login stays in memory. */
export const enter = (path: string) => window.location.assign(path)
