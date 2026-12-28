import type { NotificationKind } from '@/db/schema'
import { notificationKinds } from '@/db/schema'
import { formatRange } from '@/lib/time'

export type Times = { startsAt: Date; endsAt: Date }
export type Place = { name: string; address: string | null }

/** One shift a message is about */
export type Change = {
  kind: NotificationKind
  name: string
  duty: string | null
  /** Before the change; missing if they were never told */
  was?: Times
  /** As it is at this moment; missing if the shift was deleted */
  now?: Times
  needsAnswer: boolean
}

export type Device = { id: string; endpoint: string; p256dh: string; auth: string }

/** Everything known about a message at the moment it is sent. Old values come from the message, the rest is read now. */
export type Message = {
  id: string
  companyId: string
  isUrgent: boolean
  /** What is still true, soonest first. Empty: the message is outdated. */
  changes: Change[]
  person: { name: string; email: string | null; phone: string | null; hasLogin: boolean; isActive: boolean; devices: Device[] }
  event: { id: string; name: string; place: Place; timeZone: string } & Times
  /** Only if the place changed too */
  oldPlace?: Place
  /** The person can still open the event in the app */
  seesEvent: boolean
  /** For 'declined', which goes to a manager: who said no */
  declinedBy?: string
  company: { name: string; phone: string; contactEmail: string | null; timeZone: string }
}

/** The most important thing that changed gives the title. The first shift it concerns stands for the others. */
export function headline(message: Message) {
  const kind = notificationKinds.find((k) => message.changes.some((c) => c.kind === k))!
  const first = message.changes.find((c) => c.kind === kind)!
  return { kind, first, more: message.changes.length - 1, needsAnswer: message.changes.some((c) => c.needsAnswer) }
}

/** A cancelled shift that still exists went with its whole event. */
export const eventIsOff = (change: Change) => change.kind === 'cancelled' && change.now !== undefined

/** The times that matter: what they no longer have to come for, or when they are expected. */
export const timesOf = (change: Change): Times => (change.kind === 'cancelled' || change.kind === 'removed' ? change.was : change.now) ?? change.was ?? change.now!

/** "Fri 12 Mar 18:00–23:00", for push and SMS. The place of the clock is added if it is not the company's own. */
export function shortTimes(message: Message, change: Change): string {
  const { startsAt, endsAt } = timesOf(change)
  const { timeZone } = message.event
  const range = formatRange(startsAt, endsAt, timeZone)
  return timeZone === message.company.timeZone ? range : `${range} (${cityOf(timeZone)})`
}

/** "Europe/Skopje" to "Skopje time" */
export const cityOf = (timeZone: string) => `${timeZone.split('/').at(-1)!.replaceAll('_', ' ')} time`

/** Names are typed by people: no line breaks, and not longer than `max` characters. */
export function oneLine(text: string, max = 100): string {
  const characters = [...text.replace(/\s+/g, ' ').trim()]
  return characters.length <= max ? characters.join('') : `${characters.slice(0, max - 1).join('').trimEnd()}…`
}
