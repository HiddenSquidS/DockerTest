'use client'
import { Clock, TriangleAlert } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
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

/** One item on the event: how many, which units, when if not at the event's times, and what is wrong with them. */
export function GearRow({ group, clashes, event, editable }: { group: GearGroup; clashes: Clash[]; event: EventInfo; editable: boolean }) {
  const t = useTranslations('gear')
  const [view, setView] = useState<View | null>(null)
  return (
    <li className="col-span-full grid grid-cols-subgrid gap-x-3 py-3 sm:gap-x-4">
      {sameTimes(group.lines).map((lines, i) => {
        const { outAt, backAt, ownTimes } = lines[0]!
        const over = backAt <= event.now
        const ids = lines.map((line) => line.id)
        const labels = lines.flatMap((line) => line.label ?? [])
        const problems = groupClashes(clashes.filter((c) => ids.includes(c.lineId)))
        // Below the name or labels, over the full width; pieces listed a second time have neither.
        const under = i === 0 || labels.length > 0
        const own = ownTimes && (
          <p className={cn('flex flex-wrap items-center gap-x-2 gap-y-1', under && 'col-span-2 col-start-2 mt-1')}>
            <Tag><Clock aria-hidden className="size-3.5" />{t('line.ownTimes')}</Tag>
            <span className="font-condensed text-lg leading-6">{formatRange(outAt, backAt, event.timeZone)}</span>
            <span className="text-base text-soft">{over ? t('line.alreadyBack') : (outAt < event.gearOutAt || backAt > event.gearBackAt) && t('line.outside')}</span>
          </p>
        )
        return (
          <div key={ids[0]} className={cn('col-span-full grid grid-cols-subgrid items-start', i > 0 && 'mt-3')}>
            <p className={cn('num text-right font-condensed text-2xl leading-7 font-semibold', over && 'text-soft')}>{lines.reduce((sum, line) => sum + line.quantity, 0).toLocaleString('en-GB')}</p>
            <div className="min-w-0">
              {i === 0 && <h3 className="text-lg leading-7 break-words"><Link href={`/inventory/${group.itemId}`} className="hover:underline">{group.itemName}</Link></h3>}
              {labels.length > 0 && <p className={cn('font-condensed text-lg leading-6 text-soft', i > 0 && 'pt-0.5')}>{labels.join(', ')}</p>}
              {over && !ownTimes && <p className="text-base text-soft">{t('line.backSince', { time: formatDateTime(backAt, event.timeZone) })}</p>}
              {!under && own}
            </div>
            {i === 0 && editable && (
              <ItemDialog
                group={group} event={event} view={view} onView={setView}
                trigger={<Button variant="quiet" size="small" className="-my-1 -mr-3 pointer-coarse:-my-2" aria-label={t('changeItem', { item: group.itemName })}>{t('change')}</Button>}
              />
            )}
            {under && own}
            {problems.length > 0 && (
              <ul className="col-span-3 mt-2 grid gap-1.5 sm:col-span-2 sm:col-start-2">
                {problems.map((clash) => {
                  const out = clash.problem === 'not_in_service' || clash.state === 'archived' ? clash.state : 'in_service'
                  const line = lines.find((l) => l.label === clash.labels[0])
                  const warning = clash.problem === 'also_tentative'
                  return (
                    <li key={clash.key} className={cn('flex flex-wrap items-start gap-x-3 gap-y-1 rounded-control px-3 py-2 text-base leading-6', warning ? 'bg-wait-pale text-wait-ink' : 'bg-stop-pale text-stop')}>
                      {out !== 'in_service' ? <Tag look="stop" className="py-0.5">{t(`line.${out}`)}</Tag> : <TriangleAlert aria-hidden className="mt-1 size-4 shrink-0" />}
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
