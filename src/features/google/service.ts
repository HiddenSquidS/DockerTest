import { and, eq, sql } from 'drizzle-orm'
import { accounts, users } from '@/db/schema/auth'
import { publicQuery, type Tx } from '@/db/with-company'
import { accept, linkInvited } from '@/features/people/invitations'
import type { GooglePerson } from '@/google/id-token'
import { auth } from '@/lib/auth'
import { addGoogle, createGoogleLogin } from '@/lib/create-login'
import { AppError } from '@/lib/errors'
import type { Member } from '@/lib/permissions'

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
export function recognise(person: GooglePerson): Promise<string> {
  return publicQuery(async (tx) => {
    const known = await ownerOf(tx, person.sub)
    const userId = known ?? (person.vouched ? await loginToConnect(tx, person) : undefined)
    if (!userId) throw new AppError('google_unknown')
    // Someone deactivated, whose session would open nothing (BR-12), or a login left over from an unfinished invitation
    const { rowCount } = await tx.execute(sql`select from app.companies_of_user(${userId})`)
    if (!rowCount) throw new AppError('employee_inactive')
    if (!known) await connect(tx, userId, person.sub)
    return userId
  })
}

async function loginToConnect(tx: Tx, { email, sub }: GooglePerson) {
  const [login] = await lockLogin(tx, eq(sql`lower(${users.email})`, email))
  if (!login) return undefined
  const [other] = await tx.select({ sub: accounts.accountId }).from(accounts).where(and(isGoogle, eq(accounts.userId, login.id)))
  return !other || other.sub === sub ? login.id : undefined
}

/** One login has one Google account: another one takes the place of the first. */
async function connect(tx: Tx, userId: string, sub: string) {
  const owner = await ownerOf(tx, sub)
  if (owner === userId) return
  if (owner) throw new AppError('google_taken')
  await tx.delete(accounts).where(and(isGoogle, eq(accounts.userId, userId)))
  await addGoogle(tx, userId, sub)
}

/** From the profile: the person is signed in, so any Google account will do. */
export async function linkGoogle({ userId }: Member, { sub }: GooglePerson): Promise<void> {
  await publicQuery(async (tx) => {
    await lockLogin(tx, eq(users.id, userId))
    await connect(tx, userId, sub)
  })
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
