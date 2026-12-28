'use client'
import { zodResolver } from '@hookform/resolvers/zod'
import { useTranslations } from 'next-intl'
import { useMemo } from 'react'
import { useForm, useWatch } from 'react-hook-form'
import { Button } from '@/components/ui/button'
import { Actions } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Field, Input, Select, Textarea } from '@/components/ui/form'
import type { useAction } from '@/components/use-action'
import { personFormSchema, type PersonInput } from './schemas'

type Problem = Parameters<ReturnType<typeof useTranslations<'people.problems'>>>[0]

/** For a new person and for changing one. `emailHint` says what a new address does to their invitation or login. `another` saves and starts the next. */
export function PersonForm({ values, country, canSetRole, emailHint, submitLabel, action, another, autoFocus, cancel }: {
  values: PersonInput
  /** Of the company, for phone numbers without a country code */
  country: string
  canSetRole: boolean
  emailHint?: string
  submitLabel: string
  action: Pick<ReturnType<typeof useAction<PersonInput, unknown>>, 'submit' | 'busy' | 'message'>
  another?: { label: string; submit: (input: PersonInput) => void }
  autoFocus?: boolean
  cancel?: React.ReactNode
}) {
  const t = useTranslations('people.form')
  const common = useTranslations('common')
  const problems = useTranslations('people.problems')
  const errorText = useTranslations('errors')
  const schema = useMemo(() => personFormSchema(country), [country])
  const { register, handleSubmit, control, formState: { errors } } = useForm<PersonInput>({ defaultValues: values, resolver: zodResolver(schema) })
  const role = useWatch({ control, name: 'role' })
  const problem = (field: keyof PersonInput) => errors[field]?.message && problems(errors[field].message as Problem)
  return (
    <form method="post" noValidate onSubmit={handleSubmit(action.submit)} className="grid gap-5">
      {action.message && <Notice tone="error">{action.message}</Notice>}
      <Field label={t('name')} error={problem('fullName')}>{(p) => <Input {...p} {...register('fullName')} autoComplete="off" autoFocus={autoFocus} />}</Field>
      {canSetRole && (
        <Field label={t('role')} hint={t(`roleHint.${role}`)}>
          {(p) => (
            <Select {...p} {...register('role')}>
              {(['employee', 'manager', 'owner'] as const).map((r) => <option key={r} value={r}>{common(`role.${r}`)}</option>)}
            </Select>
          )}
        </Field>
      )}
      <Field label={t('phone')} optional={common('optional')} hint={t('phoneHint')} error={errors.phone?.message === 'phone_invalid' ? errorText('phone_invalid') : problem('phone')}>
        {(p) => <Input {...p} {...register('phone')} type="tel" autoComplete="off" />}
      </Field>
      <Field label={t('email')} optional={common('optional')} hint={emailHint ?? t('emailHint')} error={problem('email')}>
        {(p) => <Input {...p} {...register('email')} type="email" autoComplete="off" />}
      </Field>
      <Field label={t('notes')} optional={common('optional')} hint={t('notesHint')} error={problem('notes')}>{(p) => <Textarea {...p} {...register('notes')} />}</Field>
      <Actions className="mt-1">
        <Button type="submit" busy={action.busy}>{submitLabel}</Button>
        {another && <Button variant="secondary" busy={action.busy} onClick={handleSubmit(another.submit)}>{another.label}</Button>}
        {cancel}
      </Actions>
    </form>
  )
}
