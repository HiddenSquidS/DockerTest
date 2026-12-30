'use client'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import { PasswordInput } from '@/components/ui/password-input'
import { acceptInvitation } from '@/features/people/actions'
import { passwordProblem } from '@/features/people/schemas'
import { enter, postAuth } from '../../post-auth'

export function AcceptForm({ token, email }: { token: string; email: string }) {
  const t = useTranslations('people.auth')
  const errors = useTranslations('errors')
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [problem, setProblem] = useState<ReturnType<typeof passwordProblem>>(null)
  const [busy, setBusy] = useState(false)

  async function accept(password: string): Promise<string | null> {
    const result = await acceptInvitation({ token, password })
    if (!result.ok && result.error !== 'invitation_invalid') return errors(result.error)
    // Also after "invalid": an earlier click may have worked although its answer never arrived. The password tells.
    const answer = await postAuth('sign-in/email', { email, password })
    if (answer === 'ok') return null
    if (answer === 'offline' || answer.status >= 500) return t('failed')
    if (answer.status === 429) return t('tooMany')
    router.refresh() // the page now says that the invitation was used, and leads to signing in
    return errors('invitation_invalid')
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const password = String(new FormData(e.currentTarget).get('password'))
    const wrong = passwordProblem(password)
    setProblem(wrong)
    setError(null)
    if (wrong) return
    setBusy(true)
    const refused = await accept(password)
    if (!refused) return enter('/')
    setError(refused)
    setBusy(false)
  }

  return (
    <form method="post" onSubmit={submit} noValidate className="grid gap-5">
      {error && <Notice tone="error">{error}</Notice>}
      <Field label={t('inviteEmail')}>{(p) => <Input {...p} name="email" type="email" autoComplete="username" value={email} readOnly className="bg-floor" />}</Field>
      <Field label={t('password')} hint={t('passwordHint')} error={problem && t(problem)}>
        {(p) => <PasswordInput {...p} name="password" autoComplete="new-password" autoFocus />}
      </Field>
      <Button type="submit" busy={busy}>{t('inviteSubmit')}</Button>
    </form>
  )
}
