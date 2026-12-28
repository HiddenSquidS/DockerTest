import { appUrl } from '@/lib/env'
import { isManager } from '@/lib/permissions'
import { headline, type Message } from './message'

/**
 * Where a tap or a click leads. The crew have their own page for an event; "My shifts" if they are no longer on it. A "no"
 * goes to whoever plans the person: a manager, or a team leader, who has other screens.
 */
export function messageLink(message: Message): string {
  if (headline(message).kind === 'declined') return `${appUrl()}${isManager(message.person) ? '' : '/team'}/events/${message.event.id}`
  return message.seesEvent ? `${appUrl()}/me/events/${message.event.id}` : `${appUrl()}/me`
}
