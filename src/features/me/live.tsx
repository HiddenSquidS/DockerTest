'use client'
import { WifiOff } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { formatDateTime, formatTime, toLocal } from '@/lib/time'
import { onReturn, useOnline } from './use-online'

/** Fetches new data when the signal returns or the person comes back, without a reload; says so while there is no signal. */
export function Live({ savedAt }: { savedAt: string }) {
  const router = useRouter()
  useEffect(() => onReturn(() => router.refresh()), [router])
  return useOnline() ? null : <OfflineBanner savedAt={savedAt} />
}

/** The moment is about this device, so it is the one time shown on the device's own clock. */
export function OfflineBanner({ savedAt }: { savedAt: string }) {
  const t = useTranslations('me')
  const [now] = useState(() => new Date())
  const [at, zone] = [new Date(savedAt), Intl.DateTimeFormat().resolvedOptions().timeZone]
  const today = toLocal(at, zone).slice(0, 10) === toLocal(now, zone).slice(0, 10)
  return (
    <p role="status" className="sticky top-2 z-20 mb-4 flex items-center gap-3 rounded-panel border border-wait/50 bg-wait-pale px-4 text-wait-ink py-2.5 font-medium">
      <WifiOff aria-hidden className="size-5 shrink-0" />
      {t('offline.banner', { when: today ? formatTime(at, zone) : formatDateTime(at, zone) })}
    </p>
  )
}
