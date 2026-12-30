'use client'
import { useTranslations } from 'next-intl'
import { useEffect } from 'react'
import { Notice } from '@/components/ui/feedback'

const done = ['link', 'replaced', 'calendar', 'busy', 'company'] as const
const refused = ['google_failed', 'google_cancelled', 'google_unknown', 'google_taken', 'google_calendar_refused', 'employee_inactive', 'email_in_use', 'not_signed_in', 'forbidden'] as const
const oneOf = <T extends string>(list: readonly T[], value: unknown) => list.find((known) => known === value)

/**
 * How it went at Google, on the page where it started. `result` is `google` in the address of the page, which
 * /api/google/callback puts there. Anyone can write an address, so only what is known here is shown.
 */
export function GoogleResult({ result, className }: { result: unknown; className?: string }) {
  const t = useTranslations('google.done')
  const errors = useTranslations('errors')
  const signIn = useTranslations('common.signIn')
  const [good, bad] = [oneOf(done, result), oneOf(refused, result)]

  // Reloading the page must not say it again. A moment later, when Next.js listens and learns of the new address too.
  useEffect(() => {
    const timer = setTimeout(() => {
      const address = new URL(location.href)
      if (!address.searchParams.has('google')) return
      address.searchParams.delete('google')
      history.replaceState(null, '', address)
    })
    return () => clearTimeout(timer)
  }, [])

  if (good) return <Notice tone="success" className={className}>{t(good)}</Notice>
  if (!bad) return null
  return <Notice tone={bad === 'google_cancelled' ? 'info' : 'error'} className={className}>{bad === 'employee_inactive' ? signIn('deactivated') : errors(bad)}</Notice>
}
