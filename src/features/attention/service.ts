import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { notifications } from '@/db/schema'
import { withCompany } from '@/db/with-company'
import { AppError } from '@/lib/errors'
import { requireManager, type Member } from '@/lib/permissions'

export const toldSchema = z.object({ notificationId: z.uuid() })

/** "I told them": the message changes nothing on the event, which may even be cancelled, so this needs no editEvent(). */
export async function markTold(member: Member, { notificationId }: z.output<typeof toldSchema>) {
  requireManager(member)
  await withCompany(member.companyId, member.userId, async (tx) => {
    const { rowCount } = await tx.update(notifications).set({ handledAt: new Date() }).where(eq(notifications.id, notificationId))
    if (!rowCount) throw new AppError('not_found')
  })
}
