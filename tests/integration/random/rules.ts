import { byId, closesAt, type State } from './state'

const HOUR = 3_600_000
const overlap = (a: { startsAt: Date; endsAt: Date }, b: { startsAt: Date; endsAt: Date }) => a.startsAt < b.endsAt && b.startsAt < a.endsAt

/** What must be true at any moment, whoever did what. Worked out here from the requirements, not with the app's own code. */
export function brokenRules(state: State, now: Date): string[] {
  const broken = new Set<string>()
  for (const a of state.crew) {
    const status = byId(state.events, a.eventId).status
    if (byId(state.shifts, a.shiftId).endsAt <= now) continue
    if (byId(state.people, a.employeeId).deactivatedAt && a.response !== 'declined') broken.add('BR-12: someone inactive is expected on a shift')
    if (status === 'tentative' && (a.askedAt || a.response === 'accepted')) broken.add(`BR-8: asked or accepted on a tentative event (${a.askedBecause})`)
    if (status !== 'confirmed' || a.response !== 'pending') continue
    const asked = state.messages.some((m) => m.employeeId === a.employeeId && m.createdAt >= a.askedAt! && m.data.changes.some((c) => c.shift_id === a.shiftId))
    if (!asked) broken.add('FR-NOT-1: an answer is awaited, but no message asked for it')
  }

  const reserved = state.gear.filter((g) => byId(state.events, g.eventId).status === 'confirmed')
  for (const g of reserved) {
    const item = byId(state.items, g.itemId)
    if (g.unitId) {
      if (reserved.some((o) => o.lineId !== g.lineId && o.unitId === g.unitId && o.gearOutAt < g.gearBackAt && g.gearOutAt < o.gearBackAt)) broken.add('BR-2: a unit is booked twice')
      if (g.gearBackAt > now && (byId(state.units, g.unitId).status === 'retired' || item.archivedAt)) broken.add('BR-9: a retired unit or archived item is booked')
      continue
    }
    // The booked quantity only rises when a line begins
    for (const at of [g.gearOutAt, now].filter((t) => t >= now)) {
      const booked = reserved.filter((o) => o.itemId === g.itemId && o.gearOutAt <= at && at < o.gearBackAt).reduce((sum, o) => sum + o.quantity, 0)
      if (booked > (item.archivedAt ? 0 : item.bulkQuantity!)) broken.add('BR-3: more pieces are booked than there are')
    }
  }

  for (const e of state.events) {
    if (e.calledOffAt && (e.status === 'tentative' || state.shifts.some((s) => s.eventId === e.id && s.endsAt > now))) broken.add('BR-7: an event that was called off goes on')
    if (closesAt(state, e) > +now !== state.open.includes(e.id)) broken.add('BR-15: app.open_events() is wrong')
  }
  return [...broken]
}

/** FR-NOT-1 and BR-17: who should get which message after one save, as "event/person" -> "kind", with "+sms" if urgent. */
export function expectedMessages(before: State, after: State, now: Date, expectsUntil: (person: string, shift: string) => Date | undefined): Map<string, string> {
  const importance = ['cancelled', 'times_changed', 'assigned', 'asked_again', 'removed', 'location_changed']
  const changes = new Map<string, { kind: string; startsAt: Date }[]>()
  for (const event of after.events) {
    const old = before.events.find((e) => e.id === event.id)
    if (!old || event.status === 'tentative') continue
    const places = new Set([...before.crew, ...after.crew].filter((a) => a.eventId === event.id).map((a) => `${a.shiftId}/${a.employeeId}`))
    for (const place of places) {
      const [shiftId, employeeId] = place.split('/') as [string, string]
      const [was, is] = [before, after].map((s) => s.crew.find((a) => a.shiftId === shiftId && a.employeeId === employeeId))
      const [shiftWas, shiftIs] = [before, after].map((s) => s.shifts.find((x) => x.id === shiftId))
      if (byId(after.people, employeeId).deactivatedAt) continue
      const expected = old.status === 'confirmed' && was?.askedAt && was.response !== 'declined'
      const still = expected && is && is.response !== 'declined'
      const askedNow = event.status === 'confirmed' && is?.response === 'pending' && !(expected && was.response === 'pending')
      const kind = expected && (event.status === 'cancelled' || !shiftIs) ? 'cancelled'
        : expected && !is ? 'removed'
        : still && (+shiftWas!.startsAt !== +shiftIs!.startsAt || +shiftWas!.endsAt !== +shiftIs!.endsAt) ? 'times_changed'
        : askedNow ? (was?.askedAt || is.askedBecause !== 'assigned' ? 'asked_again' : 'assigned')
        : still && (old.locationName !== event.locationName || old.locationAddress !== event.locationAddress) ? 'location_changed'
        : null
      if (!kind) continue
      // A shift that is over: nothing, unless someone is taken off who has not heard yet that it was moved into the past
      const stillComing = ['cancelled', 'removed'].includes(kind) && expectsUntil(employeeId, shiftId)! > now
      if (![shiftWas, shiftIs].some((s) => s && s.endsAt > now) && !stillComing) continue
      const key = `${event.id}/${employeeId}`
      changes.set(key, [...(changes.get(key) ?? []), { kind, startsAt: (shiftIs ?? shiftWas)!.startsAt }])
    }
  }
  return new Map([...changes].map(([key, list]) => {
    const kind = importance.find((k) => list.some((c) => c.kind === k))!
    const soon = Math.min(...list.map((c) => +c.startsAt)) <= +now + 48 * HOUR
    const urgent = ['cancelled', 'times_changed'].includes(kind) || (['assigned', 'asked_again'].includes(kind) && soon)
    return [key, kind + (urgent ? '+sms' : '')]
  }))
}

/** BR-11: what the crew list of one event shows: every overlap of its people, also with plans and in the past, as "person,shift,other" with "+" if allowed */
export function overlapsOn(state: State, eventId: string): string[] {
  const busy = state.crew.filter((a) => a.response !== 'declined' && byId(state.events, a.eventId).status !== 'cancelled').map((a) => ({ ...a, shift: byId(state.shifts, a.shiftId) }))
  return busy.filter((x) => x.eventId === eventId).flatMap((x) =>
    busy.filter((y) => y.employeeId === x.employeeId && y.shiftId !== x.shiftId && overlap(x.shift, y.shift)).map((y) => {
      const [first, second] = [x.shiftId, y.shiftId].sort()
      return [x.employeeId, x.shiftId, y.shiftId].join() + (state.allowed.some((c) => c.employee_id === x.employeeId && c.shift_id === first && c.other_shift_id === second) ? '+' : '')
    }),
  ).sort()
}

/** BR-11: overlaps on confirmed events that nobody has allowed, as "person,shift,shift" */
export function openOverlaps(state: State, now: Date): string[] {
  const busy = state.crew.filter((a) => a.response !== 'declined' && byId(state.events, a.eventId).status === 'confirmed').map((a) => ({ ...a, shift: byId(state.shifts, a.shiftId) })).filter((a) => a.shift.endsAt > now)
  return busy.flatMap((x) =>
    busy
      .filter((y) => y.employeeId === x.employeeId && x.shiftId < y.shiftId && overlap(x.shift, y.shift))
      .filter((y) => !state.allowed.some((c) => c.employee_id === x.employeeId && c.shift_id === x.shiftId && c.other_shift_id === y.shiftId))
      .map((y) => [x.employeeId, x.shiftId, y.shiftId].join()),
  ).sort()
}
