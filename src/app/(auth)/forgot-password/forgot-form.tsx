'use client'
import Link from '@/components/link'
import { useTranslations } from 'next-intl'
import { useState, type FormEvent } from 'react'
import { Button, ButtonLink } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import { postAuth } from '../post-auth'

export function ForgotForm() {
  const t = useTranslations('people.auth')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [error, setError] = useState<'failed' | 'tooMany' | 'forgotInvalid' | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const email = String(new FormData(e.currentTarget).get('email')).trim()
    setBusy(true)
    setError(null)
    const answer = await postAuth('request-password-reset', { email })
    setBusy(false)
    if (answer === 'ok') setSentTo(email)
    else if (answer === 'offline' || answer.status >= 500) setError('failed')
    else setError(answer.status === 429 ? 'tooMany' : 'forgotInvalid')
  }

  if (sentTo)
    return (
      <div role="status">
        <h1>{t('sentTitle')}</h1>
        <p className="mt-3 wrap-anywhere">{t('sentText', { email: sentTo })}</p>
        <p className="mt-3 text-soft">{t('sentHelp')}</p>
        <div className="mt-6 flex flex-wrap gap-2">
          <ButtonLink href="/sign-in">{t('toSignIn')}</ButtonLink>
          <Button variant="quiet" onClick={() => setSentTo(null)}>{t('otherEmail')}</Button>
        </div>
      </div>
    )
  return (
    <>
      <h1>{t('forgotTitle')}</h1>
      <p className="mt-2 mb-6 text-soft">{t('forgotText')}</p>
      <form method="post" onSubmit={submit} className="grid gap-5">
        {error && <Notice tone="error">{t(error)}</Notice>}
        <Field label={t('email')}>{(p) => <Input {...p} name="email" type="email" autoComplete="username" required autoFocus />}</Field>
        <Button type="submit" busy={busy}>{t('forgotSubmit')}</Button>
        <Link href="/sign-in" className="inline-flex tap items-center font-medium text-blue hover:underline">{t('toSignIn')}</Link>
      </form>
    </>
  )
}
