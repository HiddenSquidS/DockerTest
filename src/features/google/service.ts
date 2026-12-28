import { and, eq, sql } from 'drizzle-orm'
import { accounts, sessions, users } from '@/db/schema/auth'
import { publicQuery, type Tx } from '@/db/with-company'
import { accept, linkInvited } from '@/features/people/invitations'
import type { GooglePerson } from '@/google/id-token'
import { auth } from '@/lib/auth'
import { addGoogle, createGoogleLogin } from '@/lib/create-login'
import { appUrl } from '@/lib/env'
import { AppError } from '@/lib/errors'
import { log } from '@/lib/log'
import { mailErrorCode, sendMail } from '@/lib/mail'
import type { Member } from '@/lib/permissions'
import { translator } from '@/messages/translator'

const isGoogle = eq(accounts.providerId, 'google')
const ownerOf = async (tx: Tx, sub: string) => (await tx.select({ userId: accounts.userId }).from(accounts).where(and(isGoogle, eq(accounts.accountId, sub))))[0]?.userId
/** Whoever else changes how this person signs in waits. Only a new statement sees what they did. */
const lockLogin = (tx: Tx, where: ReturnType<typeof eq>) => tx.select({ id: users.id }).from(users).where(where).for('update')

/**
 * Whose login a Google account opens (FR-ACC-7): the one it is connected to. Failing that, the one with the same
 * address, if Google vouches for it, and if no other Google account opens that login: an address can be given to
 * someone new. It is connected then. Everyone else gets the same answer, also when a login with that address exists:
 * so nobody can find out by it who has one.
 */
export async function recognise(person: GooglePerson): Promise<string> {
  const { userId, tell } = await publicQuery(async (tx) => {
    const known = await ownerOf(tx, person.sub)
    const userId = known ?? (person.vouched ? await loginToConnect(tx, person) : undefined)
    if (!userId) throw new AppError('google_unknown')
    // Someone deactivated, whose session would open nothing (BR-12), or a login left over from an unfinished invitation
    const { rowCount } = await tx.execute(sql`select from app.companies_of_user(${userId})`)
    if (!rowCount) throw new AppError('employee_inactive')
    return { userId, tell: known ? undefined : await connect(tx, userId, person.sub) }
  })
  if (tell) void sayConnected(tell)
  return userId
}

async function loginToConnect(tx: Tx, { email, sub }: GooglePerson) {
  const [login] = await lockLogin(tx, eq(sql`lower(${users.email})`, email))
  if (!login) return undefined
  const [other] = await tx.select({ sub: accounts.accountId }).from(accounts).where(and(isGoogle, eq(accounts.userId, login.id)))
  return !other || other.sub === sub ? login.id : undefined
}

/** One login has one Google account: another one takes the place of the first. Gives the address to tell; none if it was connected already. */
async function connect(tx: Tx, userId: string, sub: string): Promise<string | undefined> {
  const owner = await ownerOf(tx, sub)
  if (owner === userId) return undefined
  if (owner) throw new AppError('google_taken')
  await tx.delete(accounts).where(and(isGoogle, eq(accounts.userId, userId)))
  await addGoogle(tx, userId, sub)
  return (await tx.select({ email: users.email }).from(users).where(eq(users.id, userId)))[0]!.email
}

/**
 * It may have been someone else, on a phone left unlocked. The way out that this names, a new password, disconnects Google
 * (endGoogle in src/lib/auth.ts). Nobody waits for it, and it can fail: the account is connected by then.
 */
async function sayConnected(email: string) {
  const t = translator('send')
  try {
    await sendMail({ to: email, subject: t('googleConnected.subject'), text: t('googleConnected.text', { link: `${appUrl()}/forgot-password` }) })
  } catch (error) {
    log.error({ code: mailErrorCode(error) }, 'email about a connected Google account not sent')
  }
}

/**
 * From the profile: the person is signed in, so any Google account will do. `headers` carry the login cookie. Getting the
 * answer from Google takes a moment, in which a new password can end this session: then nothing is connected any more.
 */
export async function linkGoogle({ userId }: Member, { sub }: GooglePerson, headers: Headers): Promise<void> {
  const now = await auth.api.getSession({ headers, query: { disableRefresh: true } })
  const tell = await publicQuery(async (tx) => {
    await lockLogin(tx, eq(users.id, userId))
    if (!now || !(await tx.$count(sessions, and(eq(sessions.id, now.session.id), eq(sessions.userId, userId))))) throw new AppError('not_signed_in')
    return connect(tx, userId, sub)
  })
  if (tell) void sayConnected(tell)
}

const waysOf = async (tx: Tx, userId: string) => {
  const found = await tx.select({ provider: accounts.providerId, hasPassword: sql<boolean>`${accounts.password} is not null` }).from(accounts).where(eq(accounts.userId, userId))
  return { password: found.some((a) => a.provider === 'credential' && a.hasPassword), google: found.some((a) => a.provider === 'google') }
}
/** How this person can sign in */
export type Ways = Awaited<ReturnType<typeof waysOf>>
export const waysToSignIn = ({ userId }: Member): Promise<Ways> => publicQuery((tx) => waysOf(tx, userId))

export async function disconnectGoogle({ userId }: Member): Promise<void> {
  await publicQuery(async (tx) => {
    await lockLogin(tx, eq(users.id, userId))
    if (!(await waysOf(tx, userId)).password) throw new AppError('last_way_to_sign_in')
    await tx.delete(accounts).where(and(isGoogle, eq(accounts.userId, userId)))
  })
}

/** An invitation accepted with Google instead of a password. The link says who it is, so the address at Google does not matter. */
export const acceptWithGoogle = (token: string, { sub }: GooglePerson): Promise<string> =>
  accept(token, (invitation, tokenHash) =>
    publicQuery(async (tx) => {
      if (await ownerOf(tx, sub)) throw new AppError('google_taken')
      const userId = await createGoogleLogin(tx, { email: invitation.email, name: invitation.full_name, sub })
      await linkInvited(tx, tokenHash, userId)
      return userId
    }),
  )

/**
 * Signs in to the login that this Google account is connected to, and gives the cookies for it. The library checks the
 * token once more. Its sign-in has no other way in: it is not reachable from outside (api/auth), and may not connect or create.
 */
export async function openSession(userId: string, idToken: string, nonce: string): Promise<string[]> {
  const { headers, response } = await auth.api.signInSocial({ body: { provider: 'google', idToken: { token: idToken, nonce } }, returnHeaders: true })
  if (!('user' in response) || response.user.id !== userId) throw new AppError('google_failed') // connected to another login at this very moment
  return headers.getSetCookie()
}
