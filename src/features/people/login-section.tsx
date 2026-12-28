'use client'
import { Copy } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { Field, Input } from '@/components/ui/form'
import { useAction } from '@/components/use-action'
import { formatDateTime } from '@/lib/time'
import { invitePerson, revokeInvitation } from './actions'
import type { Person } from './queries'

/** Whether this person can sign in, and inviting them. */
export function LoginSection({ person, canManage }: { person: Person; canManage: boolean }) {
  const t = useTranslations('people.invite')
  const [made, setMade] = useState<{ link: string; sent: boolean; by: 'email' | 'link' } | null>(null)
  const invite = useAction(async (by: 'email' | 'link') => {
    const result = await invitePerson({ id: person.id, by })
    if (result.ok) setMade({ ...result.data, by })
    return result
  })
  const revoke = useAction(revokeInvitation, { done: t('revoked'), onDone: () => setMade(null) })

  const { name, email, login, sign_in_by_others: byOthers } = person
  const at = (moment: Date | null) => (moment ? formatDateTime(moment, person.company_time_zone) : '')
  const busy = invite.busy || revoke.busy
  const text = person.inactive ? t('inactive')
    : login === 'active' ? t('active', { email: person.login_email ?? '' })
    : login === 'invited' ? t('invited', { when: at(person.invited_at), until: at(person.invitation_expires_at) })
    : byOthers ? t('byOthers', { name })
    : login === 'expired' ? t('expired', { until: at(person.invitation_expires_at) })
    : email ? t('none', { name }) : t('needsEmail', { name })
  const again = login === 'invited' || login === 'expired'
  return (
    <div className="grid gap-4">
      <p className="wrap-anywhere">{text}</p>
      {made && login === 'invited' && (
        <Notice tone={made.sent ? 'success' : made.by === 'email' ? 'warn' : 'info'} title={made.sent ? t('sent', { email: email! }) : t(made.by === 'email' ? 'notSent' : 'linkReady')}>
          {!made.sent && (
            <>
              <p>{made.by === 'email' ? t('notSentText') : t('linkText', { name })}</p>
              <InvitationLink link={made.link} />
            </>
          )}
        </Notice>
      )}
      {(invite.message ?? revoke.message) && <Notice tone="error">{invite.message ?? revoke.message}</Notice>}
      {canManage && !person.inactive && login !== 'active' && email && (!byOthers || login === 'invited') && (
        <div className="grid gap-2">
          <div className="grid gap-2 sm:flex sm:flex-wrap">
            {!byOthers && (
              <>
                <Button variant={again ? 'secondary' : 'primary'} busy={busy} onClick={() => invite.submit('email')}>{t(again ? 'sendAgain' : 'send')}</Button>
                <Button variant="secondary" busy={busy} onClick={() => invite.submit('link')}>{t(again ? 'newLink' : 'link')}</Button>
              </>
            )}
            {login === 'invited' && <Button variant="quiet" busy={busy} onClick={() => revoke.submit({ id: person.id })}>{t('revoke')}</Button>}
          </div>
          {login === 'invited' && !byOthers && <p className="text-sm text-soft">{t('replaces')}</p>}
        </div>
      )}
    </div>
  )
}

function InvitationLink({ link }: { link: string }) {
  const t = useTranslations('people.invite')
  const copy = () => navigator.clipboard.writeText(link).then(() => toast.success(t('copied')), () => toast.error(t('copyFailed')))
  return (
    <div className="mt-3 grid gap-2">
      <Field label={t('linkLabel')}>{(p) => <Input {...p} readOnly value={link} onFocus={(e) => e.target.select()} />}</Field>
      <Button className="justify-self-start" onClick={copy}><Copy aria-hidden />{t('copy')}</Button>
    </div>
  )
}
