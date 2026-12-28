'use client'
import { useTranslations } from 'next-intl'

/** Says at the top of the screen that a tapped page is on its way. Appears a moment late, so that nothing flashes on a good connection. */
export function Loading() {
  const t = useTranslations('common')
  return (
    <span role="status" className="appear-late pointer-events-none fixed inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))] z-50 mx-auto w-fit rounded-full border border-line bg-paper px-4 py-1.5 font-sans text-sm font-medium text-ink shadow-float">
      {t('loading')}
    </span>
  )
}
