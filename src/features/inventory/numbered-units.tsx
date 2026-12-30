'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import type { useAction } from '@/components/use-action'
import { numberedLabels } from './labels'
import { MAX_NEW_UNITS } from './schemas'

type Numbered = { prefix: string; start: string; count: string }

/** Units labelled with running numbers, "MIC-01" to "MIC-12", for a new item and for adding more to one. */
export function useNumberedUnits(first: Numbered) {
  const [numbered, setNumbered] = useState(first)
  const labels = numberedLabels(numbered.prefix, numbered.start, numbered.count)
  // An empty number says nothing yet.
  const wrong = !labels.length && numbered.count.trim() !== '' && numbered.start.trim() !== ''
  return { numbered, setNumbered, wrong, units: labels.map((assetLabel) => ({ assetLabel, serialNumber: '' })) }
}

export function NumberedFields({ value, onChange, countFirst }: { value: Numbered; onChange: (value: Numbered) => void; countFirst?: boolean }) {
  const t = useTranslations('inventory.add')
  const set = (key: keyof Numbered) => (e: { target: { value: string } }) => onChange({ ...value, [key]: e.target.value })
  const count = <Field label={t('count')}>{(p) => <Input {...p} inputMode="numeric" className="num" value={value.count} onChange={set('count')} />}</Field>
  return (
    <div className={countFirst ? 'grid grid-cols-2 gap-4 sm:grid-cols-[1fr_2fr_1fr]' : 'grid grid-cols-2 gap-4 sm:grid-cols-[2fr_1fr_1fr]'}>
      {countFirst && count}
      <Field label={t('prefix')} className={countFirst ? undefined : 'col-span-2 sm:col-span-1'}>
        {(p) => <Input {...p} data-autofocus={countFirst ? undefined : true} value={value.prefix} placeholder="MIC-" maxLength={80} onChange={set('prefix')} />}
      </Field>
      <Field label={t('start')}>{(p) => <Input {...p} inputMode="numeric" className="num" value={value.start} onChange={set('start')} />}</Field>
      {!countFirst && count}
    </div>
  )
}

/** What will be added, or what is wrong with it. */
export function UnitsPreview({ units, problem }: { units: { assetLabel: string }[]; problem: string | null }) {
  const t = useTranslations('inventory.add')
  return (
    <div aria-live="polite" className="empty:hidden">
      {problem ? <p className="font-medium text-stop-ink">{problem}</p> : units.length > 0 && <p>{t('preview', { count: units.length, first: units[0]!.assetLabel, last: units.at(-1)!.assetLabel })}</p>}
    </div>
  )
}

/** Why the units were not saved: labels that others have already, or anything else. */
export function UnitsRefused({ of: { failure, message } }: { of: Pick<ReturnType<typeof useAction>, 'failure' | 'message'> }) {
  const t = useTranslations('inventory')
  const taken = failure?.details?.taken as { assetLabel: string; itemName: string }[] | undefined
  if (!taken) return message && <Notice tone="error">{message}</Notice>
  return (
    <Notice tone="error" title={t('add.taken')}>
      <ul>{taken.slice(0, 5).map((u) => <li key={u.assetLabel}>{t('add.takenText', { label: u.assetLabel, item: u.itemName })}</li>)}</ul>
      {taken.length > 5 && <p>{t('bookings.moreLabels', { count: taken.length - 5 })}</p>}
      <p className="mt-1">{t('add.takenHint')}</p>
    </Notice>
  )
}

export const tooMany = (units: unknown[]) => units.length > MAX_NEW_UNITS
