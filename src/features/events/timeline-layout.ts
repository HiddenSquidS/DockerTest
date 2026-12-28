import { Temporal } from 'temporal-polyfill'

export type Span = { from: Date; to: Date }
/** `x` is a percentage of the width. `wide` and `narrow`: whether the label fits on a large and on a small screen. */
export type Tick = { at: Date; x: number; wide: boolean; narrow: boolean }
export type Axis = Span & {
  /** Where each day begins on the local clock; the first one is the left edge */
  days: Tick[]
  /** Clock times in between, none for very long events. Midnight goes without its name where the day is label enough. */
  hours: (Tick & { named: boolean })[]
  /** The moment, in percent; null if it is outside the picture */
  x: (at: Date) => number | null
  place: (span: Span) => { left: number; width: number }
}

const HOUR = 3_600_000
const STEPS = [0.25, 0.5, 1, 3, 6, 12, 24]
const stepFor = (ms: number, most: number) => STEPS.find((s) => ms / HOUR / s <= most) ?? 24
// Share of the width a day label needs: "Fri 11 Jun" beside a column of names, "Fri 11" on a 360 px phone.
// The last one may reach a little over the edge.
const NEEDS = { wide: 10, narrow: 16 }

/**
 * The shared time axis of an event's picture. Widths are real time, days and hours are those of the local clock, so the
 * night the clocks change is an hour shorter or longer than others.
 */
export function layoutAxis(spans: Span[], timeZone: string): Axis {
  const min = Math.min(...spans.map((s) => s.from.getTime()))
  const max = Math.max(...spans.map((s) => s.to.getTime()))
  const step = stepFor(max - min, 14)
  const narrowStep = stepFor(max - min, 6)

  // Every multiple of the step on the local clock, from just before the first moment to just after the last.
  const marks: { at: Date; hour: number }[] = []
  let day = Temporal.Instant.fromEpochMilliseconds(min).toZonedDateTimeISO(timeZone).toPlainDate()
  for (let done = false; !done; day = day.add({ days: 1 })) {
    for (let minutes = 0; minutes < 24 * 60 && !done; minutes += step * 60) {
      const at = day.toZonedDateTime({ timeZone, plainTime: Temporal.PlainTime.from({ hour: Math.floor(minutes / 60), minute: minutes % 60 }) }).epochMilliseconds
      if (marks.length && at <= marks.at(-1)!.at.getTime()) continue // skipped by the clocks
      if (at <= min) marks.length = 0
      marks.push({ at: new Date(at), hour: minutes / 60 })
      done = at >= max
    }
  }
  const from = marks[0]!.at
  const to = marks.at(-1)!.at
  const share = (at: Date) => ((at.getTime() - from.getTime()) / (to.getTime() - from.getTime())) * 100

  const starts = [from, ...marks.slice(1, -1).filter((m) => m.hour === 0).map((m) => m.at)]
  const days: Tick[] = starts.map((at) => ({ at, x: share(at), wide: false, narrow: false }))
  for (const size of ['wide', 'narrow'] as const) {
    let next = 103 // from the right, so that a short first evening gives way to the day after it
    for (const d of [...days].reverse()) if ((d[size] = next - d.x >= NEEDS[size])) next = d.x
  }
  const hours = step >= 24 ? [] : marks.map((m) => ({ at: m.at, x: share(m.at), wide: true, narrow: m.hour % narrowStep === 0 && narrowStep < 24, named: step < 12 || m.hour > 0 }))

  return {
    from, to, days, hours,
    x: (at) => (at < from || at > to ? null : share(at)),
    place: (span) => ({ left: share(span.from), width: share(span.to) - share(span.from) }),
  }
}

/** Gear lines with the same times become one row: "PA speaker, LED light × 8". */
export function groupByTimes<T extends Span & { name: string; quantity: number }>(lines: T[]): (Span & { items: { name: string; quantity: number }[] })[] {
  const groups = new Map<string, Span & { items: { name: string; quantity: number }[] }>()
  for (const line of lines) {
    const key = `${line.from.getTime()}-${line.to.getTime()}`
    const group = groups.get(key) ?? { from: line.from, to: line.to, items: [] }
    const item = group.items.find((i) => i.name === line.name)
    if (item) item.quantity += line.quantity
    else group.items.push({ name: line.name, quantity: line.quantity })
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) => a.from.getTime() - b.from.getTime() || a.to.getTime() - b.to.getTime())
}
