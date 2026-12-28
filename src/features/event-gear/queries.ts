import { asc, inArray, sql, type SQL } from 'drizzle-orm'
import { rows, type Tx } from '@/db/with-company'
import { eventEquipment } from '@/db/schema'
import { sameTimes } from './groups'

export type Window = { out: Date; back: Date }

/** One problem of one gear line, from app.gear_clashes() (query 5.3) */
export type Clash = {
  lineId: string
  itemName: string
  /** Null for a bulk item, which has the four numbers instead */
  assetLabel: string | null
  problem: 'booked' | 'too_few' | 'not_in_service' | 'also_tentative'
  /** The unit or item itself; every state but 'in_service' means that it cannot go */
  state: 'in_service' | 'out_of_service' | 'retired' | 'archived'
  /** Pieces on this line, and how many of `stock` the other bookings leave for it at the busiest moment */
  planned: number | null
  left: number | null
  stock: number | null
  otherEventId: string | null
  otherEventName: string | null
  otherOutAt: Date | null
  otherBackAt: Date | null
  /** Pieces on the other event at that time */
  otherQuantity: number | null
}

const clashesOf = (tx: Tx, events: SQL) =>
  rows<Clash & { eventId: string }>(
    tx,
    sql`with e as materialized (${events})
        select e.id as "eventId", c.line_id as "lineId", c.item_name as "itemName", c.asset_label as "assetLabel", c.problem,
               case when i.archived_at is not null then 'archived' else coalesce(u.status, 'in_service') end as state,
               p.quantity as planned, case when p.id is not null then greatest(c.stock - (c.needed - p.quantity), 0) end as left, c.stock,
               (select sum(o.quantity)::int from event_bulk_items o
                 where o.item_id = p.item_id and o.event_id = c.other_event_id and o.booked_window = tstzrange(c.other_out_at, c.other_back_at)) as "otherQuantity",
               c.other_event_id as "otherEventId", c.other_event_name as "otherEventName", c.other_out_at as "otherOutAt", c.other_back_at as "otherBackAt"
          from e cross join lateral app.gear_clashes(e.id) c
          left join event_bulk_items p on p.id = c.line_id
          left join event_units l on l.id = c.line_id
          left join equipment_units u on u.id = l.unit_id
          join equipment_items i on i.id = coalesce(p.item_id, u.item_id)
         order by c.item_name, c.asset_label, c.other_out_at`,
    ['otherOutAt', 'otherBackAt'],
  )

export const gearClashes = (tx: Tx, eventId: string): Promise<Clash[]> => clashesOf(tx, sql`select ${eventId}::uuid as id`)
/** Of every tentative event that is still open */
export const planClashes = (tx: Tx) => clashesOf(tx, sql`select id from events where status = 'tentative' and id in (select app.open_events())`)

export type GearLine = {
  id: string
  unitId: string | null // null = bulk
  label: string | null
  quantity: number
  outAt: Date
  backAt: Date
  ownTimes: boolean
  needsReplacement: boolean
}
/** All lines of one item. Lines with the same times stand together, the earliest first. */
export type GearGroup = { itemId: string; itemName: string; lines: GearLine[] }

const byLabel = new Intl.Collator('en', { numeric: true }).compare

async function gearGroups(tx: Tx, eventIds: string[]): Promise<Map<string, GearGroup[]>> {
  const events = new Map<string, GearGroup[]>(eventIds.map((id) => [id, []]))
  if (!eventIds.length) return events
  const found = await tx.select().from(eventEquipment).where(inArray(eventEquipment.eventId, eventIds)).orderBy(asc(eventEquipment.itemName), asc(eventEquipment.itemId))
  for (const row of found) {
    const groups = events.get(row.eventId)!
    let group = groups.at(-1)
    if (group?.itemId !== row.itemId) groups.push((group = { itemId: row.itemId, itemName: row.itemName, lines: [] }))
    group.lines.push({
      id: row.lineId, unitId: row.unitId, label: row.assetLabel, quantity: row.quantity,
      outAt: row.gearOutAt, backAt: row.gearBackAt, ownTimes: row.hasOwnTimes, needsReplacement: row.needsReplacement,
    })
  }
  for (const groups of events.values())
    for (const { lines } of groups)
      lines.sort((a, b) => +a.outAt - +b.outAt || +a.backAt - +b.backAt || +a.ownTimes - +b.ownTimes || byLabel(a.label ?? '', b.label ?? ''))
  return events
}

export const eventGear = async (tx: Tx, eventId: string) => (await gearGroups(tx, [eventId])).get(eventId)!

export type CrewGear = { itemName: string; quantity: number; labels: string[]; outAt: Date; backAt: Date; ownTimes: boolean }

/**
 * The gear list as crew see it (FR-EQP-6): one entry per item and gear times, for each event asked for.
 * The caller decides which events the person may see.
 */
export async function crewGearList(tx: Tx, eventIds: string[]): Promise<Map<string, CrewGear[]>> {
  const events = await gearGroups(tx, eventIds)
  return new Map([...events].map(([id, groups]) => [
    id,
    groups.flatMap((group) =>
      sameTimes(group.lines).map((lines) => ({
        itemName: group.itemName,
        quantity: lines.reduce((sum, line) => sum + line.quantity, 0),
        labels: lines.flatMap((line) => line.label ?? []),
        outAt: lines[0]!.outAt,
        backAt: lines[0]!.backAt,
        ownTimes: lines[0]!.ownTimes,
      })),
    ),
  ]))
}

export type StockItem = {
  id: string
  name: string
  brand: string | null
  model: string | null
  group: 'musical' | 'miscellaneous'
  category: string | null
  tracking: 'individual' | 'bulk'
  /** Units in service, or pieces owned */
  total: number
  /** Can still be added to this event in the window (BR-2, BR-3) */
  free: number
  /** The same if every tentative event goes ahead */
  freeIfAll: number
  /** Tentative events that want this item in the window */
  wantedBy: string[]
}

const range = (w: Window): SQL => sql`tstzrange(${w.out}, ${w.back})`

/** What is free of every item, or of one, seen from an event and a gear window. One query, whatever the size of the inventory. */
export function stockInWindow(tx: Tx, eventId: string, window: Window, itemId?: string): Promise<StockItem[]> {
  return rows<StockItem>(tx, sql`
    with wanted as materialized (
      select item_id, array_agg(distinct name order by name) as names, array_agg(unit_id) as unit_ids
        from (select u.item_id, e.name, u.id as unit_id
                from events e join event_units b on b.event_id = e.id and b.booked_window && ${range(window)} join equipment_units u on u.id = b.unit_id
               where e.status = 'tentative' and e.id <> ${eventId}
              union all
              select b.item_id, e.name, null
                from events e join event_bulk_items b on b.event_id = e.id and b.booked_window && ${range(window)}
               where e.status = 'tentative' and e.id <> ${eventId}) x
       group by item_id
    )
    select i.id, i.name, i.brand, i.model, i.item_group as "group", c.name as category, i.tracking,
           s.total, greatest(s.free, 0) as free, greatest(coalesce(s.free_if_all, s.free), 0) as "freeIfAll", coalesce(w.names, '{}') as "wantedBy"
      from equipment_items i
      left join equipment_categories c on c.id = i.category_id
      left join wanted w on w.item_id = i.id
     cross join lateral (
        select count(*)::int as total, count(*) filter (where f.is_free)::int as free,
               count(*) filter (where f.is_free and u.id <> all (coalesce(w.unit_ids, '{}')))::int as free_if_all
          from equipment_units u
         cross join lateral (select
               not exists (select from event_units b where b.unit_id = u.id and b.event_status = 'confirmed' and b.booked_window && ${range(window)})
           and not exists (select from event_units b where b.unit_id = u.id and b.event_id = ${eventId} and b.booked_window && ${range(window)}) as is_free) f
         where i.tracking = 'individual' and u.item_id = i.id and u.status = 'in_service'
        having i.tracking = 'individual'
        union all
        select i.bulk_quantity, i.bulk_quantity - app.bulk_peak(i.id, p.span, ${eventId}),
               case when w.item_id is not null then i.bulk_quantity - app.bulk_peak(i.id, p.span, ${eventId}, true) end
          from (select ${range(window)} * tstzrange(now(), null) as span) p
         where i.tracking = 'bulk') s
     where i.archived_at is null ${itemId ? sql`and i.id = ${itemId}` : sql``}
     order by lower(i.name), i.id`)
}

export type Holder = { eventId: string; eventName: string; outAt: Date; backAt: Date }
export type UnitChoice = {
  id: string
  label: string
  condition: 'good' | 'worn' | 'damaged'
  inService: boolean
  /** The confirmed event that has it in the window, or this event itself */
  heldBy: Holder | null
  wantedBy: string[]
}

/** Every unit of an item that is not retired, and who has it in the window. */
export async function unitsInWindow(tx: Tx, eventId: string, itemId: string, window: Window): Promise<UnitChoice[]> {
  const units = await rows<Omit<UnitChoice, 'heldBy'> & Partial<Holder>>(tx, sql`
    select u.id, u.asset_label as label, u.condition, u.status = 'in_service' as "inService",
           h.event_id as "eventId", h.name as "eventName", h.out_at as "outAt", h.back_at as "backAt",
           array(select distinct e.name from event_units b join events e on e.id = b.event_id
                  where b.unit_id = u.id and b.event_status = 'tentative' and b.event_id <> ${eventId} and b.booked_window && ${range(window)}) as "wantedBy"
      from equipment_units u
      left join lateral (select b.event_id, e.name, lower(b.booked_window) as out_at, upper(b.booked_window) as back_at
                           from event_units b join events e on e.id = b.event_id
                          where b.unit_id = u.id and (b.event_status = 'confirmed' or b.event_id = ${eventId}) and b.booked_window && ${range(window)}
                          order by b.event_id = ${eventId} desc, lower(b.booked_window) limit 1) h on true
     where u.item_id = ${itemId} and u.status <> 'retired'`, ['outAt', 'backAt'])
  return units
    .map(({ eventId: holder, eventName, outAt, backAt, ...unit }) => ({ ...unit, heldBy: holder ? { eventId: holder, eventName: eventName!, outAt: outAt!, backAt: backAt! } : null }))
    .sort((a, b) => byLabel(a.label, b.label))
}
