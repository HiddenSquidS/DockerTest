import { and, eq, ne, sql } from 'drizzle-orm'
import { accounts, sessions, users } from '@/db/schema/auth'
import { publicQuery, type Tx } from '@/db/with-company'
import { accept, linkInvited } from '@/features/people/invitations'
import type { GooglePerson } from '@/google/id-token'
import { auth, stopPush } from '@/lib/auth'
import { addGoogle, createGoogleLogin } from '@/lib/create-login'
import { AppError } from '@/lib/errors'
import type { Member } from '@/lib/permissions'
import { tellConnected } from './tell'

const isGoogle = eq(accounts.providerId, 'google')
const ownerOf = async (tx: Tx, sub: string) => (await tx.select({ userId: accounts.userId }).from(accounts).where(and(isGoogle, eq(accounts.accountId, sub))))[0]?.userId
/** Whoever else changes how this person signs in waits. Only a new statement sees what they did. */
const lockLogin = (tx: Tx, where: ReturnType<typeof eq>) => tx.select({ id: users.id, googleKnownAt: users.googleKnownAt }).from(users).where(where).for('update')

/**
 * Whose login a Google account opens (FR-ACC-7): the one it is connected to. Failing that, the one with the same
 * address, if Google vouches for it, and if that login never had a Google account: an address can be given to someone
 * new, and who has disconnected Google meant it. It is connected then. Everyone else gets the same answer, also when a
 * login with that address exists: so nobody can find out by it who has one.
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
  if (tell) void tellConnected(tell.email, 'googleConnected')
  return userId
}

async function loginToConnect(tx: Tx, { email, sub }: GooglePerson) {
  const [login] = await lockLogin(tx, eq(sql`lower(${users.email})`, email))
  if (!login) return undefined
  // Known since a moment ago, if the same person pressed twice.
  return !login.googleKnownAt || (await ownerOf(tx, sub)) === login.id ? login.id : undefined
}

/** One login has one Google account: another one takes the place of the first. Gives the address to tell; nothing if it was connected already. */
async function connect(tx: Tx, userId: string, sub: string): Promise<{ email: string; replaced: boolean } | undefined> {
  const owner = await ownerOf(tx, sub)
  if (owner === userId) return undefined
  if (owner) throw new AppError('google_taken')
  const { rowCount } = await tx.delete(accounts).where(and(isGoogle, eq(accounts.userId, userId)))
  await addGoogle(tx, userId, sub)
  const [login] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId))
  return { email: login!.email, replaced: rowCount! > 0 }
}

/**
 * Changes how someone signs in, from their profile. `headers` carry the login cookie. Between that and now, a new
 * password can have ended this session: then nothing is changed any more.
 */
async function changeWays<T>({ userId }: Member, headers: Headers, change: (tx: Tx, session: string) => Promise<T>): Promise<T> {
  const now = await auth.api.getSession({ headers, query: { disableRefresh: true } })
  return publicQuery(async (tx) => {
    await lockLogin(tx, eq(users.id, userId))
    if (!now || !(await tx.$count(sessions, and(eq(sessions.id, now.session.id), eq(sessions.userId, userId))))) throw new AppError('not_signed_in')
    return change(tx, now.session.id)
  })
}

/** An account that is taken away may have been a stranger's, and may have opened a session elsewhere. */
const endOtherSessions = (tx: Tx, userId: string, session: string) => tx.delete(sessions).where(and(eq(sessions.userId, userId), ne(sessions.id, session)))

/**
 * From the profile: the person is signed in, so any Google account will do. Says whether it took the place of another
 * one; then all other devices are signed out, as after disconnecting.
 */
export async function linkGoogle(member: Member, { sub }: GooglePerson, headers: Headers): Promise<'link' | 'replaced'> {
  const tell = await changeWays(member, headers, async (tx, session) => {
    const made = await connect(tx, member.userId, sub)
    if (made?.replaced) await endOtherSessions(tx, member.userId, session)
    return made
  })
  if (tell) void tellConnected(tell.email, 'googleConnected')
  if (!tell?.replaced) return 'link'
  await stopPush(member.userId)
  return 'replaced'
}

const waysOf = async (tx: Tx, userId: string) => {
  const found = await tx.select({ provider: accounts.providerId, hasPassword: sql<boolean>`${accounts.password} is not null` }).from(accounts).where(eq(accounts.userId, userId))
  return { password: found.some((a) => a.provider === 'credential' && a.hasPassword), google: found.some((a) => a.provider === 'google') }
}
/** How this person can sign in */
export type Ways = Awaited<ReturnType<typeof waysOf>>
export const waysToSignIn = ({ userId }: Member): Promise<Ways> => publicQuery((tx) => waysOf(tx, userId))

/** All other devices are signed out. From then on only connecting in the profile makes Google work again (FR-ACC-7). */
export async function disconnectGoogle(member: Member, headers: Headers): Promise<void> {
  await changeWays(member, headers, async (tx, session) => {
    if (!(await waysOf(tx, member.userId)).password) throw new AppError('last_way_to_sign_in')
    await tx.delete(accounts).where(and(isGoogle, eq(accounts.userId, member.userId)))
    await endOtherSessions(tx, member.userId, session)
  })
  await stopPush(member.userId)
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
