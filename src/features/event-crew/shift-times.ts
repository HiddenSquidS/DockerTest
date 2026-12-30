import { isWhole, moveAlong, sameTime, type Problem } from '@/features/events/times'
import { AppError } from '@/lib/errors'
import { isTooLong, readLocalTime, writeLocalTime, type LocalTime } from '@/lib/local-time'

export const dayOf = ({ local }: LocalTime) => local.split('T')[0]!
/**
 * Another start day takes the end day along, so a shift does not grow by a day unnoticed. `day`: the last whole start
 * day. While a date is typed it is empty, half a year, or a day that nobody means.
 */
export function followStart({ day, end }: { day: string; end: LocalTime }, start: LocalTime): { day: string; end: LocalTime } {
  const [from, to] = [day, dayOf(start)].map((date) => ({ local: `${date}T00:00` })) as [LocalTime, LocalTime]
  return isWhole(to) ? { day: dayOf(to), end: moveAlong(end, from, to) } : { day, end }
}

type Times = { startsAt: Date; endsAt: Date }

/**
 * The times of a shift as typed, or what is wrong with them. The form shows the problems, the server refuses on any.
 * `was`: the times of a saved shift. Forms have whole minutes, so a time that was not touched keeps its exact moment.
 */
export function readShiftTimes(typed: { start: LocalTime; end: LocalTime }, timeZone: string, was?: Times): { times: Times | null; problems: Problem[] } {
  const problems: Problem[] = []
  const read = (key: 'start' | 'end', before?: Date) => {
    if (before && sameTime(typed[key], writeLocalTime(before, timeZone))) return before
    try {
      if (isWhole(typed[key])) return readLocalTime(typed[key], timeZone)
      problems.push({ key, code: 'invalid' })
    } catch (error) {
      problems.push({ key, code: error instanceof AppError ? error.code : 'invalid' })
    }
  }
  const [startsAt, endsAt] = [read('start', was?.startsAt), read('end', was?.endsAt)]
  if (!startsAt || !endsAt) return { times: null, problems }
  const changed = startsAt !== was?.startsAt || endsAt !== was?.endsAt
  if (endsAt <= startsAt) problems.push({ key: 'end', code: 'shift_times_order' })
  else if (changed && isTooLong(startsAt, endsAt)) problems.push({ key: 'end', code: 'time_too_long' })
  return { times: problems.length ? null : { startsAt, endsAt }, problems }
}
