'use client'
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { Mark } from '@/components/logo'
import { Button } from '@/components/ui/button'
import { Empty, Notice } from '@/components/ui/feedback'
import { EventView } from './event-view'
import { OfflineBanner } from './live'
import { MyShifts } from './my-shifts'
import { readCopy } from './saved-copy'
import type { SavedCopy } from './types'
import { onReturn } from './use-online'

const RETRY_MS = 20_000

/**
 * The service worker shows this at any address that cannot be reached. It reads the saved copy and picks what
 * belongs to the address: one event, or the list. As soon as the server answers, the real page is loaded.
 */
export function OfflinePage() {
  const t = useTranslations('me')
  const app = useTranslations('common')('app')
  const [shown, setShown] = useState<{ copy: SavedCopy | null; path: string; now: number } | null>(null)

  useEffect(() => {
    void readCopy().catch(() => null).then((copy) => setShown({ copy, path: window.location.pathname, now: Date.now() }))
    // The browser can believe it is online while nothing gets through, so the server itself is asked.
    const retry = () => void fetch('/health', { cache: 'no-store' }).then((r) => r.ok && window.location.reload(), () => {})
    const timer = setInterval(retry, RETRY_MS)
    const stop = onReturn(retry)
    if (navigator.onLine) retry() // the signal can return before this page listens
    return () => {
      clearInterval(timer)
      stop()
    }
  }, [])

  const copy = shown?.copy
  const event = copy?.events.find((e) => shown?.path === `/me/events/${e.id}`)
  return (
    <div className="min-h-dvh">
      <div className="bg-congo-deep text-white">
        <div className="mx-auto flex min-h-14 max-w-2xl items-center gap-2.5 px-4 pt-[env(safe-area-inset-top)]">
          <Mark className="size-7 shrink-0" />
          <span className="truncate font-condensed text-xl font-bold">{copy?.company.name ?? app}</span>
        </div>
      </div>
      <main className="mx-auto max-w-2xl px-4 pt-5 pb-16">
        {copy && <OfflineBanner savedAt={copy.savedAt} />}
        {shown && copy && (event
          ? <EventView event={event} company={copy.company} now={shown.now} saved />
          : <>
              {shown.path !== '/me' && shown.path !== '/' && <Notice className="mb-4">{t('offline.noEvent')}</Notice>}
              <MyShifts events={copy.events} now={shown.now} saved />
            </>)}
        {shown && !copy && <Empty title={t('offline.none.title')} action={<Button onClick={() => window.location.reload()}>{t('offline.retry')}</Button>}>{t('offline.none.text')}</Empty>}
      </main>
    </div>
  )
}
