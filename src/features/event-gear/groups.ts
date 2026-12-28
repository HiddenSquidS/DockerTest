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

export type ClashGroup = {
  key: string
  problem: Clash['problem']
  itemName: string
  labels: string[]
  state: Clash['state']
  planned: number | null
  left: number | null
  stock: number | null
  others: { id: string; name: string; quantity: number | null; outAt: Date; backAt: Date }[]
}

/** Says each thing once: units with the same problem together, and one entry per bulk item with all events that share it. */
export function groupClashes(clashes: Clash[]): ClashGroup[] {
  const groups = new Map<string, ClashGroup>()
  for (const c of clashes) {
    const key = [c.problem, c.state, c.itemName, ...(c.assetLabel ? [c.otherEventId, c.otherOutAt?.getTime(), c.otherBackAt?.getTime()] : ['pieces'])].join('|')
    let group = groups.get(key)
    if (!group) groups.set(key, (group = { key, problem: c.problem, itemName: c.itemName, labels: [], state: c.state, planned: c.planned, left: c.left, stock: c.stock, others: [] }))
    if (c.assetLabel && !group.labels.includes(c.assetLabel)) group.labels.push(c.assetLabel)
    // Of several lines of one item, the one that is short of most
    if (c.planned! - c.left! > group.planned! - group.left!) Object.assign(group, { planned: c.planned, left: c.left })
    if (c.otherEventId && !group.others.some((o) => o.id === c.otherEventId && +o.outAt === +c.otherOutAt!))
      group.others.push({ id: c.otherEventId, name: c.otherEventName!, quantity: c.otherQuantity, outAt: c.otherOutAt!, backAt: c.otherBackAt! })
  }
  return [...groups.values()]
}
