'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Actions } from '@/components/ui/dialog'
import { Field, Input } from '@/components/ui/form'
import type { useAction } from '@/components/use-action'
import { TEAM_NAME_LENGTH } from './schemas'

/** The name of a new team, or a new name */
export function TeamForm({ name: before = '', submitLabel, action, onCancel }: {
  name?: string
  submitLabel: string
  action: Pick<ReturnType<typeof useAction<{ name: string }, unknown>>, 'submit' | 'busy' | 'message' | 'clear'>
  onCancel: () => void
}) {
  const t = useTranslations('teams')
  const common = useTranslations('common')
  const [name, setName] = useState(before)
  const [missing, setMissing] = useState(false)
  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        if (name.trim()) action.submit({ name })
        else setMissing(true)
      }}
    >
      <Field label={t('form.name')} hint={t('form.nameHint')} error={missing ? t('problems.name') : action.message}>
        {(p) => (
          <Input
            {...p}
            data-autofocus
            autoComplete="off"
            maxLength={TEAM_NAME_LENGTH}
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              setMissing(false)
              action.clear()
            }}
          />
        )}
      </Field>
      <Actions>
        <Button type="submit" busy={action.busy}>{submitLabel}</Button>
        <Button variant="quiet" onClick={onCancel}>{common('keep')}</Button>
      </Actions>
    </form>
  )
}
