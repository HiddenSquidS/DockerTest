import { asc, inArray, sql, type SQL } from 'drizzle-orm'
import { eventEquipment } from '@/db/schema'
import { seesEvent } from '@/db/scope'
import { parseTimestamp, rows, type Tx } from '@/db/with-company'
import { hiddenNumber, ifSeen } from '@/features/events/hidden'
import type { Member } from '@/lib/permissions'
import { sameTimes } from './groups'

export type Window = { out: Date; back: Date }

/** One problem of one gear line, from app.gear_clashes() (query 5.3) */
export type Clash = {
  eventId: string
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
  /** Null too for an event the member may not see; `otherHidden` then has a number for it (BR-18) */
  otherEventId: string | null
  otherHidden?: number | null
  otherEventName: string | null
  otherOutAt: Date | null
  otherBackAt: Date | null
  /** Pieces on the other event at that time */
  otherQuantity: number | null
}

/** The item is looked up by the id of one table at a time: with coalesce() of the two, the row-level security would read all items. */
const clashesOf = (tx: Tx, member: Member, events: SQL) =>
  rows<Clash>(
    tx,
    sql`with e as materialized (${events})
        select e.id as "eventId", c.line_id as "lineId", c.item_name as "itemName", c.asset_label as "assetLabel", c.problem,
               case when exists (select from equipment_items i where i.id = p.item_id and i.archived_at is not null) or exists (select from equipment_items i where i.id = u.item_id and i.archived_at is not null) then 'archived' else coalesce(u.status, 'in_service') end as state,
               p.quantity as planned, case when p.id is not null then greatest(c.stock - (c.needed - p.quantity), 0) end as left, c.stock,
               (select sum(o.quantity)::int from event_bulk_items o
                 where o.item_id = p.item_id and o.event_id = c.other_event_id and o.booked_window = tstzrange(c.other_out_at, c.other_back_at)) as "otherQuantity",
               ${ifSeen(member, sql`c.other_event_id`, sql`c.other_event_id`)} as "otherEventId", ${ifSeen(member, sql`c.other_event_id`, sql`c.other_event_name`)} as "otherEventName",
               ${hiddenNumber(member, sql`c.other_event_id`)} as "otherHidden", c.other_out_at as "otherOutAt", c.other_back_at as "otherBackAt"
          from e cross join lateral app.gear_clashes(e.id) c
          left join event_bulk_items p on p.id = c.line_id
          left join event_units l on l.id = c.line_id
          left join equipment_units u on u.id = l.unit_id
         order by c.item_name, c.asset_label, c.other_out_at`,
    ['otherOutAt', 'otherBackAt'],
  )

export const gearClashes = (tx: Tx, member: Member, eventId: string): Promise<Clash[]> => clashesOf(tx, member, sql`select ${eventId}::uuid as id`)
/** Of every tentative event that is still open and that the member may see */
export const planClashes = (tx: Tx, member: Member) =>
  clashesOf(tx, member, sql`select id from events where status = 'tentative' and id in (select app.open_events()) and ${seesEvent(member, sql`events.id`)}`)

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
  /** The same of events the member may not see: only when they have it (BR-18) */
  hiddenPlans: Window[]
}

const range = (w: Window): SQL => sql`tstzrange(${w.out}, ${w.back})`

/** Plans the member may not see, as the database gives them: without what tells which event it is */
type HiddenPlans = { outAt: string; backAt: string }[] | null
const hiddenWindows = (plans: HiddenPlans): Window[] => (plans ?? []).map((p) => ({ out: parseTimestamp(p.outAt), back: parseTimestamp(p.backAt) })).sort((a, b) => +a.out - +b.out || +a.back - +b.back)
/** One entry per event and window, from bookings `b` */
const hiddenPlans = (member: Member) => sql`jsonb_agg(distinct jsonb_build_object('event', b.event_id, 'outAt', lower(b.booked_window), 'backAt', upper(b.booked_window))) filter (where not ${seesEvent(member, sql`b.event_id`)})`

/** What is free of every item, or of one, seen from an event and a gear window. One query, whatever the size of the inventory. */
export async function stockInWindow(tx: Tx, member: Member, eventId: string, window: Window, itemId?: string): Promise<StockItem[]> {
  const found = await rows<Omit<StockItem, 'hiddenPlans'> & { hidden: HiddenPlans }>(tx, sql`
    with wanted as materialized (
      select item_id, array_agg(distinct name order by name) filter (where ${seesEvent(member, sql`b.event_id`)}) as names, array_agg(unit_id) as unit_ids, ${hiddenPlans(member)} as hidden
        from (select u.item_id, e.name, u.id as unit_id, b.event_id, b.booked_window
                from events e join event_units b on b.event_id = e.id and b.booked_window && ${range(window)} join equipment_units u on u.id = b.unit_id
               where e.status = 'tentative' and e.id <> ${eventId}
              union all
              select b.item_id, e.name, null, b.event_id, b.booked_window
                from events e join event_bulk_items b on b.event_id = e.id and b.booked_window && ${range(window)}
               where e.status = 'tentative' and e.id <> ${eventId}) b
       group by item_id
    )
    select i.id, i.name, i.brand, i.model, i.item_group as "group", c.name as category, i.tracking,
           s.total, greatest(s.free, 0) as free, greatest(coalesce(s.free_if_all, s.free), 0) as "freeIfAll", coalesce(w.names, '{}') as "wantedBy", w.hidden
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
  return found.map(({ hidden, ...item }) => ({ ...item, hiddenPlans: hiddenWindows(hidden) }))
}

/** Without id and name if the member may not see the event */
export type Holder = { eventId: string | null; eventName: string | null; outAt: Date; backAt: Date }
export type UnitChoice = {
  id: string
  label: string
  condition: 'good' | 'worn' | 'damaged'
  inService: boolean
  /** The confirmed event that has it in the window, or this event itself */
  heldBy: Holder | null
  wantedBy: string[]
  hiddenPlans: Window[]
}

/** Every unit of an item that is not retired, and who has it in the window. */
export async function unitsInWindow(tx: Tx, member: Member, eventId: string, itemId: string, window: Window): Promise<UnitChoice[]> {
  const units = await rows<Omit<UnitChoice, 'heldBy' | 'hiddenPlans'> & { eventId: string | null; eventName: string | null; outAt: Date | null; backAt: Date | null; hidden: HiddenPlans }>(tx, sql`
    select u.id, u.asset_label as label, u.condition, u.status = 'in_service' as "inService",
           ${ifSeen(member, sql`h.event_id`, sql`h.event_id`)} as "eventId", ${ifSeen(member, sql`h.event_id`, sql`h.name`)} as "eventName", h.out_at as "outAt", h.back_at as "backAt",
           array(select distinct e.name from event_units b join events e on e.id = b.event_id
                  where b.unit_id = u.id and b.event_status = 'tentative' and b.event_id <> ${eventId} and b.booked_window && ${range(window)} and ${seesEvent(member, sql`b.event_id`)}) as "wantedBy",
           (select ${hiddenPlans(member)} from event_units b
             where b.unit_id = u.id and b.event_status = 'tentative' and b.event_id <> ${eventId} and b.booked_window && ${range(window)}) as hidden
      from equipment_units u
      left join lateral (select b.event_id, e.name, lower(b.booked_window) as out_at, upper(b.booked_window) as back_at
                           from event_units b join events e on e.id = b.event_id
                          where b.unit_id = u.id and (b.event_status = 'confirmed' or b.event_id = ${eventId}) and b.booked_window && ${range(window)}
                          order by b.event_id = ${eventId} desc, lower(b.booked_window) limit 1) h on true
     where u.item_id = ${itemId} and u.status <> 'retired'`, ['outAt', 'backAt'])
  return units
    .map(({ eventId: holder, eventName, outAt, backAt, hidden, ...unit }) => ({ ...unit, hiddenPlans: hiddenWindows(hidden), heldBy: outAt && backAt ? { eventId: holder, eventName, outAt, backAt } : null }))
    .sort((a, b) => byLabel(a.label, b.label))
}
