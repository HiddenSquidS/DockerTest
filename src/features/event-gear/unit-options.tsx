'use client'
import { useTranslations } from 'next-intl'
import { cn } from '@/lib/cn'
import { formatRange } from '@/lib/time'
import type { UnitChoice } from './queries'
import type { EventInfo } from './section'

/**
 * The units of an item, each with whether it is free or who has it. A confirmed event can only take free ones; a
 * tentative one can plan any that it does not have yet.
 */
export function UnitOptions({ units, event, type, chosen, onChange, label }: {
  units: UnitChoice[]
  event: EventInfo
  type: 'radio' | 'checkbox'
  chosen: string[]
  onChange: (ids: string[]) => void
  label: string
}) {
  const t = useTranslations('gear.unit')
  const state = (unit: UnitChoice) => {
    if (unit.heldBy?.eventId === event.id) return t('here')
    if (!unit.inService) return t('outOfService')
    if (unit.heldBy) return t('held', { event: unit.heldBy.eventName, times: formatRange(unit.heldBy.outAt, unit.heldBy.backAt, event.timeZone) })
    return unit.wantedBy.length ? t('wanted', { events: unit.wantedBy.join(', ') }) : t('free')
  }
  if (!units.length) return <p className="text-soft">{t('none')}</p>
  return (
    <fieldset>
      <legend className="sr-only">{label}</legend>
      <div className="grid gap-x-6 sm:grid-cols-2">
        {units.map((unit) => {
          const free = unit.inService && !unit.heldBy
          const disabled = unit.heldBy?.eventId === event.id || (event.confirmed && !free)
          return (
            <label key={unit.id} className={cn('flex min-h-11 items-start gap-3 border-b border-line py-2', disabled && 'text-soft')}>
              <input
                type={type} name={type === 'radio' ? label : undefined} disabled={disabled} checked={chosen.includes(unit.id)} className="mt-1 size-5 shrink-0 accent-congo"
                onChange={(e) => onChange(type === 'radio' ? [unit.id] : e.target.checked ? [...chosen, unit.id] : chosen.filter((id) => id !== unit.id))}
              />
              <span className="min-w-0">
                <span className="font-condensed text-lg leading-6 font-semibold">{unit.label}</span>
                {unit.condition !== 'good' && <span className="ml-2 text-base text-soft">{t(unit.condition)}</span>}
                <span className={cn('block text-base leading-5', free ? (unit.wantedBy.length ? 'text-wait-ink' : 'text-go') : 'text-soft')}>{state(unit)}</span>
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
