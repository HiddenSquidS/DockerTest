'use client'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/feedback'
import { Panel } from '@/components/ui/page'
import { useAction } from '@/components/use-action'
import { GoogleButton } from '@/features/google/google-button'
import { disconnectCalendar, stopSharingBusy } from './actions'
import type { CalendarState } from './queries'

type Props = { state: CalendarState | null; /** The company's name: the calendar is called after it */ company: string; className?: string }

/** In the profile: the person's shifts in their own Google account, and whether planners see when they are busy. */
export function MyCalendar({ state, company, className }: Props) {
  const t = useTranslations('google.calendar')
  const name = useTranslations('google.entry.calendar')('personal', { company })
  return (
    <Panel id="calendar" className={`scroll-mt-4 ${className ?? ''}`}>
      <h2>{t('title')}</h2>
      <p className="mt-1 text-soft wrap-anywhere">{state ? t('on', { name, email: state.email }) : t('off')}</p>
      {!state && <GoogleButton purpose="calendar" className="mt-4">{t('connect')}</GoogleButton>}
      {state && (
        <>
          <HowItGoes state={state} purpose={state.sharesBusy ? 'busy' : 'calendar'} />
          <div className="mt-4 flex flex-wrap gap-2">
            {!state.trouble && <GoogleButton purpose={state.sharesBusy ? 'busy' : 'calendar'}>{t('change')}</GoogleButton>}
            <Disconnect kind="personal">{t('disconnectText')}</Disconnect>
          </div>
          {(state.trouble !== 'off' || state.sharesBusy) && <Sharing on={state.sharesBusy} />}
        </>
      )}
    </Panel>
  )
}

function Sharing({ on }: { on: boolean }) {
  const t = useTranslations('google.calendar')
  const stop = useAction(stopSharingBusy, { done: t('busyStopped') })
  return (
    <div className="mt-5 border-t border-line pt-4">
      <h3>{t('busyTitle')}</h3>
      <p className="mt-1 text-soft">{t(on ? 'busyOn' : 'busyOff')}</p>
      {stop.message && <Notice tone="error" className="mt-3">{stop.message}</Notice>}
      <div className="mt-3">
        {on ? <Button variant="secondary" busy={stop.busy} onClick={() => stop.submit({})}>{t('busyTurnOff')}</Button> : <GoogleButton purpose="busy" className="max-w-full py-2 whitespace-normal">{t('busyTurnOn')}</GoogleButton>}
      </div>
    </div>
  )
}

/** In the settings, for owners: all confirmed events in one Google account. */
export function CompanyCalendar({ state, company, className }: Props) {
  const t = useTranslations('google.calendar')
  const name = useTranslations('google.entry.calendar')('company', { company })
  return (
    <Panel id="calendar" className={`scroll-mt-4 ${className ?? ''}`}>
      <h2>{t('company')}</h2>
      <div className="max-w-prose">
        <p className="mt-1 text-soft wrap-anywhere">{state ? t('onCompany', { name, email: state.email }) : t('companyOff')}</p>
        {state && <p className="mt-2 text-soft wrap-anywhere">{t('share', { name })}</p>}
        {state && <HowItGoes state={state} purpose="company" />}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        {!state?.trouble && <GoogleButton purpose="company">{t(state ? 'change' : 'connect')}</GoogleButton>}
        {state && <Disconnect kind="company">{t('disconnectCompany')}</Disconnect>}
      </div>
    </Panel>
  )
}

function HowItGoes({ state, purpose }: { state: CalendarState; purpose: 'calendar' | 'busy' | 'company' }) {
  const t = useTranslations('google.calendar')
  if (state.trouble === 'refused')
    return <Notice tone="warn" className="mt-3" title={t('refusedTitle')} action={<GoogleButton purpose={purpose}>{t('again')}</GoogleButton>}>{t('refused')}</Notice>
  if (state.trouble === 'off') return <p className="mt-2">{t('serverOff')}</p>
  return <p className="num mt-2">{t(state.trouble === 'trying' ? 'trying' : state.sentAt ? 'sentAt' : 'soon', { at: state.sentAt ?? '' })}</p>
}

function Disconnect({ kind, children }: { kind: 'personal' | 'company'; children: string }) {
  const t = useTranslations('google.calendar')
  const [open, setOpen] = useState(false)
  const disconnect = useAction(disconnectCalendar, { done: t('disconnected'), onDone: () => setOpen(false) })
  return (
    <>
      <Button variant="danger" onClick={() => setOpen(true)}>{t('disconnect')}</Button>
      <ConfirmDialog open={open} onOpenChange={(next) => { disconnect.clear(); setOpen(next) }} title={t('disconnectTitle')} confirm={t('disconnect')} busy={disconnect.busy} onConfirm={() => disconnect.submit({ kind })}>
        {disconnect.message && <Notice tone="error" className="mb-4">{disconnect.message}</Notice>}
        <p>{children}</p>
      </ConfirmDialog>
    </>
  )
}
