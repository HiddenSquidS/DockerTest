'use client'
import { useTranslations } from 'next-intl'
import { useState, type ReactNode, type SubmitEvent } from 'react'
import { DateTimeInput } from '@/components/date-time-input'
import { Button, ButtonLink } from '@/components/ui/button'
import { Actions } from '@/components/ui/dialog'
import { Checkbox } from '@/components/ui/form'
import { Panel, SectionHeader } from '@/components/ui/page'
import { writeLocalTime, type LocalTime } from '@/lib/local-time'
import { formatDateTime, formatRange } from '@/lib/time'
import { moveEventAction, tryMoveAction } from './actions'
import { focusFirstError, useProblemText, ZoneField } from './form-parts'
import { typedRange } from './format'
import { gearIsOut, happened, isWhole, moveAlong, proposeMove, readTimes, sameTime, toInput, type EventPlan, type FormTimes, type PlanItem, type Span } from './times'
import { TimesEffect, useSaveTimes } from './times-effect'

/** Times the manager has set by hand, by "end", "gearOut", "gearBack", or a row's key and side */
type ByHand = Record<string, LocalTime>

function withByHand(times: FormTimes, hand: ByHand): FormTimes {
  return {
    ...times,
    end: hand.end ?? times.end,
    gearOut: hand.gearOut ?? times.gearOut,
    gearBack: hand.gearBack ?? times.gearBack,
    items: Object.fromEntries(Object.entries(times.items).map(([key, span]) => [key, { from: hand[`${key}.from`] ?? span.from, to: hand[`${key}.to`] ?? span.to }])),
  }
}

export function MoveForm({ plan, zones, now: opened }: { plan: EventPlan; zones: string[]; now: Date }) {
  const t = useTranslations('events')
  const common = useTranslations('common')
  const [start, setStart] = useState(() => writeLocalTime(new Date(plan.start), plan.timeZone))
  const [lastStart, setLastStart] = useState(start)
  const [zone, setZone] = useState(plan.timeZone)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [hand, setHand] = useState<ByHand>({})
  const [tried, setTried] = useState(false)
  const [now, setNow] = useState(opened)

  // While a date is being typed, the list keeps showing the last whole one.
  const proposal = proposeMove(plan, isWhole(start) ? start : lastStart, zone, now, ticked)
  const times = { ...withByHand(proposal, hand), start }
  const input = toInput(plan, times, zone, plan.items.map((i) => i.key))
  const { changes, problems } = readTimes(plan, input, now)
  const problem = useProblemText(problems, tried)
  const changed = zone !== plan.timeZone || Boolean(problems.length || changes.start || changes.end || changes.gearOut || changes.gearBack || changes.items.length)
  const ready = changed && !problems.length
  const state = useSaveTimes({
    eventId: plan.eventId,
    clock: [now, setNow],
    typed: [start, zone, [...ticked], hand],
    input: ready ? { eventId: plan.eventId, version: plan.version, ...input } : null,
    look: tryMoveAction,
    save: moveEventAction,
    done: (count) => t('move.done', { count }),
  })

  const changeStart = (next: LocalTime) => {
    setStart(next)
    if (!isWhole(next)) return
    setHand((was) => Object.fromEntries(Object.entries(was).map(([key, at]) => [key, moveAlong(at, lastStart, next)])))
    setLastStart(next)
  }
  const changeZone = (next: string) => {
    setZone(next)
    const plain = ({ local }: LocalTime) => ({ local })
    setStart(plain)
    setLastStart(plain)
    setHand((was) => Object.fromEntries(Object.entries(was).map(([key, at]) => [key, plain(at)])))
  }
  const save = (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault()
    setTried(true)
    if (!ready) return focusFirstError(e.currentTarget)
    state.submit()
  }
  const setOne = (key: string) => (at: LocalTime) => setHand((was) => ({ ...was, [key]: at }))
  const old = (from: string, to: string): Span => ({ from: writeLocalTime(new Date(from), plan.timeZone), to: writeLocalTime(new Date(to), plan.timeZone) })
  const oldText = (from: string, to: string) => formatRange(new Date(from), new Date(to), plan.timeZone)

  const itemRow = (item: PlanItem) => {
    const state = happened(item, now)
    const id = item.ids[0]!
    const canTick = state === 'started' || state === 'over'
    const byHand = Boolean(hand[`${item.key}.from`] ?? (canTick && hand[`${item.key}.to`]))
    const [fromProblem, toProblem] = [problem(id, 'from'), problem(id, 'to')]
    return (
      <Row
        key={item.key}
        name={item.name}
        was={old(item.from, item.to)}
        wasText={oldText(item.from, item.to)}
        now={times.items[item.key]!}
        zoneChanged={zone !== plan.timeZone}
        note={state && !byHand && !ticked.has(item.key) && t(`move.${state}`)}
        problem={problems.some((p) => p.key === id)}
        extra={canTick && (
          <Checkbox
            label={t('move.moveToo')}
            aria-label={`${t('move.moveToo')}: ${item.name}`}
            checked={ticked.has(item.key)}
            onChange={(e) => setTicked(new Set(e.target.checked ? [...ticked, item.key] : [...ticked].filter((k) => k !== item.key)))}
          />
        )}
      >
        <DateTimeInput label={t(item.kind === 'shift' ? 'fields.start' : 'fields.gearOut')} value={times.items[item.key]!.from} onChange={setOne(`${item.key}.from`)} timeZone={zone} error={fromProblem} />
        <DateTimeInput label={t(item.kind === 'shift' ? 'fields.end' : 'fields.gearBack')} value={times.items[item.key]!.to} onChange={setOne(`${item.key}.to`)} timeZone={zone} error={toProblem} />
      </Row>
    )
  }
  const shifts = plan.items.filter((i) => i.kind === 'shift')
  const gear = plan.items.filter((i) => i.kind !== 'shift')

  return (
    <form noValidate onSubmit={save} className="grid max-w-3xl gap-4 sm:gap-6">
      <Panel className="grid gap-4">
        <DateTimeInput label={t('move.newStart')} value={start} onChange={changeStart} timeZone={zone} error={problem('start')} hint={t('move.newStartHint', { time: formatDateTime(new Date(plan.start), plan.timeZone) })} className="sm:max-w-sm" />
        <ZoneField timeZone={zone} zones={zones} onChange={changeZone} hint={t('move.zoneHint')} />
      </Panel>
      <Panel>
        <SectionHeader title={t('move.listTitle')} className="mb-1" />
        <ul className="divide-y divide-line">
          <Row name={t('move.event')} was={old(plan.start, plan.end)} wasText={oldText(plan.start, plan.end)} now={{ from: times.start, to: times.end }} zoneChanged={zone !== plan.timeZone} problem={problems.some((p) => p.key === 'end')}>
            <DateTimeInput label={t('fields.end')} value={times.end} onChange={setOne('end')} timeZone={zone} error={problem('end')} />
          </Row>
          <Row name={t('page.gearTimes')} was={old(plan.gearOut, plan.gearBack)} wasText={oldText(plan.gearOut, plan.gearBack)} now={{ from: times.gearOut, to: times.gearBack }} zoneChanged={zone !== plan.timeZone} note={gearIsOut(plan, now) && !hand.gearOut && t('move.out')} problem={problems.some((p) => p.key === 'gearOut' || p.key === 'gearBack')}>
            <DateTimeInput label={t('fields.gearOut')} value={times.gearOut} onChange={setOne('gearOut')} timeZone={zone} error={problem('gearOut')} />
            <DateTimeInput label={t('fields.gearBack')} value={times.gearBack} onChange={setOne('gearBack')} timeZone={zone} error={problem('gearBack')} />
          </Row>
        </ul>
        {shifts.length > 0 && <h3 className="mt-6">{t('move.shifts')}</h3>}
        {shifts.length > 0 && <ul className="divide-y divide-line">{shifts.map(itemRow)}</ul>}
        {gear.length > 0 && <h3 className="mt-6">{t('move.gear')}</h3>}
        {gear.length > 0 && <ul className="divide-y divide-line">{gear.map(itemRow)}</ul>}
      </Panel>
      {ready && <TimesEffect plan={plan} timeZone={zone} changes={changes} now={now} state={state} />}
      <Actions className="mt-0">
        <Button type="submit" busy={state.busy} disabled={state.refused || !changed}>{t(state.overlaps.length ? 'move.anyway' : 'move.submit')}</Button>
        <ButtonLink variant="quiet" href={`/events/${plan.eventId}`}>{common('cancel')}</ButtonLink>
      </Actions>
    </form>
  )
}

/** One thing that has times: its name, the new times, the old ones, and fields to change them once asked for. */
function Row({ name, was, wasText, now, note, zoneChanged, problem, extra, children }: {
  name: string
  was: Span
  wasText: string
  now: Span
  note?: ReactNode
  zoneChanged: boolean
  problem: boolean
  extra?: ReactNode
  children: ReactNode
}) {
  const t = useTranslations('events.move')
  const [asked, setAsked] = useState(false)
  const open = asked || problem // a time to correct is never hidden
  const same = !zoneChanged && sameTime(was.from, now.from) && sameTime(was.to, now.to)
  return (
    <li className="py-3">
      <div className="flex flex-wrap gap-x-4 sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_5.5rem]">
        <div className="min-w-[min(8rem,100%)] flex-1">
          <p className="font-medium wrap-anywhere">{name}</p>
          {note && <p className="text-soft">{note}</p>}
        </div>
        <div className="tabular-nums max-sm:order-last max-sm:w-full">
          <p className="font-medium">{typedRange(now)}</p>
          <p className="text-soft">{same ? t('same') : t('was', { time: wasText })}</p>
        </div>
        {!open && <Button variant="secondary" size="small" className="-mt-1 self-start justify-self-end" aria-label={t('changeOf', { name })} onClick={() => setAsked(true)}>{t('change')}</Button>}
      </div>
      {extra}
      {open && <div className="mt-3 grid gap-4 sm:grid-cols-2">{children}</div>}
    </li>
  )
}
