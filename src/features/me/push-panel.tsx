'use client'
import { BellRing } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button, ButtonLink } from '@/components/ui/button'
import { Notice } from '@/components/ui/feedback'
import { Panel } from '@/components/ui/page'
import { deviceKind, pushState, turnOffPush, turnOnPush, type PushState } from './push'
import { stored } from './stored'

function usePush(vapidKey: string) {
  const t = useTranslations('me.push')
  const [state, setState] = useState<PushState | null>(null) // null until the browser has been looked at
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<'failed' | 'failedOff' | null>(null)
  useEffect(() => void pushState().then(setState), [])

  const run = async (change: () => Promise<PushState>, done: string, onFail: 'failed' | 'failedOff') => {
    setBusy(true)
    setFailed(null)
    try {
      const next = await change()
      setState(next)
      if (next === 'on' || next === 'off') toast.success(done)
    } catch {
      setFailed(onFail)
    }
    setBusy(false)
  }
  return {
    state, busy, failed,
    turnOn: () => run(() => turnOnPush(vapidKey), t('turnedOn'), 'failed'),
    turnOff: () => run(async () => (await turnOffPush(), 'off'), t('turnedOff'), 'failedOff'),
  }
}

/** In the profile: the state of this device and what can be done about it. */
export function PushSettings({ vapidKey, appName }: { vapidKey: string; appName: string }) {
  const t = useTranslations('me.push')
  const push = usePush(vapidKey)
  return (
    <Panel>
      <h2>{t('title')}</h2>
      <p className="mt-1 text-soft">{t('why')}</p>
      <div className="mt-4 grid justify-items-start gap-3" aria-live="polite">
        {push.failed && <Notice tone="error">{t(push.failed)}</Notice>}
        {(push.state === 'ask' || push.state === 'off') && (
          <>
            {push.state === 'off' && <p>{t('off')}</p>}
            <Button variant="secondary" busy={push.busy} onClick={push.turnOn}><BellRing aria-hidden /> {t('turnOn')}</Button>
          </>
        )}
        {push.state === 'on' && (
          <>
            <p className="font-medium text-go-ink">{t('on')}</p>
            <Button variant="secondary" busy={push.busy} onClick={push.turnOff}>{t('turnOff')}</Button>
          </>
        )}
        {push.state === 'unsupported' && <p>{t('unsupported')}</p>}
        {push.state === 'install-first' && <Notice title={t('installFirst')}><a href="#install" className="inline-flex tap items-center font-medium text-blue underline">{t('installLink')}</a></Notice>}
        {push.state === 'blocked' && <Notice tone="warn" title={t('blocked')}>{t(`unblock.${deviceKind()}`, { app: appName })}</Notice>}
      </div>
    </Panel>
  )
}

const LATER_KEY = 'push-not-now'

/** Below the shifts, until the person has decided: most crew would never look for this in their profile. */
export function PushInvitation({ vapidKey }: { vapidKey: string }) {
  const t = useTranslations('me.push')
  const push = usePush(vapidKey)
  const [later, setLater] = useState(false)
  if (later || (push.state !== 'ask' && push.state !== 'install-first') || stored.get(LATER_KEY)) return null
  const notNow = () => {
    stored.set(LATER_KEY, '1')
    setLater(true)
  }
  return (
    <Panel className="mt-8 print:hidden">
      <h2>{t('title')}</h2>
      <p className="mt-1 text-soft">{t('why')} {push.state === 'install-first' && t('installFirst')}</p>
      {push.failed && <Notice tone="error" className="mt-3">{t('failed')}</Notice>}
      <div className="mt-4 flex flex-wrap gap-2">
        {push.state === 'ask' ? <Button busy={push.busy} onClick={push.turnOn}><BellRing aria-hidden /> {t('turnOn')}</Button> : <ButtonLink href="/profile#install">{t('installLink')}</ButtonLink>}
        <Button variant="quiet" onClick={notNow}>{t('notNow')}</Button>
      </div>
    </Panel>
  )
}
