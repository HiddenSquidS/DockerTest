import { signUpAuth } from './auth'
import { AppError } from './errors'

/** Creates a login with a password. Refuses short passwords and addresses that already have one. */
export async function createLogin(input: { email: string; name: string; password: string }): Promise<string> {
  try {
    const { user } = await signUpAuth.api.signUpEmail({ body: input })
    return user.id
  } catch (error) {
    const code = (error as { body?: { code?: string } }).body?.code
    if (code === 'PASSWORD_TOO_SHORT') throw new AppError('password_short')
    if (code?.startsWith('USER_ALREADY_EXISTS')) throw new AppError('email_in_use')
    throw error
  }
}
