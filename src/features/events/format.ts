import type { LocalTime } from '@/lib/local-time'
import { formatRange } from '@/lib/time'
import type { Span } from './times'

// Times in a form are clock times without a moment, so they are shown as they stand. Half-typed ones show as nothing.
const asTyped = (value: LocalTime) => new Date(`${value.local}Z`)
const complete = (value: LocalTime) => !Number.isNaN(asTyped(value).getTime())
export const typedRange = ({ from, to }: Span) => (complete(from) && complete(to) ? formatRange(asTyped(from), asTyped(to), 'UTC') : '')
