type Times = { startsAt: Date; endsAt: Date }
type Placed = { response: 'pending' | 'accepted' | 'declined' }

/** Was asked and has not said no, so they hear of it when the shift is gone or they are taken off it (BR-13). */
export const isExpected = (p: Placed & { askedAt: Date | null }) => p.askedAt !== null && p.response !== 'declined'
/** Everyone on a shift, to compare the crew that a dialog showed with the crew at the moment of saving */
export const crewNow = (crew: (Placed & { employeeId: string; askedAt: Date | null })[]) =>
  crew.map((p) => ({ employeeId: p.employeeId, expected: isExpected(p) })).sort((a, b) => (a.employeeId < b.employeeId ? -1 : 1))

/**
 * Who hears about new shift times (BR-13), to show before saving. The rule itself lives in the database
 * (triggers `ask` and app.tell_crew); a test compares the two.
 */
export function afterTimeChange<P extends Placed>(crew: P[], confirmed: boolean, old: Times, next: Times, now = new Date()) {
  const none = { askedAgain: [] as P[], told: [] as P[] }
  const changed = old.startsAt.getTime() !== next.startsAt.getTime() || old.endsAt.getTime() !== next.endsAt.getTime()
  const over = old.endsAt <= now && next.endsAt <= now
  if (!confirmed || !changed || over) return none
  const expected = crew.filter((p) => p.response !== 'declined')
  const startAhead = old.startsAt > now || next.startsAt > now
  if (!startAhead) return { ...none, told: expected }
  return { askedAgain: expected.filter((p) => p.response === 'accepted'), told: expected.filter((p) => p.response === 'pending') }
}
