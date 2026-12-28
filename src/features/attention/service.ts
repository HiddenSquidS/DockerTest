import { inArray } from 'drizzle-orm'
import { z } from 'zod'
import { notifications } from '@/db/schema'
import { withCompany } from '@/db/with-company'
import { AppError } from '@/lib/errors'
import { requireManager, type Member } from '@/lib/permissions'

export const toldSchema = z.object({ notificationIds: z.array(z.uuid()).min(1).max(1000) })

/** "I told them": this changes nothing on the event, which may even be cancelled, so it needs no editEvent(). */
export async function markTold(member: Member, { notificationIds }: z.output<typeof toldSchema>) {
  requireManager(member)
  await withCompany(member.companyId, member.userId, async (tx) => {
    const { rowCount } = await tx.update(notifications).set({ handledAt: new Date() }).where(inArray(notifications.id, notificationIds))
    if (!rowCount) throw new AppError('not_found')
  })
}
