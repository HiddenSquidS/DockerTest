import { messageLink } from './links'
import { besides, headline, newPlace, oneLine, shortTimes, wording, type Message } from './message'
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
  const { kind, first } = headline(message)
  const { more, place } = besides(message)
  const event = oneLine(message.event.name)
  const others = more ? t('more', { count: more }) : ''
  const values = { event, when: shortTimes(message, first), more: place ? `${others}. ${t('newPlace', { place: oneLine(place) })}` : others }
  const title = t(`push.title.${wording(first)}`, { person: oneLine(message.declinedBy ?? '') })
  if (kind === 'location_changed') return { title, body: t('push.bodyPlace', { event, place: oneLine(newPlace(message)) }) }
  if (kind !== 'times_changed') return { title, body: t('push.body', values) }
  const text = t('push.bodyTimesChanged', values)
  return { title, body: first.needsAnswer ? t('push.answerAgain', { text }) : text }
}
