import pino from 'pino'
import { DbError, toSafeError } from '@/db/errors'

/** JSON to stdout. Never pass names, emails, phone numbers, message texts, tokens or request bodies. */
export const log = pino({ level: process.env.LOG_LEVEL ?? 'info', base: { service: process.env.SERVICE_NAME ?? 'web' } })

/** An error as fields that are safe to log: never its message, which can hold what was being saved. */
export function errorFields(error: unknown) {
  const safe = toSafeError(error)
  if (safe instanceof DbError) return { error: safe.message }
  if (safe instanceof Error) return { error: safe.name, where: safe.stack?.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('at ')).slice(0, 3) }
  return { error: 'unknown' }
}
