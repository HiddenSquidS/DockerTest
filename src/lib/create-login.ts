import { sql } from 'drizzle-orm'
import { publicQuery } from '@/db/with-company'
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
