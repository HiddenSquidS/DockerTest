'use client'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { OfflinePage } from '@/features/me/offline-page'

/** `digest`: the server failed, for example without its database. The crew's shifts are still on the phone then. */
export default function ErrorPage({ error, retry }: { error: { digest?: string }; retry: () => void }) {
  const t = useTranslations('common.crash')
  const path = usePathname()
  const [busy, start] = useTransition()
  const text = (
    <div className="mx-auto max-w-lg p-6 pt-16">
      <h1>{t('title')}</h1>
      <p className="mt-2 mb-6 text-soft">{t('text')}</p>
      <Button busy={busy} onClick={() => start(retry)}>{t('retry')}</Button>
    </div>
  )
  return error.digest && /^\/me(\/|$)/.test(path) ? <OfflinePage withoutCopy={text} /> : text
}
