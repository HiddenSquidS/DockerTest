import { eq, inArray, sql } from 'drizzle-orm'
import { eventBulkItems } from '@/db/schema'
import { rows, type Tx } from '@/db/with-company'
import { AppError } from '@/lib/errors'
import { MAX_QUANTITY } from './schemas'

/**
 * For every save that changes times, while the constraints are deferred: lines of one bulk item that now have the same
 * times become one with all their pieces, because the same line twice is refused. Returns the lines that got more.
 */
export async function mergeEqualLines(tx: Tx, eventId: string): Promise<string[]> {
  const equal = await rows<{ ids: string[]; total: number }>(tx, sql`
    select array_agg(id::text) as ids, sum(quantity)::int as total from event_bulk_items
     where event_id = ${eventId} group by item_id, own_gear_out_at, own_gear_back_at having count(*) > 1`)
  for (const { ids: [keep, ...rest], total } of equal) {
    if (total > MAX_QUANTITY) throw new AppError('quantity_limit')
    await tx.delete(eventBulkItems).where(inArray(eventBulkItems.id, rest))
    await tx.update(eventBulkItems).set({ quantity: total }).where(eq(eventBulkItems.id, keep!))
  }
  return equal.map(({ ids }) => ids[0]!)
}
