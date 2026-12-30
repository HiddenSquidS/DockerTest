'use client'
import Link from '@/components/link'
import { useTranslations } from 'next-intl'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import { PasswordInput } from '@/components/ui/password-input'
import { enter, postAuth } from '../post-auth'

/** `next`: where to go afterwards, already checked. */
export function SignInForm({ next }: { next: string }) {
  const t = useTranslations('common.signIn')
  const [error, setError] = useState<'wrong' | 'tooMany' | 'busy' | 'failed' | 'deactivated' | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setBusy(true)
    setError(null)
    const answer = await postAuth('sign-in/email', { email: String(form.get('email')).trim(), password: String(form.get('password')) })
    if (answer === 'ok') return enter(next)
    if (answer === 'offline' || answer.status >= 500) setError('failed')
    else if (answer.status === 429) setError(answer.code === 'TOO_MANY_ATTEMPTS' ? 'tooMany' : 'busy') // for this account, or for everyone at this address
    else setError(answer.code === 'NO_ACCESS' ? 'deactivated' : 'wrong')
    setBusy(false)
  }

  // method="post": before the script has loaded, a click must never put the password into the address.
  return (
    <form method="post" onSubmit={submit} className="grid gap-5">
      {error && <Notice tone="error">{t(error)}</Notice>}
      <Field label={t('email')}>{(p) => <Input {...p} name="email" type="email" autoComplete="username" required autoFocus />}</Field>
      <Field label={t('password')}>{(p) => <PasswordInput {...p} name="password" autoComplete="current-password" required />}</Field>
      <Button type="submit" busy={busy}>{t('submit')}</Button>
      <Link href="/forgot-password" className="inline-flex tap items-center font-medium text-blue hover:underline">{t('forgot')}</Link>
    </form>
  )
}
