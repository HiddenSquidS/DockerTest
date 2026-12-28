import { appUrl } from '@/lib/env'
import { besides, headline, namedIn, oneLine, shortTimes, wording, type Message, type Named } from './message'
import { fitsSms, plain, smsParts } from './sms-length'
import { translator } from './translator'

/** A name cut shorter than this says nothing; then the text without the name is better. */
const SHORTEST_NAME = 6

/** Cancellations and changed times always justify an SMS, being asked does close to the shift, the rest never (BR-17). */
export const smsKinds = ['cancelled', 'times_changed', 'assigned', 'asked_again'] as const

/**
 * The first shift with its time, "+ 2 more", a new place, and what to do. The event's name is cut until it fits, then
 * the place; the times and the link or phone number never are. Links go to "My shifts", because the address of one
 * event is too long.
 */
export const smsText = (message: Message): string => write(message).text

/** What this person knows after reading it. Nothing if the new place did not fit: then a manager has to tell them. */
export const namedInSms = (message: Message): Named => (write(message).complete ? namedIn(message) : { shifts: [], place: false })

function write(message: Message): { text: string; complete: boolean } {
  for (const { text, complete } of texts(message)) if (fitsSms(text)) return { text, complete }
  return { text: plain(translator('send')('sms.shortest', { next: nextSteps(message).at(-1)! })), complete: false }
}

/** From the best text to the shortest. `complete`: with the new place, if there is one */
function* texts(message: Message): Generator<{ text: string; complete: boolean }> {
  const t = translator('send')
  const { first } = headline(message)
  const { more, place } = besides(message)
  const key = wording(first) as Exclude<ReturnType<typeof wording>, 'removed' | 'location_changed' | 'declined'>
  const others = more ? t('more', { count: more }) : ''
  const values = { when: shortTimes(message, first), more: others, place: '' }
  const withPlace = (name: string) => ({ ...values, place: ` ${t('newPlace', { place: name })}.` })
  const steps = nextSteps(message)
  function* full(rest: typeof values) {
    for (const next of steps) for (const event of shorter(message.event.name)) yield { text: plain(t(`sms.${key}`, { event, ...rest, next })), complete: Boolean(rest.place || !place) }
  }
  const short = (rest: typeof values) => ({ text: plain(t(`sms.short.${key}`, { ...rest, next: steps.at(-1)! })), complete: Boolean(rest.place || !place) })

  if (place) {
    const names = [...shorter(place)]
    yield* full(withPlace(names[0]!))
    for (const name of names) yield short(withPlace(name))
  }
  yield* full(values)
  yield short(values)
}

/** A name as it is, then cut letter by letter */
function* shorter(text: string): Generator<string> {
  const name = [...plain(oneLine(text))]
  yield name.join('')
  for (let length = name.length - 1; length >= SHORTEST_NAME; length--) yield `${name.slice(0, length).join('').trimEnd()}...`
}

/** What to do, best first: with the company's name, then without. People without a login are asked to call. */
function nextSteps(message: Message): string[] {
  const t = translator('send')
  const { needsAnswer, first } = headline(message)
  if (message.person.hasLogin) {
    const step = !needsAnswer ? 'seeLink' : first.kind === 'times_changed' ? 'answerAgainLink' : 'answerLink'
    return [t(`sms.next.${step}`, { link: `${appUrl()}/me` })]
  }
  const { phone } = message.company
  const company = plain(oneLine(message.company.name, 30))
  const short = t(needsAnswer ? 'sms.next.answerCall' : 'sms.next.seeCall', { phone })
  // A company name in Cyrillic would double the price of every SMS, so it stays out.
  return smsParts(company).basic ? [t(needsAnswer ? 'sms.next.answerCallCompany' : 'sms.next.seeCallCompany', { company, phone }), short] : [short]
}
