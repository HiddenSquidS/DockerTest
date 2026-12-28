import { appUrl } from '@/lib/env'
import { eventIsOff, headline, oneLine, shortTimes, type Message } from './message'
import { fitsSms, plain, smsParts } from './sms-length'
import { translator } from './translator'

/** A name cut shorter than this says nothing; then the text without the name is better. */
const SHORTEST_NAME = 6

/** Cancellations and changed times always justify an SMS, being asked does close to the shift, the rest never (BR-17). */
export const smsKinds = ['cancelled', 'times_changed', 'assigned', 'asked_again'] as const
type SmsKind = (typeof smsKinds)[number]

/**
 * The first shift with its time, "+ 2 more", and what to do. The event's name is cut until it fits; the times and
 * the link or phone number never are. Links go to "My shifts", because the address of one event is too long.
 */
export function smsText(message: Message): string {
  const t = translator('send')
  const { kind, first, more } = headline(message)
  const key = eventIsOff(first) ? 'event_cancelled' : (kind as SmsKind)
  const values = { when: shortTimes(message, first), more: more ? t('more', { count: more }) : '' }
  const name = [...plain(oneLine(message.event.name))]

  for (const next of nextSteps(message)) {
    for (let length = name.length; length >= Math.min(SHORTEST_NAME, name.length); length--) {
      const event = length === name.length ? name.join('') : `${name.slice(0, length).join('').trimEnd()}...`
      const text = plain(t(`sms.${key}`, { event, ...values, next }))
      if (fitsSms(text)) return text
    }
  }
  const next = nextSteps(message).at(-1)!
  const short = plain(t(`sms.short.${key}`, { ...values, next }))
  return fitsSms(short) ? short : plain(t('sms.shortest', { next }))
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
