import { sql } from 'drizzle-orm'
import { rows, type Tx } from '@/db/with-company'
import type { Clash } from './problems'

export const gearClashes = (tx: Tx, eventId: string) =>
  rows<Clash>(tx, sql`select * from app.gear_clashes(${eventId}) order by item_name, asset_label, other_out_at`, ['other_out_at', 'other_back_at'])
