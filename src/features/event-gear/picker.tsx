'use client'
import { CircleCheck, Clock, Plus, TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button, ButtonLink } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Input, SearchInput, Select } from '@/components/ui/form'
import { useAction, type Failure } from '@/components/use-action'
import { useDialog } from '@/features/event-crew/use-dialog'
import { cn } from '@/lib/cn'
import { writeLocalTime } from '@/lib/local-time'
import { formatRange } from '@/lib/time'
import { addGear, addUnits, loadStock, loadUnits } from './actions'
import { LoadError } from './load-error'
import { usePlanNames } from './plan-names'
import type { StockItem } from './queries'
import { Refusal } from './refusal'
import { readQuantity, type GearTimes } from './schemas'
import type { EventInfo } from './section'
import type { Added } from './service'
import { TimesForm } from './times-form'
import { canTake, UnitOptions } from './unit-options'
import { useLoad } from './use-load'

const PAGE = 50
/** On touch screens a focused field opens the keyboard, which hides the list. */
const hasMouse = () => matchMedia('(pointer: fine)').matches

/** "Add gear": find an item, see how many are free, add it, find the next. Each item is saved as it is added. */
export function Picker({ event, onEvent }: { event: EventInfo; onEvent: Record<string, number> }) {
  const t = useTranslations('gear.picker')
  const timesText = useTranslations('gear.times')
  const stock = useLoad(loadStock)
  const { open, onOpenChange, close } = useDialog()
  const [times, setTimes] = useState<GearTimes>(null)
  const [choosingTimes, setChoosingTimes] = useState(false)
  const [last, setLast] = useState<{ item: StockItem; result: Added } | null>(null)
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('')
  const [category, setCategory] = useState('')
  const [shown, setShown] = useState(PAGE)
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)

  const look = (next: GearTimes) => {
    setTimes(next)
    setChoosingTimes(false)
    stock.load({ eventId: event.id, times: next })
  }
  const lookFrom = (next: GearTimes) => {
    flushSync(() => look(next)) // the search is there again
    if (hasMouse()) search.current?.focus()
  }
  const start = () => {
    setLast(null)
    setQuery('')
    setGroup('')
    setCategory('')
    // On a running event, gear that is added leaves now; it does not have to have been free since yesterday.
    const now = new Date()
    const running = event.gearOutAt < now && event.gearBackAt > now
    look(running ? { out: writeLocalTime(now, event.timeZone), back: writeLocalTime(event.gearBackAt, event.timeZone) } : null)
  }

  const items = stock.data?.items
  const categories = useMemo(() => [...new Set(items?.flatMap((i) => i.category ?? []))].sort((a, b) => a.localeCompare(b)), [items])
  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return items?.filter((i) => {
      if ((group && i.group !== group) || (category && i.category !== category)) return false
      const text = `${i.name} ${i.brand ?? ''} ${i.model ?? ''}`.toLowerCase()
      return words.every((word) => text.includes(word))
    })
  }, [items, query, group, category])

  const added = (item: StockItem, result: Added) => {
    setLast({ item, result })
    stock.setData((data) => data && { ...data, items: data.items.map((i) => (i.id === item.id ? result.item : i)) })
    // Ready for the next item
    if (hasMouse()) search.current?.select()
  }

  // Someone else was faster, so the numbers here are old.
  const refused = ({ error, details }: Failure) => {
    setLast(null)
    const gone = error === 'not_found' || details?.state === 'archived' // the item would go, and what was said about it too
    if (!gone) void stock.update({ eventId: event.id, times })
  }

  const window = stock.data?.window
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => { if (next) start(); onOpenChange(next) }}
      trigger={<Button variant="secondary" size="small"><Plus aria-hidden />{t('title')}</Button>}
      title={t('title')}
      className={cn('flex max-h-none flex-col overflow-hidden pb-0 sm:w-[min(52rem,calc(100vw-2rem))] sm:pb-0 short:block short:overflow-y-auto [&>div:first-child]:mb-1', !choosingTimes && 'h-[92dvh] sm:h-[min(52rem,90dvh)]')}
    >
      {choosingTimes && window ? (
        <div className="-mx-5 overflow-y-auto px-5 pb-6 sm:-mx-6 sm:px-6">
          <p className="mb-4 text-soft">{t('timesTitle')}</p>
          <TimesForm event={event} start={window} hasOwn={times !== null} submit={timesText('show')} onSubmit={lookFrom} />
        </div>
      ) : (
        <>
          <div className="mb-3 flex items-center justify-between gap-x-3 sm:justify-start">
            {window && (
              <p className={cn('flex min-w-0 items-center gap-1.5', times ? 'font-medium' : 'text-soft')}>
                {times && <Clock aria-hidden className="size-4 shrink-0" />}
                <span>{t('window', { times: formatRange(window.out, window.back, event.timeZone) })}</span>
              </p>
            )}
            <Button variant="secondary" size="small" disabled={!window} onClick={() => setChoosingTimes(true)}>{t('changeTimes')}</Button>
          </div>
          {/* Above a phone's keyboard there is little room: only the search stays in place, and the whole sheet scrolls. */}
          <div role="search" className="mb-3 grid grid-cols-[2fr_3fr] gap-2 sm:grid-cols-[1fr_10rem_11rem] short:sticky short:top-0 short:z-10 short:-mx-5 short:mb-0 short:block short:bg-paper short:px-5 short:py-2">
            <SearchInput
              ref={search} data-autofocus={(open && hasMouse()) || undefined} aria-label={t('search')} placeholder={t('search')} className="col-span-2 sm:col-span-1" value={query}
              onChange={(e) => { setQuery(e.target.value); setShown(PAGE) }}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' && e.key !== 'ArrowDown') return
                e.preventDefault()
                list.current?.querySelector<HTMLInputElement>('input:not(:disabled)')?.select()
              }}
            />
            <Select aria-label={t('group')} className="max-sm:pr-7 max-sm:pl-2 short:hidden" value={group} onChange={(e) => { setGroup(e.target.value); setShown(PAGE) }}>
              <option value="">{t('allGroups')}</option>
              <option value="musical">{t('musical')}</option>
              <option value="miscellaneous">{t('miscellaneous')}</option>
            </Select>
            <Select aria-label={t('category')} className="max-sm:pr-7 max-sm:pl-2 short:hidden" value={category} onChange={(e) => { setCategory(e.target.value); setShown(PAGE) }}>
              <option value="">{t('allCategories')}</option>
              {categories.map((name) => <option key={name}>{name}</option>)}
            </Select>
          </div>

          <div className={cn('-mx-5 min-h-0 flex-1 overflow-y-auto border-t border-line px-5 sm:-mx-6 sm:px-6 short:overflow-visible', stock.busy && items && 'opacity-50')}>
            {stock.error ? (
              <LoadError error={stock.error} retry={() => look(times)} className="mt-4" />
            ) : !matches ? (
              <p role="status" className="py-8 text-soft">{t('loading')}</p>
            ) : !items!.length ? (
              <Nothing title={t('noItems')} text={t('noItemsText')}><ButtonLink href="/inventory" variant="secondary">{t('toInventory')}</ButtonLink></Nothing>
            ) : !matches.length ? (
              <Nothing title={t('none')} text={t('noneText')} />
            ) : (
              <>
                <ul ref={list} data-rows className="divide-y divide-line">
                  {matches.slice(0, shown).map((item) => (
                    <PickerRow key={item.id} item={item} times={times} event={event} onEvent={onEvent[item.id] ?? 0} onAdded={(result) => added(item, result)} onRefused={refused} />
                  ))}
                </ul>
                {matches.length > shown && <Button variant="secondary" className="my-4" onClick={() => setShown(shown + PAGE)}>{t('showMore')}</Button>}
              </>
            )}
          </div>
          <div className={cn('-mx-5 flex min-h-16 items-center justify-between gap-4 border-t border-line bg-paper px-5 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6', last && 'short:sticky short:bottom-0')}>
            <p role="status" className="min-w-0 text-sm leading-5">
              {last ? <LastAdded {...last} /> : matches && <span className="text-soft">{t('count', { count: matches.length })}</span>}
            </p>
            <Button variant={last ? 'primary' : 'secondary'} onClick={close}>{t('done')}</Button>
          </div>
        </>
      )}
    </Dialog>
  )
}

const Nothing = ({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) => (
  <div className="py-8">
    <p className="text-base font-medium">{title}</p>
    <p className="mt-1 mb-4 text-soft">{text}</p>
    {children}
  </div>
)

function LastAdded({ item, result }: { item: StockItem; result: Added }) {
  const t = useTranslations('gear.picker')
  const clashes = result.clashes.some((c) => c.problem !== 'also_tentative')
  const Icon = clashes ? TriangleAlert : CircleCheck
  return (
    <span className={cn('flex items-start gap-2 font-medium', clashes ? 'text-wait-ink' : 'text-go-ink')}>
      <Icon aria-hidden className="size-5 shrink-0" />
      <span className="line-clamp-3">
        {result.labels.length ? t('addedUnits', { quantity: result.quantity, item: item.name, labels: result.labels.join(', ') }) : t('added', { quantity: result.quantity, item: item.name })}
        {clashes && <span className="block">{t('addedClash')}</span>}
      </span>
    </span>
  )
}

function PickerRow({ item, times, event, onEvent, onAdded, onRefused }: { item: StockItem; times: GearTimes; event: EventInfo; onEvent: number; onAdded: (result: Added) => void; onRefused: (failure: Failure) => void }) {
  const t = useTranslations('gear.picker')
  const wrongText = useTranslations('gear')('wrongQuantity')
  const id = useId()
  const [typed, setTyped] = useState('1')
  const quantity = readQuantity(typed)
  const wrong = typed.trim() !== '' && !quantity
  const [chosen, setChosen] = useState<string[]>([])
  const [choosing, setChoosing] = useState(false)
  const units = useLoad(loadUnits)
  const onDone = (result: Added) => {
    setTyped('1')
    setChosen([])
    setChoosing(false)
    onAdded(result)
  }
  const onFail = (failure: Failure) => {
    if (choosing) void units.update({ eventId: event.id, itemId: item.id, times })
    onRefused(failure)
  }
  const add = useAction(addGear, { onDone, onFail })
  const addThese = useAction(addUnits, { onDone, onFail })
  // Without those that turned out to be taken
  const possibleUnits = chosen.filter((unitId) => units.data?.some((unit) => unit.id === unitId && canTake(unit, event)))
  const plans = usePlanNames(event.timeZone)(item)
  const about = [item.brand, item.model, item.category].filter(Boolean).join(', ')
  // A tentative event may plan more pieces than there are; units are then chosen one by one.
  const possible = item.free > 0 || (!event.confirmed && item.tracking === 'bulk')

  return (
    <li className="py-3">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <div className="col-span-2 min-w-0 sm:col-span-1">
          <p className="font-medium wrap-anywhere">{item.name}</p>
          <p className="text-sm leading-5 text-soft">
            {about}
            {onEvent > 0 && <>{about && ', '}<span className="font-medium text-ink">{t('onEvent', { count: onEvent })}</span></>}
          </p>
        </div>
        <div className="sm:text-right">
          <p className={cn('num font-medium', item.free === 0 && 'text-stop-ink')}>{t('free', { free: item.free, total: item.total })}</p>
          {item.tracking === 'individual' && (
            <Button
              variant="secondary" size="small" className="mt-1" aria-expanded={choosing} aria-label={choosing ? undefined : t('chooseUnitsOf', { item: item.name })}
              onClick={() => { if (!choosing) units.load({ eventId: event.id, itemId: item.id, times }); setChoosing(!choosing) }}
            >
              {choosing ? t('hideUnits') : t('chooseUnits')}
            </Button>
          )}
        </div>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (quantity) add.submit({ eventId: event.id, itemId: item.id, quantity, times })
          }}
        >
          <Input
            inputMode="numeric" aria-label={t('howMany', { item: item.name })} aria-invalid={wrong || undefined} aria-describedby={wrong ? id : undefined}
            className="num w-16 text-center" disabled={!possible} value={typed} onChange={(e) => setTyped(e.target.value)} onFocus={(e) => e.target.select()}
          />
          <Button type="submit" variant="secondary" aria-label={t('addItem', { item: item.name })} busy={add.busy} disabled={!possible || !quantity}>{t('addButton')}</Button>
        </form>
      </div>
      {wrong && <p id={id} role="status" className="mt-1.5 text-sm font-medium text-stop-ink sm:text-right">{wrongText}</p>}
      {plans.length > 0 && item.free > 0 && (
        <p className="mt-1.5 flex items-start gap-2 text-sm leading-5 text-wait-ink">
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {t('wantedBy', { events: plans.join(', '), count: plans.length, left: item.freeIfAll })}
        </p>
      )}
      <Refusal of={add} event={event} className="mt-2" />
      {choosing && (
        <div className="mt-1 mb-2">
          {units.error && <LoadError error={units.error} />}
          {!units.error && (units.busy || !units.data) && <p role="status" className="text-soft">{t('loading')}</p>}
          {!units.busy && units.data && (
            <>
              <UnitOptions units={units.data} event={event} type="checkbox" chosen={possibleUnits} onChange={setChosen} label={t('chooseUnitsOf', { item: item.name })} />
              <Refusal of={addThese} event={event} className="mt-3" />
              <Button className="mt-3" busy={addThese.busy} disabled={!possibleUnits.length} onClick={() => addThese.submit({ eventId: event.id, unitIds: possibleUnits, times })}>{t('addChosen', { count: possibleUnits.length })}</Button>
            </>
          )}
        </div>
      )}
    </li>
  )
}
