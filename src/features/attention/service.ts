import { and, inArray, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { notifications } from '@/db/schema'
import { seesEvent, seesPerson } from '@/db/scope'
import { takeTurn } from '@/db/turn'
import { withCompany } from '@/db/with-company'
import { AppError } from '@/lib/errors'
import { requireManager, type Member } from '@/lib/permissions'
import type { toldSchema } from './schemas'

/** "I told them": this changes nothing on the event, which may even be cancelled, so it needs no editEvent(). */
export async function markTold(member: Member, { notificationIds }: z.output<typeof toldSchema>) {
  requireManager(member)
  await withCompany(member.companyId, member.userId, async (tx) => {
    await takeTurn(tx, member)
    const { rowCount } = await tx.update(notifications).set({ handledAt: new Date() }).where(and(
      inArray(notifications.id, notificationIds), seesEvent(member, sql`notifications.event_id`), seesPerson(member, sql`notifications.employee_id`),
    ))
    if (!rowCount) throw new AppError('not_found')
  })
}
