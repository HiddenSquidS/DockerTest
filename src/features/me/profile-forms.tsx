'use client'
import { LogOut } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { Checkbox, Field, Input } from '@/components/ui/form'
import { Panel } from '@/components/ui/page'
import { useAction } from '@/components/use-action'
import { NAME_LENGTH } from '@/features/people/schemas'
import { formatPhone } from '@/lib/phone'
import { changePassword, updateProfile } from './actions'
import { CallLink } from './call-link'
import { renewPush, signOut } from './push'
import type { Profile } from './queries'

const read = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault()
  const form = new FormData(e.currentTarget)
  return (name: string) => String(form.get(name))
}

export function DetailsForm({ profile, isOwner, smsOn }: { profile: Profile; isOwner: boolean; smsOn: boolean }) {
  const t = useTranslations('me.profile')
  const tc = useTranslations('common')
  const save = useAction(updateProfile, { done: tc('saved') })
  const badPhone = save.failure?.error === 'phone_invalid'
  const phone = profile.phone ? formatPhone(profile.phone) : ''
  return (
    <Panel>
      <h2 className="mb-4">{t('details')}</h2>
      <form
        method="post"
        className="grid gap-5"
        onSubmit={(e) => {
          const value = read(e)
          save.submit({ fullName: value('fullName'), phone: value('phone') })
        }}
      >
        {save.failure && !badPhone && <Notice tone="error">{save.message}</Notice>}
        <Field label={t('name')}>{(p) => <Input {...p} name="fullName" defaultValue={profile.fullName} autoComplete="name" maxLength={NAME_LENGTH} required />}</Field>
        {/* A new key when the saved number changes, so that it is shown the way it was saved. */}
        <Field label={t('phone')} optional={tc('optional')} hint={t(smsOn ? 'phoneHint' : 'phoneHintNoSms')} error={badPhone && save.message}>{(p) => <Input {...p} key={phone} name="phone" type="tel" defaultValue={phone} autoComplete="tel" maxLength={40} />}</Field>
        <Button type="submit" busy={save.busy} className="sm:justify-self-start">{tc('save')}</Button>
      </form>
      <div className="mt-5 border-t border-line pt-4">
        <p className="font-medium">{t('email')}</p>
        <p className="wrap-anywhere">{profile.email ?? profile.signInEmail}</p>
        {profile.email !== null && profile.email.toLowerCase() !== profile.signInEmail.toLowerCase() && <p className="wrap-anywhere text-soft">{t('signInEmail', { email: profile.signInEmail })}</p>}
        {isOwner ? <p className="mt-1 text-soft">{t('emailOwner')}</p> : <><p className="mt-1 text-soft">{t('emailOther', { company: profile.company.name })}</p><CallLink company={profile.company} /></>}
      </div>
    </Panel>
  )
}

/** `google`: Google is connected to sign in with, and a new password disconnects it. */
export function PasswordForm({ signInEmail, vapidKey, google }: { signInEmail: string; vapidKey: string; google: boolean }) {
  const t = useTranslations('me.profile')
  const [show, setShow] = useState(false)
  const [round, setRound] = useState(0) // a new form after success, so that no password stays on the screen
  const change = useAction(changePassword, {
    done: t(google ? 'passwordChangedGoogle' : 'passwordChanged'),
    onDone: () => {
      setRound(round + 1)
      renewPush(vapidKey).catch(() => {}) // the change stopped push everywhere; this device is still ours
    },
  })
  const code = change.failure?.error
  const type = show ? 'text' : 'password'
  return (
    <Panel>
      <h2 className="mb-4">{t('password')}</h2>
      <form
        key={round}
        method="post"
        className="grid gap-5"
        onSubmit={(e) => {
          const value = read(e)
          change.submit({ current: value('current'), next: value('next') })
        }}
      >
        {code && code !== 'wrong_password' && code !== 'password_short' && <Notice tone="error">{change.message}</Notice>}
        {google && <p className="-mt-3 text-soft">{t('passwordEndsGoogle')}</p>}
        <input type="text" name="username" autoComplete="username" defaultValue={signInEmail} readOnly hidden />
        <Field label={t('current')} error={code === 'wrong_password' && change.message}>{(p) => <Input {...p} name="current" type={type} autoComplete="current-password" maxLength={128} required />}</Field>
        <Field label={t('next')} hint={t('nextHint')} error={code === 'password_short' && change.message}>{(p) => <Input {...p} name="next" type={type} autoComplete="new-password" maxLength={128} required />}</Field>
        <Checkbox label={t('show')} checked={show} onChange={(e) => setShow(e.target.checked)} className="-my-3" />
        <Button type="submit" variant="secondary" busy={change.busy} className="sm:justify-self-start">{t('changePassword')}</Button>
      </form>
    </Panel>
  )
}

export function SignOut() {
  const t = useTranslations('me.profile')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  return (
    <Panel>
      <h2>{t('signOut')}</h2>
      <p className="mt-1 text-soft">{t('signOutText')}</p>
      {failed && <Notice tone="error" className="mt-3">{t('signOutFailed')}</Notice>}
      <Button
        variant="danger"
        className="mt-4"
        busy={busy}
        onClick={() => {
          setBusy(true)
          signOut().catch(() => {
            setFailed(true)
            setBusy(false)
          })
        }}
      >
        <LogOut aria-hidden /> {t('signOut')}
      </Button>
    </Panel>
  )
}
