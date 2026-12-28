import { appUrl } from '@/lib/env'
import { headline, type Message } from './message'

/** Where a tap or a click leads. Employees have their own page for an event; "My shifts" if they are no longer on it. */
export function messageLink(message: Message): string {
  if (headline(message).kind === 'declined') return `${appUrl()}/events/${message.event.id}`
  return message.seesEvent ? `${appUrl()}/me/events/${message.event.id}` : `${appUrl()}/me`
}
