import { and, eq, gt, sql } from 'drizzle-orm'
import { betterAuth, type BetterAuthOptions, type GenericEndpointContext } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { db } from '@/db/client'
import { toSafeError } from '@/db/errors'
import { pushSubscriptions } from '@/db/schema'
import * as authTables from '@/db/schema/auth'
import { publicQuery, rows, withCompany } from '@/db/with-company'
import { googleIsOn } from '@/google/client'
import { readIdToken } from '@/google/id-token'
import { translator } from '@/messages/translator'
import { appUrl, env } from './env'
import { errorFields, log } from './log'
import { clearAttempts } from './login-limit'
import { mailErrorCode, sendMail } from './mail'

export const MIN_PASSWORD_LENGTH = 12
const building = process.env.NEXT_PHASE === 'phase-production-build'

/**
 * The login library's way to the database. Its errors come out as DbError, as from withCompany(): the library and
 * Next.js print what they catch, and the original holds the email address or token of the query.
 */
const database = (options: BetterAuthOptions) =>
  withSafeErrors(
    drizzleAdapter(db, {
      provider: 'pg',
      transaction: true,
      schema: { user: authTables.users, session: authTables.sessions, account: authTables.accounts, verification: authTables.verifications },
    })(options),
  )

function withSafeErrors<T extends object>(adapter: T): T {
  const methods = Object.entries(adapter).filter((entry): entry is [string, (...args: unknown[]) => unknown] => typeof entry[1] === 'function')
  for (const [name, method] of methods) {
    const run = name === 'transaction' ? (fn: unknown) => method((tx: object) => (fn as (tx: object) => unknown)(withSafeErrors(tx))) : method
    Object.assign(adapter, {
      [name]: async (...args: unknown[]) => {
        try {
          return await run(...args as [unknown])
        } catch (error) {
          throw toSafeError(error)
        }
      },
    })
  }
  return adapter
}

const options = (allowSignUp: boolean) =>
  ({
    // The image is built without settings; at run time a missing one stops the server.
    baseURL: building ? 'http://localhost' : appUrl(),
    secret: building ? 'only-used-while-building-the-image-0000' : process.env.BETTER_AUTH_SECRET,
    database,
    // Without it, the library prints unexpected errors itself. Now they go through onRequestError (instrumentation.ts).
    onAPIError: { throw: true },
    emailAndPassword: {
      enabled: true,
      disableSignUp: !allowSignUp,
      autoSignIn: false,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 60 * 60,
      sendResetPassword: async ({ user, token }) => {
        const t = translator('send')
        try {
          await sendMail({ to: user.email, subject: t('reset.subject'), text: t('reset.text', { link: `${appUrl()}/reset-password?token=${token}` }) })
        } catch (error) {
          log.error({ code: mailErrorCode(error) }, 'password reset email not sent')
        }
      },
      onPasswordReset: async ({ user }) => {
        await clearAttempts(user.email) // a new password is the way out of a locked account
        await stopPush(user.id) // a lost phone must not keep receiving messages
        await endResetLinks(user.id)
      },
    },
    // The library only makes the session for a Google account that is connected already. Who gets in, and the way to
    // Google and back, are ours (src/google, src/features/google), so it must neither create nor connect nor store anything.
    socialProviders: googleIsOn()
      ? {
          google: {
            clientId: env('GOOGLE_CLIENT_ID'),
            clientSecret: env('GOOGLE_CLIENT_SECRET'),
            disableSignUp: true,
            verifyIdToken: async (token: string, nonce?: string) => (await readIdToken(token, nonce ?? '')) !== null,
          },
        }
      : {},
    account: { accountLinking: { enabled: false }, updateAccountOnSignIn: false },
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    databaseHooks: {
      // Nothing reads the address and browser of a sign-in, so they are not kept (NFR-7).
      session: { create: { before: async () => ({ data: { ipAddress: null, userAgent: null } }) } },
      // The only verifications here are reset links. An expired one is just tidied up; any other goes because it is being used.
      verification: { delete: { before: async (link, context) => void (link.expiresAt > new Date() && (await endGoogle(link.value, context!))) } },
      account: { update: { before: async (_change, context) => void (context?.path === '/change-password' && (await endOthers(context))) } },
    },
    // By address. The limit per account is in login-limit.ts.
    rateLimit: {
      enabled: process.env.NODE_ENV === 'production' && process.env.AUTH_RATE_LIMIT !== 'off',
      window: 60,
      max: 200,
      customRules: { '/sign-in/email': { window: 60, max: 30 }, '/request-password-reset': { window: 60, max: 5 }, '/get-session': false },
    },
    advanced: {
      cookiePrefix: 'backline',
      // An existing account must not answer more slowly than an unknown one, so the reset email is sent afterwards.
      backgroundTasks: { handler: (task) => void task.catch((e) => log.error(errorFields(e), 'auth background task failed')) },
    },
    telemetry: { enabled: false },
    // The library puts emails into its messages and arguments: pass on only the kind of error.
    logger: { log: (level, _message, ...args) => void (level === 'error' && log.error(errorFields(args.find((a) => a instanceof Error)), 'auth library reported an error')) },
  }) satisfies BetterAuthOptions

/** Behind /api/auth. Nobody can sign up here. */
export const auth = betterAuth(options(false))

/** Can create logins. Only for accepting an invitation and for server commands; never attach it to an address. */
export const signUpAuth = betterAuth(options(true))

/** Every open link to set a new password. The value of a verification is the login's id. */
export const endResetLinks = (userId: string) => publicQuery((tx) => tx.delete(authTables.verifications).where(eq(authTables.verifications.value, userId)))

/** For the page behind the link, so that nobody thinks of a new password in vain. The library checks again when it is saved. */
export const resetLinkWorks = async (token: string) =>
  /^\w+$/.test(token) && (await publicQuery((tx) => tx.$count(authTables.verifications, and(eq(authTables.verifications.identifier, `reset-password:${token}`), gt(authTables.verifications.expiresAt, new Date()))))) > 0

/**
 * A new password, by a link or in the profile, ends the way in through Google too (FR-ACC-4): someone who found the phone
 * unlocked could have connected their own account. Only a first password leaves the account that the invitation was
 * accepted with: the login was made with it in one transaction, so both have the same time. Everything connected later
 * came with an email that promises this way out.
 * Runs in the library's transaction, before it uses up the link or saves the password: the old state can still be seen,
 * and all of it happens or nothing. Writing to the login locks it, as connecting does (src/features/google/service.ts).
 */
async function endGoogle(userId: string, { context: { internalAdapter } }: GenericEndpointContext) {
  const login = await internalAdapter.updateUser(userId, { updatedAt: new Date() })
  const accounts = await internalAdapter.findAccounts(userId)
  const hadPassword = accounts.some((a) => a.providerId === 'credential' && a.password)
  for (const a of accounts) {
    if (a.providerId === 'google' && (hadPassword || a.createdAt.getTime() !== login.createdAt.getTime())) await internalAdapter.deleteAccount(a.id)
  }
}

/**
 * A new password in the profile: Google, and every session but this one. With the password in one transaction, so that a
 * stranger who is at Google at this moment has no session any more to connect their account with.
 */
async function endOthers(context: GenericEndpointContext) {
  const { internalAdapter, session } = context.context
  await endGoogle(session!.user.id, context)
  for (const { token } of await internalAdapter.listSessions(session!.user.id)) if (token !== session!.session.token) await internalAdapter.deleteSession(token)
}

/** On every device of this login. One that is still signed in gets push again when a page is loaded there (DeviceSync). */
export async function stopPush(userId: string) {
  const companies = await publicQuery((tx) =>
    rows<{ company_id: string; employee_id: string }>(tx, sql`select company_id, employee_id from app.companies_of_user(${userId})`),
  )
  for (const c of companies) await withCompany(c.company_id, userId, (tx) => tx.delete(pushSubscriptions).where(eq(pushSubscriptions.employeeId, c.employee_id)))
}
