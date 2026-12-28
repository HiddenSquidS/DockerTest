'use client'
import { ArrowLeft, Clock } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Suspense, use, useState, type ReactNode } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Actions, Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import { useAction, type Failure } from '@/components/use-action'
import { cn } from '@/lib/cn'
import { loaded } from '@/lib/send-action'
import { formatDateTime, formatRange } from '@/lib/time'
import { loadReplacements, removeGear, replaceUnit, setQuantity, setTimes } from './actions'
import { LoadError } from './load-error'
import type { GearGroup, GearLine } from './queries'
import { Refusal } from './refusal'
import type { EventInfo } from './section'
import { TimesForm } from './times-form'
import { UnitOptions } from './unit-options'

/** `ids`: the lines it is about. `only`: opened for this one step, so it closes afterwards instead of going back to the list. */
export type View =
  | { show: 'lines' }
  | { show: 'times' | 'remove'; ids: string[] }
  | { show: 'swap'; ids: string[]; units: ReturnType<typeof loadReplacements>; only?: boolean }

type OnClock = (now: Date) => void
/** The server's clock decides what has left. It answers with its time if gear left while the page was open. */
const goBy = (onClock: OnClock) => ({ error, details }: Failure) => {
  if (error === 'gear_just_left') onClock(details!.now as Date)
}

/** Starts looking for replacements at the click, so that the list is there sooner. */
export const swapView = (event: EventInfo, line: GearLine, only?: boolean): View => ({
  show: 'swap', ids: [line.id], only, units: loaded(loadReplacements({ eventId: event.id, lineId: line.id })),
})

/** It has left and is not back yet. */
export const isOut = (line: GearLine, event: EventInfo) => line.outAt < event.now && line.backAt > event.now

/** Everything that can be changed about one item on the event: its lines, and for one or all of them the times. */
export function ItemDialog({ group, event: given, view, onView, trigger }: { group: GearGroup; event: EventInfo; view: View | null; onView: (view: View | null) => void; trigger: ReactNode }) {
  const t = useTranslations('gear.dialog')
  const router = useRouter()
  const [clock, setClock] = useState(given.now)
  // Refreshed too, because someone else may have changed when it leaves.
  const onClock = (now: Date) => { setClock(now); router.refresh() }
  const event = clock > given.now ? { ...given, now: clock } : given
  const { itemName, lines } = group
  const chosen = view && view.show !== 'lines' ? lines.filter((line) => view.ids.includes(line.id)) : []
  // Back to the list if someone else took the line off in the meantime
  const show = chosen.length ? view?.show : 'lines'
  const single = view?.show === 'swap' && view.only
  const finish = () => onView(lines.length === 1 || single ? null : { show: 'lines' })

  const [first] = chosen
  const name = chosen.length > 1 ? `${chosen.length} × ${itemName}` : (first?.label ?? itemName)
  const running = first !== undefined && isOut(first, event)
  const count = lines.reduce((sum, line) => sum + line.quantity, 0)
  const texts = {
    lines: [itemName, t(lines[0]!.unitId ? 'units' : 'pieces', { count })],
    times: [t('timesOf', { unit: name }), chosen.length === 1 && first?.label && itemName],
    remove: [t('removeTitle', { what: name }), chosen.length === 1 && first?.label && itemName],
    swap: running
      ? [t('swapUnitNow', { unit: name }), t('swapNowText', { unit: name, time: formatDateTime(first.backAt, event.timeZone) })]
      : [t('swapUnit', { unit: name }), t('swapText')],
  }
  const [title, description] = texts[show ?? 'lines']

  return (
    <Dialog open={view !== null} onOpenChange={(open) => onView(open ? { show: 'lines' } : null)} trigger={trigger} title={title} description={description} className="sm:w-[min(48rem,calc(100vw-2rem))]">
      {show === 'lines' && <Lines group={group} event={event} onView={onView} onClock={onClock} />}
      {show === 'times' && <Times key={chosen.map((line) => +line.outAt + +line.backAt).join()} lines={chosen} event={event} onDone={finish} onClock={onClock} />}
      {show === 'remove' && <Remove lines={chosen} event={event} onDone={finish} onClock={onClock} />}
      {view?.show === 'swap' && first && (
        <Suspense fallback={<p role="status" className="text-soft">{t('loading')}</p>}>
          <Swap line={first} units={view.units} running={running} event={event} onDone={finish} onClock={onClock} />
        </Suspense>
      )}
      {show !== 'lines' && !single && <Button variant="quiet" className="mt-2 -ml-5" onClick={() => onView({ show: 'lines' })}><ArrowLeft aria-hidden />{t('back')}</Button>}
    </Dialog>
  )
}

function Lines({ group: { itemName, lines }, event, onView, onClock }: { group: GearGroup; event: EventInfo; onView: (view: View) => void; onClock: OnClock }) {
  const t = useTranslations('gear')
  const remove = useAction(removeGear, {
    onFail: ({ error, details }) => {
      if (error !== 'gear_just_left') return
      onClock(details!.now as Date)
      onView({ show: 'remove', ids: [details!.lineId as string] })
    },
  })
  // Not what is back already, and not pieces: two lines with the same times would be one.
  const retimed = lines.filter((line) => line.unitId && line.backAt > event.now).map((line) => line.id)
  return (
    <>
      <ul data-rows className="divide-y divide-line border-y border-line">
        {lines.map((line) => {
          const over = line.backAt <= event.now
          const name = line.label ?? itemName
          return (
            <li key={line.id} className={cn('grid items-center gap-x-6 gap-y-1 py-2.5', line.unitId ? 'sm:grid-cols-[1fr_auto]' : 'sm:grid-cols-[1fr_auto_auto]')}>
              <div className="min-w-0">
                {line.label && <p className="font-condensed text-xl leading-6 font-semibold">{line.label}</p>}
                <p className="flex items-center gap-1.5 text-base leading-6 text-soft">
                  {line.ownTimes && <Clock aria-hidden className="size-4 shrink-0" />}
                  <span>
                    {line.ownTimes ? `${t('line.ownTimes')}: ` : ''}
                    {over ? t('line.backSince', { time: formatDateTime(line.backAt, event.timeZone) }) : formatRange(line.outAt, line.backAt, event.timeZone)}
                  </span>
                </p>
              </div>
              {!line.unitId && <Quantity key={line.quantity} line={line} event={event} />}
              <div className="-mx-3 flex flex-wrap">
                {line.unitId && !over && (
                  <Button variant="quiet" size="small" aria-label={t(isOut(line, event) ? 'dialog.swapUnitNow' : 'dialog.swapUnit', { unit: name })} onClick={() => onView(swapView(event, line))}>
                    {t(isOut(line, event) ? 'dialog.swapNow' : 'dialog.swap')}
                  </Button>
                )}
                <Button variant="quiet" size="small" aria-label={t('dialog.timesOf', { unit: name })} onClick={() => onView({ show: 'times', ids: [line.id] })}>{t('dialog.times')}</Button>
                <Button
                  variant="quiet" size="small" className="text-stop hover:bg-stop-pale" aria-label={t('dialog.removeUnit', { unit: name })} busy={remove.busy}
                  onClick={() => (event.confirmed && isOut(line, event) ? onView({ show: 'remove', ids: [line.id] }) : remove.submit({ eventId: event.id, lineIds: [line.id], asOf: event.now }))}
                >
                  {t('dialog.remove')}
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
      <Refusal of={remove} event={event} className="mt-4" />
      {lines.length > 1 && (
        <Actions className="mt-4">
          {retimed.length > 1 && <Button variant="secondary" onClick={() => onView({ show: 'times', ids: retimed })}>{t('dialog.setAllTimes', { count: retimed.length })}</Button>}
          <Button variant="danger" onClick={() => onView({ show: 'remove', ids: lines.map((line) => line.id) })}>{t('dialog.removeAll', { count: lines.length })}</Button>
        </Actions>
      )}
    </>
  )
}

/** Asked for several lines at once, and for gear that may still be away (it would count as free). */
function Remove({ lines, event, onDone, onClock }: { lines: GearLine[]; event: EventInfo; onDone: () => void; onClock: OnClock }) {
  const t = useTranslations('gear.dialog')
  const remove = useAction(removeGear, { onDone, onFail: goBy(onClock) })
  const out = event.confirmed && lines.find((line) => isOut(line, event))
  return (
    <>
      <p>{out ? t('removeOutText', { time: formatDateTime(out.outAt, event.timeZone) }) : t('removeAllText')}</p>
      <Refusal of={remove} event={event} className="mt-4" />
      <Actions><Button variant="danger" busy={remove.busy} onClick={() => remove.submit({ eventId: event.id, lineIds: lines.map((line) => line.id), asOf: event.now })}>{t('remove')}</Button></Actions>
    </>
  )
}

function Quantity({ line, event }: { line: GearLine; event: EventInfo }) {
  const t = useTranslations('gear.dialog')
  const [value, setValue] = useState(String(line.quantity))
  const save = useAction(setQuantity, { done: t('quantitySaved') })
  return (
    <>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          if (Number(value)) save.submit({ eventId: event.id, lineId: line.id, quantity: Number(value), oldQuantity: line.quantity })
        }}
      >
        <Field label={t('quantity')} className="grid-flow-col items-center gap-2">
          {(p) => <Input {...p} inputMode="numeric" maxLength={6} className="num w-24 text-center" value={value} onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))} />}
        </Field>
        <Button type="submit" variant="secondary" busy={save.busy} disabled={!Number(value) || Number(value) === line.quantity}>{t('saveQuantity')}</Button>
      </form>
      <Refusal of={save} event={event} className="order-last sm:col-span-full" />
    </>
  )
}

function Times({ lines, event, onDone, onClock }: { lines: GearLine[]; event: EventInfo; onDone: () => void; onClock: OnClock }) {
  const t = useTranslations('gear.times')
  const save = useAction(setTimes, { done: t('saved'), onDone, onFail: goBy(onClock) })
  const old = lines.map((line) => ({ id: line.id, old: line.ownTimes ? { out: line.outAt, back: line.backAt } : null }))
  return (
    <TimesForm
      event={event} start={{ out: lines[0]!.outAt, back: lines[0]!.backAt }} leftAt={new Date(Math.min(...lines.map((line) => +line.outAt)))}
      hasOwn={lines.some((line) => line.ownTimes)} submit={t('save')} busy={save.busy} onSubmit={(times) => save.submit({ eventId: event.id, lines: old, times, asOf: event.now })}
    >
      <Refusal of={save} event={event} />
    </TimesForm>
  )
}

function Swap({ line, units, running, event, onDone, onClock }: { line: GearLine; units: ReturnType<typeof loadReplacements>; running: boolean; event: EventInfo; onDone: () => void; onClock: OnClock }) {
  const t = useTranslations('gear')
  const found = use(units)
  const [chosen, setChosen] = useState<string>()
  const unit = found.ok ? found.data.find((u) => u.id === chosen)?.label : undefined
  const save = useAction(replaceUnit, {
    onDone: () => { toast.success(t('dialog.swapped', { old: line.label!, unit: unit! })); onDone() },
    onFail: goBy(onClock),
  })
  const label = t(running ? 'dialog.swapUnitNow' : 'dialog.swapUnit', { unit: line.label! })
  if (!found.ok) return <LoadError error={found.error} />
  const possible = found.data.some((u) => !event.confirmed || (u.inService && !u.heldBy))
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (chosen) save.submit({ eventId: event.id, lineId: line.id, unitId: chosen, asOf: event.now }) }}>
      {!possible && <Notice tone="warn" className="mb-3">{t('dialog.noReplacement')}</Notice>}
      {found.data.length > 0 && <UnitOptions units={found.data} event={event} type="radio" chosen={chosen ? [chosen] : []} onChange={([id]) => setChosen(id)} label={label} />}
      <Refusal of={save} event={event} className="mt-4" />
      {possible && <Actions><Button type="submit" busy={save.busy} disabled={!unit}>{t('dialog.swapConfirm', { unit: unit ?? 'none' })}</Button></Actions>}
    </form>
  )
}
