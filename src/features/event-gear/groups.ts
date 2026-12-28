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

export type ClashGroup = Pick<Clash, 'problem' | 'itemName' | 'needed' | 'stock' | 'planned'> & {
  key: string
  labels: string[]
  others: { id: string; name: string; outAt: Date; backAt: Date; quantity: number | null }[]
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
    const key = [c.problem, c.itemName, ...(c.assetLabel ? [c.otherEventId, c.otherOutAt?.getTime(), c.otherBackAt?.getTime()] : ['pieces'])].join('|')
    let group = groups.get(key)
    if (!group) groups.set(key, (group = { key, problem: c.problem, itemName: c.itemName, labels: [], needed: c.needed, stock: c.stock, planned: c.planned, others: [] }))
    if (c.assetLabel && !group.labels.includes(c.assetLabel)) group.labels.push(c.assetLabel)
    if ((c.needed ?? 0) > (group.needed ?? 0)) Object.assign(group, { needed: c.needed, planned: c.planned }) // two lines of one item: the worst moment
    if (c.otherEventId && !group.others.some((o) => o.id === c.otherEventId && +o.outAt === +c.otherOutAt! && +o.backAt === +c.otherBackAt!))
      group.others.push({ id: c.otherEventId, name: c.otherEventName!, outAt: c.otherOutAt!, backAt: c.otherBackAt!, quantity: c.otherQuantity })
  }
  return [...groups.values()]
}
