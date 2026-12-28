import type { LocalTime } from '@/lib/local-time'
import { formatRange } from '@/lib/time'
import type { Span } from './times'

/** formatRange() without the year, for places where the year stands above or beside it. */
export const shortRange = (from: Date, to: Date, timeZone: string) => formatRange(from, to, timeZone).replace(/ \d{4}(?= )/g, '')

/** formatRange() that names the year once: "Sat 9 Jan 16:30 – Wed 13 Jan 2027 20:30" */
export const fullRange = (from: Date, to: Date, timeZone: string) => formatRange(from, to, timeZone).replace(/ (\d{4})(?= \d\d:\d\d – .* \1 )/, '')

// Times in a form are clock times without a moment, so they are shown as they stand. Half-typed ones show as nothing.
const asTyped = (value: LocalTime) => new Date(`${value.local}Z`)
const complete = (value: LocalTime) => !Number.isNaN(asTyped(value).getTime())
export const typedRange = ({ from, to }: Span) => (complete(from) && complete(to) ? fullRange(asTyped(from), asTyped(to), 'UTC') : '')
