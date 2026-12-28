import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { env } from './env'

/** Each use has a key of its own, so that what was sealed for one cannot be passed off as another. */
type Purpose = 'google-flow' | 'calendar-permission'

const VERSION = 'v1.'
const [IV, TAG] = [12, 16]

const keyFor = (purpose: Purpose) => Buffer.from(hkdfSync('sha256', env('BETTER_AUTH_SECRET'), '', `backline ${purpose}`, 32))

/**
 * Encrypts a short text so that only this server can read or make it (AES-256-GCM). The key comes from
 * BETTER_AUTH_SECRET. If that setting changes, everyone is signed out, and the stored permissions for Google Calendar
 * can never be opened again: open() gives null, and each person has to connect their calendar anew. A stolen backup
 * of the database is of no use for them either.
 */
export function seal(purpose: Purpose, text: string): string {
  const iv = randomBytes(IV)
  const cipher = createCipheriv('aes-256-gcm', keyFor(purpose), iv)
  const sealed = Buffer.concat([iv, cipher.update(text, 'utf8'), cipher.final()])
  return VERSION + Buffer.concat([sealed, cipher.getAuthTag()]).toString('base64url')
}

/** null: changed, made for another purpose, or made with another secret */
export function open(purpose: Purpose, box: string): string | null {
  const bytes = Buffer.from(box.slice(VERSION.length), 'base64url')
  if (!box.startsWith(VERSION) || bytes.length < IV + TAG) return null
  try {
    const decipher = createDecipheriv('aes-256-gcm', keyFor(purpose), bytes.subarray(0, IV), { authTagLength: TAG })
    decipher.setAuthTag(bytes.subarray(-TAG))
    return Buffer.concat([decipher.update(bytes.subarray(IV, -TAG)), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}
