import { sql } from 'drizzle-orm'
import { rows, type Tx } from '@/db/with-company'
import { AppError } from '@/lib/errors'
import type { EventPlan, PlanItem } from './times'

export type PlanRow = {
  kind: PlanItem['kind']
  id: string
  /** Item for gear, null for shifts */
  item_id: string | null
  name: string
  label: string | null
  quantity: number | null
  from: string
  to: string
}

// Times as text, to the microsecond: they come back unchanged and are compared exactly. JavaScript reads the year 10000 as +010000.
const exact = (column: string) => sql.raw(`case when ${column} >= '10000-01-01Z' then '+0' else '' end || to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`)

/** Every shift and every gear line with own times, with their exact times. */
export const planRows = (tx: Tx, eventId: string) =>
  rows<PlanRow>(tx, sql`
    select 'shift' as kind, id, null::uuid as item_id, name, null as label, null::integer as quantity, ${exact('starts_at')} as "from", ${exact('ends_at')} as "to"
      from event_shifts where event_id = ${eventId}
    union all
    select 'unit', b.id, i.id, i.name, u.asset_label, null, ${exact('b.own_gear_out_at')}, ${exact('b.own_gear_back_at')}
      from event_units b join equipment_units u on u.id = b.unit_id join equipment_items i on i.id = u.item_id
     where b.event_id = ${eventId} and b.own_gear_out_at is not null
    union all
    select 'bulk', b.id, i.id, i.name, null, b.quantity, ${exact('b.own_gear_out_at')}, ${exact('b.own_gear_back_at')}
      from event_bulk_items b join equipment_items i on i.id = b.item_id
     where b.event_id = ${eventId} and b.own_gear_out_at is not null
    order by 7, 8, 4, 5`)

export async function readPlan(tx: Tx, eventId: string): Promise<EventPlan> {
  const [event] = await rows<Omit<EventPlan, 'items'>>(tx, sql`
    select id as "eventId", version, status, time_zone as "timeZone", ${exact('starts_at')} as start, ${exact('ends_at')} as "end",
           ${exact('gear_out_at')} as "gearOut", ${exact('gear_back_at')} as "gearBack",
           exists (select from event_units where event_id = e.id and own_gear_out_at is null)
             or exists (select from event_bulk_items where event_id = e.id and own_gear_out_at is null) as "hasGear"
      from events e where id = ${eventId}`)
  if (!event) throw new AppError('not_found')
  return { ...event, items: groupPlan(await planRows(tx, eventId)) }
}

/** Shifts one by one; units of one item with the same times together, "LED PAR light (LED-01, LED-02)". */
export function groupPlan(found: PlanRow[]): PlanItem[] {
  const groups = new Map<string, PlanRow[]>()
  for (const r of found) {
    const key = r.kind === 'unit' ? `${r.item_id} ${r.from} ${r.to}` : r.id
    groups.set(key, [...(groups.get(key) ?? []), r])
  }
  return [...groups.values()].map((g) => {
    const [r] = g as [PlanRow, ...PlanRow[]]
    const name = r.kind === 'unit' ? `${r.name} (${g.map((x) => x.label).join(', ')})` : r.kind === 'bulk' ? `${r.name} × ${r.quantity}` : r.name
    return { key: r.id, kind: r.kind, ids: g.map((x) => x.id), name, from: r.from, to: r.to }
  })
}
