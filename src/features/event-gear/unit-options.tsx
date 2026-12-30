'use client'
import { useTranslations } from 'next-intl'
import { cn } from '@/lib/cn'
import { formatRange } from '@/lib/time'
import { usePlanNames } from './plan-names'
import type { UnitChoice } from './queries'
import type { EventInfo } from './section'

const planned = (unit: UnitChoice) => unit.wantedBy.length + unit.hiddenPlans.length > 0

/** A confirmed event can only take free units; a tentative one can plan any that it does not have yet. */
export const canTake = (unit: UnitChoice, event: EventInfo) => unit.heldBy?.eventId !== event.id && (!event.confirmed || (unit.inService && !unit.heldBy))

/** The units of an item, each with whether it is free or who has it. */
export function UnitOptions({ units, event, type, chosen, onChange, label }: {
  units: UnitChoice[]
  event: EventInfo
  type: 'radio' | 'checkbox'
  chosen: string[]
  onChange: (ids: string[]) => void
  label: string
}) {
  const t = useTranslations('gear.unit')
  const plans = usePlanNames(event.timeZone)
  const state = (unit: UnitChoice) => {
    if (unit.heldBy?.eventId === event.id) return t('here')
    if (!unit.inService) return t('outOfService')
    if (unit.heldBy) return t('held', { event: unit.heldBy.eventName ?? t('anotherEvent'), times: formatRange(unit.heldBy.outAt, unit.heldBy.backAt, event.timeZone) })
    return planned(unit) ? t('wanted', { events: plans(unit).join(', ') }) : t('free')
  }
  if (!units.length) return <p className="text-soft">{t('none')}</p>
  return (
    <fieldset>
      <legend className="sr-only">{label}</legend>
      <div className="grid gap-x-6 sm:grid-cols-2">
        {units.map((unit) => {
          const free = unit.inService && !unit.heldBy
          const disabled = !canTake(unit, event)
          return (
            <label key={unit.id} className={cn('flex tap items-start gap-3 border-b border-line py-2', disabled && 'text-soft')}>
              <input
                type={type} name={type === 'radio' ? label : undefined} disabled={disabled} checked={chosen.includes(unit.id)} className="mt-1 size-5 shrink-0 accent-ink"
                onChange={(e) => onChange(type === 'radio' ? [unit.id] : e.target.checked ? [...chosen, unit.id] : chosen.filter((id) => id !== unit.id))}
              />
              <span className="min-w-0">
                <span className="tabular-nums font-medium">{unit.label}</span>
                {unit.condition !== 'good' && <span className="ml-2 text-sm text-soft">{t(unit.condition)}</span>}
                <span className={cn('block text-sm leading-5', free ? (planned(unit) ? 'text-wait-ink' : 'text-go-ink') : 'text-soft')}>{state(unit)}</span>
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
