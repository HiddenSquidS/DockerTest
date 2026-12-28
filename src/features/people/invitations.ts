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
import { translator } from '@/messages/translator'
import type { acceptSchema, inviteSchema, personSchema } from './schemas'
import { changePerson } from './service'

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
  const { email, fullName, hasPhone, replyTo } = await changePerson(member, input.id, async (tx, person) => {
    if (person.userId) throw new AppError('reload') // signed up in the meantime
    if (person.deactivatedAt) throw new AppError('employee_inactive')
    if (!person.email) throw new AppError('email_needed')
    await revokeOpen(tx, person.id)
    await tx.insert(invitations).values({ companyId: member.companyId, employeeId: person.id, email: person.email, tokenHash: hashToken(token), invitedBy: member.employeeId })
    const [company] = await tx.select({ replyTo: companies.contactEmail }).from(companies)
    return { email: person.email, fullName: person.fullName, hasPhone: person.phone !== null, replyTo: company!.replyTo ?? undefined }
  })
  const link = `${appUrl()}/invite/${token}`
  if (input.by === 'link') return { link, sent: false }

  const t = translator('send')
  const sms = t(hasPhone ? 'invitation.smsOn' : 'invitation.smsOff', { company: member.companyName })
  try {
    await sendMail({ to: email, replyTo, subject: t('invitation.subject', { company: member.companyName }), text: t('invitation.text', { name: fullName, company: member.companyName, link, sms }) })
    return { link, sent: true }
  } catch (error) {
    log.error({ code: mailErrorCode(error) }, 'invitation email not sent')
    return { link, sent: false }
  }
}

export async function revokeInvitation(member: Member, input: z.infer<typeof personSchema>): Promise<void> {
  await changePerson(member, input.id, (tx, person) => revokeOpen(tx, person.id))
}

type Invitation = { company_name: string; full_name: string; email: string; login_id: string | null; login_is_linked: boolean }

const find = async (tx: Tx, tokenHash: string) => (await rows<Invitation>(tx, sql`select * from app.find_invitation(${tokenHash})`))[0]

/** For the page behind the link; undefined if the link is unknown, used, cancelled or expired. */
export const findInvitation = (token: string) => publicQuery((tx) => find(tx, hashToken(token)))

/**
 * Creates the login and links it to the person (FR-ACC-3). Two transactions, because the login library has its own. If
 * the second fails, the login is left over without a person: the next try deletes it and starts again. Two clicks at
 * the same moment collide in one of the steps; whoever loses looks again and finds the invitation used.
 */
export async function acceptInvitation({ token, password }: z.infer<typeof acceptSchema>): Promise<void> {
  const tokenHash = hashToken(token)
  for (let attempt = 1; ; attempt++) {
    const invitation = await findInvitation(token)
    if (!invitation) throw new AppError('invitation_invalid')
    if (invitation.login_is_linked) throw new AppError('email_in_use')
    if (invitation.login_id) await deleteLeftOver(tokenHash, invitation.login_id)
    try {
      const userId = await createLogin({ email: invitation.email, name: invitation.full_name, password })
      await publicQuery((tx) => tx.execute(sql`select app.accept_invitation(${tokenHash}, ${userId})`))
      return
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
