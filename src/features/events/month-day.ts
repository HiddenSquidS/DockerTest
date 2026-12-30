/** `start` and `end` on the event's clock, "2027-01-05T18:00" */
type Shown = { start: string; end: string }

/** An evening that ends before this hour belongs to the day it began: the grid does not draw it on the next one. */
export const NEXT_DAY_FROM = '06:00:00'

/** The first event that the grid of a month draws on a day, "2027-01-05" */
export function eventOn<E extends Shown>(events: E[], day: string): E | undefined {
  return events.find(({ start, end }) => {
    const [first, last] = [start.slice(0, 10), end.slice(0, 10)]
    return day === first || (day > first && (day < last || (day === last && end.slice(11) >= NEXT_DAY_FROM.slice(0, 5))))
  })
}

/** The row of an event in a list, where a tap on its day leads on a phone */
export const rowId = (eventId: string) => `event-${eventId}`
