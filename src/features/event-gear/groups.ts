import type { Clash } from './queries'

/** Cuts the sorted lines of a group into runs with the same times. */
export function sameTimes<T extends { outAt: Date; backAt: Date; ownTimes: boolean }>(lines: T[]): T[][] {
  const runs: T[][] = []
  for (const line of lines) {
    const last = runs.at(-1)?.[0]
    if (last && +last.outAt === +line.outAt && +last.backAt === +line.backAt && last.ownTimes === line.ownTimes) runs.at(-1)!.push(line)
    else runs.push([line])
  }
  return runs
}

/** Problems that stop confirming. A moved event may keep a unit that is out of service (BR-6). */
export const stopsConfirming = ({ problem }: Pick<Clash, 'problem'>) => problem !== 'also_tentative'
export const stopsMoving = ({ problem }: Pick<Clash, 'problem'>) => problem === 'booked' || problem === 'too_few'

export type ClashGroup = Pick<Clash, 'problem' | 'itemName' | 'state' | 'planned' | 'left' | 'stock'> & {
  key: string
  labels: string[]
  /** Without id and name, but with a number, if the member may not see the event */
  others: { id: string | null; name: string | null; hidden: number | null; quantity: number | null; outAt: Date; backAt: Date }[]
}

/**
 * Says each thing once: units with the same problem together, and one entry per bulk item with all events that share it.
 * A unit that is out of service has to be swapped anyway, so which plans want it too does not matter.
 */
export function groupClashes(clashes: Clash[]): ClashGroup[] {
  const broken = new Set(clashes.filter((c) => c.problem === 'not_in_service').map((c) => c.lineId))
  const groups = new Map<string, ClashGroup>()
  for (const c of clashes) {
    if (broken.has(c.lineId) && c.problem === 'also_tentative') continue
    // On this event twice: each of its lines names the other one, which is the same thing said twice.
    const other = c.otherEventId === c.eventId ? [c.otherEventId] : [c.otherEventId ?? c.otherHidden, c.otherOutAt?.getTime(), c.otherBackAt?.getTime()]
    const key = [c.problem, c.state, c.itemName, ...(c.assetLabel ? other : ['pieces'])].join('|')
    let group = groups.get(key)
    if (!group) groups.set(key, (group = { key, problem: c.problem, itemName: c.itemName, labels: [], state: c.state, planned: c.planned, left: c.left, stock: c.stock, others: [] }))
    if (c.assetLabel && !group.labels.includes(c.assetLabel)) group.labels.push(c.assetLabel)
    // Of several lines of one item, the one that is short of most
    if (c.planned! - c.left! > group.planned! - group.left!) Object.assign(group, { planned: c.planned, left: c.left })
    if ((c.otherEventId || c.otherHidden) && !group.others.some((o) => o.id === c.otherEventId && o.hidden === (c.otherHidden ?? null) && +o.outAt === +c.otherOutAt! && +o.backAt === +c.otherBackAt!))
      group.others.push({ id: c.otherEventId, name: c.otherEventName, hidden: c.otherHidden ?? null, quantity: c.otherQuantity, outAt: c.otherOutAt!, backAt: c.otherBackAt! })
  }
  return [...groups.values()]
}
