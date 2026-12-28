import { compareLabels } from './labels'

/** One gear line of a current or future event that is not cancelled. */
export type BookingLine = {
  /** This and the names are null for an event the member may not see; `hidden` then has a number for it (BR-18) */
  eventId: string | null
  hidden: number | null
  eventName: string | null
  locationName: string | null
  status: 'tentative' | 'confirmed' | 'cancelled'
  /** Called off: only its gear is still out (BR-7) */
  calledOff: boolean
  timeZone: string
  gearOutAt: Date
  gearBackAt: Date
  unitId: string | null
  assetLabel: string | null
  quantity: number
  /** Of the unit or its item; every state but 'in_service' means that it cannot go */
  state: 'in_service' | 'out_of_service' | 'retired' | 'archived'
}

export type Booking = Omit<BookingLine, 'unitId' | 'assetLabel' | 'state'> & { key: string; labels: string[]; unusable: { state: Exclude<BookingLine['state'], 'in_service'>; labels: string[] }[] }

/** Tells events apart, also hidden ones */
const eventOf = (line: Pick<BookingLine, 'eventId' | 'hidden'>) => line.eventId ?? line.hidden

/** Units of one event that go out and come back together are one row on the screen. */
export function groupBookings(lines: BookingLine[]): Booking[] {
  const groups = new Map<string, Booking>()
  for (const { unitId: _, assetLabel, state, ...line } of lines) {
    const key = [eventOf(line), line.gearOutAt.getTime(), line.gearBackAt.getTime()].join(' ')
    const group = groups.get(key) ?? { ...line, key, quantity: 0, labels: [], unusable: [] }
    groups.set(key, group)
    group.quantity += line.quantity
    if (assetLabel) group.labels.push(assetLabel)
    if (assetLabel && state !== 'in_service') {
      const same = group.unusable.find((u) => u.state === state)
      if (same) same.labels.push(assetLabel)
      else group.unusable.push({ state, labels: [assetLabel] })
    }
  }
  for (const g of groups.values()) {
    g.labels.sort(compareLabels)
    for (const u of g.unusable) u.labels.sort(compareLabels)
  }
  return [...groups.values()]
}

export const eventsIn = (lines: BookingLine[]) => new Set(lines.map(eventOf)).size
