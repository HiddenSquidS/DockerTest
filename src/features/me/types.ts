/** What a crew member may see of an event. Times are ISO texts, so that the page and the saved copy have the same shape. */
export type MyEvent = {
  id: string
  name: string
  cancelled: boolean
  place: string
  address: string | null
  timeZone: string
  startsAt: string
  endsAt: string
  gearOutAt: string
  gearBackAt: string
  notes: string | null
  shifts: EventShift[]
  gear: GearRow[]
}
export type EventShift = {
  id: string
  name: string
  startsAt: string
  endsAt: string
  /** Everyone who is expected. People who declined are left out. */
  crew: { name: string; duty: string | null; me: boolean }[]
  /** Only on the person's own shifts */
  mine: MyAnswer | null
}
export type MyAnswer = {
  answer: Answer
  duty: string | null
  /** Why an answer is needed again. Old times only if known. */
  again: 'times_changed' | 'asked_again' | null
  oldStartsAt: string | null
  oldEndsAt: string | null
  /** The event's clock at that time, only if it changed. Missing in copies saved by an older version. */
  oldTimeZone?: string | null
}
export type Answer = 'pending' | 'accepted' | 'declined'
/** Units of one item with the same times are one row. Labels are empty for items that are only counted. */
export type GearRow = { item: string; quantity: number; labels: string[]; gearOutAt: string; gearBackAt: string; ownTimes: boolean }

/** Answer of /api/me/events. It stays on the device for offline reading (requirements, section 6). */
export type SavedCopy = {
  /** Whose copy this is: an employee id */
  person: string
  savedAt: string
  company: Company
  events: MyEvent[]
}
/** The service worker (src/app/sw.ts) stores every good answer of COPY_URL in COPY_CACHE. */
export const COPY_URL = '/api/me/events'
export const COPY_CACHE = 'my-events'
/** Backstage there is often a weak signal rather than none: after this long the saved copy is more useful than waiting. */
export const PATIENCE_MS = 10_000
/** Message to the service worker: also serve the pages that were open before it started. */
export const TAKE_OVER = 'take-over'

export type Company = { name: string; phone: string }

export type OwnShift = Omit<EventShift, 'mine'> & { mine: MyAnswer; event: MyEvent }

/** The person's own shifts for "My shifts", soonest first: those not over, and those of cancelled events. */
export function ownShifts(events: MyEvent[], now: number): OwnShift[] {
  return events
    .flatMap((event) => event.shifts.flatMap((s) => (s.mine && (event.cancelled || Date.parse(s.endsAt) > now) ? [{ ...s, mine: s.mine, event }] : [])))
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.id.localeCompare(b.id))
}
export const needsAnswer = (s: OwnShift) => !s.event.cancelled && s.mine.answer === 'pending'
