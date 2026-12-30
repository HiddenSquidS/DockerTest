import { sql } from 'drizzle-orm'
import type { Channel, Outcome } from '@/channels/outcome'
import { rows } from '@/db/with-company'
import type { AttentionEvent } from '@/features/attention/queries'
import { formatRange, formatRangeWithZone } from '@/lib/time'
import { eventMail } from '@/messages/mail'
import { headline, timesOf, type Change, type Message } from '@/messages/message'
import { pushPayload } from '@/messages/push'
import { smsText } from '@/messages/sms'
import { plain } from '@/messages/sms-length'
import { deliverOne } from '@/worker/deliver'
import type { Random } from './actions'
import { byId, type Company, type State } from './state'

/** The times someone means to come at. `yes`: they think that they have accepted them. */
type Belief = { startsAt: Date; endsAt: Date; yes: boolean }
type Need = 'come' | 'other times' | 'answer again' | 'stay away'

/**
 * What each person believes, from the texts they really got and the answers they gave, compared with the truth: whoever
 * is wrong about a shift or the place must be in "Needs attention" or have a message on its way (FR-EVT-7, FR-NOT-2).
 */
export function makeKnowledge(company: Company, random: Random) {
  const shifts = new Map<string, Belief>() // "person/shift"
  const places = new Map<string, string>() // "person/event"
  /** All the times a person was ever told, and up to which change a channel has told someone about a shift */
  const heard = new Map<string, { startsAt: Date; endsAt: Date }[]>()
  const saidUntil = new Map<string, string>()
  /** "+ 2 more" in a push or SMS says that there is more, but not what */
  const hinted = new Set<string>()
  /** Shifts someone was taken off by being deactivated. The app tells them nothing about it, so nothing is checked. */
  const left = new Set<string>()
  const problems: string[] = []

  const forget = (key: string) => {
    shifts.delete(key)
    hinted.delete(key)
    left.delete(key)
  }
  const learn = (key: string, belief: Belief | null) => {
    forget(key)
    if (!belief) return
    shifts.set(key, belief)
    heard.set(key, [...(heard.get(key) ?? []), { startsAt: belief.startsAt, endsAt: belief.endsAt }])
  }

  /** The person reads a text. What the message object holds counts only if the text says it. */
  function read(channel: Channel, person: string, message: Message) {
    const push = pushPayload(message).notification
    const text = { email: () => eventMail(message).text, push: () => `${push.title}. ${push.body}`, sms: () => smsText(message) }[channel]()
    const { first } = headline(message)
    if (first.kind === 'declined') return
    const said = (c: Change) => {
      const { startsAt, endsAt, oldTimeZone } = timesOf(c)
      const zone = oldTimeZone ?? message.event.timeZone
      return [formatRange, formatRangeWithZone].some((format) => [format(startsAt, endsAt, zone), plain(format(startsAt, endsAt, zone))].some((t) => text.includes(t)))
    }
    for (const c of message.changes) {
      const key = `${person}/${c.shiftId}`
      const believed = shifts.get(key)
      const off = c.kind === 'cancelled' || c.kind === 'removed'
      // A shift that was over may have been corrected without a word.
      if (believed && believed.endsAt > new Date() && c.was && (off || (c.kind === 'times_changed' && +believed.startsAt !== +c.now!.startsAt)) && +c.was.startsAt !== +believed.startsAt)
        problems.push(`${channel} (${c.kind}) names old times the person does not know`)
      if (c.kind === 'times_changed' && !(believed && believed.endsAt <= new Date()) && !heard.get(key)?.some((t) => +t.startsAt === +c.was!.startsAt && +t.endsAt === +c.was!.endsAt)) problems.push(`${channel} names old times the person was never told`)
      if (channel === 'email' || c === first) {
        if (c.kind === 'location_changed') continue
        if (saidUntil.get(`${channel}/${key}`) === message.upTo) problems.push(`${channel} (${c.kind}) says the same again`)
        saidUntil.set(`${channel}/${key}`, message.upTo)
        if (!said(c)) problems.push(`${channel} (${c.kind}) does not say the times: ${text}`)
        learn(key, off ? null : { ...(({ startsAt, endsAt }) => ({ startsAt, endsAt }))(c.now!), yes: !c.needsAnswer })
      } else if (/^(Event cancelled|Cancelled:)/.test(text)) forget(key)
      else if (c.kind !== 'location_changed') hinted.add(key)
    }
    const place = text.match(/^(?:New place|Place): (.+)$/m)?.[1] ?? text.match(/(?:New place: |is now at )(Hall(?: \d)?)/)?.[1]
    const event = `${person}/${message.event.id}`
    if (place) places.set(event, place)
    else if (!places.has(event)) places.set(event, message.event.place.name) // a first SMS does not name it: they look it up
  }

  return {
    /** Sends everything that waits. `settle`: afterwards nothing waits any more. */
    async deliver(settle: boolean) {
      await company.run((tx) => tx.execute(sql`update notification_deliveries set next_attempt_at = now() where status = 'pending'`))
      const send = (channel: Channel) => async (message: Message): Promise<{ outcome: Outcome }> => {
        if (random.chance(0.3)) return { outcome: settle || random.chance(0.3) ? { result: 'rejected', code: `${channel}_550` } : { result: 'retry', code: `${channel}_503` } }
        const [n] = await company.run((tx) => rows<{ employee_id: string }>(tx, sql`select employee_id from notifications where id = ${message.id}`))
        read(channel, n!.employee_id, message)
        return { outcome: { result: 'sent' } }
      }
      const senders = { email: send('email'), push: send('push'), sms: send('sms') }
      for (const channel of ['email', 'push', 'sms'] as const) while (await deliverOne(company.companyId, channel, senders));
    },

    /** Whoever answers has seen the page, or a manager has spoken with them. */
    afterStep(before: State, after: State) {
      for (const a of after.crew) {
        const was = before.crew.find((x) => x.shiftId === a.shiftId && x.employeeId === a.employeeId)
        if (!a.respondedAt || +a.respondedAt === +(was?.respondedAt ?? 0)) continue
        const { startsAt, endsAt } = byId(after.shifts, a.shiftId)
        learn(`${a.employeeId}/${a.shiftId}`, a.response === 'accepted' ? { startsAt, endsAt, yes: true } : null)
        places.set(`${a.employeeId}/${a.eventId}`, byId(after.events, a.eventId).locationName)
      }
      for (const a of before.crew) if (!byId(before.people, a.employeeId).deactivatedAt && byId(after.people, a.employeeId).deactivatedAt) left.add(`${a.employeeId}/${a.shiftId}`)
    },

    /** A manager calls and says what the list says. From then on an answer is missing ("No answer yet"), not a message. */
    told(list: AttentionEvent[], person: string, event: string) {
      const { place, causes } = list.find((e) => e.id === event)!
      const cause = causes.find((c) => c.kind === 'message' && c.employeeId === person) as Extract<(typeof causes)[number], { kind: 'message' }>
      for (const { change, shift } of cause.changes) learn(`${person}/${shift.id}`, change === 'cancelled' || change === 'removed' ? null : { startsAt: shift.startsAt, endsAt: shift.endsAt, yes: false })
      places.set(`${person}/${event}`, place) // it stands above every entry
    },

    hoursPass(hours: number) {
      saidUntil.clear() // the messages are older now
      for (const b of [...shifts.values(), ...[...heard.values()].flat()]) for (const k of ['startsAt', 'endsAt'] as const) b[k] = new Date(+b[k] - hours * 3_600_000)
    },

    /** When this person still means to come to a shift that is over by its real times */
    expectsUntil: (person: string, shift: string) => shifts.get(`${person}/${shift}`)?.endsAt,

    async check(state: State, list: AttentionEvent[], now: Date): Promise<string[]> {
      const waiting = await company.run((tx) => rows<{ employee_id: string; event_id: string; shift_id: string; young: boolean }>(tx, sql`
        select n.employee_id, n.event_id, c ->> 'shift_id' as shift_id, n.created_at > now() - interval '10 minutes' as young from notifications n, jsonb_array_elements(n.data -> 'changes') c
         where n.kind <> 'declined' and exists (select from notification_deliveries d where d.notification_id = n.id and d.status = 'pending')`))
      const wrong = problems.splice(0)
      for (const person of state.people.filter((p) => !p.deactivatedAt))
        for (const event of state.events.filter((e) => state.open.includes(e.id))) {
          const who = `person ${state.people.indexOf(person)}`
          const cause = list.find((e) => e.id === event.id)?.causes.find((c) => c.kind === 'message' && c.employeeId === person.id) as Extract<AttentionEvent['causes'][number], { kind: 'message' }> | undefined
          const coming = waiting.filter((w) => w.employee_id === person.id && w.event_id === event.id)
          const needs = new Map<string, Need>()
          const own = state.crew.filter((a) => a.employeeId === person.id && a.eventId === event.id)
          const known = [...shifts.keys()].filter((k) => k.startsWith(person.id)).map((k) => k.split('/')[1]!)
          const gone = known.filter((id) => !state.shifts.some((s) => s.id === id))
          const goneHere = gone.filter((id) => state.messages.some((m) => m.eventId === event.id && m.data.changes.some((c) => c.shift_id === id)))
          for (const id of new Set([...own.map((a) => a.shiftId), ...known.filter((k) => state.shifts.some((s) => s.id === k && s.eventId === event.id)), ...goneHere])) {
            const [a, shift, belief] = [own.find((x) => x.shiftId === id), state.shifts.find((s) => s.id === id), shifts.get(`${person.id}/${id}`)]
            const on = a && a.response !== 'declined' && event.status === 'confirmed'
            const ahead = shift && shift.endsAt > now
            if (on && ahead && !belief) needs.set(id, 'come')
            else if (on && belief && (ahead || belief.endsAt > now) && (+belief.startsAt !== +shift!.startsAt || +belief.endsAt !== +shift!.endsAt)) needs.set(id, 'other times')
            else if (on && ahead && belief!.yes && a.response === 'pending') needs.set(id, 'answer again')
            else if (!on && belief && belief.endsAt > now && a?.response !== 'declined') needs.set(id, 'stay away')
          }
          const listed = new Map(cause?.changes.map((c) => [c.shift.id, c]))
          for (const [id, need] of needs) {
            if (left.has(`${person.id}/${id}`) || listed.has(id) || coming.some((w) => w.shift_id === id)) continue
            const pending = own.find((a) => a.shiftId === id)?.response === 'pending'
            if (!(pending && hinted.has(`${person.id}/${id}`))) wrong.push(`${who} has to hear "${need}" and nobody is warned`)
          }
          for (const [id, { change, shift, old }] of listed) {
            if (left.has(`${person.id}/${id}`)) continue
            const need = needs.get(id)
            const expected = { come: ['assigned', 'asked_again'], 'other times': ['times_changed', 'asked_again'], 'answer again': ['asked_again'], 'stay away': ['cancelled', 'removed'] }
            if (!need || !expected[need].includes(change)) wrong.push(`"Needs attention" says ${change}, ${who} needs ${need ?? 'nothing'}`)
            const belief = shifts.get(`${person.id}/${id}`)
            if (old && !(belief && belief.endsAt <= now) && +old.startsAt !== +(belief?.startsAt ?? 0)) wrong.push(`"Needs attention" names old times ${who} does not know`)
            if (change === 'times_changed' && +old!.startsAt === +shift.startsAt && +old!.endsAt === +shift.endsAt) wrong.push('"Needs attention" says a time changed to the same time')
          }
          if (cause && !cause.oldPlace && cause.changes.every((c) => coming.some((w) => w.young && w.shift_id === c.shift.id))) wrong.push(`"Needs attention" lists only what ${who} is just being told`)
          const place = places.get(`${person.id}/${event.id}`)
          const mustKnowPlace = place && place !== event.locationName && event.status === 'confirmed' && own.some((a) => a.response !== 'declined' && byId(state.shifts, a.shiftId).endsAt > now)
          if (mustKnowPlace && !cause?.oldPlace && !coming.length) wrong.push(`${who} goes to ${place} instead of ${event.locationName}, and nobody is warned`)
          if (cause?.oldPlace && !mustKnowPlace) wrong.push(`"Needs attention" names a new place ${who} knows or does not need`)
          if (cause?.oldPlace && cause.oldPlace !== place) wrong.push(`"Needs attention" names an old place ${who} does not know`)
        }
      return wrong
    },
  }
}
