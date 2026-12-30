'use client'
import { Clock, TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Fragment, useId, useState } from 'react'
import Link from '@/components/link'
import { Button } from '@/components/ui/button'
import { Tag } from '@/components/ui/feedback'
import { cn } from '@/lib/cn'
import { formatDateTime, formatRange } from '@/lib/time'
import { ClashText } from './clash-text'
import { groupClashes, sameTimes } from './groups'
import { isOut, ItemDialog, swapView, type View } from './item-dialog'
import type { Clash, GearGroup } from './queries'
import type { EventInfo } from './section'

const SHOWN = 12

/** The labels of units, as on their stickers: broken only where one is longer than the line. A long list is folded, but not on paper. */
function Labels({ labels, item, className }: { labels: string[]; item: string; className?: string }) {
  const t = useTranslations('gear.line')
  const id = useId()
  const [open, setOpen] = useState(false)
  const folds = labels.length > SHOWN + 1 // not for the sake of a single one
  const folded = folds && !open
  return (
    <div className={className}>
      <p id={id} className="tabular-nums text-soft">
        {labels.map((label, i) => (
          <Fragment key={label}>
            <span className={cn('inline-block max-w-full wrap-anywhere', folded && i >= SHOWN && 'not-print:hidden')}>
              {label}{i < labels.length - 1 && <span className={cn(folded && i === SHOWN - 1 && 'not-print:hidden')}>,</span>}
            </span>{' '}
          </Fragment>
        ))}
      </p>
      {folds && (
        <Button variant="secondary" size="small" className="mt-1" aria-expanded={open} aria-controls={id} aria-label={open ? undefined : t('showAllOf', { count: labels.length, item })} onClick={() => setOpen(!open)}>
          {open ? t('showFewer') : t('showAll', { count: labels.length })}
        </Button>
      )}
    </div>
  )
}

/** One item on the event: how many, which units, when if not at the event's times, and what is wrong with them. */
export function GearRow({ group, clashes, event, editable }: { group: GearGroup; clashes: Clash[]; event: EventInfo; editable: boolean }) {
  const t = useTranslations('gear')
  const [view, setView] = useState<View | null>(null)
  const runs = sameTimes(group.lines)
  return (
    <li className="col-span-full grid grid-cols-subgrid gap-x-3 py-3 sm:gap-x-4">
      {runs.map((lines, i) => {
        const { outAt, backAt, ownTimes } = lines[0]!
        const over = backAt <= event.now
        const ids = lines.map((line) => line.id)
        const labels = lines.flatMap((line) => line.label ?? [])
        const problems = groupClashes(clashes.filter((c) => ids.includes(c.lineId)))
        // Below the name or labels, over the full width; pieces listed a second time have neither.
        const under = i === 0 || labels.length > 0
        // Beside lines with their own times, the others say theirs too: "4" alone tells nothing.
        const when = (ownTimes || (runs.length > 1 && !over)) && (
          <p className={cn('flex flex-wrap items-center gap-x-2 gap-y-1', under && 'col-span-2 col-start-2 mt-1')}>
            {ownTimes ? <Tag><Clock aria-hidden className="size-3.5" />{t('line.ownTimes')}</Tag> : <span className="text-soft">{t('line.eventTimes')}</span>}
            <span className="tabular-nums">{formatRange(outAt, backAt, event.timeZone)}</span>
            <span className="text-sm text-soft">{over ? t('line.alreadyBack') : ownTimes && (outAt < event.gearOutAt || backAt > event.gearBackAt) && t('line.outside')}</span>
          </p>
        )
        return (
          <div key={ids[0]} className={cn('col-span-full grid grid-cols-subgrid items-start', i > 0 && 'mt-3')}>
            <p className={cn('num text-right font-medium', over && 'text-soft')}>{lines.reduce((sum, line) => sum + line.quantity, 0).toLocaleString('en-GB')}</p>
            <div className="min-w-0 @max-[13rem]:col-span-2">
              {i === 0 && <h3 className="wrap-anywhere"><Link href={`/inventory/${group.itemId}`} className="tap-text hover:underline">{group.itemName}</Link></h3>}
              {labels.length > 0 && <Labels labels={labels} item={group.itemName} className={cn(i > 0 && 'pt-0.5')} />}
              {over && !ownTimes && <p className="text-sm text-soft">{t('line.backSince', { time: formatDateTime(backAt, event.timeZone) })}</p>}
              {!under && when}
            </div>
            {i === 0 && editable && (
              <ItemDialog
                group={group} event={event} view={view} onView={setView}
                trigger={<Button variant="secondary" size="small" className="@min-[13rem]:-my-1 pointer-coarse:@min-[13rem]:-my-2 @max-[13rem]:col-start-2 @max-[13rem]:mt-2 @max-[13rem]:justify-self-start" aria-label={t('changeItem', { item: group.itemName })}>{t('change')}</Button>}
              />
            )}
            {under && when}
            {problems.length > 0 && (
              <ul className="col-span-3 mt-2 grid gap-1.5 sm:col-span-2 sm:col-start-2">
                {problems.map((clash) => {
                  const out = clash.problem === 'not_in_service' || clash.state === 'archived' ? clash.state : 'in_service'
                  const line = lines.find((l) => l.label === clash.labels[0])
                  const warning = clash.problem === 'also_tentative'
                  return (
                    <li key={clash.key} className={cn('flex flex-wrap items-start gap-x-3 gap-y-1 rounded-control px-3 py-2 text-sm leading-6 [&_a]:text-inherit', warning ? 'bg-wait-pale text-wait-ink' : 'bg-stop-pale text-stop-ink')}>
                      {out !== 'in_service' ? <Tag look="stop" className="bg-paper">{t(`line.${out}`)}</Tag> : <TriangleAlert aria-hidden className="mt-1 size-4 shrink-0" />}
                      <span className="min-w-0 flex-1 basis-48"><ClashText clash={clash} event={event} inRow tagged={out !== 'in_service'} /></span>
                      {editable && !over && line && clash.labels.length === 1 && out !== 'archived' && (
                        <Button size="small" className="sm:-my-1" variant={warning ? 'quiet' : 'secondary'} aria-label={t(isOut(line, event) ? 'dialog.swapUnitNow' : 'dialog.swapUnit', { unit: line.label! })} onClick={() => setView(swapView(event, line, true))}>
                          {t(isOut(line, event) ? 'dialog.swapNow' : 'dialog.swap')}
                        </Button>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        )
      })}
    </li>
  )
}
