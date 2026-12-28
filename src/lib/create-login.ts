import { randomUUID } from 'node:crypto'
import { sql } from 'drizzle-orm'
import { DbError, toSafeError } from '@/db/errors'
import { accounts, users } from '@/db/schema/auth'
import { publicQuery, type Tx } from '@/db/with-company'
import { signUpAuth } from './auth'
import { AppError } from './errors'

/** Creates a login with a password. Refuses short passwords and addresses that already have one. */
export async function createLogin(input: { email: string; name: string; password: string }): Promise<string> {
  try {
    const { user } = await signUpAuth.api.signUpEmail({ body: input })
    // For an address that already has a login, the library answers as if it had created one, with an invented id.
    const { rowCount } = await publicQuery((tx) => tx.execute(sql`select from auth.users where id = ${user.id}`))
    if (!rowCount) throw new AppError('email_in_use')
    return user.id
  } catch (error) {
    const code = (error as { body?: { code?: string } }).body?.code
    if (code === 'PASSWORD_TOO_SHORT') throw new AppError('password_short')
    if (code === 'FAILED_TO_CREATE_USER') {
      // Two at the same moment: the unique address in the database lets one win.
      const { rowCount } = await publicQuery((tx) => tx.execute(sql`select from auth.users where lower(email) = lower(${input.email})`))
      if (rowCount) throw new AppError('email_in_use')
    }
    throw error
  }
}

/**
 * Creates a login that is used with a Google account and has no password yet. Written here and not by the login
 * library, which would take name and address from Google. `sub` is Google's number of the account; nothing else of it
 * is kept.
 */
export async function createGoogleLogin(tx: Tx, input: { email: string; name: string; sub: string }): Promise<string> {
  const id = randomUUID()
  try {
    await tx.insert(users).values({ id, name: input.name, email: input.email.toLowerCase() })
    await addGoogle(tx, id, input.sub)
    return id
  } catch (error) {
    const safe = toSafeError(error)
    throw safe instanceof DbError && safe.constraint === 'users_email_key' ? new AppError('email_in_use') : safe
  }
}

export const addGoogle = (tx: Tx, userId: string, sub: string) => tx.insert(accounts).values({ id: randomUUID(), userId, providerId: 'google', accountId: sub })
