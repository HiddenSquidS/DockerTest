type Times = { startsAt: Date; endsAt: Date }
type Placed = { response: 'pending' | 'accepted' | 'declined'; askedAt: Date | null }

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
  if (!startAhead) return { ...none, told: expected.filter((p) => p.askedAt) }
  return { askedAgain: expected.filter((p) => p.response === 'accepted'), told: expected.filter((p) => p.response === 'pending') }
}
