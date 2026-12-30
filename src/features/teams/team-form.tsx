'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { useLeaveQuestion } from '@/components/leave'
import { Button } from '@/components/ui/button'
import { Actions } from '@/components/ui/dialog'
import { Field, Input } from '@/components/ui/form'
import type { useAction } from '@/components/use-action'
import { readProblem } from '@/lib/text'
import { newTeamSchema } from './schemas'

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
  const [tried, setTried] = useState(false)
  useLeaveQuestion(name, action.busy)
  const wrong = newTeamSchema.shape.name.safeParse(name).error?.issues[0]
  const problem = () => {
    if (!wrong || (!tried && wrong.code !== 'too_big')) return action.message
    const { key, max } = readProblem(wrong.message)
    return t(`problems.${key as 'name' | 'tooLong'}`, { max })
  }
  return (
    <form
      method="post"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        setTried(true)
        if (!wrong) action.submit({ name })
      }}
    >
      <Field label={t('form.name')} hint={t('form.nameHint')} error={problem()}>
        {(p) => (
          <Input
            {...p}
            data-autofocus
            autoComplete="off"
            value={name}
            onChange={(e) => {
              setName(e.target.value)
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
