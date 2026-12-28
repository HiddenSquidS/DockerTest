import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { notificationDeliveries } from '@/db/schema'
import { withCompany } from '@/db/with-company'
import type { Report } from './sms'

const uuid = z.uuid()

/**
 * The operator could not deliver an SMS that the provider had accepted: it becomes "not delivered". There is no new
 * attempt, because the operator has already tried for hours. A reference that is not ours changes nothing.
 */
export async function applyReport({ reference, delivered }: Report): Promise<void> {
  const [companyId, notificationId] = reference.split('_')
  if (delivered || !uuid.safeParse(companyId).success || !uuid.safeParse(notificationId).success) return
  const row = and(eq(notificationDeliveries.notificationId, notificationId!), eq(notificationDeliveries.channel, 'sms'))
  await withCompany(companyId!, null, async (tx) => {
    // Lock first, on its own: the report can arrive before the worker has stored "sent", and must wait for that.
    await tx.select({ id: notificationDeliveries.notificationId }).from(notificationDeliveries).where(row).for('update')
    await tx
      .update(notificationDeliveries)
      .set({ status: 'failed', sentAt: null, lastError: 'sms_undelivered' })
      .where(and(row, eq(notificationDeliveries.status, 'sent')))
  })
}
