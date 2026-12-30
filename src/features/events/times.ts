import { AppError, type ErrorCode } from '@/lib/errors'
import { isTooLong, readLocalTime, writeLocalTime, type LocalTime } from '@/lib/local-time'
import { addLocal, localShift } from '@/lib/time'

// What moves along when an event's times change (FR-EVT-4). Pure, so that the form shows exactly what is saved.
//
// Saved moments travel as text with microseconds, as the database gave them: "Swap from now" lines have seconds,
// forms have whole minutes, and a time nobody changed must stay exactly as it is.

export type PlanItem = {
  key: string
  kind: 'shift' | 'unit' | 'bulk'
  /** Gear lines of one item with the same times are one row in the form */
  ids: string[]
  name: string
  from: string
  to: string
}
export type EventTimes = { timeZone: string; start: string; end: string; gearOut: string; gearBack: string }
export type EventPlan = EventTimes & {
  eventId: string
  version: number
  status: 'tentative' | 'confirmed' | 'cancelled'
  /** Some gear follows the event's times. Without any, its gear times say nothing about gear that has left. */
  hasGear: boolean
  items: PlanItem[]
}

export type Span = { from: LocalTime; to: LocalTime }
export type FormTimes = { start: LocalTime; end: LocalTime; gearOut: LocalTime; gearBack: LocalTime; items: Record<string, Span> }

const passed = (at: string, now: Date) => new Date(at) <= now
const written = (at: string, timeZone: string) => writeLocalTime(new Date(at), timeZone)
export const sameTime = (a: LocalTime, b: LocalTime) => a.local === b.local && a.which === b.which

/** A year is typed digit by digit: 0002, 0020 ... Until it has four, the date is not chosen yet. */
export const isWhole = (at: LocalTime) => /^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d$/.test(at.local)
function readTyped(at: LocalTime, timeZone: string): Date {
  if (!isWhole(at)) throw new AppError('invalid')
  return readLocalTime(at, timeZone)
}

/** "out": left, not back yet. "over": back, or the shift has ended. "started": a shift that is running. */
export type Happened = 'out' | 'started' | 'over'
export function happened(item: Pick<PlanItem, 'kind' | 'from' | 'to'>, now: Date): Happened | null {
  if (passed(item.to, now)) return 'over'
  if (passed(item.from, now)) return item.kind === 'shift' ? 'started' : 'out'
  return null
}
const eventGear = (plan: EventPlan) => ({ kind: 'unit' as const, from: plan.gearOut, to: plan.gearBack })
export const gearIsOut = (plan: EventPlan, now: Date) => plan.hasGear && happened(eventGear(plan), now) === 'out'

/** The same time of day, moved by as much as `from` moved to `to` on the local clock. Half-typed times move nothing. */
export function moveAlong(at: LocalTime, from: LocalTime, to: LocalTime): LocalTime {
  if (sameTime(from, to)) return at
  try {
    const by = localShift(from.local, to.local)
    return by.blank ? at : { local: addLocal(at.local, by) }
  } catch {
    return at
  }
}

/**
 * Move event: everything moves by the same amount on the local clock, except what has already happened. In a new time
 * zone the clock times stay as they were. `ticked` are started shifts and finished lines the manager wants to move too.
 */
export function proposeMove(plan: EventPlan, start: LocalTime, timeZone: string, now: Date, ticked: ReadonlySet<string>): FormTimes {
  const oldStart = written(plan.start, plan.timeZone)
  const keep = (at: string) => written(at, timeZone)
  const move = (at: string) => {
    const old = written(at, plan.timeZone)
    return moveAlong(timeZone === plan.timeZone ? old : { local: old.local }, oldStart, start)
  }
  const items: Record<string, Span> = {}
  for (const item of plan.items) {
    const state = happened(item, now)
    if (state === 'out') items[item.key] = { from: keep(item.from), to: move(item.to) }
    else if (state && !ticked.has(item.key)) items[item.key] = { from: keep(item.from), to: keep(item.to) }
    else items[item.key] = { from: move(item.from), to: move(item.to) }
  }
  return { start, end: move(plan.end), gearOut: gearIsOut(plan, now) ? keep(plan.gearOut) : move(plan.gearOut), gearBack: move(plan.gearBack), items }
}

/**
 * Edit times: gear out follows the start, unless the gear is out; gear back follows the end. Shifts and own gear times
 * stay, except those that were equal to a gear time that changes and is still ahead of them. `follow` are those,
 * whether wanted or not.
 */
export function proposeEdit(
  plan: EventPlan,
  typed: { start: LocalTime; end: LocalTime; gearOut?: LocalTime; gearBack?: LocalTime },
  now: Date,
  left: ReadonlySet<string>,
): FormTimes & { follow: string[] } {
  const old = (at: string) => written(at, plan.timeZone)
  const [wasOut, wasBack] = [old(plan.gearOut), old(plan.gearBack)]
  const gearOut = typed.gearOut ?? (gearIsOut(plan, now) ? wasOut : moveAlong(wasOut, old(plan.start), typed.start))
  const gearBack = typed.gearBack ?? moveAlong(wasBack, old(plan.end), typed.end)
  const changes = new Map<string, LocalTime>()
  if (!sameTime(gearOut, wasOut)) changes.set(plan.gearOut, gearOut)
  if (!sameTime(gearBack, wasBack)) changes.set(plan.gearBack, gearBack)

  const items: Record<string, Span> = {}
  const follow: string[] = []
  for (const item of plan.items) {
    const state = happened(item, now)
    const from = state ? undefined : changes.get(item.from)
    const to = state === 'over' ? undefined : changes.get(item.to)
    if (from || to) follow.push(item.key)
    const along = !left.has(item.key)
    items[item.key] = { from: (along && from) || old(item.from), to: (along && to) || old(item.to) }
  }
  return { start: typed.start, end: typed.end, gearOut, gearBack, items, follow }
}

export type TimesInput = {
  timeZone: string
  start: LocalTime
  end: LocalTime
  gearOut: LocalTime
  gearBack: LocalTime
  items: (Span & { kind: PlanItem['kind']; ids: string[]; was: { from: string; to: string } })[]
}
export type EventKey = 'start' | 'end' | 'gearOut' | 'gearBack'
/** `key` is a time of the event, or the first id of a row in the form */
export type Problem = { key: EventKey | (string & {}); side?: 'from' | 'to'; code: ErrorCode }
/** Only what differs from what is saved */
export type Changes = { [K in EventKey]?: Date } & { items: { kind: PlanItem['kind']; ids: string[]; from?: Date; to?: Date }[] }

/** Turns a form into moments and finds what is wrong with it. The browser shows the problems, the server refuses on any. */
export function readTimes(was: EventTimes, input: TimesInput, now: Date): { changes: Changes; problems: Problem[] } {
  const problems: Problem[] = []
  const read = (saved: string, value: LocalTime, at: Omit<Problem, 'code'>): Date | undefined => {
    if (sameTime(value, written(saved, input.timeZone))) return undefined
    try {
      return readTyped(value, input.timeZone)
    } catch (error) {
      problems.push({ ...at, code: error instanceof AppError ? error.code : 'invalid' })
      return undefined
    }
  }
  const start = read(was.start, input.start, { key: 'start' })
  const end = read(was.end, input.end, { key: 'end' })
  const gearOut = read(was.gearOut, input.gearOut, { key: 'gearOut' })
  const gearBack = read(was.gearBack, input.gearBack, { key: 'gearBack' })
  const items = input.items.map((item) => ({
    kind: item.kind,
    ids: item.ids,
    from: read(item.was.from, item.from, { key: item.ids[0]!, side: 'from' }),
    to: read(item.was.to, item.to, { key: item.ids[0]!, side: 'to' }),
  }))
  const changes: Changes = { start, end, gearOut, gearBack, items: items.filter((i) => i.from || i.to) }
  if (problems.length) return { changes, problems }

  const moment = (value: Date | undefined, saved: string) => value ?? new Date(saved)
  const [s, e, o, b] = [moment(start, was.start), moment(end, was.end), moment(gearOut, was.gearOut), moment(gearBack, was.gearBack)]
  if (s >= e) problems.push({ key: 'end', code: 'event_times_order' })
  else if ((start || end) && isTooLong(s, e)) problems.push({ key: 'end', code: 'time_too_long' })
  if (o > s) problems.push({ key: 'gearOut', code: 'event_times_order' })
  if (e > b) problems.push({ key: 'gearBack', code: 'event_times_order' })
  if (gearBack && gearBack < now) problems.push({ key: 'gearBack', code: 'gear_back_in_past' })
  items.forEach((item, i) => {
    const saved = input.items[i]!.was
    const at = { key: item.ids[0]!, side: 'to' as const }
    const [from, to] = [moment(item.from, saved.from), moment(item.to, saved.to)]
    if (from >= to) problems.push({ ...at, code: item.kind === 'shift' ? 'shift_times_order' : 'own_times_order' })
    else if (item.kind === 'shift' && (item.from || item.to) && isTooLong(from, to)) problems.push({ ...at, code: 'time_too_long' })
    else if (item.kind !== 'shift' && item.to && item.to < now) problems.push({ ...at, code: 'gear_back_in_past' })
  })
  return { changes, problems }
}

/** Gear whose passed gear-out time would become a later one: it may be gone, but counts as free until then. */
export function leftAlready(plan: EventPlan, changes: Changes, now: Date): { key: string; until: Date }[] {
  const found: { key: string; until: Date }[] = []
  const look = (key: string, saved: string, to?: Date) => {
    if (to && to > now && passed(saved, now)) found.push({ key, until: to })
  }
  if (plan.hasGear) look('gearOut', plan.gearOut, changes.gearOut)
  for (const item of changes.items) {
    const saved = plan.items.find((i) => i.ids.includes(item.ids[0]!))
    if (saved && saved.kind !== 'shift') look(saved.key, saved.from, item.from)
  }
  return found
}

const compareLocal = (a: LocalTime, b: LocalTime) =>
  a.local !== b.local ? (a.local < b.local ? -1 : 1) : (a.which === 'later' ? 1 : 0) - (b.which === 'later' ? 1 : 0)

/** Rows with own gear times that reach outside the event's */
export function outsideGearTimes(plan: EventPlan, times: FormTimes): PlanItem[] {
  return plan.items.filter((i) => {
    const t = times.items[i.key]
    return i.kind !== 'shift' && t && (compareLocal(t.from, times.gearOut) < 0 || compareLocal(t.to, times.gearBack) > 0)
  })
}

/** Usual gear times of a new event: the company's minutes before the start and after the end. */
export function usualGearTimes(start: Date, end: Date, company: { prepMinutes: number; returnMinutes: number }) {
  return { gearOut: new Date(start.getTime() - company.prepMinutes * 60_000), gearBack: new Date(end.getTime() + company.returnMinutes * 60_000) }
}

export type NewTimes = { timeZone: string; start: LocalTime; end: LocalTime; gearOut: LocalTime | null; gearBack: LocalTime | null }

/** The times of a new event, or what is wrong with them. Gear times left empty are the company's usual ones. */
export function readNewTimes(input: NewTimes, company: { prepMinutes: number; returnMinutes: number }, now: Date) {
  const problems: Problem[] = []
  const read = (key: EventKey, value: LocalTime | null) => {
    try {
      return value && readTyped(value, input.timeZone)
    } catch (error) {
      problems.push({ key, code: error instanceof AppError ? error.code : 'invalid' })
      return null
    }
  }
  const [start, end, out, back] = [read('start', input.start), read('end', input.end), read('gearOut', input.gearOut), read('gearBack', input.gearBack)]
  if (problems.length || !start || !end) return { times: null, problems }
  const usual = usualGearTimes(start, end, company)
  const times = { start, end, gearOut: out ?? usual.gearOut, gearBack: back ?? usual.gearBack }
  if (start >= end) problems.push({ key: 'end', code: 'event_times_order' })
  else if (isTooLong(start, end)) problems.push({ key: 'end', code: 'time_too_long' })
  if (times.gearOut > start) problems.push({ key: 'gearOut', code: 'event_times_order' })
  if (start < end && end > times.gearBack) problems.push({ key: 'gearBack', code: 'event_times_order' })
  if (times.gearBack < now) problems.push(back ? { key: 'gearBack', code: 'gear_back_in_past' } : { key: 'end', code: 'event_over' })
  return { times: problems.length ? null : times, problems }
}

/** The form as the server wants it. */
export const toInput = (plan: EventPlan, times: FormTimes, timeZone: string, keys: Iterable<string>): TimesInput => ({
  timeZone,
  start: times.start,
  end: times.end,
  gearOut: times.gearOut,
  gearBack: times.gearBack,
  items: [...keys].flatMap((key) => {
    const item = plan.items.find((i) => i.key === key)
    return item ? [{ kind: item.kind, ids: item.ids, was: { from: item.from, to: item.to }, ...times.items[key]! }] : []
  }),
})
