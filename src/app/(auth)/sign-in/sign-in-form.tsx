'use client'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'

/** Only paths on this site: "//evil.example" and "https:..." must not get through. */
const safeNext = (next: string | null) => (next && /^\/(?![/\\])/.test(next) ? next : '/')

export function SignInForm() {
  const t = useTranslations('common.signIn')
  const next = safeNext(useSearchParams().get('next'))
  const [error, setError] = useState<'wrong' | 'tooMany' | 'failed' | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    setBusy(true)
    setError(null)
    try {
      const response = await fetch('/api/auth/sign-in/email', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: String(form.get('email')).trim(), password: form.get('password') }),
      })
      if (response.ok) return window.location.assign(next) // a full load, so nothing of an earlier login stays in memory
      setError(response.status === 429 ? 'tooMany' : response.status < 500 ? 'wrong' : 'failed')
    } catch {
      setError('failed')
    }
    setBusy(false)
  }

  // method="post": before the script has loaded, a click must never put the password into the address.
  return (
    <form method="post" onSubmit={submit} className="grid gap-5">
      {error && <Notice tone="error">{t(error)}</Notice>}
      <Field label={t('email')}>{(p) => <Input {...p} name="email" type="email" autoComplete="username" required autoFocus />}</Field>
      <Field label={t('password')}>{(p) => <Input {...p} name="password" type="password" autoComplete="current-password" required />}</Field>
      <Button type="submit" busy={busy}>{t('submit')}</Button>
      <Link href="/forgot-password" className="inline-flex min-h-11 items-center font-medium text-congo hover:underline">{t('forgot')}</Link>
    </form>
  )
}
