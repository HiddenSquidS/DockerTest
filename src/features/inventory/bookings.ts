import { compareLabels } from './labels'

/** One gear line of a current or future event that is not cancelled. */
export type BookingLine = {
  eventId: string
  eventName: string
  locationName: string
  status: 'tentative' | 'confirmed' | 'cancelled'
  timeZone: string
  gearOutAt: Date
  gearBackAt: Date
  unitId: string | null
  assetLabel: string | null
  quantity: number
  needsReplacement: boolean
}

export type Booking = Omit<BookingLine, 'unitId' | 'assetLabel' | 'needsReplacement'> & { key: string; labels: string[]; toReplace: string[] }

/** Units of one event that go out and come back together are one row on the screen. */
export function groupBookings(lines: BookingLine[]): Booking[] {
  const groups = new Map<string, Booking>()
  for (const { unitId: _, assetLabel, needsReplacement, ...line } of lines) {
    const key = [line.eventId, line.gearOutAt.getTime(), line.gearBackAt.getTime()].join(' ')
    const group = groups.get(key) ?? { ...line, key, quantity: 0, labels: [], toReplace: [] }
    groups.set(key, group)
    group.quantity += line.quantity
    if (assetLabel) group.labels.push(assetLabel)
    if (assetLabel && needsReplacement) group.toReplace.push(assetLabel)
  }
  for (const g of groups.values()) {
    g.labels.sort(compareLabels)
    g.toReplace.sort(compareLabels)
  }
  return [...groups.values()]
}

export const eventsIn = (lines: BookingLine[]) => new Set(lines.map((l) => l.eventId)).size
