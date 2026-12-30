import type { Overlap } from '@/features/event-crew/overlaps'
import * as crew from '@/features/event-crew/service'
import * as gear from '@/features/event-gear/service'
import { readPlan } from '@/features/events/plan'
import { saveEdit, saveMove, tryMove } from '@/features/events/save-times'
import { callOffEvent, cancelEvent, confirmEvent, createEvent, restoreEvent, tryCancel, tryConfirm } from '@/features/events/service'
import { proposeEdit, proposeMove, toInput } from '@/features/events/times'
import * as inventory from '@/features/inventory/service'
import { answerShift } from '@/features/me/service'
import { getPerson } from '@/features/people/queries'
import { deactivatePerson, reactivatePerson } from '@/features/people/service'
import { AppError } from '@/lib/errors'
import { writeLocalTime } from '@/lib/local-time'
import type { Member } from '@/lib/permissions'
import { deleteShiftNow, plus } from '../crew-steps'
import { hoursFromNow } from '../world'
import { byId, closesAt, type Company, type State } from './state'

/** `previewed`: how many people the preview of the same change said would be told */
export type Done = { told?: number; previewed?: number } | void
/** Does something a manager or a crew member can do, chosen from what they see. Undefined: there was nothing to do it with. */
type Action = (by: Member, seen: State) => Promise<unknown> | undefined

export type Random = ReturnType<typeof randomFrom>
/** The same choices for the same seed (mulberry32) */
export function randomFrom(seed: number) {
  let state = seed
  const next = () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  /** A whole number from `from` up to and including `to` */
  const number = (from: number, to: number) => from + Math.floor(next() * (to - from + 1))
  return { number, chance: (p: number) => next() < p, pick: <T>(list: readonly T[]): T => list[number(0, list.length - 1)]! }
}

/** Every action with how often it should come, compared with the others. */
export function actions(company: Company, { people, stock, previews }: { people: { id: string }[]; stock: { id: string; tracking: string; units?: { id: string }[] }[]; previews: boolean }, random: Random): Record<string, [number, Action]> {
  const { number, chance, pick } = random
  const unitItems = stock.filter((i) => i.units)

  // Mostly what is still open, because everything else is refused
  const isOpen = (s: State, eventId: string) => byId(s.events, eventId).status !== 'cancelled' && closesAt(s, byId(s.events, eventId)) > Date.now()
  const pickEvent = (s: State) => {
    const open = s.events.filter((e) => isOpen(s, e.id))
    return pick(open.length && chance(0.9) ? open : s.events)
  }
  const pickRow = <T extends { eventId: string }>(s: State, list: T[]): T | undefined => {
    const open = list.filter((r) => isOpen(s, r.eventId))
    return open.length && chance(0.95) ? pick(open) : list.length ? pick(list) : undefined
  }
  const ref = (e: { id: string; version: number }) => ({ eventId: e.id, version: e.version })
  /** Goes on after an overlap warning, most of the time */
  const allowingOverlaps = async (save: (allowed: string[]) => Promise<unknown>) => {
    try {
      return await save([])
    } catch (error) {
      if (!(error instanceof AppError && error.code === 'overlap_needs_confirmation') || chance(0.15)) throw error
      return save((error.details!.overlaps as Overlap[]).map((o) => o.key))
    }
  }

  return {
    'create an event': [2, (by) => {
      const timeZone = pick(['Europe/Skopje', 'Europe/Skopje', 'Europe/London'])
      const at = (time: Date) => writeLocalTime(time, timeZone)
      const start = hoursFromNow(number(1, 60))
      const end = plus(start, number(1, 40))
      return createEvent(by, { name: 'Concert', place: 'Hall', address: null, notes: null, timeZone, start: at(start), end: at(end), gearOut: at(plus(start, -number(0, 4))), gearBack: at(plus(end, number(0, 4))) })
    }],
    'edit an event': [5, async (by, s) => {
      const event = pickEvent(s)
      const plan = await company.run((tx) => readPlan(tx, event.id))
      const asOf = new Date()
      const later = (at: string, hours: number) => writeLocalTime(plus(new Date(at), hours), plan.timeZone)
      const stay = new Set(plan.items.filter(() => chance(0.2)).map((i) => i.key))
      const times = proposeEdit(plan, {
        start: later(plan.start, chance(0.5) ? number(-2, 2) : 0), end: later(plan.end, chance(0.6) ? number(-3, 8) : 0),
        ...(chance(0.2) && { gearBack: later(plan.gearBack, number(-3, 4)) }), ...(chance(0.2) && { gearOut: later(plan.gearOut, number(-3, 1)) }),
      }, asOf, stay)
      const input = { ...ref(event), asOf, name: event.name, place: chance(0.3) ? `Hall ${number(1, 5)}` : event.locationName, address: null, notes: null, ...toInput(plan, times, plan.timeZone, times.follow.filter((key) => !stay.has(key))) }
      return allowingOverlaps((allowed) => saveEdit(by, { ...input, allowed }))
    }],
    'move an event': [4, async (by, s) => {
      const event = pickEvent(s)
      const plan = await company.run((tx) => readPlan(tx, event.id))
      const timeZone = chance(0.2) ? pick(['Europe/London', 'Europe/Skopje', 'America/New_York']) : plan.timeZone
      const start = { local: writeLocalTime(plus(new Date(plan.start), pick([1, 3, 24, 48, 7 * 24, -1, -3, 0, 90 * 24])), plan.timeZone).local }
      const asOf = new Date()
      const times = proposeMove(plan, start, timeZone, asOf, new Set(plan.items.filter(() => chance(0.3)).map((i) => i.key)))
      const input = { ...ref(event), asOf, ...toInput(plan, times, timeZone, plan.items.map((i) => i.key)) }
      return allowingOverlaps(async (allowed) => {
        const preview = previews && (await tryMove(by, { ...input, allowed: [] }))
        return { ...(await saveMove(by, { ...input, allowed })), previewed: preview ? preview.told.filter((p) => p.reached).length : undefined }
      })
    }],
    'confirm an event': [10, (by, s) => {
      const plans = s.events.filter((e) => e.status === 'tentative' && isOpen(s, e.id))
      if (!plans.length) return
      const event = ref(pick(plans))
      return allowingOverlaps(async (allowed) => {
        const preview = previews && (await tryConfirm(by, event))
        return { ...(await confirmEvent(by, { ...event, allowed })), previewed: preview ? preview.told.filter((p) => p.reached).length : undefined }
      })
    }],
    'cancel an event, or call it off if its gear is out': [1, async (by, s) => {
      const event = pickEvent(s)
      const preview = await tryCancel(by, ref(event))
      if (preview.out.length) return callOffEvent(by, { ...ref(event), gearBack: chance(0.5) ? preview.gearBack : writeLocalTime(hoursFromNow(number(1, 10)), event.timeZone) })
      return { ...(await cancelEvent(by, { ...ref(event), gearIsHere: false })), previewed: previews ? preview.told.filter((p) => p.reached).length : undefined }
    }],
    'cancel an event whose gear is here': [0.6, (by, s) => cancelEvent(by, { ...ref(pickEvent(s)), gearIsHere: true })],
    'restore an event': [2, (by, s) => {
      const cancelled = s.events.filter((e) => e.status === 'cancelled')
      return cancelled.length ? restoreEvent(by, ref(pick(cancelled))) : undefined
    }],

    'add a shift': [5, (by, s) => {
      const event = pickEvent(s)
      const start = plus(event.startsAt, number(-6, 13))
      return crew.addShift(by, { eventId: event.id, name: 'Shift', start: writeLocalTime(start, event.timeZone), end: writeLocalTime(plus(start, number(1, 9)), event.timeZone) })
    }],
    'change the times of a shift': [5, (by, s) => {
      const shift = pickRow(s, s.shifts)
      if (!shift) return
      const { timeZone } = byId(s.events, shift.eventId)
      const hours = () => (chance(0.3) ? number(-60, 60) : number(-5, 10))
      const [first, second] = [hours(), hours()]
      const start = plus(shift.startsAt, chance(0.3) ? 0 : first)
      const end = plus(shift.endsAt, chance(0.5) ? first : second)
      return allowingOverlaps((allowed) => crew.changeShift(by, { eventId: shift.eventId, shiftId: shift.id, name: shift.name, start: writeLocalTime(start, timeZone), end: writeLocalTime(end, timeZone), was: shift, allowed }))
    }],
    'delete a shift': [1, (by, s) => {
      const shift = pickRow(s, s.shifts)
      return shift && deleteShiftNow(by, { eventId: shift.eventId, shiftId: shift.id })
    }],
    'assign people': [12, (by, s) => {
      const event = pickEvent(s)
      const shifts = s.shifts.filter((x) => x.eventId === event.id)
      if (!shifts.length) return
      const [one, other] = [pick(people), pick(people)]
      const places = chance(0.3) ? shifts.map((x) => [x, one] as const) : [[pick(shifts), one] as const, ...(chance(0.4) && other !== one ? [[pick(shifts), other] as const] : [])]
      return allowingOverlaps((allowed) => crew.assign(by, { eventId: event.id, places: places.map(([shift, person]) => ({ shiftId: shift.id, employeeId: person.id, duty: null })), allowed }))
    }],
    'take someone off a shift': [1, (by, s) => {
      const place = pickRow(s, s.crew)
      return place && crew.takeOff(by, place)
    }],
    'ask again after a no': [2, (by, s) => {
      const place = pickRow(s, s.crew.filter((a) => a.response === 'declined'))
      return place && allowingOverlaps((allowed) => crew.askAgain(by, { ...place, allowed }))
    }],
    'record an answer given by phone': [2, (by, s) => {
      const place = pickRow(s, s.crew)
      return place && allowingOverlaps((allowed) => crew.recordAnswer(by, { ...place, response: chance(0.6) ? 'accepted' : 'declined', was: byId(s.shifts, place.shiftId), allowed }))
    }],
    'answer in the app': [9, (_by, s) => {
      const place = pickRow(s, s.crew)
      if (!place || byId(s.people, place.employeeId).deactivatedAt) return // signed out
      const shift = byId(s.shifts, place.shiftId)
      return answerShift({ ...company.owner, employeeId: place.employeeId, role: 'employee' }, { shiftId: shift.id, answer: chance(0.65) ? 'accepted' : 'declined', startsAt: shift.startsAt.toISOString(), endsAt: shift.endsAt.toISOString(), place: byId(s.events, shift.eventId).locationName, address: byId(s.events, shift.eventId).locationAddress })
    }],
    'deactivate someone, or let them come back': [1.4, async (by, s) => {
      const away = s.people.find((p) => p.deactivatedAt)
      const { id } = away ?? pick(people) // one at a time, or there is no crew left
      const person = await getPerson(company.owner, id)
      return person.inactive ? reactivatePerson(by, { id }) : deactivatePerson(by, { id, shiftIds: person.shifts.map((x) => x.id) })
    }],

    'add gear': [4, (by, s) => {
      const event = pickEvent(s)
      const item = pick(stock)
      const out = plus(event.gearOutAt, number(-4, 3))
      const times = { out: writeLocalTime(out, event.timeZone), back: writeLocalTime(plus(out, number(1, 20)), event.timeZone) }
      return gear.addGear(by, { eventId: event.id, itemId: item.id, quantity: item.units ? 1 : number(1, 3), times: chance(0.4) ? times : null })
    }],
    'add a certain unit': [3, (by, s) => gear.addUnits(by, { eventId: pickEvent(s).id, unitIds: [pick(pick(unitItems).units!).id], times: null })],
    'replace a unit': [2, (by, s) => {
      const line = pickRow(s, s.gear.filter((g) => g.unitId))
      return line && gear.replaceUnit(by, { eventId: line.eventId, lineId: line.lineId, unitId: pick(unitItems.find((i) => i.id === line.itemId)!.units!).id, asOf: new Date() })
    }],
    'change a quantity': [1, (by, s) => {
      const line = pickRow(s, s.gear.filter((g) => !g.unitId))
      return line && gear.setQuantity(by, { eventId: line.eventId, lineId: line.lineId, quantity: number(1, 9), oldQuantity: line.quantity })
    }],
    'change the times of a line': [3, (by, s) => {
      const line = pickRow(s, s.gear)
      if (!line) return
      const event = byId(s.events, line.eventId)
      const at = (time: Date) => writeLocalTime(time, event.timeZone)
      const out = plus(event.gearOutAt, number(-4, 3))
      const times = pick([null, { out: at(line.gearOutAt), back: at(new Date()) }, { out: at(out), back: at(plus(out, number(1, 20))) }])
      return gear.setTimes(by, { eventId: event.id, lines: [{ id: line.lineId, old: line.hasOwnTimes ? { out: line.gearOutAt, back: line.gearBackAt } : null }], times, asOf: new Date() })
    }],
    'remove gear': [1, (by, s) => {
      const line = pickRow(s, s.gear)
      return line && gear.removeGear(by, { eventId: line.eventId, lineIds: [line.lineId], asOf: new Date() })
    }],

    'take a unit out of service, or bring it back': [2, (by, s) => {
      const was = pick(s.units)
      const { id, status } = was
      return status === 'in_service' ? inventory.takeOutOfService(by, { id, was, condition: 'worn', notes: 'Hums' }) : inventory.returnToService(by, { id, was, condition: 'good', notes: null })
    }],
    'retire a unit': [0.4, (by, s) => inventory.retireUnit(by, { id: pick(s.units).id })],
    'count the pieces': [1, (by, s) => {
      const item = pick(s.items.filter((i) => i.tracking === 'bulk'))
      return inventory.setCount(by, { id: item.id, quantity: number(2, 13), oldQuantity: item.bulkQuantity! })
    }],
    'archive an item, or bring it back': [0.8, (by, s) => {
      const { id, archivedAt } = pick(s.items)
      return archivedAt ? inventory.restoreItem(by, { id }) : inventory.archiveItem(by, { id })
    }],
  }
}
