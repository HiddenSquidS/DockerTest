'use client'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useTransition } from 'react'
import { Button, ButtonLink } from '@/components/ui/button'
import { OfflinePage } from '@/features/me/offline-page'

/** `digest`: the server failed, for example without its database. The crew's shifts are still on the phone then. */
export default function ErrorPage({ error, retry }: { error: { digest?: string }; retry: () => void }) {
  const t = useTranslations('common')
  const path = usePathname()
  const [busy, start] = useTransition()
  const text = (
    <main className="mx-auto max-w-lg p-6 pt-16">
      <h1>{t('crash.title')}</h1>
      <p className="mt-2 mb-6 text-soft">{t('crash.text')}</p>
      <div className="flex flex-wrap gap-3">
        <Button busy={busy} onClick={() => start(retry)}>{t('crash.retry')}</Button>
        {/* eslint-disable-next-line @next/next/no-location-assign-relative-destination -- Next.js would keep the part around the page, and with it the fault */}
        {path !== '/' && <ButtonLink variant="secondary" href="/" prefetch={false} onNavigate={(e) => { e.preventDefault(); location.assign('/') }}>{t('notFound.home')}</ButtonLink>}
      </div>
    </main>
  )
  return error.digest && /^\/me(\/|$)/.test(path) ? <OfflinePage withoutCopy={text} /> : text
}
