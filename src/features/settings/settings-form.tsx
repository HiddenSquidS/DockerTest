'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import { useTranslations } from 'next-intl'
import { useRef, useState, type ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import type { z } from 'zod'
import { useLeaveQuestion } from '@/components/leave'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { Field, Input, Select } from '@/components/ui/form'
import { useAction } from '@/components/use-action'
import { useProblems } from '@/features/people/use-problems'
import { formatPhone } from '@/lib/phone'
import { saveSettings } from './actions'
import { settingsSchema, type SavedSettings } from './schemas'

type Settings = z.infer<typeof settingsSchema>
const valuesOf = (saved: SavedSettings): Settings => ({ ...saved, contactPhone: formatPhone(saved.contactPhone), contactEmail: saved.contactEmail ?? '' })

export function SettingsForm({ saved, smsOn, timeZones, countries }: { saved: SavedSettings; smsOn: boolean; timeZones: string[]; countries: { code: string; label: string }[] }) {
  const t = useTranslations('people.settings')
  const common = useTranslations('common')
  const problems = useProblems()
  const [was, setWas] = useState(saved) // what the form was opened with, then what it saved
  const { register, handleSubmit, getValues, reset, formState: { errors, isDirty } } = useForm<Settings>({ defaultValues: valuesOf(saved), resolver: zodResolver(settingsSchema) })
  const sent = useRef('')
  const save = useAction((settings: Settings) => {
    sent.current = JSON.stringify(getValues())
    return saveSettings({ was, settings })
  }, {
    done: common('saved'),
    onDone: (now) => {
      setWas(now)
      reset(valuesOf(now), { keepValues: JSON.stringify(getValues()) !== sent.current }) // typed on while it was being saved
    },
  })
  useLeaveQuestion(isDirty, save.busy)
  const problem = (field: keyof Settings) => problems(errors[field]?.message)
  const number = { type: 'number', min: 0, inputMode: 'numeric', className: 'num max-w-32' } as const
  return (
    <form method="post" noValidate onSubmit={handleSubmit(save.submit)}>
      <Group title={t('company')}>
        <Field label={t('name')} error={problem('name')}>{(p) => <Input {...p} {...register('name')} autoComplete="organization" />}</Field>
        <Field label={t('contactPhone')} hint={t('contactPhoneHint')} error={problem('contactPhone')}>{(p) => <Input {...p} {...register('contactPhone')} type="tel" />}</Field>
        <Field label={t('contactEmail')} optional={common('optional')} hint={t('contactEmailHint')} error={problem('contactEmail')}>{(p) => <Input {...p} {...register('contactEmail')} type="email" />}</Field>
        <Field label={t('country')} hint={t('countryHint')}>
          {(p) => <Select {...p} {...register('country')}>{countries.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</Select>}
        </Field>
      </Group>
      <Group title={t('events')} text={t('eventsText')}>
        <Field label={t('timeZone')}>{(p) => <Select {...p} {...register('timeZone')}>{timeZones.map((z) => <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>)}</Select>}</Field>
        <Field label={t('prep')} hint={t('prepHint')} error={problem('prepMinutes')}>{(p) => <Input {...p} {...register('prepMinutes', { valueAsNumber: true })} {...number} max={10080} />}</Field>
        <Field label={t('return')} hint={t('returnHint')} error={problem('returnMinutes')}>{(p) => <Input {...p} {...register('returnMinutes', { valueAsNumber: true })} {...number} max={10080} />}</Field>
      </Group>
      <Group title={t('sms')} text={t(smsOn ? 'smsText' : 'smsOff')}>
        <Field label={t('urgent')} hint={t('urgentHint')} error={problem('urgentHours')}>{(p) => <Input {...p} {...register('urgentHours', { valueAsNumber: true })} {...number} max={720} />}</Field>
      </Group>
      <div className="mt-6 grid gap-4 lg:ml-[calc(40%+1.5rem)]">
        {save.message && <Notice tone="error">{save.message}</Notice>}
        <Button type="submit" busy={save.busy} className="sm:justify-self-start">{common('save')}</Button>
      </div>
    </form>
  )
}

const Group = ({ title, text, children }: { title: string; text?: string; children: ReactNode }) => (
  <section className="grid gap-x-10 gap-y-4 border-b border-line py-7 first:pt-0 lg:grid-cols-[2fr_3fr]">
    <div>
      <h2>{title}</h2>
      {text && <p className="mt-1 text-soft">{text}</p>}
    </div>
    <div className="grid gap-5">{children}</div>
  </section>
)
