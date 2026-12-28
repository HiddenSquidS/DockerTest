import type { useTranslations } from 'next-intl'
import { formatRange } from '@/lib/time'
import type { Overlap } from './overlaps'

type T = ReturnType<typeof useTranslations<'crew'>>

/**
 * The other shift of a clash, with its event if that is a different one. Times are on its own event's clock. Without
 * names it is on an event this person may not see (BR-18).
 */
export function otherShiftText(t: T, other: { name: string | null; startsAt: Date; endsAt: Date; timeZone: string; eventName: string | null; tentative: boolean }, sameEvent: boolean, timeZone: string) {
  const range = formatRange(other.startsAt, other.endsAt, other.timeZone) + (other.timeZone === timeZone ? '' : ` (${other.timeZone.replaceAll('_', ' ')})`)
  if (other.name === null || other.eventName === null) return t(other.tentative ? 'overlap.hiddenTentative' : 'overlap.hidden', { range })
  if (sameEvent) return t('overlap.shift', { shift: other.name, range })
  return t(other.tentative ? 'overlap.shiftTentative' : 'overlap.shiftEvent', { shift: other.name, event: other.eventName, range })
}

export const overlapText = (t: T, { shift, other }: Pick<Overlap, 'shift' | 'other'>) =>
  otherShiftText(t, { ...other, tentative: other.eventStatus === 'tentative' }, shift.eventId === other.eventId, shift.timeZone)
