import { notificationKinds, type NotificationKind } from '@/db/schema'
import { formatPhone } from '@/lib/phone'
import { formatRange, formatRangeWithZone } from '@/lib/time'
import { messageLink } from './links'
import { headline, oneLine, placeText, timesOf, wording, type Change, type Message, type Times } from './message'
import { translator } from './translator'

type Shift = { name: string; lines: string[]; colour: string }
type Content = {
  subject: string
  heading: string
  hello: string
  sections: { intro: string; shifts: Shift[] }[]
  facts: [label: string, value: string][]
  advice?: string
  action?: { label: string; url: string }
  contact?: string
  footer: string
}

/** Yellow waits for an answer, red is off, blue is a promise: as in the app (globals.css). */
const colourOf = (change: Change) => (change.needsAnswer ? '#ffd21f' : ['cancelled', 'removed', 'declined'].includes(change.kind) ? '#b3202c' : '#3520a5')

/** The email about one message: everything that changed, with old and new times on the clock each of them was meant for. */
export function eventMail(message: Message): { subject: string; text: string; html: string } {
  const content = describe(message)
  return { subject: content.subject, text: asText(content), html: asHtml(content) }
}

function describe(message: Message): Content {
  const t = translator('send')
  const { event, company, person, changes } = message
  const { kind, first, needsAnswer } = headline(message)
  const declined = kind === 'declined'
  const who = { person: oneLine(message.declinedBy ?? '') }
  const when = ({ startsAt, endsAt, oldTimeZone }: Times) => (oldTimeZone ? formatRangeWithZone(startsAt, endsAt, oldTimeZone) : formatRange(startsAt, endsAt, event.timeZone))

  const shift = (change: Change): Shift => {
    const { was, now, duty } = change
    const newTime = now && (was?.oldTimeZone ? formatRangeWithZone(now.startsAt, now.endsAt, event.timeZone) : when(now))
    const moved = change.kind === 'times_changed' && newTime && was && when(was) !== newTime
    return {
      name: change.name,
      colour: colourOf(change),
      lines: [
        ...(moved ? [t('email.newTime', { when: newTime }), t('email.oldTime', { when: when(was) })] : [when(timesOf(change))]),
        ...(duty && !declined ? [t('email.duty', { duty })] : []),
      ],
    }
  }
  const intro = (of: NotificationKind, group: Change[]) =>
    t(`email.intro.${group.map(wording).find((w) => w !== of) ?? of}`, { count: group.length, ...who })
  const sections = notificationKinds.flatMap((of) => {
    const group = changes.filter((c) => c.kind === of)
    return group.length ? [{ intro: intro(of, group), shifts: group.map(shift) }] : []
  })

  const contact = { company: company.name, phone: formatPhone(company.phone) }
  const place = placeText(event.place)
  const oldPlace = message.oldPlace && changes.some((c) => c.kind === 'location_changed' || c.kind === 'times_changed') ? placeText(message.oldPlace) : place
  return {
    subject: t(`email.subject.${wording(first)}`, { event: oneLine(event.name), ...who }),
    heading: oneLine(event.name),
    hello: t('email.hello', { name: person.name }),
    sections,
    facts: [
      [t('email.eventTimes'), when(event)],
      ...(oldPlace === place ? [[t('email.place'), place] as [string, string]] : [[t('email.newPlace'), place], [t('email.oldPlace'), oldPlace]] as [string, string][]),
    ],
    advice: declined ? t('email.declinedNext') : changes.some((c) => c.kind === 'times_changed' && c.needsAnswer) ? t('email.answerAgain') : undefined,
    action: person.hasLogin
      ? { label: t(needsAnswer ? 'email.answer' : declined || message.seesEvent ? 'email.openEvent' : 'email.openShifts'), url: messageLink(message) }
      : undefined,
    contact: declined ? undefined : t(needsAnswer && !person.hasLogin ? 'email.answerByPhone' : 'email.questions', contact),
    footer: t('email.clock', { zone: event.timeZone }),
  }
}

function asText(c: Content): string {
  const sections = c.sections.map((s) => [s.intro, ...s.shifts.map((shift) => [`- ${shift.name}`, ...shift.lines.map((l) => `  ${l}`)].join('\n'))].join('\n\n'))
  const facts = c.facts.map(([label, value]) => `${label}: ${value}`).join('\n')
  const action = c.action && `${c.action.label}: ${c.action.url}`
  return [c.heading, c.hello, ...sections, facts, c.advice, action, c.contact, c.footer].filter(Boolean).join('\n\n') + '\n'
}

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** Mail programs understand little: tables and styles on each element. Colours are those of globals.css. */
function asHtml(c: Content): string {
  const p = (text: string, style = '') => `<p style="margin:0 0 16px;${style}">${escape(text)}</p>`
  const shift = (s: Shift) =>
    `<tr><td style="padding:10px 0 10px 14px;border-left:5px solid ${s.colour}"><strong>${escape(s.name)}</strong>${s.lines.map((l) => `<br>${escape(l)}`).join('')}</td></tr><tr><td style="height:8px"></td></tr>`
  const section = (s: Content['sections'][number]) => `${p(s.intro)}<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 12px">${s.shifts.map(shift).join('')}</table>`
  const fact = ([label, value]: Content['facts'][number]) =>
    `<tr><td style="padding:3px 12px 3px 0;color:#5b5775;vertical-align:top;white-space:nowrap">${escape(label)}</td><td style="padding:3px 0">${escape(value)}</td></tr>`
  const button = c.action
    ? `<p style="margin:4px 0 24px"><a href="${escape(c.action.url)}" style="display:inline-block;padding:13px 22px;background:#3520a5;color:#ffffff;font-weight:bold;text-decoration:none;border-radius:6px">${escape(c.action.label)}</a></p>`
    : ''
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(c.subject)}</title></head>
<body style="margin:0;padding:16px 8px;background:#f3f2f8;color:#1c1930;font:16px/1.5 'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" cellpadding="0" cellspacing="0" align="center" style="width:100%;max-width:560px;background:#ffffff;border-radius:10px"><tr><td style="padding:26px 20px 10px">
<h1 style="margin:0 0 16px;font-size:24px;line-height:1.2">${escape(c.heading)}</h1>
${p(c.hello)}
${c.sections.map(section).join('\n')}
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 20px">${c.facts.map(fact).join('')}</table>
${c.advice ? p(c.advice) : ''}
${button}
${c.contact ? p(c.contact.replace(/(?<=\d) (?=\d)/g, '\u00a0')) : ''}
${p(c.footer, 'color:#5b5775;font-size:14px')}
</td></tr></table>
</body></html>
`
}
