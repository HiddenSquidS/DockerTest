'use client'
import { useTranslations } from 'next-intl'
import { useState, type FormEvent } from 'react'
import { Button, ButtonLink } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { Field } from '@/components/ui/form'
import { PasswordInput } from '@/components/ui/password-input'
import { passwordProblem } from '@/features/people/schemas'
import { postAuth } from '../post-auth'

export function ResetForm({ token }: { token: string | null }) {
  const t = useTranslations('people.auth')
  const [step, setStep] = useState<'form' | 'done' | 'invalid'>(token ? 'form' : 'invalid')
  const [error, setError] = useState<string | null>(null)
  const [problem, setProblem] = useState<ReturnType<typeof passwordProblem>>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const newPassword = String(new FormData(e.currentTarget).get('password'))
    const wrong = passwordProblem(newPassword)
    setProblem(wrong)
    setError(null)
    if (wrong) return
    setBusy(true)
    const answer = await postAuth('reset-password', { token: token!, newPassword })
    setBusy(false)
    if (answer === 'ok') setStep('done')
    else if (answer === 'offline' || answer.status >= 500) setError(t('failed'))
    else if (answer.status === 429) setError(t('tooMany'))
    else setStep('invalid')
  }

  if (step !== 'form')
    return (
      <div role="status">
        <h1>{t(step === 'done' ? 'resetDoneTitle' : 'resetInvalidTitle')}</h1>
        <p className="mt-3 mb-6">{t(step === 'done' ? 'resetDoneText' : 'resetInvalidText')}</p>
        {step === 'done' ? <ButtonLink href="/sign-in">{t('toSignIn')}</ButtonLink> : <ButtonLink href="/forgot-password">{t('resetAgain')}</ButtonLink>}
      </div>
    )
  return (
    <>
      <h1>{t('resetTitle')}</h1>
      <p className="mt-2 mb-6 text-soft">{t('resetText')}</p>
      <form method="post" onSubmit={submit} noValidate className="grid gap-5">
        {error && <Notice tone="error">{error}</Notice>}
        <Field label={t('newPassword')} hint={t('passwordHint')} error={problem && t(problem)}>
          {(p) => <PasswordInput {...p} name="password" autoComplete="new-password" autoFocus />}
        </Field>
        <Button type="submit" busy={busy}>{t('resetSubmit')}</Button>
      </form>
    </>
  )
}
