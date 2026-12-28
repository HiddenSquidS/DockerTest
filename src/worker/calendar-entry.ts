import type { CalendarKind } from '@/features/calendar/service'
import type { Entry } from '@/google/calendar'
import { appUrl } from '@/lib/env'
import { translator } from '@/messages/translator'

/** From app.calendar_changes(). `shift`, `duty` and `answered` only in the calendar of a person; times are seconds since 1970. */
export type Content = {
  event_id: string
  event: string
  shift?: string
  duty?: string | null
  answered?: boolean
  place: string
  address: string | null
  time_zone: string
  starts_at: number
  ends_at: number
}

export function calendarText(kind: CalendarKind, company: string) {
  const [t, app] = [translator('google'), translator('common')('app')]
  return { summary: t(`entry.calendar.${kind}`, { company }), description: t(`entry.about.${kind}`, { app }) }
}

/** What stands in the calendar (FR-CAL-1, FR-CAL-2): nothing about other people, and no notes. */
export function entryText(kind: CalendarKind, content: Content): Entry {
  const t = translator('google')
  const names = { event: content.event, shift: content.shift ?? '' }
  const waits = kind === 'personal' && !content.answered
  const at = (seconds: number) => ({ dateTime: new Date(seconds * 1000).toISOString(), timeZone: content.time_zone })
  const link = `${appUrl()}${kind === 'personal' ? '/me' : ''}/events/${content.event_id}`
  return {
    summary: kind === 'company' ? content.event : t(waits ? 'entry.waiting' : 'entry.shift', names),
    location: [content.place, content.address].filter(Boolean).join(', '),
    // Google shows this as HTML.
    description: [content.duty && t('entry.duty', { duty: content.duty }), waits && t('entry.answer'), t('entry.open', { app: translator('common')('app'), link })].filter(Boolean).join('\n').replaceAll('<', '&lt;'),
    start: at(content.starts_at),
    end: at(content.ends_at),
    // Before they have agreed, the time is still theirs.
    status: waits ? 'tentative' : 'confirmed',
    transparency: waits ? 'transparent' : 'opaque',
  }
  // No word about reminders: then the calendar's own setting counts. Google gives a new calendar none, so no phone rings
  // unless its owner wants that, for all entries at once.
}
