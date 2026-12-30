'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { postAuth } from '@/app/(auth)/post-auth'
import { Button } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { Panel } from '@/components/ui/page'
import { useAction } from '@/components/use-action'
import { renewPush } from '@/features/me/push'
import { disconnectGoogle } from './actions'
import { GoogleButton } from './google-button'
import type { Ways } from './service'

/** In the profile: connects and disconnects the Google account to sign in with. The calendar is another permission. */
export function GoogleLogin({ ways, vapidKey }: { ways: Ways; vapidKey: string }) {
  const t = useTranslations('google.login')
  const disconnect = useAction(disconnectGoogle, {
    done: t('disconnected'),
    onDone: () => void renewPush(vapidKey).catch(() => {}), // it stopped push everywhere; this device is still ours
  })
  return (
    <Panel>
      <h2>{t('title')}</h2>
      <p className="mt-1 text-soft">{t(!ways.google ? 'off' : ways.password ? 'on' : 'onlyWay')}</p>
      {disconnect.failure && <Notice tone="error" className="mt-3">{disconnect.message}</Notice>}
      <div className="mt-4 flex flex-wrap gap-2">
        <GoogleButton purpose="link">{t(ways.google ? 'change' : 'connect')}</GoogleButton>
        {ways.google && ways.password && <Button variant="danger" busy={disconnect.busy} onClick={() => disconnect.submit({})}>{t('disconnect')}</Button>}
      </div>
    </Panel>
  )
}

/**
 * In the place of the form to change a password, for someone who has none. The first one is set through the link for a
 * forgotten password: with only a tap here, whoever finds an unlocked phone could make themselves a lasting way in.
 */
export function FirstPassword({ email }: { email: string }) {
  const t = useTranslations('google.password')
  const [title, texts] = [useTranslations('me.profile'), useTranslations('people.auth')]
  const [state, setState] = useState<'ready' | 'busy' | 'sent' | 'failed' | 'tooMany'>('ready')

  async function send() {
    setState('busy')
    const answer = await postAuth('request-password-reset', { email })
    setState(answer === 'ok' ? 'sent' : answer !== 'offline' && answer.status === 429 ? 'tooMany' : 'failed')
  }

  return (
    <Panel>
      <h2>{title('password')}</h2>
      <p className="mt-1 wrap-anywhere text-soft">{t('text', { email })}</p>
      {state === 'sent' && <Notice tone="success" className="mt-3">{t('sent', { email })}</Notice>}
      {(state === 'failed' || state === 'tooMany') && <Notice tone="error" className="mt-3">{texts(state)}</Notice>}
      <Button variant="secondary" className="mt-4" busy={state === 'busy'} onClick={send}>{t(state === 'sent' ? 'again' : 'send')}</Button>
    </Panel>
  )
}
