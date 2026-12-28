import { messageLink } from './links'
import { eventIsOff, headline, oneLine, shortTimes, type Message } from './message'
import { translator } from './translator'

/**
 * The declarative format: our service worker reads it everywhere, and newer iPhones can show it on their own. The
 * text may appear on a locked screen, so it holds names of events and times only, never notes or phone numbers.
 */
export function pushPayload(message: Message) {
  const { title, body } = pushText(message)
  return { web_push: 8030, notification: { title, body, tag: message.id, navigate: messageLink(message) } }
}

function pushText(message: Message) {
  const t = translator('send')
  const { kind, first, more } = headline(message)
  const event = oneLine(message.event.name)
  const values = { event, when: shortTimes(message, first), more: more ? t('more', { count: more }) : '' }
  const title = t(`push.title.${eventIsOff(first) ? 'event_cancelled' : kind}`, { person: oneLine(message.declinedBy ?? '') })
  if (kind === 'location_changed') return { title, body: t('push.bodyPlace', { event, place: oneLine(message.event.place.name) }) }
  if (kind !== 'times_changed') return { title, body: t('push.body', values) }
  const text = t('push.bodyTimesChanged', values)
  return { title, body: first.needsAnswer ? t('push.answerAgain', { text }) : text }
}
