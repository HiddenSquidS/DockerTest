import { createHash, randomBytes } from 'node:crypto'
import { and, eq, isNull, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { DbError } from '@/db/errors'
import { companies, invitations } from '@/db/schema'
import { publicQuery, rows, type Tx } from '@/db/with-company'
import { createLogin } from '@/lib/create-login'
import { appUrl } from '@/lib/env'
import { AppError } from '@/lib/errors'
import { log } from '@/lib/log'
import { mailErrorCode, sendMail } from '@/lib/mail'
import type { Member } from '@/lib/permissions'
import { formatPhone } from '@/lib/phone'
import { smsIsOn } from '@/lib/sms'
import { translator } from '@/messages/translator'
import type { acceptSchema, inviteSchema, personSchema } from './schemas'
import { changePerson, requireSignInIsOurs } from './service'

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex')

const revokeOpen = (tx: Tx, employeeId: string) =>
  tx.update(invitations).set({ revokedAt: new Date() })
    .where(and(eq(invitations.employeeId, employeeId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))

/**
 * Makes a new link; the one before stops working. The link is returned, never stored: this is the only time it can be
 * copied. With `by: 'email'` it is also sent, after the transaction, and `sent` says whether the mail server took it.
 */
export async function invitePerson(member: Member, input: z.infer<typeof inviteSchema>): Promise<{ link: string; sent: boolean }> {
  const token = randomBytes(32).toString('base64url')
  const { email, fullName, hasPhone, contactPhone, contactEmail } = await changePerson(member, input.id, async (tx, person) => {
    if (person.userId) throw new AppError('reload') // signed up in the meantime
    if (person.deactivatedAt) throw new AppError('employee_inactive')
    await requireSignInIsOurs(tx, member, person.id)
    if (!person.email) throw new AppError('email_needed')
    // It could not be accepted: one address, one login. Of other companies nothing is said, the invited person finds out (FR-ACC-3).
    const taken = await rows(tx, sql`select 1 from employees p join auth.users u on u.id = p.user_id where p.company_id = ${member.companyId} and lower(u.email) = lower(${person.email}) limit 1`)
    if (taken.length) throw new AppError('email_of_colleague')
    await revokeOpen(tx, person.id)
    await tx.insert(invitations).values({ companyId: member.companyId, employeeId: person.id, email: person.email, tokenHash: hashToken(token), invitedBy: member.employeeId })
    const [company] = await tx.select({ contactPhone: companies.contactPhone, contactEmail: companies.contactEmail }).from(companies)
    return { email: person.email, fullName: person.fullName, hasPhone: person.phone !== null, ...company! }
  })
  const link = `${appUrl()}/invite/${token}`
  if (input.by === 'link') return { link, sent: false }

  const t = translator('send')
  const company = member.companyName
  const text = [
    t('invitation.text', { name: fullName, company, link }),
    ...(smsIsOn() ? [t(hasPhone ? 'invitation.smsWithPhone' : 'invitation.smsNoPhone', { company })] : []),
    t('email.questions', { company, phone: formatPhone(contactPhone) }),
  ].join('\n\n')
  try {
    await sendMail({ to: email, replyTo: contactEmail ?? undefined, subject: t('invitation.subject', { company }), text })
    return { link, sent: true }
  } catch (error) {
    log.error({ code: mailErrorCode(error) }, 'invitation email not sent')
    return { link, sent: false }
  }
}

export async function revokeInvitation(member: Member, input: z.infer<typeof personSchema>): Promise<void> {
  await changePerson(member, input.id, async (tx, person) => {
    await requireSignInIsOurs(tx, member, person.id)
    await revokeOpen(tx, person.id)
  })
}

type Invitation = { company_name: string; full_name: string; email: string; login_id: string | null; login_is_linked: boolean }

const find = async (tx: Tx, tokenHash: string) => (await rows<Invitation>(tx, sql`select * from app.find_invitation(${tokenHash})`))[0]

/** For the page behind the link; undefined if the link is unknown, used, cancelled or expired. */
export const findInvitation = (token: string) => publicQuery((tx) => find(tx, hashToken(token)))

/**
 * Creates the login and links it to the person (FR-ACC-3). Two transactions, because the login library has its own. If
 * the second fails, the login is left over without a person: the next try deletes it and starts again.
 */
export const acceptInvitation = ({ token, password }: z.infer<typeof acceptSchema>): Promise<void> =>
  accept(token, async (invitation, tokenHash) => {
    const userId = await createLogin({ email: invitation.email, name: invitation.full_name, password })
    await publicQuery((tx) => linkInvited(tx, tokenHash, userId))
  })

export const linkInvited = (tx: Tx, tokenHash: string, userId: string) => tx.execute(sql`select app.accept_invitation(${tokenHash}, ${userId})`)

/**
 * The frame of every way to accept an invitation; `create` makes the login and links it. Two clicks at the same moment
 * collide in one of its steps; whoever loses looks again and finds the invitation used.
 */
export async function accept<T>(token: string, create: (invitation: Invitation, tokenHash: string) => Promise<T>): Promise<T> {
  const tokenHash = hashToken(token)
  for (let attempt = 1; ; attempt++) {
    const invitation = await findInvitation(token)
    if (!invitation) throw new AppError('invitation_invalid')
    if (invitation.login_is_linked) throw new AppError('email_in_use')
    if (invitation.login_id) await deleteLeftOver(tokenHash, invitation.login_id)
    try {
      return await create(invitation, tokenHash)
    } catch (error) {
      if (attempt === 3 || !isCollision(error)) throw error
    }
  }
}

const isCollision = (error: unknown) =>
  (error instanceof AppError && error.code === 'email_in_use') ||
  (error instanceof DbError && ['28000', '23503', '40P01'].includes(error.code)) // not valid any more, login deleted, deadlock

/** Deletes a login without a person, unless another click is about to link it. */
async function deleteLeftOver(tokenHash: string, loginId: string) {
  await new Promise((done) => setTimeout(done, 300))
  await publicQuery(async (tx) => {
    // The lock waits for a link being made. Only a new statement sees its result.
    await tx.execute(sql`select from auth.users where id = ${loginId} for update`)
    const now = await find(tx, tokenHash)
    if (now?.login_id === loginId && !now.login_is_linked) await tx.execute(sql`delete from auth.users where id = ${loginId}`)
  })
}
