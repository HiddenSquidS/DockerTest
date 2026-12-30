import type { NotificationKind } from '@/db/schema'
import type { Role } from '@/lib/permissions'
import { formatRange, formatRangeWithZone } from '@/lib/time'

/** `oldTimeZone`: only for old times, if the event has since moved to another clock */
export type Times = { startsAt: Date; endsAt: Date; oldTimeZone?: string }
export type Place = { name: string; address: string | null }

/** One shift a message is about */
export type Change = {
  shiftId: string
  kind: NotificationKind
  name: string
  duty: string | null
  /** What they know; missing if they were never told */
  was?: Times
  /** As it is at this moment; missing if the shift was deleted */
  now?: Times
  needsAnswer: boolean
  /** For 'asked_again': the event had been cancelled and takes place after all */
  restored?: boolean
}

export type Device = { id: string; endpoint: string; p256dh: string; auth: string }

/**
 * Everything known about a message at the moment it is sent. Its changes are those the person still has to be told about
 * the shifts of the message (app.untold), not only what one save changed. Names, places and new times are read now.
 */
export type Message = {
  id: string
  companyId: string
  /** As its changes stand now. Only then it goes by SMS (BR-17). */
  isUrgent: boolean
  /** What is still true, soonest first. Empty: the message is outdated. */
  changes: Change[]
  person: { name: string; role: Role; email: string | null; phone: string | null; hasLogin: boolean; isActive: boolean; devices: Device[] }
  event: { id: string; name: string; place: Place; timeZone: string } & Times
  /** The place they know, only if they have to come to another one */
  oldPlace?: Place
  /** How things are after all messages to this person written up to then. Text, because a Date would lose the microseconds. */
  upTo: string
  /** The person can still open the event in the app */
  seesEvent: boolean
  /** For 'declined', which goes to a manager or team leader: who said no */
  declinedBy?: string
  company: { name: string; phone: string; contactEmail: string | null; timeZone: string }
}

/** Priority order for the headline; assigned and asked_again share one tier so an urgent sooner shift wins. */
const tiers: readonly (readonly NotificationKind[])[] = [['cancelled'], ['times_changed'], ['assigned', 'asked_again'], ['removed'], ['location_changed'], ['declined']]

/** The most important thing that changed gives the title. The first shift it concerns stands for the others. */
export function headline(message: Message) {
  const tier = tiers.find((kinds) => message.changes.some((c) => kinds.includes(c.kind)))!
  const first = message.changes.find((c) => tier.includes(c.kind))!
  return { kind: first.kind, first, needsAnswer: message.changes.some((c) => c.needsAnswer) }
}

/** What push and SMS add to the first shift: how many others there are, and the place if it is new to the person. */
export function besides(message: Message): { more: number; place?: string } {
  const { oldPlace, changes } = message
  if (!oldPlace) return { more: changes.length - 1 }
  return { more: changes.filter((c) => c.kind !== 'location_changed').length - 1, place: newPlace(message) }
}

/** With the address if only that is new */
export const newPlace = ({ oldPlace, event: { place } }: Message) => (oldPlace?.name === place.name ? placeText(place) : place.name)
export const placeText = ({ name, address }: Place) => [name, address].filter(Boolean).join(', ')

/** What a text says: these shifts with their times, and the place of the event */
export type Named = { shifts: string[]; place: boolean }
/**
 * What a push or SMS says: the first shift, or all of a cancelled event. "+ 2 more" says neither which nor when, and
 * "is now at Fort" says no times. An email lists everything.
 */
export function namedIn(message: Message): Named {
  const { first, kind } = headline(message)
  const named = wording(first) === 'event_cancelled' ? message.changes.filter((c) => wording(c) === 'event_cancelled') : kind === 'location_changed' ? [] : [first]
  return { shifts: named.map((c) => c.shiftId), place: Boolean(besides(message).place) }
}

/** Which text fits a change. A cancelled shift that still exists went with its whole event. */
export function wording(change: Change) {
  if (change.kind === 'cancelled' && change.now) return 'event_cancelled'
  return change.kind === 'asked_again' && change.restored ? 'event_restored' : change.kind
}

/** The times that matter: what they no longer have to come for, or when they are expected. */
export const timesOf = (change: Change): Times => (change.kind === 'cancelled' || change.kind === 'removed' ? change.was : change.now) ?? change.was ?? change.now!

/** "Fri 12 Mar 18:00–23:00", for push and SMS. The place of the clock is added if it is not the company's own. */
export function shortTimes(message: Message, change: Change): string {
  const { startsAt, endsAt, oldTimeZone } = timesOf(change)
  const timeZone = oldTimeZone ?? message.event.timeZone
  return (timeZone === message.company.timeZone ? formatRange : formatRangeWithZone)(startsAt, endsAt, timeZone)
}

/** Names are typed by people: no line breaks, and not longer than `max` characters. */
export function oneLine(text: string, max = 100): string {
  const characters = [...text.replace(/\s+/g, ' ').trim()]
  return characters.length <= max ? characters.join('') : `${characters.slice(0, max - 1).join('').trimEnd()}…`
}
