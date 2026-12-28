'use client'
import { useTranslations } from 'next-intl'
import { useSyncExternalStore } from 'react'
import { toLocal } from '@/lib/time'

const never = () => () => {}

/** Names the event's time zone if this device's clock shows another time at that moment (FR-EVT-2). Else nothing. */
export function ZoneNote({ timeZone, at }: { timeZone: string; at: Date }) {
  const t = useTranslations('common.time')
  const differs = useSyncExternalStore(never, () => toLocal(at, timeZone) !== toLocal(at, Intl.DateTimeFormat().resolvedOptions().timeZone), () => false)
  return differs ? <p className="text-soft">{t('zone', { zone: timeZone.replaceAll('_', ' ') })}</p> : null
}
